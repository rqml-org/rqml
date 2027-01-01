import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runLink } from "../src/commands/link.js";
import { EXIT } from "../src/runtime.js";

/**
 * `rqml link` and the baseline file (REQ-CORE-LINK-BASELINE). The operations
 * are the library's; what is held here is what the command makes of their
 * results: its exit code and what it prints.
 */

const SPEC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="LINKSTORE-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-A" type="FR" title="a" status="approved"><statement>s</statement></req>
    <req id="REQ-B" type="FR" title="b" status="approved"><statement>s</statement></req>
  </requirements>
</rqml>
`;

describe("rqml link and the baseline file", () => {
  let dir: string;
  let spec: string;
  let store: string;
  let out: string[];
  let err: string[];
  let restore: () => void;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-store-"));
    spec = join(dir, "requirements.rqml");
    store = join(dir, ".rqml", "baseline.json");
    writeFileSync(spec, SPEC);
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
    writeFileSync(join(dir, "src", "b.ts"), "export const b = 1;\n");

    out = [];
    err = [];
    const stdout = process.stdout.write.bind(process.stdout);
    const stderr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string) => {
      err.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    restore = () => {
      process.stdout.write = stdout;
      process.stderr.write = stderr;
    };
  });
  afterEach(() => {
    restore();
    if (existsSync(store)) chmodSync(store, 0o644);
    rmSync(dir, { recursive: true, force: true });
  });

  const link = (...args: string[]) => runLink([...args, "--base-dir", dir]);

  it("refuses, and writes neither file, where the baseline file cannot be read", async () => {
    expect(await link("src/a.ts", "REQ-A")).toBe(EXIT.OK);
    const conflict = `<<<<<<< ours\n${readFileSync(store, "utf8")}=======\n{}\n>>>>>>> theirs\n`;
    writeFileSync(store, conflict);
    const before = readFileSync(spec, "utf8");
    err.length = 0;

    expect(await link("src/b.ts", "REQ-B")).toBe(EXIT.VALIDATION);
    expect(err.join("")).toMatch(
      /✗ link failed: the baseline store .* cannot be read as JSON .*repair the file first/,
    );
    expect(await link("REQ-A", "src/b.ts", "--update")).toBe(EXIT.VALIDATION);
    expect(await link("--refresh", "E-IMPL-A")).toBe(EXIT.VALIDATION);
    expect(err.join("")).toMatch(
      /✗ refresh failed: the baseline store .* cannot be read/,
    );
    expect(readFileSync(spec, "utf8")).toBe(before);
    expect(readFileSync(store, "utf8")).toBe(conflict);
  });

  // The owner of a file may not write to it once the right is taken away; an
  // administrator may, so the case cannot be made as one.
  it.runIf(process.getuid?.() !== 0 && process.platform !== "win32")(
    "ends with an error where the baseline file cannot be written, and says that the link stands",
    async () => {
      expect(await link("src/a.ts", "REQ-A")).toBe(EXIT.OK);
      const before = readFileSync(store, "utf8");
      chmodSync(store, 0o444);
      out.length = 0;

      expect(await link("src/b.ts", "REQ-B")).toBe(EXIT.VALIDATION);
      expect(err.join("")).toMatch(
        /✗ the link is written, and the baseline store cannot be written/,
      );
      expect(out.join("")).toBe("");
      expect(readFileSync(spec, "utf8")).toContain('id="E-IMPL-B"');
      expect(readFileSync(store, "utf8")).toBe(before);

      err.length = 0;
      expect(await link("REQ-A", "src/b.ts", "--update")).toBe(EXIT.VALIDATION);
      expect(err.join("")).toMatch(/✗ the link is written/);
      expect(await link("--refresh", "E-IMPL-B")).toBe(EXIT.VALIDATION);
      expect(err.join("")).toMatch(
        /✗ refresh failed: the baseline store cannot be written/,
      );

      // Once the file can be written again, a refresh records what is missing.
      chmodSync(store, 0o644);
      expect(await link("--refresh", "E-IMPL-B")).toBe(EXIT.OK);
      expect(Object.keys(JSON.parse(readFileSync(store, "utf8")))).toEqual([
        "E-IMPL-A",
        "E-IMPL-B",
      ]);
    },
  );

  it("is no error where the link carries no baseline, or its file is not there", async () => {
    expect(await link("src/none.ts", "REQ-A")).toBe(EXIT.OK);
    expect(await link("REQ-A", "REQ-B", "--type", "dependsOn")).toBe(EXIT.OK);
    // The first says that it recorded none, on a line of its own
    // (REQ-LOOP-LINK-UNRECORDED). The second carries none, and says nothing.
    expect(out.join("")).toBe(
      [
        "✓ src/none.ts —implements→ REQ-A (E-IMPL-A, draft)",
        '! no baseline recorded for E-IMPL-A: "src/none.ts" names a file that is not there. rqml check fails on this link as it stands.',
        "✓ REQ-A —dependsOn→ REQ-B (E-DEP-A-B, draft)",
        "",
      ].join("\n"),
    );
    expect(err.join("")).toBe("");
    expect(existsSync(store)).toBe(false);
  });

  // As the command did before it took its operations from the library: a
  // link that has nothing in the baseline file is not stopped by its state.
  it("records a link that carries no baseline where the baseline file cannot be read", async () => {
    mkdirSync(join(dir, ".rqml"));
    const conflict = "<<<<<<< ours\n{}\n=======\n{}\n>>>>>>> theirs\n";
    writeFileSync(store, conflict);
    expect(await link("REQ-A", "REQ-B", "--type", "dependsOn")).toBe(EXIT.OK);
    expect(out.join("")).toBe("✓ REQ-A —dependsOn→ REQ-B (E-DEP-A-B, draft)\n");
    expect(err.join("")).toBe("");
    expect(readFileSync(spec, "utf8")).toContain('id="E-DEP-A-B"');
    expect(readFileSync(store, "utf8")).toBe(conflict);
  });

  it("writes notes of several lines with the line ends of the spec", async () => {
    writeFileSync(spec, SPEC.replace(/\n/g, "\r\n"));
    expect(await link("src/a.ts", "REQ-A", "--notes", "line one\nline two")).toBe(
      EXIT.OK,
    );
    const text = readFileSync(spec, "utf8");
    expect(text).toContain("<notes>line one\r\nline two</notes>\r\n");
    expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("refuses, and does not end in an exception, where the address is no address of a file", async () => {
    const before = readFileSync(spec, "utf8");
    expect(await link("file://%zz/a.ts", "REQ-A")).toBe(EXIT.VALIDATION);
    expect(err.join("")).toMatch(
      /✗ link failed: "file:\/\/%zz\/a\.ts" cannot be read as the address of a file .*no link written/,
    );
    expect(readFileSync(spec, "utf8")).toBe(before);
    expect(existsSync(store)).toBe(false);
  });
});

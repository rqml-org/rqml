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
import { check } from "../src/check/verdict.js";
import {
  type BaselineOutcome,
  recordLink,
  refreshBaselines,
  repointLink,
} from "../src/link/index.js";

/**
 * What a link operation says where it records no baseline for a link that
 * carries one (REQ-LOOP-LINK-UNRECORDED; ADR-0031, point 5): what the address
 * names, in a reason worded for that case, and whether the check fails on the
 * link as it stands. The command and the MCP tool pass both on, so neither
 * holds a rule of its own about it.
 */

const SPEC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="approved">
      <statement>The system SHALL one.</statement>
    </req>
    <req id="REQ-2" type="FR" title="Two" status="approved">
      <statement>The system SHALL two.</statement>
    </req>
  </requirements>
</rqml>
`;

const CAN_DENY_READ = process.getuid?.() !== 0 && process.platform !== "win32";

let dir: string;
let specPath: string;
let storePath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-link-unrecorded-"));
  specPath = join(dir, "requirements.rqml");
  storePath = join(dir, ".rqml", "baseline.json");
  writeFileSync(specPath, SPEC);
  mkdirSync(join(dir, "src", "lib"), { recursive: true });
  mkdirSync(join(dir, "test"));
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src", "locked.ts"), "export const locked = 1;\n");
  writeFileSync(join(dir, "test", "a.test.ts"), "// a test\n");
});

afterEach(() => {
  const locked = join(dir, "src", "locked.ts");
  if (existsSync(locked)) chmodSync(locked, 0o644);
  rmSync(dir, { recursive: true, force: true });
});

const target = () => ({ specPath });
const specText = () => readFileSync(specPath, "utf8");

function made<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error((result as unknown as { error: string }).error);
  return result as Extract<T, { ok: true }>;
}

/** Records an implements link to REQ-1 under the id E-ONE, and gives what became of its baseline. */
const record = (from: string): BaselineOutcome =>
  made(recordLink(target(), { from, to: "REQ-1", type: "implements", edgeId: "E-ONE" }))
    .baseline;

/** Repoints the link E-ONE, and gives what became of its baseline. */
const repoint = (uri: string): BaselineOutcome =>
  made(
    repointLink(target(), {
      artifactId: "REQ-1",
      edgeId: "E-ONE",
      uri,
      type: "implements",
    }),
  ).baseline;

/** What the check reports for the link E-ONE as the project stands, or nothing. */
function checked(): string | undefined {
  const verdict = check({ xml: specText(), baseDir: dir, strictness: "relaxed" });
  return verdict.drift.find((finding) => finding.edgeId === "E-ONE")?.status;
}

describe("a link operation says what the address names where it records no baseline (ADR-0031, point 5)", () => {
  it("a file that is not there", () => {
    expect(record("src/later.ts")).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason: '"src/later.ts" names a file that is not there',
      artifact: "missing-file",
      checkFails: true,
    });
    expect(specText()).toContain('id="E-ONE"');
    expect(existsSync(storePath)).toBe(false);
    expect(checked()).toBe("missing");
  });

  it("a directory", () => {
    expect(record("src/lib")).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason:
        '"src/lib" names a directory, and a directory has no content to record; the link has to name a file',
      artifact: "directory",
      checkFails: true,
    });
    expect(specText()).toContain('id="E-ONE"');
    expect(existsSync(storePath)).toBe(false);
    expect(checked()).toBe("unrecorded");
  });

  it("no file on this machine", () => {
    for (const address of ["https://example.com/a.ts", "urn:example:a"]) {
      writeFileSync(specPath, SPEC);
      expect(record(address)).toEqual({
        edgeId: "E-ONE",
        recorded: false,
        cause: "unhashable",
        reason: `"${address}" names no file on this machine`,
        artifact: "not-a-file",
        checkFails: false,
      });
      expect(specText()).toContain('id="E-ONE"');
      expect(existsSync(storePath)).toBe(false);
      // The check passes over such a link, and the result says so.
      expect(checked()).toBeUndefined();
    }
  });

  it.runIf(CAN_DENY_READ)("a file that is there and cannot be read", () => {
    chmodSync(join(dir, "src", "locked.ts"), 0o000);
    const baseline = record("src/locked.ts");
    expect(baseline).toMatchObject({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      artifact: "unreadable-file",
      checkFails: true,
    });
    expect(baseline.recorded === false && baseline.reason).toMatch(
      /^"src\/locked\.ts" names a file that cannot be read \(.*EACCES.*\)$/,
    );
    expect(specText()).toContain('id="E-ONE"');
    expect(checked()).toBe("unrecorded");
  });

  it("says the same of a file URL as of a path", () => {
    expect(record("file:src/later.ts")).toMatchObject({
      artifact: "missing-file",
      checkFails: true,
    });
    writeFileSync(specPath, SPEC);
    expect(record(`file://${join(dir, "src", "lib")}`)).toMatchObject({
      artifact: "directory",
      checkFails: true,
    });
  });
});

describe("a repoint says the same of the new address, and what stays (CRIT-LINK-UNRECORDED-REPOINT)", () => {
  beforeEach(() => {
    expect(record("src/a.ts")).toMatchObject({ recorded: true });
  });

  it("to a file that is not there: the check fails on it", () => {
    const before = readFileSync(storePath, "utf8");
    expect(repoint("src/later.ts")).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason:
        '"src/later.ts" names a file that is not there; the baseline recorded for this edge before stays',
      artifact: "missing-file",
      checkFails: true,
    });
    expect(readFileSync(storePath, "utf8")).toBe(before);
    expect(checked()).toBe("missing");
  });

  it("to a directory: the entry stays, and the check reports a directory, not a changed file", () => {
    const before = readFileSync(storePath, "utf8");
    expect(repoint("src/lib")).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason:
        '"src/lib" names a directory, and a directory has no content to record; the link has to name a file; the baseline recorded for this edge before stays',
      artifact: "directory",
      checkFails: true,
    });
    expect(readFileSync(storePath, "utf8")).toBe(before);
    // The entry is the record of the file the edge named before, and no
    // record of the directory: the check does not compare the two (ADR-0032).
    expect(checked()).toBe("unrecorded");
  });

  it("to an address that is no file: the check passes over it", () => {
    expect(repoint("https://example.com/a.ts")).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason:
        '"https://example.com/a.ts" names no file on this machine; the baseline recorded for this edge before stays',
      artifact: "not-a-file",
      checkFails: false,
    });
    expect(checked()).toBeUndefined();
  });
});

describe("a link whose baseline is recorded, and one that carries none, are answered as before (CRIT-LINK-RECORDED-AS-BEFORE)", () => {
  it("holds nothing of what an address names, and nothing of the check", () => {
    const recorded = record("src/a.ts");
    expect(Object.keys(recorded).sort()).toEqual([
      "edgeId",
      "hash",
      "recorded",
      "scope",
      "uri",
    ]);
    expect(checked()).toBeUndefined();

    const verified = made(
      recordLink(target(), { from: "REQ-2", to: "test/a.test.ts", type: "verifiedBy" }),
    );
    expect(verified.baseline).toEqual({
      edgeId: verified.edgeId,
      recorded: false,
      cause: "no-baseline",
      reason: "only an implements edge with an external locator carries a baseline",
    });
    // Also where its file is not there: such a link carries no baseline at all.
    const none = made(
      recordLink(target(), {
        from: "REQ-2",
        to: "test/none.test.ts",
        type: "verifiedBy",
        edgeId: "E-VER-NONE",
      }),
    );
    expect(Object.keys(none.baseline).sort()).toEqual([
      "cause",
      "edgeId",
      "reason",
      "recorded",
    ]);
  });
});

describe("a refresh names what the address of each refused edge names", () => {
  it("for a missing file, a directory and an address that is no file, and records nothing", () => {
    record("src/a.ts");
    const links: [string, string][] = [
      ["E-GONE", "src/gone.ts"],
      ["E-DIR", "src/lib"],
      ["E-WEB", "https://example.com/a.ts"],
    ];
    for (const [edgeId, from] of links) {
      made(recordLink(target(), { from, to: "REQ-2", type: "implements", edgeId }));
    }
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n");
    const before = readFileSync(storePath, "utf8");
    const result = refreshBaselines(target(), ["E-ONE", "E-GONE", "E-DIR", "E-WEB"]);
    expect(result).toMatchObject({
      ok: false,
      edges: [
        {
          edgeId: "E-GONE",
          cause: "unhashable",
          reason: '"src/gone.ts" names a file that is not there',
          artifact: "missing-file",
        },
        {
          edgeId: "E-DIR",
          cause: "unhashable",
          reason:
            '"src/lib" names a directory, and a directory has no content to record; the link has to name a file',
          artifact: "directory",
        },
        {
          edgeId: "E-WEB",
          cause: "unhashable",
          reason: '"https://example.com/a.ts" names no file on this machine',
          artifact: "not-a-file",
        },
      ],
    });
    expect(result.ok ? "" : result.error).toBe(
      '3 of the 4 edges cannot be refreshed, so none is: E-GONE ("src/gone.ts" names a file that is not there); E-DIR ("src/lib" names a directory, and a directory has no content to record; the link has to name a file); E-WEB ("https://example.com/a.ts" names no file on this machine)',
    );
    expect(readFileSync(storePath, "utf8")).toBe(before);
  });

  it("names no artifact for an edge that carries no baseline, or that is not there", () => {
    made(
      recordLink(target(), { from: "REQ-2", to: "test/a.test.ts", type: "verifiedBy" }),
    );
    const result = refreshBaselines(target(), ["E-VER-2", "E-NONE"]);
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? [] : result.edges).toEqual([
      {
        edgeId: "E-VER-2",
        cause: "no-baseline",
        reason: "only an implements edge with an external locator carries a baseline",
      },
      {
        edgeId: "E-NONE",
        cause: "no-such-edge",
        reason: "no trace edge with this id exists",
      },
    ]);
  });
});

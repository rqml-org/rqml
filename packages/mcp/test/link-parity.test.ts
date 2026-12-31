import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordLink, refreshBaselines, repointLink } from "@rqml/core/link";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callTool } from "../src/tools.js";

/**
 * The library operation, `rqml link` and the MCP link tool leave the same spec
 * file and the same baseline store (REQ-CORE-LINK-BASELINE,
 * CRIT-LINK-BASELINE-SAME). The command and the tool take the operation from
 * the library; this holds them to it from the outside, each in a copy of the
 * same project.
 */

const CLI = fileURLToPath(new URL("../../cli/dist/index.js", import.meta.url));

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

describe("rqml link and rqml_link put no link and baseline together themselves", () => {
  // The parts that the library operation is made of. A caller that names one
  // of them holds an order of steps of its own again.
  const PARTS =
    /\b(appendTraceEdge|updateTraceEdge|removeTraceEdge|computeBaseline|loadBaseline|saveBaseline|measureLink|readBaselineStore|writeBaselineStore)\b/;
  const source = (path: string) =>
    readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

  it("the command", () => {
    const text = source("../../cli/src/commands/link.ts");
    expect(text).toContain('await import("@rqml/core/link")');
    expect(text).not.toMatch(PARTS);
    expect(text).not.toMatch(/\b(writeFileSync|readFileSync)\b/);
  });

  it("the tool", () => {
    const text = source("../src/tools.ts");
    expect(text).toMatch(/await import\(\s*"@rqml\/core\/link"/);
    expect(text).not.toMatch(PARTS);
  });
});

const CALLERS = ["library", "command", "tool"] as const;
type Caller = (typeof CALLERS)[number];

describe("the link operation, rqml link, and rqml_link (CRIT-LINK-BASELINE-SAME)", () => {
  let root: string;
  const dirOf = (caller: Caller) => join(root, caller);
  const specOf = (caller: Caller) => join(dirOf(caller), "requirements.rqml");
  const storeOf = (caller: Caller) => join(dirOf(caller), ".rqml", "baseline.json");

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rqml-link-parity-"));
    mkdirSync(join(root, ".git"));
    for (const caller of CALLERS) {
      mkdirSync(join(dirOf(caller), "src"), { recursive: true });
      mkdirSync(join(dirOf(caller), "test"));
      writeFileSync(specOf(caller), SPEC);
      writeFileSync(join(dirOf(caller), "src", "a.ts"), "export const a = 1;\n");
      writeFileSync(join(dirOf(caller), "src", "b.ts"), "export const b = 1;\n");
      writeFileSync(join(dirOf(caller), "test", "a.test.ts"), "// a test\n");
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** Runs the command in its copy; gives its exit code and its JSON report. */
  const command = (...args: string[]) => {
    const run = spawnSync(
      process.execPath,
      [CLI, "link", ...args, "--json", "--base-dir", dirOf("command")],
      { encoding: "utf8" },
    );
    return {
      code: run.status,
      report: run.status === 0 ? (JSON.parse(run.stdout) as Record<string, unknown>) : {},
      stderr: run.stderr,
    };
  };
  const tool = (args: Record<string, unknown>) =>
    callTool("rqml_link", { path: specOf("tool"), ...args }) as Promise<
      Record<string, unknown>
    >;

  /** The two files of each copy; the store as "" where there is none. */
  const files = (caller: Caller) => ({
    spec: readFileSync(specOf(caller), "utf8"),
    store: existsSync(storeOf(caller)) ? readFileSync(storeOf(caller), "utf8") : "",
  });
  /** Holds the three copies to the same two files, and gives them. */
  const same = () => {
    const library = files("library");
    expect(files("command")).toEqual(library);
    expect(files("tool")).toEqual(library);
    return library;
  };
  const entries = (text: string): Record<string, string> =>
    text === "" ? {} : JSON.parse(text);

  it("leave the same files after a link, a repoint and a refresh", async () => {
    // A link to a file that exists: an edge and a baseline.
    const linked = recordLink(
      { specPath: specOf("library") },
      { from: "src/a.ts", to: "REQ-1", type: "implements" },
    );
    const viaCommand = command("src/a.ts", "REQ-1");
    const viaTool = await tool({ from: "src/a.ts", to: "REQ-1", type: "implements" });
    expect(linked.ok && linked.baseline.recorded).toBe(true);
    expect(viaCommand.report).toMatchObject({
      edgeId: "E-IMPL-1",
      baselineRecorded: true,
    });
    expect(viaTool).toMatchObject({
      ok: true,
      edgeId: "E-IMPL-1",
      baselineRecorded: true,
    });
    const first = same();
    expect(first.spec).toContain('<edge id="E-IMPL-1" type="implements" from="src/a.ts"');
    expect(Object.keys(entries(first.store))).toEqual(["E-IMPL-1"]);

    // A link with every field, which carries no baseline.
    const full = recordLink(
      { specPath: specOf("library") },
      {
        from: "REQ-1",
        to: "test/a.test.ts",
        type: "verifiedBy",
        edgeId: "E-VER-ONE",
        kind: "test",
        title: 'The "one" test',
        notes: "Run by hand & by the suite.",
        confidence: 0.75,
        tags: ["a", "b"],
        status: "approved",
        createdBy: "someone",
      },
    );
    const fullCommand = command(
      "REQ-1",
      "test/a.test.ts",
      "--type",
      "verifiedBy",
      "--id",
      "E-VER-ONE",
      "--kind",
      "test",
      "--title",
      'The "one" test',
      "--notes",
      "Run by hand & by the suite.",
      "--confidence",
      "0.75",
      "--tags",
      "a,b",
      "--status",
      "approved",
      "--by",
      "someone",
    );
    const fullTool = await tool({
      from: "REQ-1",
      to: "test/a.test.ts",
      type: "verifiedBy",
      edgeId: "E-VER-ONE",
      kind: "test",
      title: 'The "one" test',
      notes: "Run by hand & by the suite.",
      confidence: 0.75,
      tags: ["a", "b"],
      status: "approved",
      createdBy: "someone",
    });
    expect(full.ok && full.baseline.recorded).toBe(false);
    expect(fullCommand.report).toMatchObject({ baselineRecorded: false });
    expect(fullTool).toMatchObject({ ok: true, baselineRecorded: false });
    const second = same();
    expect(second.spec).toContain('<edge id="E-VER-ONE" type="verifiedBy"');
    expect(second.store).toBe(first.store);

    // A link to a file that is not there: an edge and no baseline.
    const missing = recordLink(
      { specPath: specOf("library") },
      { from: "src/none.ts", to: "REQ-2", type: "implements" },
    );
    const missingCommand = command("src/none.ts", "REQ-2");
    const missingTool = await tool({ from: "src/none.ts", to: "REQ-2" });
    expect(missing.ok && missing.baseline.recorded).toBe(false);
    expect(missingCommand.report).toMatchObject({ baselineRecorded: false });
    expect(missingTool).toMatchObject({ ok: true, baselineRecorded: false });
    const third = same();
    expect(third.spec).toContain('from="src/none.ts"');
    expect(third.store).toBe(first.store);

    // A repoint: the address of the edge and the entry of that edge.
    const repointed = repointLink(
      { specPath: specOf("library") },
      { artifactId: "REQ-1", uri: "src/b.ts", type: "implements" },
    );
    const repointedCommand = command("REQ-1", "src/b.ts", "--update");
    const repointedTool = await tool({
      mode: "update",
      artifactId: "REQ-1",
      uri: "src/b.ts",
      type: "implements",
    });
    expect(repointed.ok && repointed.previousUri).toBe("src/a.ts");
    expect(repointedCommand.report).toMatchObject({
      previousUri: "src/a.ts",
      baselineRecorded: true,
    });
    expect(repointedTool).toMatchObject({
      ok: true,
      previousUri: "src/a.ts",
      baselineRecorded: true,
    });
    const fourth = same();
    expect(fourth.spec).toContain(
      '<edge id="E-IMPL-1" type="implements" from="src/b.ts"',
    );
    expect(entries(fourth.store)["E-IMPL-1"]).not.toBe(entries(first.store)["E-IMPL-1"]);

    // A refresh: the entry of the edge for its file as it is now.
    for (const caller of CALLERS) {
      writeFileSync(join(dirOf(caller), "src", "b.ts"), "export const b = 2;\n");
    }
    const refreshed = refreshBaselines({ specPath: specOf("library") }, "E-IMPL-1");
    const refreshedCommand = command("--refresh", "E-IMPL-1");
    const refreshedTool = await tool({ mode: "refresh", edgeId: "E-IMPL-1" });
    const hash =
      refreshed.ok && refreshed.baselines[0]?.recorded && refreshed.baselines[0].hash;
    expect(refreshedCommand.report).toMatchObject({
      edgeId: "E-IMPL-1",
      hash,
      scope: "file",
    });
    expect(refreshedTool).toMatchObject({
      ok: true,
      edgeId: "E-IMPL-1",
      hash,
      scope: "file",
    });
    const fifth = same();
    expect(fifth.spec).toBe(fourth.spec);
    expect(entries(fifth.store)).toEqual({ "E-IMPL-1": hash });
    expect(entries(fifth.store)["E-IMPL-1"]).not.toBe(entries(fourth.store)["E-IMPL-1"]);
  });

  it("write nothing, all three, where the baseline store cannot be read", async () => {
    const unreadable = '<<<<<<< ours\n{ "E-A": "abc" }\n=======\n{}\n>>>>>>> theirs\n';
    for (const caller of CALLERS) {
      mkdirSync(join(dirOf(caller), ".rqml"));
      writeFileSync(storeOf(caller), unreadable);
    }
    const linked = recordLink(
      { specPath: specOf("library") },
      { from: "src/a.ts", to: "REQ-1", type: "implements" },
    );
    const viaCommand = command("src/a.ts", "REQ-1");
    const viaTool = await tool({ from: "src/a.ts", to: "REQ-1" });
    expect(linked.ok).toBe(false);
    expect(viaCommand.code).toBe(1);
    expect(viaCommand.stderr).toMatch(/the baseline store .* cannot be read as JSON/);
    expect(viaTool.ok).toBe(false);
    expect(viaTool.error).toBe(
      linked.ok ? "" : linked.error.replaceAll("library", "tool"),
    );
    expect(same()).toEqual({ spec: SPEC, store: unreadable });
  });

  it("write nothing, all three, where the result does not validate", async () => {
    const invalid = SPEC.replace('<req id="REQ-2" type="FR"', '<req id="REQ-2"');
    for (const caller of CALLERS) writeFileSync(specOf(caller), invalid);
    const linked = recordLink(
      { specPath: specOf("library") },
      { from: "src/a.ts", to: "REQ-1", type: "implements" },
    );
    const viaCommand = command("src/a.ts", "REQ-1");
    const viaTool = await tool({ from: "src/a.ts", to: "REQ-1" });
    expect(linked.ok).toBe(false);
    expect(viaCommand.code).toBe(1);
    expect(viaCommand.stderr).toContain(
      "link would invalidate the document; nothing written",
    );
    expect(viaTool).toMatchObject({
      ok: false,
      error: "link would invalidate the document; nothing written",
    });
    expect(viaTool.diagnostics).toEqual(linked.ok ? [] : linked.diagnostics);
    expect(same()).toEqual({ spec: invalid, store: "" });
  });
});

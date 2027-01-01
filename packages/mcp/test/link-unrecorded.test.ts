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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callTool } from "../src/tools.js";

/**
 * The MCP link tool where it records no baseline (REQ-LOOP-LINK-UNRECORDED;
 * ADR-0031, point 7), held beside `rqml link --json` in a copy of the same
 * project: the reason and the judgement of the check are the library's, so
 * the two give the same.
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

const CALLERS = ["tool", "command"] as const;
type Caller = (typeof CALLERS)[number];

let root: string;
const dirOf = (caller: Caller) => join(root, caller);
const specOf = (caller: Caller) => join(dirOf(caller), "requirements.rqml");
const storeOf = (caller: Caller) => join(dirOf(caller), ".rqml", "baseline.json");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "rqml-mcp-unrecorded-"));
  for (const caller of CALLERS) {
    mkdirSync(join(dirOf(caller), ".git"), { recursive: true });
    mkdirSync(join(dirOf(caller), "src", "lib"), { recursive: true });
    mkdirSync(join(dirOf(caller), "test"));
    writeFileSync(specOf(caller), SPEC);
    writeFileSync(join(dirOf(caller), "src", "a.ts"), "export const a = 1;\n");
    writeFileSync(join(dirOf(caller), "test", "a.test.ts"), "// a test\n");
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

type Answer = Record<string, unknown>;

const tool = async (args: Record<string, unknown>): Promise<Answer> =>
  (await callTool("rqml_link", { path: specOf("tool"), ...args })) as Answer;

function command(...args: string[]): Answer {
  const run = spawnSync(
    process.execPath,
    [CLI, "link", ...args, "--json", "--base-dir", dirOf("command")],
    { encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout) as Answer;
}

/** What the tool's check reports for the links of the tool's project. */
async function checked(): Promise<{ verdict: string; drift: string[] }> {
  const result = (await callTool("rqml_check", { path: specOf("tool") })) as {
    verdict: string;
    drift: { edgeId: string; status: string }[];
  };
  return {
    verdict: result.verdict,
    drift: result.drift.map((d) => `${d.edgeId}: ${d.status}`),
  };
}

/** The two fields, as each of the two callers gives them. */
const said = (answer: Answer) => ({
  baselineRecorded: answer.baselineRecorded,
  baselineReason: answer.baselineReason,
  checkFails: answer.checkFails,
});

describe("rqml_link says when it records no baseline (REQ-LOOP-LINK-UNRECORDED)", () => {
  it("for a file that is not there (CRIT-LINK-UNRECORDED-FILE)", async () => {
    const answer = await tool({ from: "src/later.ts", to: "REQ-1" });
    expect(answer).toEqual({
      ok: true,
      mode: "append",
      edgeId: "E-IMPL-1",
      type: "implements",
      from: "src/later.ts",
      to: "REQ-1",
      status: "draft",
      baselineRecorded: false,
      baselineReason: '"src/later.ts" names a file that is not there',
      checkFails: true,
    });
    expect(readFileSync(specOf("tool"), "utf8")).toContain('id="E-IMPL-1"');
    expect(existsSync(storeOf("tool"))).toBe(false);
    expect(said(command("src/later.ts", "REQ-1"))).toEqual(said(answer));
    expect(await checked()).toEqual({ verdict: "fail", drift: ["E-IMPL-1: missing"] });
  });

  it("for a directory (CRIT-LINK-UNRECORDED-DIRECTORY)", async () => {
    const answer = await tool({ from: "src/lib", to: "REQ-1" });
    expect(answer).toMatchObject({
      ok: true,
      edgeId: "E-IMPL-1",
      baselineRecorded: false,
      baselineReason:
        '"src/lib" names a directory, and a directory has no content to record; the link has to name a file',
      checkFails: true,
    });
    expect(readFileSync(specOf("tool"), "utf8")).toContain('id="E-IMPL-1"');
    expect(said(command("src/lib", "REQ-1"))).toEqual(said(answer));
    // The tool's own check names the link, as a link without a recorded baseline.
    expect(await checked()).toEqual({
      verdict: "fail",
      drift: ["E-IMPL-1: unrecorded"],
    });
  });

  it("for an address that names no file on the machine (CRIT-LINK-UNRECORDED-ADDRESS)", async () => {
    const answer = await tool({ from: "https://example.com/a.ts", to: "REQ-1" });
    expect(answer).toMatchObject({
      ok: true,
      edgeId: "E-IMPL-1",
      baselineRecorded: false,
      baselineReason: '"https://example.com/a.ts" names no file on this machine',
      checkFails: false,
    });
    expect(readFileSync(specOf("tool"), "utf8")).toContain('id="E-IMPL-1"');
    expect(said(command("https://example.com/a.ts", "REQ-1"))).toEqual(said(answer));
    expect(await checked()).toEqual({ verdict: "pass", drift: [] });
  });

  it("for the new address of a repoint (CRIT-LINK-UNRECORDED-REPOINT)", async () => {
    expect(await tool({ from: "src/a.ts", to: "REQ-1" })).toMatchObject({
      baselineRecorded: true,
    });
    command("src/a.ts", "REQ-1");
    const before = readFileSync(storeOf("tool"), "utf8");
    const answer = await tool({
      mode: "update",
      artifactId: "REQ-1",
      uri: "src/later.ts",
    });
    expect(answer).toEqual({
      ok: true,
      mode: "update",
      edgeId: "E-IMPL-1",
      type: "implements",
      artifactId: "REQ-1",
      uri: "src/later.ts",
      baselineRecorded: false,
      baselineReason:
        '"src/later.ts" names a file that is not there; the baseline recorded for this edge before stays',
      checkFails: true,
      previousUri: "src/a.ts",
    });
    expect(readFileSync(storeOf("tool"), "utf8")).toBe(before);
    expect(said(command("REQ-1", "src/later.ts", "--update"))).toEqual(said(answer));
  });

  it("and answers a recorded link, and one that carries no baseline, as before (CRIT-LINK-RECORDED-AS-BEFORE)", async () => {
    const recorded = await tool({ from: "src/a.ts", to: "REQ-1" });
    expect(recorded).toEqual({
      ok: true,
      mode: "append",
      edgeId: "E-IMPL-1",
      type: "implements",
      from: "src/a.ts",
      to: "REQ-1",
      status: "draft",
      baselineRecorded: true,
    });
    // A verifiedBy link carries no baseline, and so no reason for having none:
    // also where its file is not there.
    const tests: [string, string][] = [
      ["E-VER-THERE", "test/a.test.ts"],
      ["E-VER-NONE", "test/none.test.ts"],
    ];
    for (const [edgeId, to] of tests) {
      const verified = await tool({ from: "REQ-2", to, type: "verifiedBy", edgeId });
      expect(verified).toEqual({
        ok: true,
        mode: "append",
        edgeId,
        type: "verifiedBy",
        from: "REQ-2",
        to,
        status: "draft",
        baselineRecorded: false,
      });
    }
    const repointed = await tool({
      mode: "update",
      artifactId: "REQ-1",
      uri: "src/a.ts",
    });
    expect(Object.keys(repointed).sort()).toEqual(
      [
        "ok",
        "mode",
        "edgeId",
        "type",
        "artifactId",
        "uri",
        "baselineRecorded",
        "previousUri",
      ].sort(),
    );
    expect(await checked()).toEqual({ verdict: "pass", drift: [] });
  });
});

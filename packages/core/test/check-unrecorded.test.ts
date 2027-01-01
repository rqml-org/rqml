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
import { detectDrift } from "../src/check/drift.js";
import { type CheckVerdict, check } from "../src/check/verdict.js";
import { parse } from "../src/index.js";
import { recordLink, refreshBaselines } from "../src/link/index.js";
import {
  CAN_DENY_READ,
  LEVELS,
  STORE_PROJECTS,
  STORE_RULE,
  type StoreProject,
  specText,
  storePath,
} from "./fixtures/check-projects.js";

/**
 * A link to code without a recorded baseline (REQ-CORE-CHECK-UNRECORDED,
 * ADR-0031). The check compared a linked file with the content recorded for
 * it, and looked for the file only where nothing was recorded. So a changed
 * file passed once its entry, or the whole store, was deleted.
 *
 * Which links are reported in which project, at which level, and that the
 * command and the MCP tool report the same, is held by the sample projects
 * (`STORE_PROJECTS`) in the tests of the three. Here is what the finding says.
 */

const RULE = "unrecorded-implementation";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-check-unrecorded-"));
  mkdirSync(join(dir, ".git"));
});
afterEach(() => {
  const a = join(dir, "src", "a.ts");
  if (existsSync(a)) chmodSync(a, 0o644);
  rmSync(dir, { recursive: true, force: true });
});

const sample = (name: string): StoreProject => {
  const found = STORE_PROJECTS.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no store project "${name}"`);
  return found;
};
const at = (strictness: (typeof LEVELS)[number]): CheckVerdict =>
  check({ xml: specText(dir), baseDir: dir, strictness });
const drifted = (result: CheckVerdict) =>
  result.drift.map((d) => `${d.edgeId}: ${d.status}`);
const driftFindings = (result: CheckVerdict) =>
  result.diagnostics.filter((d) => d.source === "drift");
const specPath = () => join(dir, "requirements.rqml");

describe("a link to code without a recorded baseline (REQ-CORE-CHECK-UNRECORDED)", () => {
  it("fails at every level on a link whose entry was taken out, and on no other (CRIT-UNRECORDED-ENTRY)", () => {
    sample("entry of the first edge taken out, no file changed").write(dir);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(result.failed, strictness).toEqual({
        validation: false,
        drift: true,
        coverage: false,
      });
      expect(result.drift, strictness).toEqual([
        {
          edgeId: "E-IMPL",
          requirementId: "REQ-A",
          uri: "src/a.ts",
          status: "unrecorded",
        },
      ]);
      expect(result.contextChanged, strictness).toEqual([]);
      // One finding, for the first link. Nothing is said of the second.
      const [finding, ...more] = driftFindings(result);
      expect(more, strictness).toEqual([]);
      expect(finding, strictness).toMatchObject({
        source: "drift",
        severity: "error",
        rule: RULE,
      });
      expect(result.diagnostics.some((d) => d.message.includes("E-IMPL-B"))).toBe(false);
    }
  });

  it("names the edge, its address, and the command that records the baseline", () => {
    sample("entry of the first edge taken out, no file changed").write(dir);
    const [finding] = driftFindings(at("standard"));
    expect(finding?.message).toBe(
      'implements edge "E-IMPL" points at "src/a.ts", for which no baseline is recorded, so a change to it cannot be seen. Run `rqml link --refresh E-IMPL` to record the baseline.',
    );
  });

  it("reports every link where the store was deleted, and says nothing of the store (CRIT-UNRECORDED-STORE)", () => {
    sample("no store, no file changed").write(dir);
    expect(existsSync(storePath(dir))).toBe(false);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(drifted(result), strictness).toEqual([
        "E-IMPL: unrecorded",
        "E-IMPL-B: unrecorded",
      ]);
      // One finding for each link, and none on the store.
      expect(driftFindings(result).map((d) => d.rule)).toEqual([RULE, RULE]);
      expect(result.diagnostics.filter((d) => d.rule === STORE_RULE)).toEqual([]);
      expect(result.diagnostics.some((d) => /baseline store/.test(d.message))).toBe(
        false,
      );
    }
  });

  it("gives the same for a store without entries as for no store", () => {
    sample("no store, no file changed").write(dir);
    const none = at("standard");
    mkdirSync(join(dir, ".rqml"), { recursive: true });
    writeFileSync(storePath(dir), "{}\n");
    expect(at("standard")).toEqual(none);
  });

  it("reports a link recorded before its file, once the file is there (CRIT-UNRECORDED-NEVER)", () => {
    sample(
      "no store, a link to an https address and a verifiedBy link to a test that exists",
    ).write(dir);
    expect(at("standard").verdict).toBe("pass");
    const link = recordLink(
      { specPath: specPath() },
      { from: "src/later.ts", to: "REQ-A", type: "implements", edgeId: "E-LATER" },
    );
    expect(link).toMatchObject({
      ok: true,
      baseline: { recorded: false, artifact: "missing-file", checkFails: true },
    });
    expect(existsSync(storePath(dir))).toBe(false);
    // Until the file is there, the link is missing.
    expect(drifted(at("standard"))).toEqual(["E-LATER: missing"]);

    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "later.ts"), "export const later = 1;\n");
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(drifted(result), strictness).toEqual(["E-LATER: unrecorded"]);
    }
    // And it stays so, whatever is written into the file.
    writeFileSync(join(dir, "src", "later.ts"), "export const later = 2;\n");
    expect(drifted(at("relaxed"))).toEqual(["E-LATER: unrecorded"]);
  });

  it("is settled by a refresh of the edges, which leaves every other entry as it was (CRIT-UNRECORDED-SETTLED)", () => {
    // Three links: the first two without an entry, the third with one.
    sample("no store, no file changed").write(dir);
    writeFileSync(join(dir, "src", "c.ts"), "export const c = 1;\n");
    const third = recordLink(
      { specPath: specPath() },
      { from: "src/c.ts", to: "REQ-A", type: "implements", edgeId: "E-THIRD" },
    );
    expect(third).toMatchObject({ ok: true, baseline: { recorded: true } });
    const before = readFileSync(storePath(dir), "utf8");
    const entry = (text: string) => text.split("\n").find((l) => l.includes("E-THIRD"));
    expect(Object.keys(JSON.parse(before))).toEqual(["E-THIRD"]);
    expect(drifted(at("standard"))).toEqual([
      "E-IMPL: unrecorded",
      "E-IMPL-B: unrecorded",
    ]);
    const spec = specText(dir);

    const refresh = refreshBaselines({ specPath: specPath() }, ["E-IMPL", "E-IMPL-B"]);
    expect(refresh).toMatchObject({
      ok: true,
      baselines: [
        { edgeId: "E-IMPL", recorded: true, uri: "src/a.ts" },
        { edgeId: "E-IMPL-B", recorded: true, uri: "src/b.ts" },
      ],
    });
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("pass");
      expect(result.drift, strictness).toEqual([]);
      expect(driftFindings(result), strictness).toEqual([]);
    }
    const after = readFileSync(storePath(dir), "utf8");
    expect(Object.keys(JSON.parse(after))).toEqual(["E-IMPL", "E-IMPL-B", "E-THIRD"]);
    // The entry of the third edge, byte for byte, and the spec file.
    expect(entry(after)).toBeDefined();
    expect(entry(after)?.replace(/,$/, "")).toBe(entry(before)?.replace(/,$/, ""));
    expect(specText(dir)).toBe(spec);
  });

  it("says of a directory that it has no content to record, and that the link has to name a file (CRIT-UNRECORDED-DIRECTORY)", () => {
    sample("a link to a directory that exists").write(dir);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(result.drift, strictness).toEqual([
        { edgeId: "E-IMPL", requirementId: "REQ-A", uri: "src", status: "unrecorded" },
      ]);
      const findings = driftFindings(result);
      expect(findings.map((d) => d.rule)).toEqual([RULE]);
      expect(findings[0]?.severity).toBe("error");
      expect(findings[0]?.message).toBe(
        'implements edge "E-IMPL" points at "src", which is a directory. A directory has no content to record as a baseline, so a change in it cannot be seen. The link has to name a file.',
      );
      // A refresh cannot settle it, so the finding does not send its reader there.
      expect(findings[0]?.message).not.toContain("--refresh");
    }
    // The refresh says the same, and records nothing.
    const store = readFileSync(storePath(dir), "utf8");
    const refresh = refreshBaselines({ specPath: specPath() }, "E-IMPL");
    expect(refresh).toMatchObject({
      ok: false,
      edges: [{ edgeId: "E-IMPL", cause: "unhashable", artifact: "directory" }],
    });
    expect(readFileSync(storePath(dir), "utf8")).toBe(store);
  });

  it("says the same of a directory under an edge that holds an entry, and does not call it a changed file", () => {
    // What a repoint from a file to a directory leaves behind: the entry of
    // the file stays under the edge. Compared with it, the directory was
    // reported as a file that "has changed since approval", and the command
    // that settles a changed file is refused for a directory (ADR-0032).
    sample("a link to a directory that exists, with an entry under its edge").write(dir);
    const entries = JSON.parse(readFileSync(storePath(dir), "utf8")) as Record<
      string,
      unknown
    >;
    expect(Object.keys(entries)).toEqual(["E-IMPL", "E-IMPL-B"]);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(result.drift, strictness).toEqual([
        { edgeId: "E-IMPL", requirementId: "REQ-A", uri: "src", status: "unrecorded" },
      ]);
      const findings = driftFindings(result);
      expect(findings.map((d) => d.rule)).toEqual([RULE]);
      expect(findings[0]?.message).toBe(
        'implements edge "E-IMPL" points at "src", which is a directory. A directory has no content to record as a baseline, so a change in it cannot be seen. The link has to name a file.',
      );
    }
    // Without a baseline the question is whether the artifact exists, and it does.
    const parsed = parse(specText(dir));
    if (!parsed.ok) throw new Error("the sample spec does not parse");
    expect(detectDrift(parsed.document, { baseDir: dir }).drifted).toEqual([]);
  });

  it("reports a link without an entry as missing where its file does not exist (CRIT-UNRECORDED-MISSING)", () => {
    sample("a link without an entry, its file deleted").write(dir);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("fail");
      expect(drifted(result), strictness).toEqual(["E-IMPL: missing"]);
      expect(driftFindings(result).map((d) => d.rule)).toEqual([
        "missing-implementation",
      ]);
    }
    // The same with no store at all: missing comes before the look for an entry.
    rmSync(storePath(dir));
    expect(drifted(at("standard"))).toEqual(["E-IMPL: missing", "E-IMPL-B: unrecorded"]);
  });

  it("passes over an address that is no file on the machine, and a verifiedBy link (CRIT-UNRECORDED-OTHER)", () => {
    sample(
      "no store, a link to an https address and a verifiedBy link to a test that exists",
    ).write(dir);
    expect(existsSync(storePath(dir))).toBe(false);
    expect(existsSync(join(dir, "test", "a.test.ts"))).toBe(true);
    for (const strictness of LEVELS) {
      const result = at(strictness);
      expect(result.verdict, strictness).toBe("pass");
      expect(result.drift, strictness).toEqual([]);
      expect(result.diagnostics, strictness).toEqual([]);
    }
    // The same with a store that holds no entry for either.
    mkdirSync(join(dir, ".rqml"));
    writeFileSync(storePath(dir), "{}\n");
    expect(at("certified")).toMatchObject({
      verdict: "pass",
      drift: [],
      diagnostics: [],
    });
  });

  it("reports no link as unrecorded where the store cannot be read (ADR-0031, point 4)", () => {
    sample("store with merge conflict markers, no file changed").write(dir);
    const result = at("standard");
    expect(result.verdict).toBe("fail");
    expect(result.drift).toEqual([]);
    expect(driftFindings(result).map((d) => d.rule)).toEqual([STORE_RULE]);
  });

  it.runIf(CAN_DENY_READ)(
    "reports a file that is there and cannot be read, and has no entry",
    () => {
      sample("entry of the first edge taken out, no file changed").write(dir);
      chmodSync(join(dir, "src", "a.ts"), 0o000);
      expect(drifted(at("standard"))).toEqual(["E-IMPL: unrecorded"]);
    },
  );
});

describe("detectDrift and a status of its caller's resolver", () => {
  const document = () => {
    const parsed = parse(specText(dir));
    if (!parsed.ok) throw new Error("the sample spec does not parse");
    return parsed.document;
  };

  it("puts a link that a resolver calls unrecorded among the drifted, with the words for a file", () => {
    sample("a link to a directory that exists").write(dir);
    const report = detectDrift(document(), {
      baseDir: dir,
      resolve: (link) => (link.edgeId === "E-IMPL" ? "unrecorded" : "present"),
    });
    expect(report.drifted).toEqual([
      { edgeId: "E-IMPL", requirementId: "REQ-A", uri: "src", status: "unrecorded" },
    ]);
    expect(report.contextChanged).toEqual([]);
    // What the address names on this machine is the filesystem resolver's to say.
    expect(report.diagnostics).toEqual([
      {
        source: "drift",
        severity: "error",
        rule: RULE,
        message:
          'implements edge "E-IMPL" points at "src", for which no baseline is recorded, so a change to it cannot be seen. Run `rqml link --refresh E-IMPL` to record the baseline.',
      },
    ]);
  });

  it("keeps a change around an unchanged fragment apart from the drifted, as before", () => {
    sample("no store, no file changed").write(dir);
    const report = detectDrift(document(), {
      baseDir: dir,
      resolve: (link) => (link.edgeId === "E-IMPL" ? "context-changed" : "unrecorded"),
    });
    expect(report.contextChanged.map((d) => d.edgeId)).toEqual(["E-IMPL"]);
    expect(report.drifted.map((d) => `${d.edgeId}: ${d.status}`)).toEqual([
      "E-IMPL-B: unrecorded",
    ]);
  });
});

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check } from "../src/check/verdict.js";
import {
  CHECK_PROJECTS,
  type CheckProject,
  LEVELS,
  specText,
} from "./fixtures/check-projects.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-check-"));
  mkdirSync(join(dir, ".git"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sample = (name: string): CheckProject => {
  const found = CHECK_PROJECTS.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no sample project "${name}"`);
  return found;
};

describe("what fails at each level (REQ-CORE-CHECK-LEVELS)", () => {
  for (const project of CHECK_PROJECTS) {
    const levels = project.failsAt.length > 0 ? project.failsAt.join(", ") : "no level";
    it(`${project.name}: fails at ${levels}`, () => {
      project.write(dir);
      const xml = specText(dir);
      const results = LEVELS.map((strictness) =>
        check({ xml, baseDir: dir, strictness }),
      );
      expect(
        results.filter((r) => r.verdict === "fail").map((r) => r.strictness),
      ).toEqual(project.failsAt);
      for (const result of results) {
        const { validation, drift, coverage } = result.failed;
        expect(validation || drift || coverage).toBe(result.verdict === "fail");
        // What was found does not depend on the level, only what fails on it.
        expect(result.drift).toEqual(results[0]?.drift);
        expect(result.contextChanged).toEqual(results[0]?.contextChanged);
        expect(result.coverage).toEqual(results[0]?.coverage);
      }
    });
  }

  it("returns a coverage gap at every level (CRIT-CHECK-LEVELS-COVERAGE)", () => {
    sample("approved requirement without implementation").write(dir);
    for (const strictness of LEVELS) {
      const { coverage } = check({ xml: specText(dir), baseDir: dir, strictness });
      expect(coverage?.unimplementedApprovedRequirements).toEqual(["REQ-A"]);
    }
  });

  it("returns a change around a fragment at every level (CRIT-CHECK-LEVELS-CONTEXT)", () => {
    sample("linked file changed around an unchanged fragment").write(dir);
    for (const strictness of LEVELS) {
      const result = check({ xml: specText(dir), baseDir: dir, strictness });
      expect(result.contextChanged.map((f) => f.uri)).toEqual(["package.json#bin"]);
      expect(result.drift).toEqual([]);
    }
  });
});

describe("the check function (REQ-CORE-CHECK-VERDICT)", () => {
  it("gives the same result for a directory and its spec's text (CRIT-CHECK-VERDICT-DIRECTORY)", () => {
    for (const { write } of CHECK_PROJECTS) {
      const project = mkdtempSync(join(dir, "p-"));
      write(project);
      mkdirSync(join(project, "sub"));
      const xml = specText(project);
      for (const strictness of LEVELS) {
        const expected = {
          ...check({ xml, baseDir: project, strictness }),
          specPath: join(project, "requirements.rqml"),
        };
        expect(check({ dir: project, strictness })).toEqual(expected);
        expect(check({ dir: join(project, "sub"), strictness })).toEqual(expected);
      }
    }
  });

  it("has no verdict without a single governing spec (CRIT-CHECK-VERDICT-NONE)", () => {
    expect(check({ dir, strictness: "relaxed" })).toEqual({
      verdict: "none",
      reason: "no-spec",
      dir,
      candidates: [],
    });
    writeFileSync(join(dir, "a.rqml"), "<rqml/>");
    writeFileSync(join(dir, "b.rqml"), "<rqml/>");
    expect(check({ dir, strictness: "relaxed" })).toEqual({
      verdict: "none",
      reason: "ambiguous-spec",
      dir,
      candidates: ["a.rqml", "b.rqml"],
    });
  });

  it("refuses an unknown level (CRIT-CHECK-VERDICT-LEVEL)", () => {
    sample("complete").write(dir);
    const xml = specText(dir);
    for (const level of ["lenient", "STRICT", "", undefined]) {
      const strictness = level as "strict";
      expect(() => check({ dir, strictness })).toThrow(/unknown strictness/);
      expect(() => check({ xml, baseDir: dir, strictness })).toThrow(
        /unknown strictness/,
      );
    }
  });

  it("refuses a directory that does not exist, even inside a project", () => {
    sample("complete").write(dir);
    expect(() => check({ dir: join(dir, "typo"), strictness: "strict" })).toThrow(
      /not a directory/,
    );
  });

  it("does not read the declared level: the level it is given is the level it uses", () => {
    sample("requirement without verification").write(dir);
    writeFileSync(join(dir, "AGENTS.md"), "## Strictness: `certified`\n");
    expect(check({ dir, strictness: "standard" })).toMatchObject({
      verdict: "pass",
      strictness: "standard",
    });
  });
});

describe("the default entry", () => {
  it("does not load the validator (ADR-0013)", () => {
    const entry = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
    expect(entry).not.toMatch(/from "\.\/(check\/verdict|validate)/);
  });
});

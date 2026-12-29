import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  STRICTNESS_LEVELS,
  declaredStrictness,
  isStrictnessLevel,
  resolveStrictness,
  strictnessInText,
} from "../src/index.js";

describe("strictnessInText", () => {
  it("reads each of the four levels, with or without backticks", () => {
    for (const level of STRICTNESS_LEVELS) {
      expect(strictnessInText(`# Agents\n\n## Strictness: \`${level}\`\n`)).toBe(level);
      expect(strictnessInText(`# Strictness: ${level}`)).toBe(level);
      expect(strictnessInText(`### Strictness: \`${level}\`\r\nmore\r\n`)).toBe(level);
    }
  });

  it("does not take other text for a declaration", () => {
    for (const text of [
      "",
      "## Strictness Reference",
      "Strictness: `strict`",
      "The heading `## Strictness: strict` sets the level.",
      "## Strictness: `strickt`",
      "## Strictness: `strict` or `certified`",
    ]) {
      expect(strictnessInText(text)).toBeUndefined();
    }
  });
});

describe("declaredStrictness (REQ-CORE-DECLARED-STRICTNESS)", () => {
  let outer: string;
  let repo: string;
  let sub: string;
  const declare = (dir: string, level: string) =>
    writeFileSync(join(dir, "AGENTS.md"), `# Agents\n\n## Strictness: \`${level}\`\n`);

  beforeEach(() => {
    outer = mkdtempSync(join(tmpdir(), "rqml-strictness-"));
    repo = join(outer, "repo");
    sub = join(repo, "packages", "api");
    mkdirSync(join(sub, "src"), { recursive: true });
    mkdirSync(join(repo, ".git"));
  });
  afterEach(() => rmSync(outer, { recursive: true, force: true }));

  it("uses the nearest declaration (CRIT-DECLARED-NEAREST)", () => {
    declare(repo, "standard");
    declare(sub, "strict");
    const expected = { level: "strict", path: join(sub, "AGENTS.md") };
    expect(declaredStrictness(sub)).toEqual(expected);
    expect(declaredStrictness(join(sub, "src"))).toEqual(expected);
    expect(declaredStrictness(repo)?.level).toBe("standard");
  });

  it("passes over an AGENTS.md that declares no level (CRIT-DECLARED-PASSED-OVER)", () => {
    declare(repo, "strict");
    const expected = { level: "strict", path: join(repo, "AGENTS.md") };
    writeFileSync(join(sub, "AGENTS.md"), "# Agents\n\nBe careful.\n");
    expect(declaredStrictness(sub)).toEqual(expected);
    declare(sub, "strickt");
    expect(declaredStrictness(sub)).toEqual(expected);
  });

  it("stops at the repository boundary (CRIT-DECLARED-BOUNDARY)", () => {
    declare(outer, "strict");
    expect(declaredStrictness(repo)).toBeUndefined();
    expect(declaredStrictness(sub)).toBeUndefined();
  });

  it("passes over an AGENTS.md that cannot be read", () => {
    declare(repo, "certified");
    mkdirSync(join(sub, "AGENTS.md"));
    expect(declaredStrictness(sub)?.level).toBe("certified");
  });

  it("resolves a given level first, then the declared one, then standard", () => {
    expect(resolveStrictness(sub)).toEqual({ level: "standard" });
    declare(repo, "certified");
    expect(resolveStrictness(sub)).toEqual({
      level: "certified",
      declaredIn: join(repo, "AGENTS.md"),
    });
    expect(resolveStrictness(sub, "relaxed")).toEqual({ level: "relaxed" });
  });
});

describe("isStrictnessLevel", () => {
  it("accepts the four levels and nothing else", () => {
    expect(STRICTNESS_LEVELS.every(isStrictnessLevel)).toBe(true);
    for (const value of ["lenient", "Strict", "", undefined, null, 1]) {
      expect(isStrictnessLevel(value)).toBe(false);
    }
  });
});

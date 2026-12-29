import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STRICTNESS_LEVELS, declaredStrictness } from "@rqml/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECK_PROJECTS } from "../../core/test/fixtures/check-projects.js";
import { runCheck } from "../src/commands/check.js";
import { runInit } from "../src/commands/init.js";
import { EXIT, UsageError } from "../src/runtime.js";

/** Passes at relaxed and standard, fails at strict and certified. */
const GAP = CHECK_PROJECTS.find((p) => p.name === "requirement without verification");

describe("the level of a plain rqml check (REQ-CHECK-DECLARED-LEVEL)", () => {
  let dir: string;
  const declare = (at: string, level: string) =>
    writeFileSync(join(at, "AGENTS.md"), `# Agents\n\n## Strictness: \`${level}\`\n`);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-declared-"));
    mkdirSync(join(dir, ".git"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function run(
    command: (rest: string[]) => Promise<number>,
    ...args: string[]
  ): Promise<{ code: number; out: string }> {
    let out = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      out += chunk;
      return true;
    }) as typeof process.stdout.write);
    try {
      return { code: await command(args), out };
    } finally {
      spy.mockRestore();
    }
  }

  it("is the declared level, from the spec's directory and from a subdirectory (CRIT-CHECK-DECLARED)", async () => {
    GAP?.write(dir);
    declare(dir, "strict");
    for (const from of [dir, join(dir, "src")]) {
      const human = await run(runCheck, "--base-dir", from);
      expect(human.code).toBe(EXIT.CHECK);
      expect(human.out).toContain("check fail (strict, declared in AGENTS.md)");
      const json = await run(runCheck, "--base-dir", from, "--json");
      expect(JSON.parse(json.out)).toMatchObject({
        verdict: "fail",
        strictness: "strict",
        strictnessDeclaredIn: join(dir, "AGENTS.md"),
      });
    }
  });

  it("is declared for the spec's directory, not for the one the command starts in", async () => {
    GAP?.write(dir);
    declare(dir, "standard");
    declare(join(dir, "src"), "strict");
    expect((await run(runCheck, "--base-dir", join(dir, "src"))).code).toBe(EXIT.OK);
  });

  it("names an AGENTS.md in a parent directory", async () => {
    const unit = join(dir, "packages", "api");
    mkdirSync(unit, { recursive: true });
    GAP?.write(unit);
    declare(dir, "certified");
    const { code, out } = await run(runCheck, "--base-dir", unit);
    expect(code).toBe(EXIT.CHECK);
    expect(out).toContain(`(certified, declared in ${join("..", "..", "AGENTS.md")})`);
  });

  it("is the given level whatever is declared (CRIT-CHECK-EXPLICIT-WINS)", async () => {
    GAP?.write(dir);
    const args = ["--base-dir", dir, "--strictness", "standard"];
    const undeclared = await run(runCheck, ...args, "--json");
    declare(dir, "strict");
    const declared = await run(runCheck, ...args, "--json");
    expect(declared.code).toBe(EXIT.OK);
    expect(declared).toEqual(undeclared);
    expect((await run(runCheck, ...args)).out).toContain("check pass (standard) — ");
    // …and in the other direction, a given level can be stricter.
    declare(dir, "relaxed");
    const stricter = await run(runCheck, "--base-dir", dir, "--strictness=strict");
    expect(stricter.code).toBe(EXIT.CHECK);
  });

  it("is standard when none is declared, with the output it always had (CRIT-CHECK-UNDECLARED)", async () => {
    GAP?.write(dir);
    for (const format of [[], ["--json"]]) {
      const plain = await run(runCheck, "--base-dir", dir, ...format);
      const given = await run(
        runCheck,
        ...["--base-dir", dir, "--strictness", "standard"],
        ...format,
      );
      expect(plain).toEqual(given);
    }
  });

  it("is each spec's own in workspace mode (CRIT-CHECK-DECLARED-WORKSPACE)", async () => {
    for (const [unit, level] of [
      ["a", "strict"],
      ["b", "standard"],
    ] as const) {
      mkdirSync(join(dir, unit));
      GAP?.write(join(dir, unit));
      declare(join(dir, unit), level);
    }
    const levels = async (...args: string[]) => {
      const { out } = await run(
        runCheck,
        "--workspace",
        "--json",
        "--base-dir",
        dir,
        ...args,
      );
      const report = JSON.parse(out) as {
        exitCode: number;
        units: { code: number; result: { strictness: string } }[];
      };
      return {
        exitCode: report.exitCode,
        units: report.units.map((u) => [u.result.strictness, u.code]),
      };
    };
    expect(await levels()).toEqual({
      exitCode: EXIT.CHECK,
      units: [
        ["strict", EXIT.CHECK],
        ["standard", EXIT.OK],
      ],
    });
    expect(await levels("--strictness", "standard")).toEqual({
      exitCode: EXIT.OK,
      units: [
        ["standard", EXIT.OK],
        ["standard", EXIT.OK],
      ],
    });
  });

  it("does not turn a --strictness flag without a level into the declared one", async () => {
    GAP?.write(dir);
    declare(dir, "standard");
    await expect(runCheck(["--base-dir", dir, "--strictness"])).rejects.toThrow(
      UsageError,
    );
  });

  it("is read from the heading rqml init writes, at every level", async () => {
    await run(runInit, "--base-dir", dir);
    const agents = join(dir, "AGENTS.md");
    expect(declaredStrictness(dir)).toEqual({ level: "standard", path: agents });
    for (const level of STRICTNESS_LEVELS) {
      const text = readFileSync(agents, "utf8");
      writeFileSync(
        agents,
        text.replace(/^## Strictness: `\w+`/m, `## Strictness: \`${level}\``),
      );
      await run(runInit, "--base-dir", dir);
      expect(declaredStrictness(dir)?.level).toBe(level);
    }
  });
});

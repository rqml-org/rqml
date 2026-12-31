import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "@rqml/core/check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_PROJECTS,
  LEVELS,
  STORE_RULE,
  specText,
  storePath,
  storeProjects,
} from "../../core/test/fixtures/check-projects.js";
import { callTool } from "../src/tools.js";

const CLI = fileURLToPath(new URL("../../cli/dist/index.js", import.meta.url));

/** The parts all three callers return. */
interface Shared {
  verdict: string;
  strictness: string;
  strictnessDeclaredIn?: string;
  drift: unknown;
  contextChanged: unknown;
  coverage: unknown;
}
const shared = (r: Shared) => ({
  verdict: r.verdict,
  strictness: r.strictness,
  strictnessDeclaredIn: r.strictnessDeclaredIn,
  drift: r.drift,
  contextChanged: r.contextChanged,
  coverage: r.coverage,
});

describe("the check function, rqml check, and rqml_check", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rqml-parity-"));
    mkdirSync(join(root, ".git"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // One workspace run per level covers every sample project in one process.
  const viaCli = (...args: string[]): Map<string, Shared> => {
    const run = spawnSync(
      process.execPath,
      [CLI, "check", "--workspace", "--json", "--base-dir", root, ...args],
      { encoding: "utf8" },
    );
    const report = JSON.parse(run.stdout) as {
      units: { path: string; result: Shared }[];
    };
    return new Map(report.units.map((u) => [u.path, u.result]));
  };
  const writeAll = () =>
    CHECK_PROJECTS.map((project, i) => {
      const dir = join(root, `p${String(i).padStart(2, "0")}`);
      mkdirSync(dir);
      project.write(dir);
      return { name: project.name, dir, path: join(dir, "requirements.rqml") };
    });

  it("return the same at each level (CRIT-CHECK-VERDICT-SAME)", async () => {
    const projects = writeAll();
    for (const strictness of LEVELS) {
      const cli = viaCli("--strictness", strictness);
      expect(cli.size).toBe(projects.length);
      for (const { name, dir, path } of projects) {
        const core = shared(check({ xml: specText(dir), baseDir: dir, strictness }));
        const mcp = (await callTool("rqml_check", { path, strictness })) as Shared;
        expect(shared(mcp), `${name} at ${strictness}, MCP`).toEqual(core);
        expect(shared(cli.get(path) as Shared), `${name} at ${strictness}, CLI`).toEqual(
          core,
        );
      }
    }
  });

  it("return the same for a baseline store in each state, and each names a store that cannot be read (CRIT-CHECK-STORE-UNREADABLE)", async () => {
    const projects = storeProjects().map((project, i) => {
      const dir = join(root, `s${String(i).padStart(2, "0")}`);
      mkdirSync(dir);
      project.write(dir);
      return { project, dir, path: join(dir, "requirements.rqml") };
    });
    interface Finding {
      source: string;
      severity: string;
      rule?: string;
      message: string;
    }
    for (const strictness of LEVELS) {
      const cli = viaCli("--strictness", strictness);
      expect(cli.size).toBe(projects.length);
      for (const { project, dir, path } of projects) {
        const where = `${project.name} at ${strictness}`;
        const core = check({ xml: specText(dir), baseDir: dir, strictness });
        const mcp = (await callTool("rqml_check", { path, strictness })) as Shared & {
          valid: boolean;
          baselineStore?: Finding;
        };
        const command = cli.get(path) as Shared & { diagnostics: Finding[] };

        expect(core.verdict, where).toBe(
          (project.failsAt as readonly string[]).includes(strictness) ? "fail" : "pass",
        );
        expect(
          core.drift.map((d) => `${d.edgeId}: ${d.status}`),
          where,
        ).toEqual(project.drift);
        expect(shared(mcp), `${where}, MCP`).toEqual(shared(core));
        expect(shared(command), `${where}, CLI`).toEqual(shared(core));

        // The finding is the library's, and the command and the tool carry it
        // as it is: the tool's answer holds no other finding, so without it a
        // store that cannot be read would be a failure with no reason.
        const findings = core.diagnostics.filter((d) => d.rule === STORE_RULE);
        expect(findings, where).toHaveLength(project.storeFinding ? 1 : 0);
        expect(
          command.diagnostics.filter((d) => d.rule === STORE_RULE),
          `${where}, CLI`,
        ).toEqual(findings);
        expect(mcp.baselineStore, `${where}, MCP`).toEqual(findings[0]);
        expect("baselineStore" in mcp, `${where}, MCP`).toBe(project.storeFinding);
        if (project.storeFinding) {
          expect(core.failed, where).toMatchObject({ validation: false, drift: true });
          expect(mcp.valid, where).toBe(true);
          expect(findings[0], where).toMatchObject({
            source: "drift",
            severity: "error",
          });
          expect(findings[0]?.message, where).toContain(storePath(dir));
        }
      }
    }
  });

  it("return the same when the project declares the level (REQ-CHECK-DECLARED-LEVEL)", async () => {
    const projects = writeAll();
    projects.forEach(({ dir }, i) => {
      const level = LEVELS[i % LEVELS.length];
      writeFileSync(join(dir, "AGENTS.md"), `## Strictness: \`${level}\`\n`);
    });
    const cli = viaCli();
    for (const [i, { name, dir, path }] of projects.entries()) {
      const mcp = shared((await callTool("rqml_check", { path })) as Shared);
      expect(mcp.strictness).toBe(LEVELS[i % LEVELS.length]);
      expect(mcp.strictnessDeclaredIn).toBe(join(dir, "AGENTS.md"));
      expect(shared(cli.get(path) as Shared), name).toEqual(mcp);
    }
  });
});

describe("the level rqml_check runs at (REQ-CHECK-DECLARED-LEVEL)", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-mcp-declared-"));
    mkdirSync(join(dir, ".git"));
    CHECK_PROJECTS.find((p) => p.name === "requirement without verification")?.write(dir);
    writeFileSync(join(dir, "AGENTS.md"), "## Strictness: `strict`\n");
    path = join(dir, "requirements.rqml");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = async (args: Record<string, unknown>) =>
    (await callTool("rqml_check", args)) as Shared;

  it("is the one declared for the spec, however the spec is named", async () => {
    const inputs = [
      { path },
      { file: join(dir, "src") },
      { xml: specText(dir), baseDir: dir },
    ];
    for (const input of inputs) {
      expect(await run(input)).toMatchObject({ verdict: "fail", strictness: "strict" });
    }
    // baseDir moves where links resolve, not which project the spec belongs to.
    const elsewhere = mkdtempSync(join(tmpdir(), "rqml-mcp-elsewhere-"));
    try {
      expect((await run({ path, baseDir: elsewhere })).strictness).toBe("strict");
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("is the given one when a level is given, and an unknown level is refused", async () => {
    const given = await run({ path, strictness: "standard" });
    expect(given).toMatchObject({ verdict: "pass", strictness: "standard" });
    expect(given).not.toHaveProperty("strictnessDeclaredIn");
    for (const strictness of ["strickt", "", 3]) {
      await expect(run({ path, strictness })).rejects.toThrow(/unknown strictness/);
    }
  });
});

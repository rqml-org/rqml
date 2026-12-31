import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEVELS,
  STORE_RULE,
  storePath,
  storeProjects,
} from "../../core/test/fixtures/check-projects.js";
import { runCheck } from "../src/commands/check.js";
import { EXIT } from "../src/runtime.js";

/**
 * `rqml check` and a baseline store in each state (REQ-CORE-CHECK-STORE-READ).
 * The verdict is the library's; what is held here is the exit code, and that a
 * reader of the output is told which file cannot be read.
 */
describe("rqml check and the baseline store", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-check-store-"));
    mkdirSync(join(dir, ".git"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function check(...args: string[]): Promise<{ code: number; out: string }> {
    let out = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      out += chunk;
      return true;
    }) as typeof process.stdout.write);
    try {
      return { code: await runCheck(["--base-dir", dir, ...args]), out };
    } finally {
      spy.mockRestore();
    }
  }

  for (const project of storeProjects()) {
    it(`${project.name}`, async () => {
      project.write(dir);
      for (const level of LEVELS) {
        const fails = (project.failsAt as readonly string[]).includes(level);
        const human = await check("--strictness", level);
        const json = await check("--strictness", level, "--json");
        // The exit code of drift, and never the one of an invalid document.
        expect(human.code, level).toBe(fails ? EXIT.CHECK : EXIT.OK);
        expect(json.code, level).toBe(human.code);

        const report = JSON.parse(json.out) as {
          verdict: string;
          valid: boolean;
          drift: { edgeId: string; status: string }[];
          diagnostics: {
            source: string;
            severity: string;
            rule?: string;
            message: string;
          }[];
        };
        expect(report.verdict).toBe(fails ? "fail" : "pass");
        expect(report.valid).toBe(true);
        expect(report.drift.map((d) => `${d.edgeId}: ${d.status}`)).toEqual(
          project.drift,
        );
        const findings = report.diagnostics.filter((d) => d.rule === STORE_RULE);
        expect(findings).toHaveLength(project.storeFinding ? 1 : 0);

        const line = `error (drift) [${STORE_RULE}]: the baseline store ${storePath(dir)} `;
        expect(human.out.includes(line), level).toBe(project.storeFinding);
        if (project.storeFinding) {
          expect(findings[0]).toMatchObject({ source: "drift", severity: "error" });
          expect(findings[0]?.message).toContain(storePath(dir));
          expect(human.out).toContain(`✗ check fail (${level})`);
        }
      }
    });
  }
});

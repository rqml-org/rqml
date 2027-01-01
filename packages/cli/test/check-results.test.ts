import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHECK_PROJECTS,
  LEVELS,
  fixtureDocuments,
} from "../../core/test/fixtures/check-projects.js";
import { runCheck } from "../src/commands/check.js";

/**
 * What `rqml check` returns when the level is given: exit code, JSON report, and
 * human output, for every sample project and fixture document at every level.
 *
 * The snapshots were recorded from the check as it was before the verdict moved
 * into `@rqml/core` (REQ-CORE-CHECK-VERDICT), and prove that the move changed
 * nothing. A difference here is a change to a published contract.
 *
 * One such change was made on purpose: the project "complete, no baseline
 * recorded" passed, and fails since a link to code without a recorded baseline
 * fails the check (REQ-CORE-CHECK-UNRECORDED, ADR-0031). Its four snapshots
 * were recorded again then, and no other.
 */
describe("rqml check with an explicit level", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-results-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Run the command, with the temporary directory's name taken out of the output. */
  async function check(...args: string[]): Promise<{ code: number; out: string }> {
    let out = "";
    const spy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      out += chunk;
      return true;
    }) as typeof process.stdout.write);
    try {
      const code = await runCheck(["--base-dir", dir, ...args]);
      return { code, out: out.replaceAll(dir, "<dir>") };
    } finally {
      spy.mockRestore();
    }
  }

  for (const project of [...CHECK_PROJECTS, ...fixtureDocuments()]) {
    it(`is unchanged: ${project.name}`, async () => {
      project.write(dir);
      for (const level of LEVELS) {
        const human = await check("--strictness", level);
        const json = await check("--strictness", level, "--json");
        expect(json.code).toBe(human.code);
        expect({
          code: human.code,
          human: human.out.split("\n"),
          json: JSON.parse(json.out),
        }).toMatchSnapshot(level);
      }
    });
  }
});

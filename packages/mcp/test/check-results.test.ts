import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_PROJECTS,
  LEVELS,
  fixtureDocuments,
} from "../../core/test/fixtures/check-projects.js";
import { callTool } from "../src/tools.js";

/**
 * What the MCP `rqml_check` tool returns when the level is given, for every
 * sample project and fixture document at every level. The snapshots were
 * recorded from the tool as it was before the verdict moved into `@rqml/core`
 * (REQ-CORE-CHECK-VERDICT), and prove that the move changed nothing.
 *
 * One change was made on purpose since: the project "complete, no baseline
 * recorded" passed, and fails since a link to code without a recorded baseline
 * fails the check (REQ-CORE-CHECK-UNRECORDED, ADR-0031). Its four snapshots
 * were recorded again then, and no other.
 */
describe("rqml_check with an explicit level", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-mcp-results-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  for (const project of [...CHECK_PROJECTS, ...fixtureDocuments()]) {
    it(`is unchanged: ${project.name}`, async () => {
      project.write(dir);
      for (const strictness of LEVELS) {
        const path = join(dir, "requirements.rqml");
        const result = await callTool("rqml_check", { path, strictness });
        expect(result).toMatchSnapshot(strictness);
      }
    });
  }
});

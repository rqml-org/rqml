import { readFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { resolveStrictness } from "@rqml/core";
import { formatDiagnostic } from "../report.js";
import {
  type Args,
  type CommandArguments,
  EXIT,
  argumentsFor,
  flagOn,
  resolveSpecPath,
  workspaceTogether,
} from "../runtime.js";
import { type SpecRunResult, runWorkspace } from "../workspace.js";

/** What `rqml check` takes (ADR-0033, point 9). */
export const CHECK_ARGUMENTS: CommandArguments = {
  command: "check",
  usage: `usage: rqml check [path] [--strictness <level>] [--json] [--spec <path>] [--base-dir <dir>]
       rqml check --workspace [--ignore <names>] [--strictness <level>] [--json] [--base-dir <dir>]`,
  values: ["spec", "base-dir", "ignore", "strictness"],
  lists: ["ignore"],
  switches: ["json", "workspace"],
  plain: ["[path]"],
  together: workspaceTogether,
};

/**
 * Run the gate against one already-resolved spec, returning its verdict, JSON
 * report, and human block without writing to stdout (so the workspace runner
 * can aggregate). `args.baseDir` is the spec's own directory, so code links, the
 * drift baseline, and the declared strictness level resolve per-unit.
 *
 * The verdict is `@rqml/core`'s (REQ-CORE-CHECK-VERDICT): this function decides
 * nothing, it only turns the result into output and an exit code.
 */
async function checkOne(path: string, args: Args): Promise<SpecRunResult> {
  const xml = readFileSync(path, "utf8");
  const given = args.flags.has("strictness") ? args.strictness : undefined;
  const { level, declaredIn } = resolveStrictness(args.baseDir, given);

  const { check } = await import("@rqml/core/check");
  const result = check({ xml, baseDir: args.baseDir, strictness: level });

  const report = {
    path,
    verdict: result.verdict,
    strictness: result.strictness,
    ...(declaredIn !== undefined ? { strictnessDeclaredIn: declaredIn } : {}),
    schemaVersion: result.schemaVersion,
    valid: !result.failed.validation,
    drift: result.drift,
    contextChanged: result.contextChanged,
    coverage: result.coverage,
    diagnostics: result.diagnostics,
  };

  const source =
    declaredIn !== undefined ? `, declared in ${relative(args.baseDir, declaredIn)}` : "";
  const mark = result.verdict === "pass" ? "✓" : "✗";
  const verdictLine = `${mark} check ${result.verdict} (${result.strictness}${source}) — ${path}`;
  const human = `${[...result.diagnostics.map(formatDiagnostic), verdictLine].join("\n")}\n`;

  const code = result.failed.validation
    ? EXIT.VALIDATION
    : result.verdict === "fail"
      ? EXIT.CHECK
      : EXIT.OK;

  return { code, json: report, human };
}

/**
 * `rqml check` — the deterministic enforcement gate. Composes XSD + integrity
 * validation, trace coverage, and implementation drift into a single verdict and
 * a stable exit code (REQ-CLI-CHECK-GATE, REQ-ENFORCE-DETERMINISM). It invokes no
 * language model, so identical inputs yield identical verdicts. Without
 * `--strictness` it runs at the level the project declares in AGENTS.md
 * (REQ-CHECK-DECLARED-LEVEL). `--workspace` / `--all` runs the gate across every unit spec beneath the base directory and
 * returns one aggregated exit code (REQ-WORKSPACE-FANOUT).
 */
export async function runCheck(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, CHECK_ARGUMENTS);
  if (flagOn(args, "workspace")) return runWorkspace("check", args, checkOne);

  const path = resolveSpecPath(args);
  // Code links and the drift baseline resolve against the spec's own directory
  // (the unit root) — matching the MCP surface and per-unit workspace runs — even
  // when --base-dir only started the upward walk from a subdirectory.
  const scoped: Args = { ...args, baseDir: dirname(path) };
  const result = await checkOne(path, scoped);
  process.stdout.write(
    args.json ? `${JSON.stringify(result.json, null, 2)}\n` : result.human,
  );
  return result.code;
}

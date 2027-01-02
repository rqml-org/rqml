import { readFileSync } from "node:fs";
import { checkIntegrity } from "@rqml/core";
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

/**
 * What `rqml validate` takes (ADR-0033, point 9). `--strictness` is taken and
 * has no effect: validity does not depend on a level, and released plugins
 * pass the option (point 10).
 */
export const VALIDATE_ARGUMENTS: CommandArguments = {
  command: "validate",
  usage: `usage: rqml validate [path] [--json] [--spec <path>] [--base-dir <dir>] [--strictness <level>]
       rqml validate --workspace [--ignore <names>] [--json] [--base-dir <dir>] [--strictness <level>]
       --strictness is taken and has no effect on validate`,
  values: ["spec", "base-dir", "ignore", "strictness"],
  lists: ["ignore"],
  switches: ["json", "workspace"],
  plain: ["[path]"],
  together: workspaceTogether,
};

/** Validate one already-resolved spec, returning its result without printing. */
async function validateOne(path: string, _args: Args): Promise<SpecRunResult> {
  const xml = readFileSync(path, "utf8");
  // Lazily load the XSD engine so its WASM cost is only paid when validating.
  const { validate } = await import("@rqml/core/validate");
  const result = validate(xml);
  const integrity = result.valid ? checkIntegrity(xml) : [];
  const diagnostics = [...result.diagnostics, ...integrity];
  const ok = result.valid && integrity.length === 0;

  const verdictLine = ok
    ? `✓ ${path} is valid (schema ${result.schemaVersion})`
    : `✗ ${path}: ${diagnostics.length} problem(s)`;
  const human = `${[...diagnostics.map(formatDiagnostic), verdictLine].join("\n")}\n`;

  return {
    code: ok ? EXIT.OK : EXIT.VALIDATION,
    json: { path, valid: ok, schemaVersion: result.schemaVersion, diagnostics },
    human,
  };
}

/**
 * `rqml validate` — XML well-formedness, XSD validity, and referential integrity.
 * `--workspace` / `--all` validates every unit spec beneath the base directory.
 */
export async function runValidate(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, VALIDATE_ARGUMENTS);
  if (flagOn(args, "workspace")) {
    return runWorkspace("validate", args, validateOne);
  }

  const result = await validateOne(resolveSpecPath(args), args);
  process.stdout.write(
    args.json ? `${JSON.stringify(result.json, null, 2)}\n` : result.human,
  );
  return result.code;
}

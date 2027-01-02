import { type MatrixFilter, buildMatrix, matrixToMarkdown, parse } from "@rqml/core";
import {
  type CommandArguments,
  EXIT,
  argumentsFor,
  flagString,
  readSpec,
} from "../runtime.js";

/** What `rqml matrix` takes (ADR-0033, point 9). */
export const MATRIX_ARGUMENTS: CommandArguments = {
  command: "matrix",
  usage:
    "usage: rqml matrix [path] [--status <statuses>] [--type <types>] [--warning <warnings>] [--json] [--spec <path>] [--base-dir <dir>]",
  values: ["spec", "base-dir", "status", "type", "warning"],
  lists: ["status", "type", "warning"],
  switches: ["json"],
  plain: ["[path]"],
};

/**
 * `rqml matrix` — the traceability matrix (REQ-LOOP-MATRIX): one row per
 * requirement with status, upstream goals, implementing code, verifying tests,
 * and coverage warnings, as a markdown table or `--json`. Backed by
 * @rqml/core's buildMatrix, so it equals the rqml_matrix MCP tool
 * (REQ-MCP-PARITY). Optional `--status`/`--type`/`--warning` filter rows.
 */
function list(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

export async function runMatrix(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, MATRIX_ARGUMENTS);
  // The plain argument is the spec file, as the usage shows it
  // (REQ-CLI-SPEC-NAMED). It used to be thrown away before the spec was looked
  // for, so `rqml matrix other.rqml` reported on the spec of the working
  // directory.
  const { path, xml } = readSpec(args);
  const parsed = parse(xml);
  if (!parsed.ok) {
    process.stderr.write(`✗ ${path}: ${parsed.error.message}\n`);
    return EXIT.VALIDATION;
  }
  const status = list(flagString(args, "status"));
  const type = list(flagString(args, "type"));
  const warning = list(flagString(args, "warning"));
  const filter: MatrixFilter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  if (warning) filter.warning = warning;
  const filtered = status !== undefined || type !== undefined || warning !== undefined;

  const matrix = buildMatrix(parsed.document, filtered ? filter : undefined);
  process.stdout.write(
    args.json ? `${JSON.stringify(matrix, null, 2)}\n` : matrixToMarkdown(matrix),
  );
  return EXIT.OK;
}

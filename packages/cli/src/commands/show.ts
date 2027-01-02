import { extractArtifact, parse, sliceToMarkdown } from "@rqml/core";
import {
  type CommandArguments,
  EXIT,
  argumentsFor,
  readSpec,
  specArgs,
} from "../runtime.js";

/** What `rqml show` takes (ADR-0033, point 9). */
export const SHOW_ARGUMENTS: CommandArguments = {
  command: "show",
  usage: "usage: rqml show <id> [--json] [--spec <path>] [--base-dir <dir>]",
  values: ["spec", "base-dir"],
  switches: ["json"],
  plain: ["<id>"],
};

/**
 * `rqml show` — extract one artifact with its statement, acceptance criteria,
 * and trace neighborhood (REQ-LOOP-SHOW), so an agent reads a slice of the
 * spec instead of the whole document.
 */
export async function runShow(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, SHOW_ARGUMENTS);
  const id = args.positionals[0] as string;
  const { path, xml } = readSpec(specArgs(args));
  const parsed = parse(xml);
  if (!parsed.ok) {
    process.stderr.write(`✗ ${path}: ${parsed.error.message}\n`);
    return EXIT.VALIDATION;
  }
  const slice = extractArtifact(parsed.document, id);
  if (slice === undefined) {
    process.stderr.write(`✗ no artifact with id "${id}" in ${path}\n`);
    return EXIT.USAGE;
  }
  process.stdout.write(
    args.json ? `${JSON.stringify(slice, null, 2)}\n` : sliceToMarkdown(slice),
  );
  return EXIT.OK;
}

import { SKELETON_KINDS, type SkeletonKind, skeleton, skeletonSection } from "@rqml/core";
import {
  type CommandArguments,
  EXIT,
  UsageError,
  argumentsFor,
  flagOn,
  flagString,
  refusal,
} from "../runtime.js";

/** What `rqml skeleton` takes (ADR-0033, point 9). */
export const SKELETON_ARGUMENTS: CommandArguments = {
  command: "skeleton",
  usage: `usage: rqml skeleton <kind> [--id <id>] [--json]
       rqml skeleton --list`,
  values: ["id"],
  switches: ["json", "list"],
  plain: ["[kind]"],
  // The list names every kind, as text. A kind, an identifier or --json beside
  // it was passed over without a word (ADR-0033, point 7; ADR-0034).
  together: (args) => {
    if (!flagOn(args, "list")) return undefined;
    const kind = args.positionals[0];
    if (kind !== undefined) return `does not take the kind "${kind}" with --list`;
    if (args.flags.has("id")) return "does not take --id with --list";
    if (args.json)
      return "does not take --json with --list, which prints the kinds as text";
    return undefined;
  },
};

/**
 * Kinds grouped by the section they belong under, in the order the schema
 * fixes the sections. Twenty kinds do not fit on a usage line, so both the
 * listing and the unknown-kind error show them by destination — which is also
 * the question an author has when reaching for one.
 */
function bySection(): Map<string, SkeletonKind[]> {
  const grouped = new Map<string, SkeletonKind[]>();
  for (const kind of SKELETON_KINDS) {
    const section = skeletonSection(kind);
    grouped.set(section, [...(grouped.get(section) ?? []), kind]);
  }
  return grouped;
}

function formatKinds(): string {
  return [...bySection()]
    .map(([section, kinds]) => `  ${section.padEnd(22)} ${kinds.join(", ")}`)
    .join("\n");
}

/**
 * `rqml skeleton` — print a schema-valid RQML snippet (REQ-LOOP-SKELETON) so
 * authors and agents never hand-roll invalid structure. `--list` names every
 * kind and where its snippet belongs (REQ-LOOP-SKELETON-COVERAGE).
 */
export async function runSkeleton(rest: string[]): Promise<number> {
  const args = argumentsFor(rest, SKELETON_ARGUMENTS);
  const kind = args.positionals[0];

  if (flagOn(args, "list")) {
    process.stdout.write(
      `Snippet kinds, by the section they belong under:\n${formatKinds()}\n`,
    );
    return EXIT.OK;
  }

  if (kind === undefined || !(SKELETON_KINDS as readonly string[]).includes(kind)) {
    // The kinds follow the usage: twenty of them do not fit on its line.
    const what =
      kind === undefined ? "needs <kind>" : `is given an unknown kind "${kind}"`;
    throw new UsageError(
      `${refusal(SKELETON_ARGUMENTS, what).message}\n${formatKinds()}`,
    );
  }

  const id = flagString(args, "id");
  const typed = kind as SkeletonKind;
  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          kind: typed,
          section: skeletonSection(typed),
          snippet: skeleton(typed, id !== undefined ? { id } : {}),
        },
        null,
        2,
      )}\n`,
    );
    return EXIT.OK;
  }

  // stdout stays exactly the snippet, so redirecting it into a file is safe;
  // the destination goes to stderr as a hint, where it reaches a reader without
  // becoming part of the artifact. `--json` carries it as a field instead.
  process.stdout.write(skeleton(typed, id !== undefined ? { id } : {}));
  process.stderr.write(`belongs under: ${skeletonSection(typed)}\n`);
  return EXIT.OK;
}

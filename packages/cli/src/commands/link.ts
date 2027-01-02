import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type LinkRequest, TRACE_TYPES, type TraceType, fragmentOf } from "@rqml/core";
import type { BaselineOutcome } from "@rqml/core/link";
import { printDiagnostics } from "../report.js";
import {
  type Args,
  type CommandArguments,
  EXIT,
  UsageError,
  argumentsFor,
  baseDirectoryJudged,
  flagOn,
  flagString,
  refusal,
  resolveSpecPath,
  specArgs,
  statusNamed,
} from "../runtime.js";

const USAGE = `usage: rqml link <from> <to> [--type <traceType>] [--id <edge-id>] [--kind <k>] [--title <t>]
                 [--notes <why>] [--confidence <0-1>] [--tags <a,b>] [--by <who>] [--status <s>]
                 [--json] [--spec <path>] [--base-dir <dir>]
       rqml link <artifact-id> <uri> --update [--type implements|verifiedBy] [--id <edge-id>] [--kind <k>] [--title <t>]
                 [--json] [--spec <path>] [--base-dir <dir>]
       rqml link --refresh <edge-id> [<edge-id> ...] [--json] [--spec <path>] [--base-dir <dir>]
       trace types: ${TRACE_TYPES.join(" ")}`;

/** The options of a new link that a repoint does not read (ADR-0033, point 7). */
const NOT_WITH_UPDATE = ["notes", "confidence", "tags", "status", "by"] as const;

/**
 * What `rqml link` takes where it writes or repoints a link (ADR-0033, point
 * 9). The refresh reads its arguments itself (ADR-0032, and point 12 here).
 */
export const LINK_ARGUMENTS: CommandArguments = {
  command: "link",
  usage: USAGE,
  values: [
    "spec",
    "base-dir",
    "type",
    "id",
    "kind",
    "title",
    "notes",
    "confidence",
    "tags",
    "status",
    "by",
  ],
  lists: ["tags"],
  switches: ["json", "update"],
  plain: ["<from>", "<to>"],
  together: (args) => {
    // A value that can be judged from the words alone is judged before the
    // spec is looked for (ADR-0034). Number() reads a blank as 0 and "0x1" as
    // 1, and each was written into the spec as the confidence given.
    const type = flagString(args, "type");
    if (type !== undefined && !(TRACE_TYPES as readonly string[]).includes(type)) {
      return `is given --type "${type}", which is no trace type`;
    }
    const confidence = flagString(args, "confidence");
    if (
      confidence !== undefined &&
      !(/^(?:\d+\.?\d*|\.\d+)$/.test(confidence) && Number(confidence) <= 1)
    ) {
      return `is given --confidence "${confidence}", which is no number from 0 to 1 written as a decimal`;
    }
    // With --update a status is refused as an option that a repoint does not
    // read. Without it, a status that is none is refused here (ADR-0035,
    // point 14); the library refused it with another exit status.
    if (!flagOn(args, "update")) return statusNamed(args);
    if (type !== undefined && type !== "implements" && type !== "verifiedBy") {
      return `does not take --type ${type} with --update, which maintains implements and verifiedBy links only`;
    }
    // A repoint moves the address of a link that exists and leaves the rest of
    // it. These options of a new link were passed over without a word.
    const unread = NOT_WITH_UPDATE.find((name) => args.flags.has(name));
    return unread === undefined
      ? undefined
      : `does not take --${unread} with --update, which moves the address of a link and leaves the rest of it`;
  },
};

/**
 * True where the arguments ask for a refresh: a word `--refresh` or
 * `--refresh=…` before a `--`. It is looked for in the arguments as they were
 * typed, as a help request is, because the refresh reads its arguments itself
 * (ADR-0033, point 12).
 */
export function isRefresh(rest: readonly string[]): boolean {
  for (const word of rest) {
    if (word === "--") return false;
    if (word === "--refresh" || word.startsWith("--refresh=")) return true;
  }
  return false;
}

/** A positional that can only be an external locator, never a declared id. */
function looksExternal(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) || value.includes("/");
}

/**
 * `rqml link` — record a trace edge of any type mechanically (REQ-LOOP-LINK)
 * and the drift baseline for the linked artifact where one applies
 * (REQ-CORE-DRIFT-BASELINE). Endpoints are declared artifact ids or external
 * URIs; implements/verifiedBy edges are auto-oriented, other types are
 * recorded exactly from → to. New edges are stamped status="draft" and
 * createdBy="rqml" unless overridden (--status, --by). With `--update` the
 * existing edge's external locator is replaced in place, and with
 * `--refresh <edge-id> ...` only the baseline entries of the edges named are
 * re-recorded (REQ-LOOP-RELINK, REQ-CLI-REFRESH-SEVERAL). The spec file is
 * only written when the edited document still validates. Each of the three is
 * one operation of `@rqml/core/link` (REQ-CORE-LINK-BASELINE): this command
 * holds no order of steps of its own, it turns arguments into a request and a
 * result into output and an exit code. Where a link that carries a baseline is
 * written and none is recorded, a second line says so, with the reason of the
 * library and whether the check fails on the link (REQ-LOOP-LINK-UNRECORDED).
 */
export async function runLink(rest: string[]): Promise<number> {
  if (isRefresh(rest)) {
    // The refresh reads its arguments itself (ADR-0032), so it reads no file
    // either. Its base directory is judged here, as that of every command is
    // (ADR-0035, point 1).
    const request = refreshRequest(rest);
    return runRefresh(baseDirectoryJudged(request.args), request.edgeIds);
  }

  const args = argumentsFor(rest, LINK_ARGUMENTS);
  const first = args.positionals[0] as string;
  const second = args.positionals[1] as string;
  const type = flagString(args, "type") ?? "implements";
  const update = flagOn(args, "update");
  const target = targetOf(args);
  const { addressFrom } = await import("@rqml/core/link");
  // A path is typed as it reads from the base directory of the command, and
  // written as the address that names the same file from the directory of the
  // spec file (REQ-CLI-LINK-SPEC-DIRECTORY). An identifier, an address with a
  // scheme and an absolute path pass as they are, and so does everything where
  // the two directories are one.
  const fromDir = real(args.baseDir);
  const specDir = target.baseDir;
  const address = (endpoint: string) => addressFrom(endpoint, fromDir, specDir);

  if (update) {
    // Legacy order is <artifact-id> <uri>; accept either order when it is
    // unambiguous which positional is the URI.
    const [artifactId, uri] =
      looksExternal(first) && !looksExternal(second) ? [second, first] : [first, second];
    // The new address is never an identifier, so a bare file name is a path
    // here, read from where it was typed like any other.
    const moved = addressFrom(uri, fromDir, specDir, { external: true });
    // The declaration has refused any other type beside --update.
    const maintained = type === "verifiedBy" ? "verifiedBy" : "implements";
    return runUpdate(args, target, { artifactId, uri: moved, type: maintained });
  }

  const request: LinkRequest = {
    from: address(first),
    to: address(second),
    type: type as TraceType,
  };
  const edgeId = flagString(args, "id");
  if (edgeId !== undefined) request.edgeId = edgeId;
  const kind = flagString(args, "kind");
  if (kind !== undefined) request.kind = kind;
  const title = flagString(args, "title");
  if (title !== undefined) request.title = title;
  const notes = flagString(args, "notes");
  if (notes !== undefined) request.notes = notes;
  const confidence = flagString(args, "confidence");
  if (confidence !== undefined) request.confidence = Number(confidence);
  const tags = flagString(args, "tags");
  if (tags !== undefined) {
    request.tags = tags.split(/[\s,]+/).filter((t) => t !== "");
  }
  const status = flagString(args, "status");
  if (status !== undefined) request.status = status as LinkRequest["status"];
  const createdBy = flagString(args, "by");
  if (createdBy !== undefined) request.createdBy = createdBy;

  const { recordLink } = await import("@rqml/core/link");
  const result = recordLink(target, request);
  if (!result.ok) return refused(result);
  const failed = storeNotWritten(result.baseline);
  if (failed !== undefined) return failed;
  const baselineRecorded = result.baseline.recorded;
  const statusValue = request.status ?? "draft";

  if (args.json) {
    const report = {
      spec: result.specPath,
      mode: "append",
      edgeId: result.edgeId,
      type,
      from: result.from,
      to: result.to,
      status: statusValue,
      createdBy: request.createdBy ?? "rqml",
      baselineRecorded,
      ...unrecordedFields(result.baseline),
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const baseline = baselineRecorded ? ", baseline recorded" : "";
    process.stdout.write(
      `✓ ${result.from} —${type}→ ${result.to} (${result.edgeId}, ${statusValue}${baseline})\n${unrecordedLine(result.baseline)}`,
    );
  }
  return EXIT.OK;
}

/**
 * What the report says beside `baselineRecorded: false` for a link that
 * carries a baseline and got none: the reason of the library, and whether the
 * check fails on the link as it stands (ADR-0031, point 6). Nothing for a link
 * whose baseline was recorded, and nothing for a link that carries none.
 */
function unrecordedFields(
  baseline: BaselineOutcome,
): { baselineReason: string; checkFails: boolean } | Record<string, never> {
  if (baseline.recorded || baseline.cause !== "unhashable") return {};
  return { baselineReason: baseline.reason, checkFails: baseline.checkFails };
}

/** The same as a line of its own after the line that says the link is written. */
function unrecordedLine(baseline: BaselineOutcome): string {
  if (baseline.recorded || baseline.cause !== "unhashable") return "";
  const check = baseline.checkFails
    ? "rqml check fails on this link as it stands"
    : "rqml check passes this link without comparing it";
  return `! no baseline recorded for ${baseline.edgeId}: ${baseline.reason}. ${check}.\n`;
}

/** The options of a refresh that take a value: the word after them, or `=`. */
const REFRESH_VALUE_OPTIONS = new Set(["spec", "base-dir"]);

/**
 * The edges a refresh names, read from the arguments as they were typed: the
 * value of `--refresh`, and every other word that is neither an option nor the
 * value of `--spec` or `--base-dir` (ADR-0031, point 9; ADR-0032).
 *
 * No argument is passed over without a word (REQ-CLI-REFRESH-SEVERAL). When
 * this was written, the reader that the commands shared gave the word after
 * any option to that option, kept one value for an option that stood twice,
 * and kept an option it did not know without a word. Each of the three left an
 * edge as it was and said nothing. So the refresh reads its arguments itself,
 * and still does, because it places them otherwise than the reader of the
 * other commands now does: `--refresh` may stand more than once, and every
 * plain word is an edge, however many there are.
 *
 * In everything else it refuses what that reader refuses
 * (REQ-CLI-ARGUMENTS-PLACED, ADR-0034): an option it does not read; `--spec`,
 * `--base-dir` or `--json` given more than once; `--spec` or `--base-dir`
 * without its value or with an empty one; a value for `--json` other than
 * true or false; a word that begins with one dash; an empty word; and a
 * refresh that names no edge. `--` ends the options here as well, so every
 * word after it is an edge.
 */
export function refreshRequest(rest: readonly string[]): {
  edgeIds: string[];
  args: Args;
} {
  const edgeIds: string[] = [];
  const flags = new Map<string, string | boolean>();
  let optionsEnded = false;
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i] as string;
    if (word === "") {
      throw refusal(LINK_ARGUMENTS, "is given an empty argument");
    }
    if (optionsEnded || !word.startsWith("-")) {
      edgeIds.push(word);
      continue;
    }
    if (word === "--") {
      optionsEnded = true;
      continue;
    }
    if (!word.startsWith("--")) {
      throw refusal(
        LINK_ARGUMENTS,
        `does not take "${word}", which begins with a dash and is no option of the command`,
      );
    }
    const eq = word.indexOf("=");
    const name = eq === -1 ? word.slice(2) : word.slice(2, eq);
    const value = eq === -1 ? undefined : word.slice(eq + 1);
    if (name === "refresh") {
      if (value === "") {
        throw refusal(LINK_ARGUMENTS, "is given --refresh with an empty value");
      }
      if (value !== undefined) edgeIds.push(value);
      continue;
    }
    if (name !== "json" && !REFRESH_VALUE_OPTIONS.has(name)) {
      throw refusal(LINK_ARGUMENTS, `--refresh does not take the option --${name}`);
    }
    if (flags.has(name)) {
      throw refusal(LINK_ARGUMENTS, `is given --${name} more than once`);
    }
    if (name === "json") {
      if (value !== undefined && value !== "true" && value !== "false") {
        throw refusal(
          LINK_ARGUMENTS,
          `is given --json="${value}", and --json takes no value`,
        );
      }
      flags.set(name, value !== "false");
      continue;
    }
    // The word after it is its value, as the shared reader takes it.
    const next = rest[i + 1];
    const given =
      value ?? (next !== undefined && !next.startsWith("-") ? next : undefined);
    if (given === undefined) {
      throw refusal(LINK_ARGUMENTS, `is given --${name} without its value`);
    }
    if (given === "") {
      throw refusal(LINK_ARGUMENTS, `is given --${name} with an empty value`);
    }
    flags.set(name, given);
    if (value === undefined) i++;
  }
  if (edgeIds.length === 0) {
    throw refusal(LINK_ARGUMENTS, "--refresh names no edge");
  }
  const args: Args = {
    positionals: [],
    json: flags.get("json") === true,
    strictness: "standard",
    baseDir: resolve(String(flags.get("base-dir") ?? process.cwd())),
    flags,
    takes: LINK_ARGUMENTS,
  };
  return { edgeIds, args };
}

type Target = { specPath: string; baseDir: string };

/**
 * The spec file, and its directory by the name it has on disk: the library
 * then resolves the address of a link and keeps its baseline against the
 * directory of the spec file, which is where `rqml check` reads them
 * (REQ-CLI-LINK-SPEC-DIRECTORY, ADR-0029). The base directory of the command
 * is where the search for the spec starts and where a path argument is read
 * from, and nothing else.
 *
 * The directory is named by its name on disk because an address is worked out
 * from that name. Where the spec is named through a symbolic link to its
 * directory, "../" in an address leads elsewhere from the link than from the
 * directory itself, and the file hashed would not be the file the address
 * names.
 */
function targetOf(args: Args): Target {
  const specPath = resolveSpecPath(specArgs(args));
  return { specPath, baseDir: real(dirname(specPath)) };
}

/** A directory by the name it has on disk, where it is there. */
function real(dir: string): string {
  try {
    // The name the directory has on disk: with its symbolic links resolved,
    // and in the letters it is stored with. On a file system that does not
    // tell upper and lower case apart a directory can be typed in other
    // letters, and an address worked out from those would name the file on
    // this machine alone.
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
}

/**
 * The link is written and its baseline is not, because the baseline file could
 * not be written. That has always ended this command with an error; it still
 * does, and the message now says what stands. A link that carries no baseline,
 * or whose file is not there, is no error, as before.
 */
function storeNotWritten(baseline: BaselineOutcome): number | undefined {
  if (baseline.recorded || baseline.cause !== "store-not-written") return undefined;
  process.stderr.write(`✗ ${baseline.reason}\n`);
  return EXIT.VALIDATION;
}

/** A refusal of the library, as this command has always printed it. */
function refused(result: {
  error: string;
  diagnostics?: Parameters<typeof printDiagnostics>[0];
}): number {
  if (result.diagnostics !== undefined) {
    printDiagnostics(result.diagnostics);
    process.stderr.write(`✗ ${result.error}\n`);
  } else {
    process.stderr.write(`✗ link failed: ${result.error}\n`);
  }
  return EXIT.VALIDATION;
}

async function runUpdate(
  args: Args,
  target: Target,
  base: { artifactId: string; uri: string; type: "implements" | "verifiedBy" },
): Promise<number> {
  const { repointLink } = await import("@rqml/core/link");
  const request: Parameters<typeof repointLink>[1] = { ...base };
  const edgeId = flagString(args, "id");
  if (edgeId !== undefined) request.edgeId = edgeId;
  const kind = flagString(args, "kind");
  if (kind !== undefined) request.kind = kind;
  const title = flagString(args, "title");
  if (title !== undefined) request.title = title;

  const result = repointLink(target, request);
  if (!result.ok) return refused(result);
  const failed = storeNotWritten(result.baseline);
  if (failed !== undefined) return failed;
  const baselineRecorded = result.baseline.recorded;

  if (args.json) {
    const report = {
      spec: result.specPath,
      mode: "update",
      edgeId: result.edgeId,
      type: base.type,
      artifactId: base.artifactId,
      uri: base.uri,
      previousUri: result.previousUri,
      baselineRecorded,
      ...unrecordedFields(result.baseline),
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const arrow = base.type === "implements" ? "←" : "→";
    const baseline = baselineRecorded ? ", baseline recorded" : "";
    process.stdout.write(
      `✓ ${base.artifactId} ${arrow} ${base.uri} (${result.edgeId}, ${base.type}, updated${baseline})\n${unrecordedLine(result.baseline)}`,
    );
  }
  return EXIT.OK;
}

/**
 * `rqml link --refresh <edge-id> ...` — re-record the drift baseline of each
 * edge named, for an artifact that was changed on purpose or has none yet
 * (REQ-LOOP-RELINK, REQ-CLI-REFRESH-SEVERAL). Edge-scoped on purpose: the spec
 * document is never touched, and no entry of an edge that is not named is
 * re-hashed. The edges go to the library in one call, which records all of
 * them or none; an edge named twice counts once.
 */
async function runRefresh(args: Args, edgeIds: string[]): Promise<number> {
  const { refreshBaselines } = await import("@rqml/core/link");
  const target = targetOf(args);
  const result = refreshBaselines(target, edgeIds);
  if (!result.ok) {
    process.stderr.write(`✗ refresh failed: ${result.error}\n`);
    return EXIT.VALIDATION;
  }
  const recorded = result.baselines.flatMap((baseline) =>
    baseline.recorded ? [baseline] : [],
  );
  const [only] = recorded;
  if (only === undefined || recorded.length !== result.baselines.length) {
    process.stderr.write("✗ refresh failed: no baseline was recorded\n");
    return EXIT.VALIDATION;
  }

  if (args.json) {
    // A fragment that resolves exactly is also recorded, so a later change
    // elsewhere in the file is reported as context rather than drift
    // (REQ-CORE-DRIFT-SCOPE). Say so: it is the difference between a red gate
    // and an advisory next time round.
    const entry = ({ edgeId, uri, hash, scope }: (typeof recorded)[number]) => ({
      edgeId,
      uri,
      hash,
      scope,
    });
    // One edge is reported as it always was; several as the list of them.
    const report =
      recorded.length === 1
        ? { spec: result.specPath, mode: "refresh", ...entry(only) }
        : { spec: result.specPath, mode: "refresh", baselines: recorded.map(entry) };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const { edgeId, uri, scope } of recorded) {
      const scoped = scope === "fragment" ? `, scoped to #${fragmentOf(uri)}` : "";
      process.stdout.write(`✓ baseline refreshed for ${edgeId} (${uri}${scoped})\n`);
    }
  }
  return EXIT.OK;
}

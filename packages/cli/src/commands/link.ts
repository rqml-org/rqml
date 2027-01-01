import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type LinkRequest, TRACE_TYPES, type TraceType, fragmentOf } from "@rqml/core";
import type { BaselineOutcome } from "@rqml/core/link";
import { printDiagnostics } from "../report.js";
import {
  type Args,
  EXIT,
  UsageError,
  flagString,
  parseArgs,
  resolveSpecPath,
  specArgs,
} from "../runtime.js";

const USAGE = `usage: rqml link <from> <to> [--type <traceType>] [--id <edge-id>] [--kind <k>] [--title <t>]
                 [--notes <why>] [--confidence <0-1>] [--tags <a,b>] [--by <who>] [--status <s>] [--spec <path>]
       rqml link <artifact-id> <uri> --update [--type implements|verifiedBy] [--id <edge-id>] [--kind <k>] [--title <t>] [--spec <path>]
       rqml link --refresh <edge-id> [<edge-id> ...] [--spec <path>]
       trace types: ${TRACE_TYPES.join(" ")}`;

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
  const args = parseArgs(rest);
  if (args.flags.has("refresh")) {
    const { edgeIds, json } = refreshRequest(rest);
    if (edgeIds.length === 0) throw new UsageError(USAGE);
    return runRefresh({ ...args, json }, edgeIds);
  }

  const [first, second] = args.positionals;
  if (first === undefined || second === undefined) throw new UsageError(USAGE);
  const type = flagString(args, "type") ?? "implements";
  if (!(TRACE_TYPES as readonly string[]).includes(type)) {
    throw new UsageError(`unknown link type "${type}" (${TRACE_TYPES.join("|")})`);
  }
  const update = args.flags.get("update") === true || args.flags.get("update") === "true";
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
    if (type !== "implements" && type !== "verifiedBy") {
      throw new UsageError("--update maintains implements/verifiedBy edges only");
    }
    // Legacy order is <artifact-id> <uri>; accept either order when it is
    // unambiguous which positional is the URI.
    const [artifactId, uri] =
      looksExternal(first) && !looksExternal(second) ? [second, first] : [first, second];
    // The new address is never an identifier, so a bare file name is a path
    // here, read from where it was typed like any other.
    const moved = addressFrom(uri, fromDir, specDir, { external: true });
    return runUpdate(args, target, { artifactId, uri: moved, type });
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
  if (confidence !== undefined) {
    const value = Number(confidence);
    if (!Number.isFinite(value)) {
      throw new UsageError(
        `--confidence must be a number between 0 and 1, got "${confidence}"`,
      );
    }
    request.confidence = value;
  }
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
 * No argument is passed over without a word (REQ-CLI-REFRESH-SEVERAL). The
 * reader of arguments that every command shares gives the word after any
 * option to that option, keeps one value for an option that stands twice, and
 * keeps an option it does not know without a word. Each of the three leaves
 * an edge as it is and says nothing. So the refresh reads its arguments
 * itself: `--refresh` may stand more than once, `--json` takes no value, an
 * option the refresh does not read is refused, and so is `--spec` or
 * `--base-dir` given twice.
 */
function refreshRequest(rest: string[]): { edgeIds: string[]; json: boolean } {
  const edgeIds: string[] = [];
  const seen = new Set<string>();
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i] as string;
    if (!word.startsWith("--")) {
      edgeIds.push(word);
      continue;
    }
    const eq = word.indexOf("=");
    const name = eq === -1 ? word.slice(2) : word.slice(2, eq);
    const value = eq === -1 ? undefined : word.slice(eq + 1);
    if (name === "refresh") {
      if (value !== undefined) edgeIds.push(value);
    } else if (name === "json") {
      if (value !== undefined && value !== "true" && value !== "false") {
        throw new UsageError(`--json takes no value, and was given "${value}"\n${USAGE}`);
      }
      json = value !== "false";
    } else if (REFRESH_VALUE_OPTIONS.has(name)) {
      if (seen.has(name)) {
        throw new UsageError(`--${name} is given twice\n${USAGE}`);
      }
      seen.add(name);
      // The word after it is its value, as the shared reader takes it.
      const next = rest[i + 1];
      if (value === undefined && next !== undefined && !next.startsWith("-")) i++;
    } else {
      throw new UsageError(`--refresh does not take the option --${name}\n${USAGE}`);
    }
  }
  return { edgeIds, json };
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

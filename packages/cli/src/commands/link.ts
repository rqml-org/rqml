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
       rqml link --refresh <edge-id> [--spec <path>]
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
 * `--refresh <edge-id>` only the baseline entry is re-recorded
 * (REQ-LOOP-RELINK). The spec file is only written when the edited document
 * still validates. Each of the three is one operation of `@rqml/core/link`
 * (REQ-CORE-LINK-BASELINE): this command holds no order of steps of its own,
 * it turns arguments into a request and a result into output and an exit code.
 */
export async function runLink(rest: string[]): Promise<number> {
  const args = parseArgs(rest);
  if (args.flags.has("refresh")) {
    const edgeId = flagString(args, "refresh");
    if (edgeId === undefined) throw new UsageError(USAGE);
    return runRefresh(args, edgeId);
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
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const baseline = baselineRecorded ? ", baseline recorded" : "";
    process.stdout.write(
      `✓ ${result.from} —${type}→ ${result.to} (${result.edgeId}, ${statusValue}${baseline})\n`,
    );
  }
  return EXIT.OK;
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
    };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const arrow = base.type === "implements" ? "←" : "→";
    const baseline = baselineRecorded ? ", baseline recorded" : "";
    process.stdout.write(
      `✓ ${base.artifactId} ${arrow} ${base.uri} (${result.edgeId}, ${base.type}, updated${baseline})\n`,
    );
  }
  return EXIT.OK;
}

/**
 * `rqml link --refresh <edge-id>` — re-record the drift baseline for one
 * intentionally changed artifact (REQ-LOOP-RELINK). Edge-scoped on purpose:
 * the spec document is never touched, and no other entry is re-hashed.
 */
async function runRefresh(args: Args, edgeId: string): Promise<number> {
  const { refreshBaselines } = await import("@rqml/core/link");
  const target = targetOf(args);
  const result = refreshBaselines(target, edgeId);
  if (!result.ok) {
    process.stderr.write(`✗ refresh failed: ${result.error}\n`);
    return EXIT.VALIDATION;
  }
  const [baseline] = result.baselines;
  if (baseline === undefined || !baseline.recorded) {
    process.stderr.write("✗ refresh failed: no baseline was recorded\n");
    return EXIT.VALIDATION;
  }
  const { uri, hash, scope } = baseline;

  if (args.json) {
    // A fragment that resolves exactly is also recorded, so a later change
    // elsewhere in the file is reported as context rather than drift
    // (REQ-CORE-DRIFT-SCOPE). Say so: it is the difference between a red gate
    // and an advisory next time round.
    const report = { spec: result.specPath, mode: "refresh", edgeId, uri, hash, scope };
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const scoped = scope === "fragment" ? `, scoped to #${fragmentOf(uri)}` : "";
    process.stdout.write(`✓ baseline refreshed for ${edgeId} (${uri}${scoped})\n`);
  }
  return EXIT.OK;
}

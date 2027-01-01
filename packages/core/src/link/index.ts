/**
 * A link together with its baseline, in one place (REQ-CORE-LINK-BASELINE,
 * ADR-0027). The CLI, the MCP server, and any other caller that records links
 * take these operations from here, so none of them holds the order of the
 * steps itself: read the spec, make the edit, validate the result, read the
 * baseline store, hash the linked file, write the spec, write the store.
 * Nothing is written before all that comes before the first write has
 * succeeded.
 *
 * Published as `@rqml/core/link` and not from the `.` entry, because these
 * operations validate and so load the libxml2 WASM runtime (ADR-0013). The
 * edits on the text alone (`appendTraceEdge`, `updateTraceEdge`,
 * `removeTraceEdge`) are in the `.` entry.
 *
 * No operation throws for a refusal. Each returns what it did, or why it did
 * nothing. That holds for a file that cannot be read or written, for a
 * document that the validator cannot take, and for an address that this
 * machine cannot read as the address of a file (ADR-0028).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  type ImplementsLink,
  type LinkedArtifact,
  decodeBaselineEntry,
  implementsLinks,
  isDrift,
  linkStatus,
  linkedArtifact,
  measureLink,
  readBaselineStore,
  writeBaselineStore,
} from "../check/drift.js";
import {
  type LinkRequest,
  type RemoveTraceEdgeRequest,
  type UpdateLinkRequest,
  appendTraceEdge,
  endpointForm,
  removeTraceEdge,
  updateTraceEdge,
} from "../edit/link.js";
import type { Diagnostic } from "../model/diagnostic.js";
import type { RqmlDocument } from "../model/types.js";
import { parse } from "../parse/parse.js";
import { validate } from "../validate/index.js";

/** What the caller of {@link addressFrom} knows of the text it passes. */
export interface AddressFromOptions {
  /**
   * The text names an artifact outside the spec and never an element of it:
   * the new address of a repoint. A bare file name is then read as a path.
   */
  external?: boolean;
}

/**
 * The address that names, from the directory of a spec file, what an endpoint
 * typed on a command line names from another directory (ADR-0029, point 9).
 *
 * An address in a spec resolves against the directory of the spec file. A path
 * on a command line is read from the directory the command works in. Where the
 * two directories differ, a path has to be written as another text to name the
 * same file (REQ-CLI-LINK-SPEC-DIRECTORY).
 *
 * The endpoint is returned as given where it is an identifier by its form,
 * where it carries a scheme, where it is an absolute path, and where the two
 * directories are the same. Otherwise the result is the path from `specDir`,
 * with "/" between its parts, with "./" in front where it would otherwise read
 * as an identifier or as an address with a scheme, and with its "#fragment"
 * kept. Which form an endpoint has is the rule of the link edit
 * ({@link endpointForm}).
 *
 * A bare file name has the form of an identifier, and in a new link it is one.
 * Where the caller knows that the text names an artifact outside the spec, as
 * the new address of a repoint does, it says so with `external`, and the name
 * is then a path like any other.
 *
 * Reads no file: the result is the same whether the file exists or not. Give
 * both directories by the names they have on disk where it matters that two
 * spellings of one directory are taken for one.
 */
export function addressFrom(
  endpoint: string,
  fromDir: string,
  specDir: string,
  options: AddressFromOptions = {},
): string {
  const form = endpointForm(endpoint);
  if (form === "empty" || form === "address") return endpoint;
  if (form === "identifier" && options.external !== true) return endpoint;
  const value = endpoint.trim();
  const hash = value.indexOf("#");
  const path = hash === -1 ? value : value.slice(0, hash);
  const fragment = hash === -1 ? "" : value.slice(hash);
  if (path === "" || isAbsolute(path)) return endpoint;
  const from = resolve(fromDir);
  const to = resolve(specDir);
  if (from === to) return endpoint;
  const moved = relative(to, resolve(from, path)).split(sep).join("/");
  // "./" in front of what would otherwise read as something else than a path:
  // a bare name as an identifier, a first part with a colon in it as a scheme.
  const asPath = moved.includes("/") && endpointForm(moved) === "path";
  return `${asPath ? moved : `./${moved}`}${fragment}`;
}

/** What recording a link asks for: the request of `appendTraceEdge`. */
export type RecordLinkRequest = LinkRequest;
/** What repointing a link asks for: the request of `updateTraceEdge`. */
export type RepointLinkRequest = UpdateLinkRequest;
/** What removing a link asks for: the request of `removeTraceEdge`. */
export type RemoveLinkRequest = RemoveTraceEdgeRequest;

/** The files an operation works on. */
export interface LinkTarget {
  /** The path of the spec file. */
  specPath: string;
  /**
   * The directory that code links resolve against, which also holds the
   * baseline store. The directory of the spec file when omitted.
   */
  baseDir?: string;
}

/** What became of the baseline of one edge. */
export type BaselineOutcome =
  | {
      edgeId: string;
      recorded: true;
      /** The artifact the edge names. */
      uri: string;
      /** The value recorded in the store. */
      hash: string;
      /** Whether the value also holds the hash of the fragment the locator names. */
      scope: "file" | "fragment";
    }
  | {
      edgeId: string;
      recorded: false;
      /**
       * Why none was recorded: the edge is not one that carries a baseline, or
       * the baseline store could not be written after the spec was. Only the
       * last is a fault.
       */
      cause: "no-such-edge" | "no-baseline" | "store-not-written";
      /** The same in words. */
      reason: string;
    }
  | {
      edgeId: string;
      recorded: false;
      /** The edge carries a baseline, and its artifact cannot be hashed. */
      cause: "unhashable";
      /** Why it cannot, worded for what the address names. */
      reason: string;
      /** What the address of the link names (ADR-0031, point 5). */
      artifact: UnhashableArtifact;
      /**
       * Whether the check fails on the link as it stands. It is the judgement
       * of the check itself, against the baseline store as the operation left
       * it (REQ-LOOP-LINK-UNRECORDED).
       */
      checkFails: boolean;
    };

/** Why an edge has no baseline to record. */
export type NoBaseline = "no-such-edge" | "no-baseline" | "unhashable";

/**
 * What the address of a link names where its content cannot be recorded: a
 * file that is not there, a directory, a file that is there and cannot be
 * read, or no file on this machine (an address with a scheme other than
 * `file:`).
 */
export type UnhashableArtifact =
  | "missing-file"
  | "directory"
  | "unreadable-file"
  | "not-a-file";

/** The file that an operation could not read or write. */
export type FileFault =
  | "spec-not-read"
  | "spec-not-written"
  | "store-not-read"
  | "store-not-written";

/** An operation that did nothing, and why. */
export interface LinkRefusal {
  ok: false;
  error: string;
  /**
   * Where a file is the reason: which one, and whether it could not be read
   * or not be written. Absent where the request or the document is the reason.
   */
  cause?: FileFault;
  /** The findings of the validator, where the result of the edit did not validate. */
  diagnostics?: Diagnostic[];
  /**
   * In a refresh: each edge that cannot be refreshed, with its reason, and
   * with what its address names where that is the reason.
   */
  edges?: {
    edgeId: string;
    cause: NoBaseline;
    reason: string;
    artifact?: UnhashableArtifact;
  }[];
}

export type RecordLinkResult =
  | {
      ok: true;
      specPath: string;
      edgeId: string;
      /** The text of the new edge. */
      edgeXml: string;
      from: string;
      to: string;
      baseline: BaselineOutcome;
    }
  | LinkRefusal;

export type RepointLinkResult =
  | {
      ok: true;
      specPath: string;
      edgeId: string;
      /** The text of the edge after the repoint. */
      edgeXml: string;
      previousUri: string;
      baseline: BaselineOutcome;
    }
  | LinkRefusal;

export type RefreshBaselinesResult =
  | { ok: true; specPath: string; baselines: BaselineOutcome[] }
  | LinkRefusal;

export type RemoveLinkResult =
  | {
      ok: true;
      specPath: string;
      edgeId: string;
      /** The text of the edge that was taken out. */
      edgeXml: string;
      /**
       * What became of the edge's entry in the baseline store: taken out; none
       * to take out (the store holds none, or the edge is not one that carries
       * a baseline, and then the store is not read); or kept because the store
       * could not be written.
       */
      entry: "removed" | "none" | "kept";
      /** Why the entry was kept. */
      reason?: string;
    }
  | LinkRefusal;

const refuse = (error: string, more: Partial<LinkRefusal> = {}): LinkRefusal => ({
  ok: false,
  error,
  ...more,
});

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Spec {
  path: string;
  baseDir: string;
  xml: string;
}

/**
 * Reads the spec file. Where the operation goes on to write the file
 * (`toWrite`), the bytes must be UTF-8: a byte that is not would come back as
 * another character, in a part of the file that the edit did not name.
 */
function readSpec(target: LinkTarget, toWrite: boolean): Spec | LinkRefusal {
  if (typeof target !== "object" || target === null) {
    return refuse("no spec file is named");
  }
  if (typeof target.specPath !== "string" || target.specPath.trim() === "") {
    return refuse("no spec file is named");
  }
  const given = target.baseDir ?? undefined;
  if (given !== undefined && typeof given !== "string") {
    return refuse("the directory that links resolve against is named by its path");
  }
  const path = resolve(target.specPath);
  const baseDir = resolve(given ?? dirname(path));
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    return refuse(`the spec file ${path} cannot be read: ${reasonOf(error)}`, {
      cause: "spec-not-read",
    });
  }
  if (!toWrite) return { path, baseDir, xml: bytes.toString("utf8") };
  try {
    // A byte order mark stays where it is, as the first character of the text.
    const xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return { path, baseDir, xml };
  } catch {
    return refuse(
      `the spec file ${path} is not UTF-8 text, and an edit would change the bytes that are not; nothing written`,
    );
  }
}

function isRefusal(value: object): value is LinkRefusal {
  return "ok" in value && value.ok === false;
}

/** The result of an edit, validated, or the refusal that says why it is not written. */
function validated(xml: string, invalid: string): LinkRefusal | undefined {
  let validation: ReturnType<typeof validate>;
  try {
    validation = validate(xml);
  } catch (error) {
    return refuse(
      `the document cannot be validated (${reasonOf(error)}); nothing written`,
    );
  }
  return validation.valid
    ? undefined
    : refuse(`${invalid}; nothing written`, { diagnostics: validation.diagnostics });
}

/** The implements link of a document under an edge id, where it has one. */
function linkOf(document: RqmlDocument, edgeId: string): ImplementsLink | undefined {
  return implementsLinks(document).find((link) => link.edgeId === edgeId);
}

/** Why an edge that is no implements link with an external locator has no baseline. */
function noBaselineOf(
  document: RqmlDocument,
  edgeId: string,
): { cause: "no-such-edge" | "no-baseline"; reason: string } {
  return document.trace.some((edge) => edge.id === edgeId)
    ? {
        cause: "no-baseline",
        reason: "only an implements edge with an external locator carries a baseline",
      }
    : { cause: "no-such-edge", reason: "no trace edge with this id exists" };
}

type Measured =
  | { hash: string; uri: string; scope: "file" | "fragment" }
  | { cause: "unhashable"; reason: string; address: "not-read" }
  | {
      cause: "unhashable";
      reason: string;
      address: "read";
      artifact: UnhashableArtifact;
    };

/**
 * The baseline value of a link as its artifact is now, or why it has none:
 * what the address names has no content that can be recorded (`address:
 * "read"`, with what it names), or the address itself cannot be read as the
 * address of a file on this machine (`"not-read"`), which the check could not
 * read either.
 */
function measure(link: ImplementsLink, baseDir: string): Measured {
  let artifact: LinkedArtifact;
  try {
    artifact = linkedArtifact(link.uri, baseDir);
  } catch (error) {
    return {
      cause: "unhashable",
      reason: `"${link.uri}" cannot be read as the address of a file (${reasonOf(error)})`,
      address: "not-read",
    };
  }
  const none = (what: UnhashableArtifact, reason: string): Measured => ({
    cause: "unhashable",
    reason: `"${link.uri}" ${reason}`,
    address: "read",
    artifact: what,
  });
  if (artifact.kind === "not-a-file") {
    return none("not-a-file", "names no file on this machine");
  }
  if (artifact.kind === "missing") {
    return none("missing-file", "names a file that is not there");
  }
  if (artifact.kind === "directory") {
    return none(
      "directory",
      "names a directory, and a directory has no content to record; the link has to name a file",
    );
  }
  const hash = measureLink(link, baseDir);
  if (hash === undefined) {
    return none(
      "unreadable-file",
      `names a file that cannot be read${unreadable(artifact.path)}`,
    );
  }
  const scope = decodeBaselineEntry(hash)?.spanHash !== undefined ? "fragment" : "file";
  return { hash, uri: link.uri, scope };
}

/** Why a file that is there cannot be read, in brackets, where the system says. */
function unreadable(path: string): string {
  try {
    readFileSync(path);
    return "";
  } catch (error) {
    return ` (${reasonOf(error)})`;
  }
}

/** Writes the spec file, or says why it is not written. */
function writeSpec(spec: Spec, xml: string): LinkRefusal | undefined {
  try {
    writeFileSync(spec.path, xml);
    return undefined;
  } catch (error) {
    return refuse(`the spec file ${spec.path} cannot be written: ${reasonOf(error)}`, {
      cause: "spec-not-written",
    });
  }
}

/**
 * What a new link and a repoint have in common once the edit is made, in the
 * one order there is (ADR-0027, point 8): validate the result, read the store,
 * hash the file, write the spec, write the store.
 *
 * An edge that carries no baseline has nothing in the store, so the store is
 * not read for it and its state cannot stop the link (ADR-0028). Where the
 * file of an edge that carries one cannot be hashed, the store is not written:
 * an entry that stands under the id of a repointed edge stays, so that a file
 * which appears later is compared with what was last accepted and is not
 * passed unseen. A store that cannot be written after the spec was written is
 * told in the outcome and not thrown (ADR-0027, point 9).
 */
function writeLink(
  spec: Spec,
  edit: { xml: string; edgeId: string },
): BaselineOutcome | LinkRefusal {
  const { edgeId } = edit;
  const invalid = validated(edit.xml, "link would invalidate the document");
  if (invalid !== undefined) return invalid;
  const parsed = parse(edit.xml);
  if (!parsed.ok) {
    return refuse(`edit produced an unparseable document: ${parsed.error.message}`);
  }
  const link = linkOf(parsed.document, edgeId);
  if (link === undefined) {
    const unwritten = writeSpec(spec, edit.xml);
    if (unwritten !== undefined) return unwritten;
    return { edgeId, recorded: false, ...noBaselineOf(parsed.document, edgeId) };
  }

  const store = readBaselineStore(spec.baseDir);
  if (!store.ok) {
    return refuse(`${store.error}; no link written`, { cause: "store-not-read" });
  }
  const measured = measure(link, spec.baseDir);
  if ("address" in measured && measured.address === "not-read") {
    return refuse(`${measured.reason}; no link written`);
  }

  const unwritten = writeSpec(spec, edit.xml);
  if (unwritten !== undefined) return unwritten;
  if ("address" in measured) {
    const stays = Object.hasOwn(store.entries, edgeId)
      ? "; the baseline recorded for this edge before stays"
      : "";
    return {
      edgeId,
      recorded: false,
      cause: measured.cause,
      reason: `${measured.reason}${stays}`,
      artifact: measured.artifact,
      // The store is as it was, so this is what the check finds next.
      checkFails: isDrift(linkStatus(link, spec.baseDir, store.entries)),
    };
  }
  try {
    writeBaselineStore(spec.baseDir, { ...store.entries, [edgeId]: measured.hash });
  } catch (error) {
    return {
      edgeId,
      recorded: false,
      cause: "store-not-written",
      reason: `the link is written, and the baseline store cannot be written: ${reasonOf(error)}`,
    };
  }
  return { edgeId, recorded: true, ...measured };
}

/**
 * Record a link: append the trace edge to the spec file and record the drift
 * baseline of the linked artifact where the edge carries one.
 */
export function recordLink(
  target: LinkTarget,
  request: RecordLinkRequest,
): RecordLinkResult {
  const spec = readSpec(target, true);
  if (isRefusal(spec)) return spec;
  const edit = appendTraceEdge(spec.xml, request);
  if (!edit.ok) return refuse(edit.error);
  const baseline = writeLink(spec, edit);
  if ("ok" in baseline) return baseline;
  return {
    ok: true,
    specPath: spec.path,
    edgeId: edit.edgeId,
    edgeXml: edit.edgeXml,
    from: edit.from,
    to: edit.to,
    baseline,
  };
}

/**
 * Repoint a link: replace the external locator of an implements or verifiedBy
 * edge and record the baseline of the artifact it names now.
 */
export function repointLink(
  target: LinkTarget,
  request: RepointLinkRequest,
): RepointLinkResult {
  const spec = readSpec(target, true);
  if (isRefusal(spec)) return spec;
  const edit = updateTraceEdge(spec.xml, request);
  if (!edit.ok) return refuse(edit.error);
  const baseline = writeLink(spec, edit);
  if ("ok" in baseline) return baseline;
  return {
    ok: true,
    specPath: spec.path,
    edgeId: edit.edgeId,
    edgeXml: edit.edgeXml,
    previousUri: edit.previousUri,
    baseline,
  };
}

/**
 * Re-record the baseline of one or of several edges for the present content of
 * their artifacts. The spec file is read and never written. Made for all the
 * edges named or for none.
 */
export function refreshBaselines(
  target: LinkTarget,
  edgeIds: string | readonly string[],
): RefreshBaselinesResult {
  const spec = readSpec(target, false);
  if (isRefusal(spec)) return spec;
  const named = typeof edgeIds === "string" ? [edgeIds] : edgeIds;
  if (!Array.isArray(named) || named.some((id) => typeof id !== "string")) {
    return refuse("the edges to refresh are named by their ids");
  }
  const ids = [...new Set(named as string[])];
  if (ids.length === 0) return refuse("no edge is named for the refresh");
  const parsed = parse(spec.xml);
  if (!parsed.ok) return refuse(parsed.error.message);

  const measured = ids.map((edgeId) => {
    const link = linkOf(parsed.document, edgeId);
    return {
      edgeId,
      ...(link === undefined
        ? noBaselineOf(parsed.document, edgeId)
        : measure(link, spec.baseDir)),
    };
  });
  const edges = measured.flatMap((one) => {
    if (!("reason" in one)) return [];
    const { edgeId, cause, reason } = one;
    return "artifact" in one
      ? [{ edgeId, cause, reason, artifact: one.artifact }]
      : [{ edgeId, cause, reason }];
  });
  if (edges.length > 0) {
    const first = edges[0];
    const what =
      first?.cause === "unhashable"
        ? first.reason
        : `no implements edge "${first?.edgeId}" with an external locator exists (only implements edges carry baselines)`;
    return refuse(
      ids.length === 1
        ? what
        : `${edges.length} of the ${ids.length} edges cannot be refreshed, so none is: ${edges.map((edge) => `${edge.edgeId} (${edge.reason})`).join("; ")}`,
      { edges },
    );
  }

  const store = readBaselineStore(spec.baseDir);
  if (!store.ok) {
    return refuse(`${store.error}; no baseline recorded`, { cause: "store-not-read" });
  }
  // Without a prototype, so that an edge id is an entry and nothing else,
  // whatever it is spelled like.
  const entries: Record<string, unknown> = Object.assign(
    Object.create(null),
    store.entries,
  );
  const baselines: BaselineOutcome[] = [];
  for (const one of measured) {
    if ("reason" in one) continue;
    entries[one.edgeId] = one.hash;
    baselines.push({ ...one, recorded: true });
  }
  try {
    writeBaselineStore(spec.baseDir, entries);
  } catch (error) {
    return refuse(
      `the baseline store cannot be written: ${reasonOf(error)}; nothing recorded`,
      { cause: "store-not-written" },
    );
  }
  return { ok: true, specPath: spec.path, baselines };
}

/**
 * Remove a link: take the trace edge out of the spec file and its entry out of
 * the baseline store.
 */
export function removeLink(
  target: LinkTarget,
  request: RemoveLinkRequest,
): RemoveLinkResult {
  const spec = readSpec(target, true);
  if (isRefusal(spec)) return spec;
  const edit = removeTraceEdge(spec.xml, request);
  if (!edit.ok) return refuse(edit.error);
  const invalid = validated(
    edit.xml,
    "the document does not validate with the link removed",
  );
  if (invalid !== undefined) return invalid;
  const done = {
    ok: true,
    specPath: spec.path,
    edgeId: edit.edgeId,
    edgeXml: edit.edgeXml,
  } as const;

  // Whether the edge was one that carries a baseline: only then has the store
  // a part in the removal, as in the two operations that write a link.
  const before = parse(spec.xml);
  if (!before.ok || linkOf(before.document, edit.edgeId) === undefined) {
    const unwritten = writeSpec(spec, edit.xml);
    return unwritten ?? { ...done, entry: "none" };
  }
  const store = readBaselineStore(spec.baseDir);
  if (!store.ok) {
    return refuse(`${store.error}; no link removed`, { cause: "store-not-read" });
  }

  const unwritten = writeSpec(spec, edit.xml);
  if (unwritten !== undefined) return unwritten;
  if (!Object.hasOwn(store.entries, edit.edgeId)) return { ...done, entry: "none" };
  const { [edit.edgeId]: _gone, ...rest } = store.entries;
  try {
    writeBaselineStore(spec.baseDir, rest);
  } catch (error) {
    return {
      ...done,
      entry: "kept",
      reason: `the link is removed, and the baseline store cannot be written: ${reasonOf(error)}`,
    };
  }
  return { ...done, entry: "removed" };
}

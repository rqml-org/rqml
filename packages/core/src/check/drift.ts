import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "../model/diagnostic.js";
import type { RqmlDocument } from "../model/types.js";
import { fragmentHashForUri, fragmentOf } from "./fragment.js";

/** An `implements` edge whose code-side endpoint is an external locator. */
export interface ImplementsLink {
  edgeId: string;
  /** The local (requirement) endpoint id, when the edge has one. */
  requirementId?: string;
  /** The external artifact URI: a file, symbol (`path#symbol`), or test URI. */
  uri: string;
}

/**
 * State of a linked artifact. Without a baseline the default filesystem
 * resolver tells `present` from `missing` and nothing else. With a baseline it
 * also returns `changed` (the artifact exists but differs since the
 * requirement was last approved, per REQ-CORE-DRIFT) and `unrecorded` (the
 * artifact exists and the baseline holds no entry for the edge, so there is
 * nothing to compare it with, per REQ-CORE-CHECK-UNRECORDED). A directory is
 * `unrecorded` whatever the baseline holds: it has no content that an entry
 * could be the record of.
 *
 * `context-changed` is the one non-`present` status that is not drift: the file
 * changed, but the locator names a fragment whose content is provably identical,
 * so the declared evidence did not move (REQ-CORE-DRIFT-SCOPE). It can only ever
 * soften an alarm the whole-file hash already raised.
 */
export type ArtifactStatus =
  | "present"
  | "missing"
  | "changed"
  | "unrecorded"
  | "context-changed";

export interface DriftFinding extends ImplementsLink {
  status: Exclude<ArtifactStatus, "present">;
}

export interface DriftReport {
  /** Every `implements` link with an external endpoint, sorted by edge id. */
  links: ImplementsLink[];
  /**
   * Links whose artifact is missing, has changed, or has no recorded baseline,
   * sorted by edge id. Drift: each fails the check at every level.
   */
  drifted: DriftFinding[];
  /**
   * Links whose file changed around an unchanged fragment, sorted by edge id.
   * Kept out of {@link drifted} so existing consumers' blocking logic is
   * unchanged; callers that want the stricter reading (certified) block on this
   * list as well (REQ-CORE-DRIFT-SCOPE).
   */
  contextChanged: DriftFinding[];
  diagnostics: Diagnostic[];
}

export interface DriftOptions {
  /** Base directory relative `file:`/path locators resolve against. Defaults to `process.cwd()`. */
  baseDir?: string;
  /**
   * Recorded content hashes per implements edge (REQ-CORE-DRIFT-BASELINE).
   * When given, the default resolver reports `changed` for a link whose
   * artifact exists but no longer matches its recorded hash, and `unrecorded`
   * for a link whose artifact exists and has no entry
   * (REQ-CORE-CHECK-UNRECORDED). A baseline without entries is one as well:
   * every link to an artifact that exists is then `unrecorded`. Without a
   * baseline the resolver judges existence only (ADR-0031, point 4).
   *
   * The entries are taken as a baseline store holds them, so a value may be
   * of any kind. An entry belongs to an edge only where it is held under the
   * identifier of that edge itself, and an entry that is not a text in a form
   * this version reads counts as a recorded hash that the artifact does not
   * match (REQ-CORE-CHECK-STORE-READ, ADR-0029).
   */
  baseline?: Readonly<Record<string, unknown>>;
  /**
   * Pluggable artifact resolver. Injected in tests and non-filesystem hosts so
   * drift detection stays deterministic and side-effect-free by default
   * (REQ-CORE-DRIFT, REQ-CORE-NO-LLM). Defaults to a filesystem existence check
   * plus a comparison with the baseline when one is given.
   */
  resolve?: (link: ImplementsLink) => ArtifactStatus;
}

/**
 * Recorded content hashes per implements-edge id, written when a link is
 * created or its requirement approved (REQ-CORE-DRIFT-BASELINE).
 *
 * Values stay flat strings — see {@link decodeBaselineEntry} for why the
 * fragment-scoped form is a prefixed string rather than a nested object.
 */
export type DriftBaseline = Record<string, string>;

/** Conventional baseline location, relative to the project base directory. */
export const BASELINE_PATH = ".rqml/baseline.json";

/** What one baseline value records about an artifact. */
export interface BaselineEntry {
  /** sha256 of the whole file: always present, always the detector. */
  fileHash: string;
  /** sha256 of the fragment's canonical content, when the locator named one. */
  spanHash?: string;
}

/** Marks a value that carries a fragment hash as well as a file hash. */
const SCOPED_PREFIX = "f1:";
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Render a baseline entry. Whole-file scope keeps the bare hash it has always
 * been, so no existing baseline needs migrating and no existing reader changes.
 */
export function encodeBaselineEntry(entry: BaselineEntry): string {
  return entry.spanHash === undefined
    ? entry.fileHash
    : `${SCOPED_PREFIX}${entry.spanHash}:${entry.fileHash}`;
}

/**
 * Read a baseline value, or `undefined` when it is not a form this version
 * understands — which callers must treat as drift, never as a pass.
 *
 * The scoped form is a prefixed string rather than a nested object so that an
 * older `@rqml/core` degrades safely: {@link loadBaseline} keeps only string
 * values, so an object envelope would be dropped, leaving that edge with no
 * recorded hash at all and reporting it as present. A string it cannot parse
 * simply fails to equal the file's sha256, and the edge is reported as changed
 * (ADR-0018).
 */
export function decodeBaselineEntry(value: string): BaselineEntry | undefined {
  if (SHA256_HEX.test(value)) return { fileHash: value };
  if (!value.startsWith(SCOPED_PREFIX)) return undefined;
  const [spanHash, fileHash, ...extra] = value.slice(SCOPED_PREFIX.length).split(":");
  if (extra.length > 0 || spanHash === undefined || fileHash === undefined)
    return undefined;
  if (!SHA256_HEX.test(spanHash) || !SHA256_HEX.test(fileHash)) return undefined;
  return { fileHash, spanHash };
}

function hashFileAt(filePath: string): string | undefined {
  try {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex");
  } catch {
    return undefined;
  }
}

/**
 * Everything worth recording about one artifact: the whole-file hash, plus the
 * fragment hash when the locator names a fragment that resolves exactly.
 */
function measure(uri: string, filePath: string): BaselineEntry | undefined {
  const fileHash = hashFileAt(filePath);
  if (fileHash === undefined) return undefined;
  const spanHash = fragmentHashForUri(uri, filePath);
  return spanHash === undefined ? { fileHash } : { fileHash, spanHash };
}

/**
 * Hash every filesystem-resolvable implements link of the document, producing
 * the baseline that future drift runs compare against. Deterministic for a
 * given document and filesystem state.
 */
export function computeBaseline(
  doc: RqmlDocument,
  options: { baseDir?: string } = {},
): DriftBaseline {
  const baseDir = options.baseDir ?? process.cwd();
  const baseline: DriftBaseline = {};
  for (const link of implementsLinks(doc)) {
    const value = measureLink(link, baseDir);
    if (value !== undefined) baseline[link.edgeId] = value;
  }
  return baseline;
}

/**
 * The baseline value of one link for its artifact as it is now, or nothing
 * where the artifact is not a file that can be read. Reads that one file and
 * no other.
 */
export function measureLink(link: ImplementsLink, baseDir: string): string | undefined {
  const filePath = filePathFromUri(link.uri, baseDir);
  if (filePath === undefined) return undefined;
  const entry = measure(link.uri, filePath);
  return entry === undefined ? undefined : encodeBaselineEntry(entry);
}

/**
 * The baseline store as the link operations and the check read it (ADR-0027,
 * point 10; ADR-0029).
 */
export type BaselineStore =
  | { ok: true; present: boolean; entries: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Read the baseline store under `baseDir`, for the link operations that change
 * it and for the check that compares against it (ADR-0029). A store that
 * is not there is empty. A store that is there and cannot be read as a JSON
 * object is an error and not an empty store: a write that took it for empty
 * would replace it, and every recorded hash in it would be lost, and a check
 * that took it for empty would pass every changed file. An entry in a
 * form this version does not know is kept as it was read.
 */
export function readBaselineStore(baseDir: string): BaselineStore {
  const path = join(baseDir, BASELINE_PATH);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { ok: true, present: false, entries: {} };
    }
    return {
      ok: false,
      error: `the baseline store ${path} cannot be read: ${reason(error)}`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      error: `the baseline store ${path} cannot be read as JSON (${reason(error)}); repair the file first`,
    };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      error: `the baseline store ${path} does not hold a JSON object; repair the file first`,
    };
  }
  return { ok: true, present: true, entries: { ...parsed } };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Write the entries of a baseline store with sorted keys, as {@link saveBaseline} does. */
export function writeBaselineStore(
  baseDir: string,
  entries: Record<string, unknown>,
): void {
  const path = join(baseDir, BASELINE_PATH);
  mkdirSync(dirname(path), { recursive: true });
  const sorted = Object.fromEntries(
    Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * Read the baseline store under `baseDir`, or `undefined` when absent/invalid.
 *
 * This reader cannot tell a store that is not there from one that cannot be
 * read, and it drops every entry that is not a text. The check does not use
 * it: it reads the store with {@link readBaselineStore}, as the link
 * operations do (ADR-0029). It stays for callers that want the texts alone.
 */
export function loadBaseline(baseDir: string): DriftBaseline | undefined {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(baseDir, BASELINE_PATH), "utf8"),
    );
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    const out: DriftBaseline = {};
    for (const [edgeId, hash] of Object.entries(parsed)) {
      if (typeof hash === "string") out[edgeId] = hash;
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Write the baseline store with sorted keys so repeated saves diff cleanly. */
export function saveBaseline(baseDir: string, baseline: DriftBaseline): void {
  writeBaselineStore(baseDir, baseline);
}

/** Extract every `implements` edge that links a requirement to external code. */
export function implementsLinks(doc: RqmlDocument): ImplementsLink[] {
  const out: ImplementsLink[] = [];
  for (const edge of doc.trace) {
    if (edge.type !== "implements") continue;
    const external =
      edge.from.kind === "external"
        ? edge.from
        : edge.to.kind === "external"
          ? edge.to
          : undefined;
    if (external === undefined) continue;
    const local =
      edge.from.kind === "local"
        ? edge.from.id
        : edge.to.kind === "local"
          ? edge.to.id
          : undefined;
    const link: ImplementsLink = { edgeId: edge.id, uri: external.uri };
    if (local !== undefined) link.requirementId = local;
    out.push(link);
  }
  return out.sort((a, b) => a.edgeId.localeCompare(b.edgeId));
}

/**
 * What the address of a link names on this machine: no file at all (an address
 * with a scheme other than `file:`), a file that is not there, a directory, or
 * a file.
 */
export type LinkedArtifact =
  | { kind: "not-a-file" }
  | { kind: "missing" | "directory" | "file"; path: string };

/**
 * Read the address of a link as the check reads it. The check and the link
 * operations both go through this one function, so they tell the four cases
 * apart in the same way (ADR-0031, point 5).
 *
 * @throws where the address cannot be read as the address of a file on this
 *   machine, as a `file:` URL with a host cannot.
 */
export function linkedArtifact(uri: string, baseDir: string): LinkedArtifact {
  const path = filePathFromUri(uri, baseDir);
  if (path === undefined) return { kind: "not-a-file" };
  if (!existsSync(path)) return { kind: "missing", path };
  return { kind: isDirectory(path) ? "directory" : "file", path };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolve an artifact URI to a local filesystem path, or `undefined` if the URI
 * is not filesystem-checkable (e.g. `urn:`, `https:`). The fragment of a
 * `path#symbol` locator is dropped — existence is checked at file granularity.
 */
function filePathFromUri(uri: string, baseDir: string): string | undefined {
  const noFragment = uri.split("#")[0] ?? uri;
  if (noFragment.startsWith("file://")) return fileURLToPath(noFragment);
  if (noFragment.startsWith("file:")) {
    const path = noFragment.slice("file:".length);
    return isAbsolute(path) ? path : resolvePath(baseDir, path);
  }
  // A bare relative or absolute path (no scheme).
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(noFragment)) {
    return isAbsolute(noFragment) ? noFragment : resolvePath(baseDir, noFragment);
  }
  return undefined;
}

/** The state of a link, and whether its address names a directory. */
interface Judged {
  status: ArtifactStatus;
  directory: boolean;
}

/**
 * Judge one link on the filesystem, in the one order there is (ADR-0031,
 * point 2, made exact in ADR-0032): an address that names no file on the
 * machine, a file that is not there, a directory, no entry in the baseline,
 * and then the comparison with the entry.
 */
function judge(
  link: ImplementsLink,
  baseDir: string,
  baseline: Readonly<Record<string, unknown>> | undefined,
): Judged {
  const artifact = linkedArtifact(link.uri, baseDir);
  // Non-filesystem URIs can't be checked offline; treat as present, not drift.
  if (artifact.kind === "not-a-file") return { status: "present", directory: false };
  if (artifact.kind === "missing") return { status: "missing", directory: false };
  const directory = artifact.kind === "directory";
  const filePath = artifact.path;

  // Without a baseline the caller asks whether the artifacts exist, and this
  // one does. Untyped callers have passed null for "no baseline".
  if (typeof baseline !== "object" || baseline === null) {
    return { status: "present", directory };
  }

  // A directory has no content that an entry could be the record of. Where
  // the baseline holds one under this edge, it is the record of a file the
  // edge named before, or of a file that stood where the directory stands
  // now. So a directory is without a recorded baseline whatever the baseline
  // holds, and its finding says that the link has to name a file
  // (CRIT-UNRECORDED-DIRECTORY). Comparing it would report a changed file,
  // and the command that settles a changed file is refused for a directory.
  if (directory) return { status: "unrecorded", directory };

  // With a baseline, an artifact without an entry has nothing to be compared
  // with. That is not a pass: whatever the file holds, and whatever is written
  // into it later, would go unseen (REQ-CORE-CHECK-UNRECORDED). An entry is
  // one that the baseline holds under the identifier of this edge itself: a
  // name that every object answers to, such as "constructor", is no entry.
  const recorded = entryOf(baseline, link.edgeId);
  if (recorded === undefined) return { status: "unrecorded", directory: false };

  return { status: compare(link, filePath, recorded), directory: false };
}

/** Compare an artifact that exists with the entry recorded for its edge. */
function compare(
  link: ImplementsLink,
  filePath: string,
  recorded: unknown,
): "present" | "changed" | "context-changed" {
  // A hash was recorded, so every uncertainty is drift: a value written by a
  // newer version, a value that is no text at all, or a file that exists but
  // cannot be read, is precisely when a silent pass would be most misleading.
  const entry = typeof recorded === "string" ? decodeBaselineEntry(recorded) : undefined;
  if (entry === undefined) return "changed";
  const current = hashFileAt(filePath);
  if (current === undefined) return "changed";
  if (current === entry.fileHash) return "present";

  // The file changed. Only a fragment recorded at approval time can narrow
  // that, and only when it still resolves to identical content today.
  if (entry.spanHash === undefined) return "changed";
  const span = fragmentHashForUri(link.uri, filePath);
  if (span === undefined) return "changed";
  return span === entry.spanHash ? "context-changed" : "changed";
}

/** The entry a baseline holds for one edge, or nothing where it holds none. */
function entryOf(baseline: Readonly<Record<string, unknown>>, edgeId: string): unknown {
  if (!Object.hasOwn(baseline, edgeId)) return undefined;
  return baseline[edgeId];
}

/**
 * The state of one link as the check judges it against the entries of a
 * baseline store. The link operations ask this to say whether the check fails
 * on a link they have just written (ADR-0031, point 5), so that answer is the
 * judgement of the check itself and not a second rule.
 */
export function linkStatus(
  link: ImplementsLink,
  baseDir: string,
  baseline: Readonly<Record<string, unknown>>,
): ArtifactStatus {
  return judge(link, baseDir, baseline).status;
}

/**
 * Whether a status is drift: its link is in {@link DriftReport.drifted}, and
 * the check fails on it at every level.
 */
export function isDrift(
  status: ArtifactStatus,
): status is "missing" | "changed" | "unrecorded" {
  return status !== "present" && status !== "context-changed";
}

function diagnosticFor(
  link: ImplementsLink,
  status: DriftFinding["status"],
  directory: boolean,
): Diagnostic {
  if (status === "missing") {
    return {
      source: "drift",
      severity: "error",
      rule: "missing-implementation",
      message: `implements edge "${link.edgeId}" points at "${link.uri}", which does not exist.`,
    };
  }
  if (status === "changed") {
    return {
      source: "drift",
      severity: "error",
      rule: "changed-implementation",
      message: `implements edge "${link.edgeId}" points at "${link.uri}", which has changed since approval.`,
    };
  }
  if (status === "unrecorded") {
    // One status and one rule for a file and for a directory; the words tell
    // them apart, since what settles the finding differs (ADR-0031, point 3).
    const message = directory
      ? `implements edge "${link.edgeId}" points at "${link.uri}", which is a directory. A directory has no content to record as a baseline, so a change in it cannot be seen. The link has to name a file.`
      : `implements edge "${link.edgeId}" points at "${link.uri}", for which no baseline is recorded, so a change to it cannot be seen. Run \`rqml link --refresh ${link.edgeId}\` to record the baseline.`;
    return {
      source: "drift",
      severity: "error",
      rule: "unrecorded-implementation",
      message,
    };
  }
  return {
    source: "drift",
    severity: "warning",
    rule: "context-changed-implementation",
    message: `implements edge "${link.edgeId}" points at "${link.uri}": the file changed, but the "${fragmentOf(link.uri) ?? ""}" fragment it names did not, so this is not implementation drift. Run \`rqml link --refresh ${link.edgeId}\` to re-record the file hash and clear the notice.`,
  };
}

/**
 * Detect spec/implementation drift by resolving the external locators of
 * `implements` edges and reporting links whose artifact is missing, has
 * changed, or has no entry in the baseline given (REQ-CORE-DRIFT,
 * REQ-CORE-CHECK-UNRECORDED). Deterministic for a given document, base
 * directory, and resolver.
 */
export function detectDrift(doc: RqmlDocument, options: DriftOptions = {}): DriftReport {
  const baseDir = options.baseDir ?? process.cwd();
  const { resolve, baseline } = options;
  // A resolver of the caller says what state a link is in and no more, so the
  // words for a directory are those of the filesystem resolver alone.
  const judged = (link: ImplementsLink): Judged =>
    resolve === undefined
      ? judge(link, baseDir, baseline)
      : { status: resolve(link), directory: false };

  const links = implementsLinks(doc);
  const drifted: DriftFinding[] = [];
  const contextChanged: DriftFinding[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const link of links) {
    const { status, directory } = judged(link);
    if (status === "present") continue;
    const finding: DriftFinding = { ...link, status };
    if (isDrift(status)) drifted.push(finding);
    else contextChanged.push(finding);
    diagnostics.push(diagnosticFor(link, status, directory));
  }

  return { links, drifted, contextChanged, diagnostics };
}

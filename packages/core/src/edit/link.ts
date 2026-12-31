import type { ReqStatus, RqmlDocument, TraceEdge, TraceType } from "../model/types.js";
import {
  formatConfidence,
  formatEndpointRef,
  normalizeExternalUri,
} from "../trace/endpoint.js";
import { declaredIdIndex } from "../trace/index.js";
import {
  type Done,
  type Layout,
  type Located,
  addIn,
  addInRoot,
  locate,
  readDocument,
  removeLocated,
  replaceLocated,
  sectionsNamed,
} from "./element.js";
import type { AttributeSpan, ElementSpan } from "./markup.js";

/**
 * Mechanical trace-link recording (REQ-LOOP-LINK) and maintenance
 * (REQ-LOOP-RELINK): append a schema-valid trace edge of any type between two
 * endpoints, repoint the external locator of an existing implements or
 * verifiedBy edge, or take an edge out.
 *
 * The edits are textual, so XML comments and hand formatting in the spec
 * survive untouched. Each goes through the element edits (edit/element.ts): an
 * append is the add of one element at the end of the trace section, a repoint
 * changes the edge that the scan of the markup finds under its id, and each is
 * read back before it is returned (REQ-CORE-LINK-CONFIRMED, ADR-0027). Text
 * that only looks like the trace section or like the edge, in a comment, a
 * CDATA section or a processing instruction, is never taken for it.
 *
 * XSD validation is left to the caller, which keeps this entry WASM-free. The
 * operations that validate, write the spec file and record the baseline are in
 * `@rqml/core/link` (REQ-CORE-LINK-BASELINE).
 */

/** Every trace relationship the schema defines, as a runtime list. */
export const TRACE_TYPES: readonly TraceType[] = [
  "refines",
  "satisfies",
  "dependsOn",
  "conflictsWith",
  "threatens",
  "mitigates",
  "verifiedBy",
  "covers",
  "implements",
  "supersedes",
  "consumesInterface",
  "providesInterface",
  "conformsTo",
  "deprecates",
  "breaks",
];

export interface LinkRequest {
  /** Source endpoint: a declared local artifact id or an external locator URI. */
  from: string;
  /** Target endpoint: a declared local artifact id or an external locator URI. */
  to: string;
  /**
   * Trace relationship. `implements` is always recorded external → local and
   * `verifiedBy` local → external, whichever order the endpoints were given
   * in; every other type is recorded exactly from → to.
   */
  type: TraceType;
  /** Explicit edge id; derived from the type and local endpoint(s) when omitted. */
  edgeId?: string;
  /**
   * Locator @kind hint for the external endpoint; defaults to "code" for
   * implements and "test" for verifiedBy.
   */
  kind?: string;
  /** Locator @title hint for the external endpoint. */
  title?: string;
  /** Edge lifecycle status; new edges are stamped "draft" unless overridden. */
  status?: ReqStatus;
  /** Provenance identity; defaults to "rqml" (a toolchain-recorded edge). */
  createdBy?: string;
  /** Why this relationship exists; emitted as the edge's `<notes>` child. */
  notes?: string;
  /** Certainty of the relationship, 0.0–1.0. */
  confidence?: number;
  /** Category tags (NMTOKENs); emitted space-separated. */
  tags?: string[];
}

export type LinkResult =
  | { ok: true; xml: string; edgeId: string; edgeXml: string; from: string; to: string }
  | { ok: false; error: string };

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9._-]{1,79}$/;
const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const NMTOKEN = /^[A-Za-z0-9._:-]+$/;
const STATUSES: readonly ReqStatus[] = ["draft", "review", "approved", "deprecated"];

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * A text that is to stand in an attribute, as it reads: every run of white
 * space is one space, as the requirement edits write an attribute (ADR-0026).
 * A line break written into an attribute value is read as a space by an XML
 * processor and as a line break by the library's parser, so the read-back
 * could not tell what another reader will see (ADR-0028).
 */
function oneLine(value: string): string {
  return value.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, "");
}

/** A text of several lines as it stands in the document: with its line ends. */
function linesOf(value: string, layout: Layout): string {
  return escapeText(value).replace(/\r\n?|\n/g, layout.newline);
}

type Endpoint = { kind: "local"; id: string } | { kind: "external"; uri: string };

/**
 * How an endpoint of a link request reads by its form alone, before any
 * document is asked: an address with a scheme, an identifier, or a path. An
 * identifier is a bare token of the id pattern, which the document then has
 * to declare. Everything else without a scheme is a path.
 *
 * This is the one rule for the three. The link edit classifies its endpoints
 * by it, and {@link addressFrom} of `@rqml/core/link` uses it to tell which
 * argument of a command is a path (ADR-0029).
 */
export type EndpointForm = "empty" | "address" | "identifier" | "path";

export function endpointForm(raw: string): EndpointForm {
  const value = raw.trim();
  if (value === "") return "empty";
  if (URI_SCHEME.test(value)) return "address";
  if (hasSeparator(value)) return "path";
  return ID_PATTERN.test(value) ? "identifier" : "path";
}

function hasSeparator(value: string): boolean {
  return value.includes("/") || value.includes("\\");
}

/**
 * Classify one endpoint string. A bare token is a declared local id or an
 * error — never silently an external locator, so a typoed id cannot escape
 * referential integrity as a dangling "URI".
 */
function classifyEndpoint(
  raw: string,
  declared: (id: string) => boolean,
): { ok: true; endpoint: Endpoint } | { ok: false; error: string } {
  const value = raw.trim();
  const form = endpointForm(value);
  if (form === "empty") return { ok: false, error: "endpoint must not be empty" };
  if (value.toLowerCase().startsWith("rqml:")) {
    return {
      ok: false,
      error:
        "rqml: document locators are not supported by link yet; author the doc locator in the trace section directly",
    };
  }
  if (form === "address" || hasSeparator(value)) {
    // Whitespace never fits an endpoint value (the 2.2.0 lexical space
    // excludes it, and the parser would drop the edge): refuse it here with a
    // real message instead of letting the write fail downstream.
    if (/\s/.test(value)) {
      return {
        ok: false,
        error: `locator uri "${value}" contains whitespace; percent-encode it (%20)`,
      };
    }
    return { ok: true, endpoint: { kind: "external", uri: normalizeExternalUri(value) } };
  }
  if (form === "identifier") {
    if (declared(value)) return { ok: true, endpoint: { kind: "local", id: value } };
    return {
      ok: false,
      error: `"${value}" is not a declared artifact id (for an external locator, use a path like ./${value} or a file: URI)`,
    };
  }
  return { ok: true, endpoint: { kind: "external", uri: value } };
}

/**
 * Fix the orientation of the directional convention types. `implements`
 * points at the requirement (coverage counts the incoming edge) and
 * `verifiedBy` points at the test, whichever order the caller gave the
 * endpoints in; all other types mean exactly "from <type> to".
 */
function orient(
  type: TraceType,
  from: Endpoint,
  to: Endpoint,
): { ok: true; from: Endpoint; to: Endpoint } | { ok: false; error: string } {
  if (type !== "implements" && type !== "verifiedBy") return { ok: true, from, to };
  const local = from.kind === "local" ? from : to.kind === "local" ? to : undefined;
  const external =
    from.kind === "external" ? from : to.kind === "external" ? to : undefined;
  if (local === undefined || external === undefined) {
    return {
      ok: false,
      error: `${type} edges link one declared artifact and one external artifact (for a different relationship, pass --type)`,
    };
  }
  return type === "implements"
    ? { ok: true, from: external, to: local }
    : { ok: true, from: local, to: external };
}

const TYPE_TAG: Record<TraceType, string> = {
  refines: "REF",
  satisfies: "SAT",
  dependsOn: "DEP",
  conflictsWith: "CONFLICT",
  threatens: "THREAT",
  mitigates: "MIT",
  verifiedBy: "VER",
  covers: "COV",
  implements: "IMPL",
  supersedes: "SUPER",
  consumesInterface: "CONSUMES",
  providesInterface: "PROVIDES",
  conformsTo: "CONFORMS",
  deprecates: "DEPR",
  breaks: "BREAKS",
};

function idBase(id: string): string {
  return id.replace(/^REQ-/, "");
}

/** Cap an id at 76 chars, leaving room for a `-<n>` collision suffix within
 * the schema's 80-char limit, and never end on a dangling separator. */
function capId(base: string): string {
  return base.slice(0, 76).replace(/-+$/, "");
}

/**
 * The historical single-artifact edge id for implements/verifiedBy
 * (`E-IMPL-<id>` / `E-VER-<id>`, id sans `REQ-`). Both appendTraceEdge and
 * updateTraceEdge derive their default id through this one function so the
 * append→update roundtrip matches even for long artifact ids (REQ-LOOP-RELINK,
 * invariant: same derivation on both paths).
 */
function legacyEdgeId(type: "implements" | "verifiedBy", localId: string): string {
  return capId(`E-${TYPE_TAG[type]}-${idBase(localId)}`);
}

function deriveEdgeId(
  type: TraceType,
  from: Endpoint,
  to: Endpoint,
  taken: (id: string) => boolean,
): string {
  // implements/verifiedBy keep their historical single-artifact derivation:
  // REQ-LOOP-RELINK's default matching and existing baseline keys depend on it.
  let base: string;
  if (type === "implements" || type === "verifiedBy") {
    const local = from.kind === "local" ? from : (to as Endpoint & { kind: "local" });
    base = legacyEdgeId(type, local.id);
  } else {
    const parts = [from, to]
      .filter((e): e is Endpoint & { kind: "local" } => e.kind === "local")
      .map((e) => idBase(e.id));
    base = capId([`E-${TYPE_TAG[type]}`, ...parts].join("-"));
  }
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken(candidate)) return candidate;
  }
}

function locatorXml(endpoint: Endpoint, kind?: string, title?: string): string {
  if (endpoint.kind === "local") return `<local id="${endpoint.id}"/>`;
  const kindAttr = kind !== undefined ? ` kind="${escapeAttr(oneLine(kind))}"` : "";
  const titleAttr = title !== undefined ? ` title="${escapeAttr(oneLine(title))}"` : "";
  return `<external uri="${escapeAttr(endpoint.uri)}"${kindAttr}${titleAttr}/>`;
}

function edgeMetaAttrs(request: LinkRequest): string {
  const status = request.status ?? "draft";
  const createdBy = request.createdBy ?? "rqml";
  return [
    ...(request.confidence !== undefined
      ? [`confidence="${formatConfidence(request.confidence)}"`]
      : []),
    `status="${status}"`,
    `createdBy="${escapeAttr(oneLine(createdBy))}"`,
    ...(request.tags !== undefined && request.tags.length > 0
      ? [`tags="${escapeAttr(request.tags.join(" "))}"`]
      : []),
  ].join(" ");
}

function requestKind(request: LinkRequest): string | undefined {
  const defaultKind =
    request.type === "implements"
      ? "code"
      : request.type === "verifiedBy"
        ? "test"
        : undefined;
  return request.kind ?? defaultKind;
}

/**
 * The text of a new edge, from its opening tag to its end. `indent` is the
 * indentation of the line the edge comes to stand on: the first line is
 * written without it, since the add puts it there, and the lines inside the
 * edge are written one step further in, with the line ends of the document.
 */
type EdgeText = (
  request: LinkRequest,
  from: Endpoint,
  to: Endpoint,
  edgeId: string,
  indent: string,
  layout: Layout,
) => string;

/** Nested 2.1.0 edge block. */
const edgeBlock: EdgeText = (request, from, to, edgeId, indent, layout) => {
  const kind = requestKind(request);
  const inner = indent + layout.step;
  return [
    `<edge id="${edgeId}" type="${request.type}" ${edgeMetaAttrs(request)}>`,
    `${inner}<from><locator>${locatorXml(from, kind, request.title)}</locator></from>`,
    `${inner}<to><locator>${locatorXml(to, kind, request.title)}</locator></to>`,
    ...(request.notes !== undefined
      ? [`${inner}<notes>${linesOf(request.notes, layout)}</notes>`]
      : []),
    `${indent}</edge>`,
  ].join(layout.newline);
};

/** One compact endpoint as attribute text: value plus its hint attributes. */
function compactEndpointAttrs(
  side: "from" | "to",
  endpoint: Endpoint,
  kind?: string,
  title?: string,
): string {
  const parts = [`${side}="${escapeAttr(formatEndpointRef(endpoint))}"`];
  // Hints apply to the external endpoint (matching the 2.1.0 emission).
  if (endpoint.kind === "external") {
    if (kind !== undefined) parts.push(`${side}Kind="${escapeAttr(oneLine(kind))}"`);
    if (title !== undefined) parts.push(`${side}Title="${escapeAttr(oneLine(title))}"`);
  }
  return parts.join(" ");
}

/** Compact 2.2.0 edge (RFC-0003): canonical attribute order, one line unless notes. */
const compactEdgeBlock: EdgeText = (request, from, to, edgeId, indent, layout) => {
  const kind = requestKind(request);
  const attrs = [
    `id="${edgeId}"`,
    `type="${request.type}"`,
    compactEndpointAttrs("from", from, kind, request.title),
    compactEndpointAttrs("to", to, kind, request.title),
    edgeMetaAttrs(request),
  ].join(" ");
  const open = `<edge ${attrs}`;
  if (request.notes === undefined) return `${open}/>`;
  return [
    `${open}>`,
    `${indent}${layout.step}<notes>${linesOf(request.notes, layout)}</notes>`,
    `${indent}</edge>`,
  ].join(layout.newline);
};

function validateExtras(request: LinkRequest): string | undefined {
  if (!TRACE_TYPES.includes(request.type)) {
    return `unknown trace type "${request.type}"`;
  }
  // Held at run time as well: a caller without types may hand in anything,
  // and a value of another kind is a refusal and not an exception further on.
  for (const name of ["kind", "title", "notes", "createdBy"] as const) {
    if (request[name] !== undefined && typeof request[name] !== "string") {
      return `${name} is given as a text`;
    }
  }
  if (
    request.tags !== undefined &&
    !(Array.isArray(request.tags) && request.tags.every((tag) => typeof tag === "string"))
  ) {
    return "tags are given as a list of texts";
  }
  if (request.status !== undefined && !STATUSES.includes(request.status)) {
    return `unknown status "${request.status}" (${STATUSES.join("|")})`;
  }
  if (
    request.confidence !== undefined &&
    !(
      Number.isFinite(request.confidence) &&
      request.confidence >= 0 &&
      request.confidence <= 1
    )
  ) {
    return `confidence must be a number between 0 and 1, got "${request.confidence}"`;
  }
  if (request.createdBy !== undefined && request.createdBy.trim() === "") {
    return "createdBy must not be empty";
  }
  for (const tag of request.tags ?? []) {
    if (!NMTOKEN.test(tag)) {
      return `tag "${tag}" is not a valid NMTOKEN (letters, digits, ".", "_", "-", ":")`;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// The read-back of the typed model (ADR-0027, point 6)
// ---------------------------------------------------------------------------

type Failure = { ok: false; error: string };

const fail = (error: string): Failure => ({ ok: false, error });

function failed(value: object): value is Failure {
  return "error" in value;
}

const NO_REQUEST = "the request is not an object with the fields this edit needs";

function isRequest(request: unknown): boolean {
  return typeof request === "object" && request !== null;
}

/** Two values of the typed model that read alike. The model is plain data. */
function sameData(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Two texts that read alike, every run of white space taken as one space. */
function sameText(a: string | undefined, b: string | undefined): boolean {
  const collapse = (text: string | undefined) =>
    (text ?? "").replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, "");
  return collapse(a) === collapse(b);
}

/** Whether a locator of the typed model is the endpoint that was asked for. */
function isEndpoint(
  locator: TraceEdge["from"],
  endpoint: Endpoint,
  kind: string | undefined,
  title: string | undefined,
): boolean {
  if (endpoint.kind === "local") {
    return locator.kind === "local" && locator.id === endpoint.id;
  }
  return (
    locator.kind === "external" &&
    normalizeExternalUri(locator.uri) === normalizeExternalUri(endpoint.uri) &&
    sameText(locator.hintKind, kind) &&
    sameText(locator.title, title)
  );
}

/** The edges of a document other than one, in their order. */
function edgesBut(document: RqmlDocument, edgeId: string): TraceEdge[] {
  return document.trace.filter((edge) => edge.id !== edgeId);
}

/**
 * Append a trace edge to the document text. Deterministic: the same document
 * and request always produce the same edge id and output — which is why the
 * provenance stamp is status/createdBy, never a createdAt timestamp.
 */
export function appendTraceEdge(xml: string, request: LinkRequest): LinkResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const extrasError = validateExtras(request);
  if (extrasError !== undefined) return fail(extrasError);
  if (typeof request.from !== "string" || typeof request.to !== "string") {
    return fail("the two endpoints of the link are each named by a text");
  }

  const idIndex = declaredIdIndex(reading.document);
  const declared = (id: string) => idIndex.has(id);
  const fromResult = classifyEndpoint(request.from, declared);
  if (!fromResult.ok) return fail(`from endpoint: ${fromResult.error}`);
  const toResult = classifyEndpoint(request.to, declared);
  if (!toResult.ok) return fail(`to endpoint: ${toResult.error}`);

  const oriented = orient(request.type, fromResult.endpoint, toResult.endpoint);
  if (!oriented.ok) return fail(oriented.error);
  const { from, to } = oriented;
  if (from.kind !== "local" && to.kind !== "local") {
    return fail("at least one endpoint must be a declared artifact in this document");
  }
  if (
    (request.kind !== undefined || request.title !== undefined) &&
    from.kind !== "external" &&
    to.kind !== "external"
  ) {
    return fail("kind and title hints apply to an external endpoint");
  }

  let edgeId: string;
  if (request.edgeId !== undefined) {
    if (typeof request.edgeId !== "string" || !ID_PATTERN.test(request.edgeId)) {
      return fail(`edge id "${request.edgeId}" does not match the RQML id pattern`);
    }
    if (idIndex.has(request.edgeId)) {
      return fail(`edge id "${request.edgeId}" is already declared`);
    }
    edgeId = request.edgeId;
  } else {
    edgeId = deriveEdgeId(request.type, from, to, declared);
  }

  // 2.0.1/2.1.0 documents get the nested block their schema expects; 2.2.0
  // and later get the compact form (RFC-0003).
  const { version } = reading.document;
  const block = version === "2.0.1" || version === "2.1.0" ? edgeBlock : compactEdgeBlock;

  const sections = sectionsNamed(reading, "trace");
  if (sections > 1) {
    return fail(
      `the document holds ${sections} trace sections; a link is added to the one a document has`,
    );
  }
  // A status that the request states is the caller's word for it. Without one
  // the edge is a draft, and the element add holds it to that.
  const statusWithText = request.status !== undefined;
  let edgeXml = "";
  const added =
    sections === 1
      ? addIn(
          reading,
          { lastInSection: "trace" },
          ({ indent, layout }) => {
            edgeXml = block(request, from, to, edgeId, indent, layout);
            return edgeXml;
          },
          statusWithText,
        )
      : // No trace section yet: the section comes with its first edge, as one
        // element, in its place among the sections of the root.
        addInRoot(
          reading,
          "governance",
          ({ indent, layout }) => {
            const inner = indent + layout.step;
            edgeXml = block(request, from, to, edgeId, inner, layout);
            return ["<trace>", `${inner}${edgeXml}`, `${indent}</trace>`].join(
              layout.newline,
            );
          },
          statusWithText,
        );
  if (failed(added)) return added;

  // The element is confirmed. Now the typed model: one more edge, which reads
  // as the request asked, and every other edge as before.
  const written = added.document.trace.filter((edge) => edge.id === edgeId);
  const edge = written[0];
  const kind = requestKind(request);
  const asAsked =
    edge !== undefined &&
    written.length === 1 &&
    edge.type === request.type &&
    isEndpoint(edge.from, from, kind, request.title) &&
    isEndpoint(edge.to, to, kind, request.title) &&
    edge.status === (request.status ?? "draft") &&
    sameText(edge.createdBy, request.createdBy ?? "rqml") &&
    edge.confidence === request.confidence &&
    sameData(edge.tags ?? [], request.tags ?? []) &&
    sameText(edge.notes, request.notes);
  if (!asAsked || !sameData(edgesBut(added.document, edgeId), reading.document.trace)) {
    return fail(
      `could not confirm the new edge "${edgeId}": read back, the trace section does not hold it as the request asked, beside the edges it held; nothing changed`,
    );
  }

  return {
    ok: true,
    xml: added.xml,
    edgeId,
    edgeXml,
    from: from.kind === "local" ? from.id : from.uri,
    to: to.kind === "local" ? to.id : to.uri,
  };
}

export interface UpdateLinkRequest {
  /** Declared local artifact id the edge must link. */
  artifactId: string;
  /** Replacement external locator URI. */
  uri: string;
  type: "implements" | "verifiedBy";
  /** Explicit edge id; matched by the append-time derivation when omitted. */
  edgeId?: string;
  /** Locator @kind; the edge's existing kind is preserved when omitted. */
  kind?: string;
  /** Locator @title; the edge's existing title is preserved when omitted. */
  title?: string;
}

export type UpdateLinkResult =
  | { ok: true; xml: string; edgeId: string; edgeXml: string; previousUri: string }
  | { ok: false; error: string };

/** One change to the text of an element: these characters go, this text comes. */
interface Splice {
  start: number;
  end: number;
  text: string;
}

/** An attribute value as it is written between the quotes of its attribute. */
function quoted(value: string, quote: '"' | "'"): string {
  const escaped = value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return quote === '"'
    ? escaped.replace(/"/g, "&quot;")
    : escaped.replace(/'/g, "&apos;");
}

/**
 * The changes that give an attribute a value: in place where the tag has the
 * attribute, otherwise written after the attribute `after` of the same tag.
 */
function setAttribute(
  attributes: Map<string, AttributeSpan>,
  name: string,
  value: string,
  after: AttributeSpan,
): Splice {
  const span = attributes.get(name);
  if (span !== undefined) {
    return {
      start: span.valueStart,
      end: span.valueEnd,
      text: quoted(value, span.quote),
    };
  }
  const at = after.valueEnd + 1;
  return { start: at, end: at, text: ` ${name}="${quoted(value, '"')}"` };
}

/**
 * The changes that give a locator the kind and the title of a request, where
 * the request gives them. `locator` is the attribute that holds the address:
 * a hint that the tag does not have yet is written after it, the kind first.
 */
function hints(
  attributes: Map<string, AttributeSpan>,
  kindName: string,
  titleName: string,
  request: UpdateLinkRequest,
  locator: AttributeSpan,
): Splice[] {
  const splices: Splice[] = [];
  const kindAt =
    request.kind === undefined
      ? undefined
      : setAttribute(attributes, kindName, oneLine(request.kind), locator);
  if (kindAt !== undefined) splices.push(kindAt);
  if (request.title !== undefined) {
    const anchor = attributes.get(kindName) ?? locator;
    const titleAt = setAttribute(attributes, titleName, oneLine(request.title), anchor);
    // Both new, so both at one place: one text, the kind before the title.
    if (
      kindAt !== undefined &&
      kindAt.start === kindAt.end &&
      titleAt.start === kindAt.start
    ) {
      kindAt.text += titleAt.text;
    } else {
      splices.push(titleAt);
    }
  }
  return splices;
}

/** Every element named `name` inside an element, at any depth. */
function descendants(element: ElementSpan, name: string): ElementSpan[] {
  return element.children.flatMap((child) => [
    ...(child.name === name ? [child] : []),
    ...descendants(child, name),
  ]);
}

/** The edge of the typed model under an id, with its two sides told apart. */
function sidesOf(edge: TraceEdge) {
  const side =
    edge.from.kind === "external"
      ? "from"
      : edge.to.kind === "external"
        ? "to"
        : undefined;
  const local =
    edge.from.kind === "local"
      ? edge.from
      : edge.to.kind === "local"
        ? edge.to
        : undefined;
  const external = side === undefined ? undefined : edge[side];
  return {
    side,
    local,
    external: external?.kind === "external" ? external : undefined,
  } as const;
}

/**
 * Replace the external locator of an existing `implements`/`verifiedBy` edge
 * (REQ-LOOP-RELINK). Only the value of the attribute that holds the locator
 * changes, and a kind or a title where the request gives one; the edge id,
 * type, orientation, and everything else in the document are left untouched.
 * Deterministic: the same document and request always produce the same output.
 */
export function updateTraceEdge(
  xml: string,
  request: UpdateLinkRequest,
): UpdateLinkResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  if (typeof request.uri !== "string" || request.uri.trim() === "") {
    return fail("locator uri must not be empty");
  }
  if (typeof request.artifactId !== "string") {
    return fail("the artifact that the edge links is named by its id");
  }
  for (const name of ["edgeId", "kind", "title"] as const) {
    if (request[name] !== undefined && typeof request[name] !== "string") {
      return fail(`${name} is given as a text`);
    }
  }
  if (/\s/.test(request.uri.trim())) {
    return fail(
      `locator uri "${request.uri.trim()}" contains whitespace; percent-encode it (%20)`,
    );
  }
  // Said here as the append says it, and not left to the read-back to find.
  if (request.uri.trim().toLowerCase().startsWith("rqml:")) {
    return fail(
      "rqml: document locators are not supported by link yet; author the doc locator in the trace section directly",
    );
  }
  if (request.type !== "implements" && request.type !== "verifiedBy") {
    return fail("a repoint maintains implements and verifiedBy edges only");
  }

  const edgeId = request.edgeId ?? legacyEdgeId(request.type, request.artifactId);
  const edge = reading.document.trace.find((e) => e.id === edgeId);
  if (edge === undefined) {
    return fail(
      request.edgeId !== undefined
        ? `no trace edge with id "${edgeId}" exists`
        : `no trace edge with the derived id "${edgeId}" exists; pass --id for an explicitly named edge`,
    );
  }
  if (edge.type !== request.type) {
    return fail(`edge "${edgeId}" has type "${edge.type}", not "${request.type}"`);
  }
  const { side, local, external } = sidesOf(edge);
  if (local === undefined || local.id !== request.artifactId) {
    return fail(`edge "${edgeId}" does not link artifact "${request.artifactId}"`);
  }
  if (side === undefined || external === undefined) {
    return fail(`edge "${edgeId}" has no external locator to update`);
  }

  // The edge as markup: the one element the scan finds under the id.
  const located = locate(reading, edgeId);
  if (failed(located)) return located;
  if (located.span.name !== "edge") {
    return fail(`could not locate edge "${edgeId}" in the document text`);
  }

  // Where the locator is written: an attribute of the edge in the compact
  // form, the one external element inside it in the nested form.
  const uri = request.uri.trim();
  const splices: Splice[] = [];
  const compact = located.span.attributes.get(side);
  if (compact !== undefined) {
    const { attributes } = located.span;
    // The value as the compact form writes it ("./" before a bare name).
    const value = formatEndpointRef({ kind: "external", uri: normalizeExternalUri(uri) });
    splices.push({
      start: compact.valueStart,
      end: compact.valueEnd,
      text: quoted(value, compact.quote),
    });
    splices.push(...hints(attributes, `${side}Kind`, `${side}Title`, request, compact));
  } else {
    const externals = descendants(located.span, "external");
    const target = externals[0];
    const uriAt = target?.attributes.get("uri");
    if (externals.length !== 1 || target === undefined || uriAt === undefined) {
      return fail(
        `edge "${edgeId}" does not contain exactly one external locator element`,
      );
    }
    splices.push({
      start: uriAt.valueStart,
      end: uriAt.valueEnd,
      text: quoted(uri, uriAt.quote),
    });
    splices.push(...hints(target.attributes, "kind", "title", request, uriAt));
  }

  // The text of the edge with those values, and nothing else of it touched.
  let edgeXml = xml.slice(located.span.start, located.span.end);
  for (const splice of [...splices].sort((a, b) => b.start - a.start)) {
    const start = splice.start - located.span.start;
    const end = splice.end - located.span.start;
    edgeXml = edgeXml.slice(0, start) + splice.text + edgeXml.slice(end);
  }

  // No status comes with a repoint: the edge keeps the one it has.
  const replaced = replaceLocated(reading, located, edgeId, edgeXml, false);
  if (failed(replaced)) return replaced;

  // The typed model: the named edge as before but for its locator and the
  // hints given, and every other edge as before.
  const after = replaced.document.trace.filter((e) => e.id === edgeId);
  const now = after[0];
  const sides = now === undefined ? undefined : sidesOf(now);
  const asAsked =
    now !== undefined &&
    sides !== undefined &&
    after.length === 1 &&
    sides.external !== undefined &&
    normalizeExternalUri(sides.external.uri) === normalizeExternalUri(uri) &&
    sameText(sides.external.hintKind, request.kind ?? external.hintKind) &&
    sameText(sides.external.title, request.title ?? external.title) &&
    sameData({ ...now, [side]: undefined }, { ...edge, [side]: undefined });
  if (
    !asAsked ||
    !sameData(edgesBut(replaced.document, edgeId), edgesBut(reading.document, edgeId))
  ) {
    return fail(
      `could not confirm the repoint of "${edgeId}": read back, the edge does not name "${uri}" with everything else as it was; nothing changed`,
    );
  }

  return {
    ok: true,
    xml: replaced.xml,
    edgeId,
    edgeXml,
    previousUri: external.uri,
  };
}

export interface RemoveTraceEdgeRequest {
  /** The id of the trace edge to take out. */
  edgeId: string;
}

export type RemoveTraceEdgeResult =
  | { ok: true; xml: string; edgeId: string; edgeXml: string }
  | { ok: false; error: string };

/** What a trace edge is called as an element: `traceEdge` in a 2.0.1 document. */
const EDGE_ELEMENTS = ["edge", "traceEdge"];

/**
 * Take a trace edge out of the document text, with the lines it stood on
 * where they hold nothing else. An id that names anything but a trace edge is
 * refused. The trace section stays, also where it holds no edge any more.
 */
export function removeTraceEdge(
  xml: string,
  request: RemoveTraceEdgeRequest,
): RemoveTraceEdgeResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const { edgeId } = request;
  if (typeof edgeId !== "string" || edgeId.trim() === "") {
    return fail("no identifier is given for the edge");
  }
  if (!reading.document.trace.some((edge) => edge.id === edgeId)) {
    return fail(`no trace edge with id "${edgeId}" exists`);
  }
  const located: Located | Failure = locate(reading, edgeId);
  if (failed(located)) return located;
  if (!EDGE_ELEMENTS.includes(located.span.name)) {
    return fail(`"${edgeId}" is not a trace edge; nothing changed`);
  }
  const edgeXml = xml.slice(located.span.start, located.span.end);
  const removed: Done | Failure = removeLocated(reading, located, edgeId);
  if (failed(removed)) return removed;

  // The typed model: the edges that were there but for this one, as before.
  if (!sameData(removed.document.trace, edgesBut(reading.document, edgeId))) {
    return fail(
      `could not confirm the removal of "${edgeId}": read back, the trace section does not hold the other edges as before; nothing changed`,
    );
  }
  return { ok: true, xml: removed.xml, edgeId, edgeXml };
}

/**
 * Edits of one element named by its identifier (REQ-CORE-EDIT-ELEMENT,
 * REQ-CORE-EDIT-CONFIRMED): add an element given as text, put one in the place
 * of another, take one out, and read the text of one. Textual edits, so every
 * byte outside the element stays as it is (QGOAL-DIFF, ADR-0009).
 *
 * How an edit finds its place and how it knows that it succeeded is ADR-0025.
 * The scan of the markup (edit/markup.ts) says where the element lies in the
 * text. The parser says which element the document declares under the
 * identifier, and after the edit it confirms the result: the ordered reading of
 * the text after must be the ordered reading before with that one node added,
 * replaced or gone. The ordered reading keeps the order of elements and every
 * comment, with entity references as written, so what two readings differ in is
 * decided by the markup of the text alone. Whatever the scan took for the
 * element, an edit that changed anything else is refused.
 *
 * The edits do not consult the schema; a caller validates a result before it
 * writes it, as for the status change and the link (ADR-0013). They are
 * deterministic: the same document and request always give the same result.
 */

import { checkIntegrity } from "../analyze/integrity.js";
import type { Diagnostic } from "../model/diagnostic.js";
import type { RqmlDocument } from "../model/types.js";
import { type OrderedNode, parse, parseOrdered } from "../parse/parse.js";
import {
  type ElementSpan,
  elementTree,
  hasWellFormedAttributes,
  openingTagOf,
  standsAlone,
  writtenValue,
} from "./markup.js";

/** The document with the edit made, or why the edit was refused. */
export type ElementEditResult = { ok: true; xml: string } | { ok: false; error: string };

/**
 * Where a new element goes. An element is named by the identifier the document
 * declares it under. A section is named by the element names that lead to it
 * from the root, joined with "/", such as "requirements" or "trace"; it must be
 * one element.
 */
export type ElementPlace =
  | { after: string }
  | { before: string }
  | { firstIn: string }
  | { lastIn: string }
  | { firstInSection: string }
  | { lastInSection: string };

export interface AddElementRequest {
  /** The text of the new element, from its opening tag to its closing tag. */
  element: string;
  place: ElementPlace;
  /**
   * The status that the text declares is meant. Without it an added element
   * that declares a status other than draft is refused.
   */
  statusWithText?: boolean;
}

export interface ReplaceElementRequest {
  /** The identifier of the element to replace. */
  id: string;
  /** The text of the same kind of element under the same identifier. */
  element: string;
  /**
   * The status that the text declares is meant. Without it a replacement that
   * declares another status than the element in place is refused.
   */
  statusWithText?: boolean;
}

export interface RemoveElementRequest {
  /** The identifier of the element to remove, with everything it holds. */
  id: string;
}

// ---------------------------------------------------------------------------
// The ordered reading
// ---------------------------------------------------------------------------

const ATTRIBUTES_KEY = ":@";
const ID_KEY = "@_id";
const STATUS_KEY = "@_status";
const TEXT_KEY = "#text";

/**
 * Locator elements, whose `id` attribute names another element instead of
 * declaring one (as in analyze/integrity.ts).
 */
const REFERENCE_ELEMENTS = new Set(["local", "doc"]);

/** The key that names a node: an element name, "#text", "#comment", "#cdata" or "?name". */
function tagOf(node: OrderedNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  for (const key in node) if (key !== ATTRIBUTES_KEY) return key;
  return undefined;
}

function isElement(node: OrderedNode | undefined): node is OrderedNode {
  const tag = tagOf(node);
  return tag !== undefined && !tag.startsWith("#") && !tag.startsWith("?");
}

function childrenOf(node: OrderedNode | undefined): OrderedNode[] {
  const tag = tagOf(node);
  const held = node === undefined || tag === undefined ? undefined : node[tag];
  return Array.isArray(held) ? (held as OrderedNode[]) : [];
}

function attributeOf(node: OrderedNode | undefined, key: string): string | undefined {
  const attributes = node?.[ATTRIBUTES_KEY];
  if (typeof attributes !== "object" || attributes === null) return undefined;
  const value = (attributes as Record<string, unknown>)[key];
  return value == null ? undefined : String(value).trim();
}

function nodeAt(nodes: OrderedNode[], path: readonly number[]): OrderedNode | undefined {
  let list = nodes;
  let node: OrderedNode | undefined;
  for (const index of path) {
    node = list[index];
    if (node === undefined) return undefined;
    list = childrenOf(node);
  }
  return node;
}

/** Whether two values of a reading are the same, whatever the order of their keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => same(value, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]));
}

/** Whether two readings hold the same elements in the same places. */
function sameElements(a: OrderedNode[], b: OrderedNode[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((node, index) => {
    const other = b[index];
    if (tagOf(node) !== tagOf(other)) return false;
    return !isElement(node) || sameElements(childrenOf(node), childrenOf(other));
  });
}

/** Where in a reading the elements that declare this identifier stand. */
function pathsOfId(
  nodes: OrderedNode[],
  id: string,
  path: readonly number[] = [],
  found: number[][] = [],
): number[][] {
  nodes.forEach((node, index) => {
    if (!isElement(node)) return;
    const here = [...path, index];
    const declares = !REFERENCE_ELEMENTS.has(tagOf(node) ?? "");
    if (declares && attributeOf(node, ID_KEY) === id) found.push(here);
    pathsOfId(childrenOf(node), id, here, found);
  });
  return found;
}

// ---------------------------------------------------------------------------
// Reading a document, and finding an element in it
// ---------------------------------------------------------------------------

type Failure = { ok: false; error: string };

const fail = (error: string): Failure => ({ ok: false, error });

function failed(value: object): value is Failure {
  return "error" in value;
}

const DIFFERENT_READINGS =
  "the scan of the markup and the parser read the document differently";

/** A document as an edit reads it before it changes anything. */
export interface Reading {
  xml: string;
  /** The typed model. */
  document: RqmlDocument;
  /** The ordered reading with entity references as written. */
  written: OrderedNode[];
  /** The ordered reading with entity references resolved. */
  resolved: OrderedNode[];
  /** Where the root element stands among the top nodes of the ordered reading. */
  rootIndex: number;
  /** The scan of the markup. */
  root: ElementSpan;
}

/** An element of a document, in the ordered reading and in the scan. */
export interface Located {
  /** Indexes into the ordered reading, from its top down to the element. */
  path: number[];
  span: ElementSpan;
  /** The element that holds it in the scan; nothing for the root. */
  parent: ElementSpan | undefined;
}

export function readDocument(xml: string): Reading | Failure {
  if (typeof xml !== "string") return fail("no document text is given");
  const parsed = parse(xml);
  if (!parsed.ok) return fail(`document does not parse: ${parsed.error.message}`);
  let written: OrderedNode[];
  let resolved: OrderedNode[];
  try {
    written = parseOrdered(xml, "as-written");
    resolved = parseOrdered(xml, "resolved");
  } catch (error) {
    return fail(
      `could not read the document in order: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const roots = written.flatMap((node, index) => (isElement(node) ? [index] : []));
  const rootIndex = roots[0];
  if (rootIndex === undefined || roots.length > 1) {
    return fail("the document does not hold exactly one root element");
  }
  // A place found in the one reading is used in the other, so the two must hold
  // the same elements. The parser in use leaves the value of an entity as text
  // and never reads elements out of it, so this holds today; the check keeps a
  // later parser that does otherwise from moving an edit to another element.
  if (!sameElements(written, resolved)) {
    return fail(
      "the parser reads other elements in the document once its entity references are resolved; no edit is made in such a document",
    );
  }
  let root: ElementSpan | undefined;
  try {
    root = elementTree(xml);
  } catch {
    root = undefined;
  }
  if (root === undefined) {
    return fail(
      "could not scan the markup of the document: its tags do not balance, or a document type declaration stands after the first element has begun",
    );
  }
  // What the scan took for the root must be the root. A scan that lost its way
  // in a document type declaration would otherwise read the elements of the
  // document out of the text of an entity, where no reading of the parser sees
  // what an edit changes.
  if (!standsAlone(xml, root)) {
    return fail(
      `${DIFFERENT_READINGS}: more than a declaration, comments and processing instructions stands beside what the scan takes for the root element; no edit is made`,
    );
  }
  if (root.name !== tagOf(written[rootIndex])) return fail(DIFFERENT_READINGS);
  return { xml, document: parsed.document, written, resolved, rootIndex, root };
}

/** The scan's element at a place of the ordered reading, or nothing where the two differ. */
function spanAt(
  reading: Reading,
  path: readonly number[],
): { span: ElementSpan; parent: ElementSpan | undefined } | undefined {
  if (path[0] !== reading.rootIndex) return undefined;
  let node = reading.written[reading.rootIndex];
  let span = reading.root;
  let parent: ElementSpan | undefined;
  for (const index of path.slice(1)) {
    const children = childrenOf(node);
    const child = children[index];
    if (!isElement(child)) return undefined;
    // The two must hold the same number of elements here, or the place of one
    // among them means something else in each.
    if (span.children.length !== children.filter(isElement).length) return undefined;
    const next = span.children[children.slice(0, index).filter(isElement).length];
    if (next === undefined || next.name !== tagOf(child)) return undefined;
    parent = span;
    span = next;
    node = child;
  }
  if (span.children.length !== childrenOf(node).filter(isElement).length)
    return undefined;
  return { span, parent };
}

function countInScan(
  xml: string,
  element: ElementSpan,
  name: string,
  id: string,
): number {
  const idSpan = element.attributes.get("id");
  const here =
    element.name === name && idSpan !== undefined && writtenValue(xml, idSpan) === id;
  return element.children.reduce(
    (count, child) => count + countInScan(xml, child, name, id),
    here ? 1 : 0,
  );
}

/**
 * The element at a place of the ordered reading, as the scan has it. The scan
 * must have the same element there: the same name, the same identifier as it is
 * written, and a tag that holds nothing but attributes (ADR-0021, step 3).
 *
 * An element that an edit names by its identifier must be the one element of
 * that identifier in the text. An element that only marks a place, the
 * neighbour of a new element, is found by where it stands and by nothing else
 * (`byPlace`): its identifier may be written twice in a document that the
 * schema of its version accepts, and the new element is none the less added
 * beside this one (ADR-0028).
 */
function locatePath(
  reading: Reading,
  path: number[],
  what: string,
  byPlace = false,
): Located | Failure {
  const at = spanAt(reading, path);
  const node = nodeAt(reading.written, path);
  if (at === undefined || node === undefined) {
    return fail(`${DIFFERENT_READINGS} at ${what}; no edit is made`);
  }
  const { span, parent } = at;
  if (!hasWellFormedAttributes(reading.xml, openingTagOf(span))) {
    return fail(
      `the opening tag of ${what} holds more than name="value" attributes; no edit is made at such a tag`,
    );
  }
  const writtenId = attributeOf(node, ID_KEY);
  const idSpan = span.attributes.get("id");
  const scannedId = idSpan === undefined ? undefined : writtenValue(reading.xml, idSpan);
  if (writtenId !== scannedId) {
    return fail(`${DIFFERENT_READINGS} at ${what}; no edit is made`);
  }
  if (writtenId !== undefined && !byPlace) {
    const count = countInScan(reading.xml, reading.root, span.name, writtenId);
    if (count !== 1) {
      return fail(
        `found ${count} <${span.name}> elements with the identifier of ${what} in the document text; an edit needs exactly one`,
      );
    }
  }
  return { path, span, parent };
}

/** The element that the parsed document declares under an identifier. */
export function locate(reading: Reading, id: string): Located | Failure {
  if (typeof id !== "string" || id.trim() === "") {
    return fail("no identifier is given for the element");
  }
  const paths = pathsOfId(reading.resolved, id);
  const path = paths[0];
  if (path === undefined) {
    return fail(`element "${id}" is not declared in the document`);
  }
  if (paths.length > 1) {
    return fail(
      `element "${id}" is declared ${paths.length} times in the document; an edit needs it declared once`,
    );
  }
  return locatePath(reading, path, `"${id}"`);
}

function locateSection(reading: Reading, section: string): Located | Failure {
  const names = String(section)
    .split("/")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) {
    return fail(
      'a section is named by the element names that lead to it from the root, such as "requirements"',
    );
  }
  const path = [reading.rootIndex];
  let node = reading.written[reading.rootIndex];
  for (const name of names) {
    const children = childrenOf(node);
    const matches = children.flatMap((child, index) =>
      isElement(child) && tagOf(child) === name ? [index] : [],
    );
    const index = matches[0];
    if (index === undefined || matches.length > 1) {
      return fail(
        `the document holds ${matches.length} <${name}> elements at the section "${section}"; a section must be one element`,
      );
    }
    path.push(index);
    node = children[index];
  }
  return locatePath(reading, path, `the section "${section}"`);
}

// ---------------------------------------------------------------------------
// How a document sets its elements out
// ---------------------------------------------------------------------------

/** What ends the lines of a document, and what one step of its indentation is. */
export interface Layout {
  newline: string;
  step: string;
}

/** A text without the white space of XML at its ends: space, tab, line break. */
export function trimSpaces(text: string): string {
  return text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
}

function isBlank(character: string | undefined): boolean {
  return character === " " || character === "\t";
}

/** The offset at which the line of an offset begins. */
function lineStart(xml: string, offset: number): number {
  return xml.lastIndexOf("\n", offset - 1) + 1;
}

/**
 * The white space that begins the line of an offset, and whether nothing else
 * stands between it and the offset.
 */
export function indentAt(
  xml: string,
  offset: number,
): { alone: boolean; indent: string } {
  const start = lineStart(xml, offset);
  let end = start;
  while (end < offset && isBlank(xml[end])) end += 1;
  return { alone: end === offset, indent: xml.slice(start, end) };
}

/** The offset of the first character at or after an offset that is no space or tab. */
export function skipBlanks(xml: string, offset: number): number {
  let end = offset;
  while (isBlank(xml[end])) end += 1;
  return end;
}

/** Whether a line ends at an offset: a line break stands there, or the text ends. */
function lineEndsAt(xml: string, offset: number): boolean {
  return (
    offset >= xml.length ||
    xml[offset] === "\n" ||
    (xml[offset] === "\r" && xml[offset + 1] === "\n")
  );
}

/**
 * The line break of a document is the one that ends its first line: a carriage
 * return and a line feed, or a line feed. (One of the other kind somewhere in
 * the document, inside a comment say, does not change what its lines end with.)
 * A step of indentation is that of the first element inside the root, or two
 * spaces.
 */
export function layoutOf(xml: string, root: ElementSpan): Layout {
  const firstBreak = xml.indexOf("\n");
  const newline = firstBreak > 0 && xml[firstBreak - 1] === "\r" ? "\r\n" : "\n";
  const first = root.children[0];
  const outer = indentAt(xml, root.start).indent;
  const inner = first === undefined ? undefined : indentAt(xml, first.start);
  const step =
    inner?.alone && inner.indent.length > outer.length && inner.indent.startsWith(outer)
      ? inner.indent.slice(outer.length)
      : "  ";
  return { newline, step };
}

/**
 * An element with the lines it stands on, where they hold nothing else: the
 * line break before its first line goes with it, and so do spaces after it.
 */
export function withItsLines(
  xml: string,
  span: { start: number; end: number },
): { start: number; end: number } {
  const start = lineStart(xml, span.start);
  const end = skipBlanks(xml, span.end);
  if (start === 0 || !indentAt(xml, span.start).alone || !lineEndsAt(xml, end)) {
    return { start: span.start, end: span.end };
  }
  return { start: xml[start - 2] === "\r" ? start - 2 : start - 1, end };
}

// ---------------------------------------------------------------------------
// One change, and its confirmation
// ---------------------------------------------------------------------------

/** One change to the text, and what the ordered reading must show for it. */
interface Change {
  /** The text between these two offsets is replaced. */
  start: number;
  end: number;
  text: string;
  /** The element whose children change, as a place of the ordered reading. */
  parentPath: number[];
  /** At this index among its children, this many nodes go and these come. */
  index: number;
  removed: number;
  added: OrderedNode[];
}

/** The text of a text node, or nothing for a node of another kind. */
function textOf(node: OrderedNode | undefined): string | undefined {
  if (node === undefined || tagOf(node) !== TEXT_KEY) return undefined;
  const value = node[TEXT_KEY];
  return typeof value === "string" ? value : undefined;
}

/** Whether a text is two texts in a row with nothing but white space between them. */
function joins(first: string, second: string, joined: string | undefined): boolean {
  if (joined === undefined || joined.length < first.length + second.length) return false;
  if (!joined.startsWith(first) || !joined.endsWith(second)) return false;
  return /^[ \t\r\n]*$/.test(joined.slice(first.length, joined.length - second.length));
}

/**
 * The read-back. `before` and `after` are two readings of the two texts, both
 * ordered. The change is confirmed when the reading after is the reading before
 * with the nodes of the change gone and come at their place, and nothing else.
 *
 * With `compare: "around"` the nodes that came are not looked at, only their
 * number: everything around them must be as it was. That is how the readings
 * with entity references resolved are compared, where a text given on its own
 * cannot be read as it reads inside the document.
 */
export function changeConfirmed(
  before: OrderedNode[],
  after: OrderedNode[],
  change: Pick<Change, "parentPath" | "index" | "removed" | "added">,
  compare: "all" | "around" = "all",
): boolean {
  let was = before;
  let is = after;
  for (const step of change.parentPath) {
    if (was.length !== is.length) return false;
    for (let index = 0; index < was.length; index += 1) {
      if (index !== step && !same(was[index], is[index])) return false;
    }
    const wasNode = was[step];
    const isNode = is[step];
    if (!isElement(wasNode) || !isElement(isNode)) return false;
    if (tagOf(wasNode) !== tagOf(isNode)) return false;
    if (!same(wasNode[ATTRIBUTES_KEY], isNode[ATTRIBUTES_KEY])) return false;
    was = childrenOf(wasNode);
    is = childrenOf(isNode);
  }
  const head = was.slice(0, change.index);
  const tail = was.slice(change.index + change.removed);
  const first = textOf(head.at(-1));
  const second = textOf(tail[0]);
  if (change.added.length === 0 && first !== undefined && second !== undefined) {
    // An element is gone from between two texts: the parser now reads the two
    // as one text, which must be the first, then white space, then the second.
    const joinedAt = head.length - 1;
    return (
      is.length === head.length + tail.length - 1 &&
      same(head.slice(0, -1), is.slice(0, joinedAt)) &&
      joins(first, second, textOf(is[joinedAt])) &&
      same(tail.slice(1), is.slice(joinedAt + 1))
    );
  }
  const added = change.added.length;
  if (is.length !== head.length + added + tail.length) return false;
  if (!same(head, is.slice(0, head.length))) return false;
  if (!same(tail, is.slice(head.length + added))) return false;
  return (
    compare === "around" || same(change.added, is.slice(head.length, head.length + added))
  );
}

/** The findings of the second list that the first does not have. */
function newFindings(before: Diagnostic[], after: Diagnostic[]): Diagnostic[] {
  const key = (finding: Diagnostic): string =>
    `${finding.rule ?? ""}\u0000${finding.message}`;
  const had = new Map<string, number>();
  for (const finding of before) had.set(key(finding), (had.get(key(finding)) ?? 0) + 1);
  return after.filter((finding) => {
    const left = had.get(key(finding)) ?? 0;
    if (left === 0) return true;
    had.set(key(finding), left - 1);
    return false;
  });
}

/** The lifecycle statuses that a reading declares. */
interface Statuses {
  /** The status of each element that has an identifier, where it declares one. */
  byId: Map<string, string | undefined>;
  /**
   * How many elements without an identifier declare each status, by the name of
   * the element. Such elements cannot be told apart, so they are counted.
   */
  nameless: Map<string, number>;
}

const NAMELESS_KEY = "\u0000";

function declaredStatuses(
  nodes: OrderedNode[],
  into: Statuses = { byId: new Map(), nameless: new Map() },
): Statuses {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    const tag = tagOf(node) ?? "";
    if (!REFERENCE_ELEMENTS.has(tag)) {
      const id = attributeOf(node, ID_KEY);
      const status = attributeOf(node, STATUS_KEY);
      if (id !== undefined && id !== "") into.byId.set(id, status);
      else if (status !== undefined) {
        const key = `${tag}${NAMELESS_KEY}${status}`;
        into.nameless.set(key, (into.nameless.get(key) ?? 0) + 1);
      }
    }
    declaredStatuses(childrenOf(node), into);
  }
  return into;
}

/**
 * What an edit did to a lifecycle status: an identifier that was there and
 * declares another status now, a new one that declares more than draft, or one
 * more element without an identifier that declares more than draft.
 */
function statusChanges(before: OrderedNode[], after: OrderedNode[]): string[] {
  const was = declaredStatuses(before);
  const now = declaredStatuses(after);
  const changes: string[] = [];
  for (const [id, status] of now.byId) {
    if (was.byId.has(id)) {
      const previous = was.byId.get(id);
      if (previous !== status) {
        changes.push(
          `"${id}" from ${previous ?? "no status"} to ${status ?? "no status"}`,
        );
      }
    } else if (status !== undefined && status !== "draft") {
      changes.push(`"${id}" is new and declares the status ${status}`);
    }
  }
  for (const [key, count] of now.nameless) {
    const [tag, status] = key.split(NAMELESS_KEY);
    if (status !== "draft" && count > (was.nameless.get(key) ?? 0)) {
      changes.push(
        `a <${tag}> element without an identifier declares the status ${status}`,
      );
    }
  }
  return changes;
}

/** An edit that was made and confirmed, with the typed model of its result. */
export type Done = { ok: true; xml: string; document: RqmlDocument };

interface Demands {
  /** What the edit is, for the reason of a refusal. */
  what: string;
  /** The status that the given text declares is meant (the request said so). */
  statusWithText: boolean;
  /** After the edit this place must declare this identifier. */
  declares?: { path: number[]; id: string };
}

/** Makes a change, and returns it only once it is confirmed (ADR-0025, steps 4 to 6). */
function finish(reading: Reading, change: Change, demands: Demands): Done | Failure {
  const { xml } = reading;
  const updated = xml.slice(0, change.start) + change.text + xml.slice(change.end);

  const reparsed = parse(updated);
  if (!reparsed.ok) {
    return fail(`edit produced an unparseable document: ${reparsed.error.message}`);
  }
  let written: OrderedNode[];
  let resolved: OrderedNode[];
  try {
    written = parseOrdered(updated, "as-written");
    resolved = parseOrdered(updated, "resolved");
  } catch {
    return fail("edit produced a document that could not be read in order");
  }

  // 4. Read back: the one node, and nothing else.
  if (!changeConfirmed(reading.written, written, change)) {
    return fail(
      `could not confirm ${demands.what}: read back, the document does not differ from the one before in that element alone; nothing changed`,
    );
  }
  // The same with the entity references resolved, for everything around the
  // element: nothing an edit brings may change how another element reads.
  if (!changeConfirmed(reading.resolved, resolved, change, "around")) {
    return fail(
      `could not confirm ${demands.what}: read back with its entity references resolved, the document differs from the one before outside that element; nothing changed`,
    );
  }
  if (demands.declares !== undefined) {
    const { path, id } = demands.declares;
    if (attributeOf(nodeAt(resolved, path), ID_KEY) !== id) {
      return fail(
        `the text given does not declare the identifier "${id}"; a replacement is the same kind of element under the same identifier`,
      );
    }
  }

  // 5. Integrity: no finding that the document before did not have.
  const findings = newFindings(checkIntegrity(xml), checkIntegrity(updated));
  if (findings.length > 0) {
    return fail(
      `the edit would leave the document with ${findings.length === 1 ? "an integrity finding" : `${findings.length} integrity findings`} that it did not have; nothing changed. ${findings.map((finding) => finding.message).join(" ")}`,
    );
  }

  // 6. No status changes on the edit's own account.
  if (!demands.statusWithText) {
    const changes = statusChanges(reading.resolved, resolved);
    if (changes.length > 0) {
      return fail(
        `the edit would change a lifecycle status (${changes.join("; ")}); nothing changed. A status changes through the status-transition edit, or with this edit where the request says that the status is stated with the text`,
      );
    }
  }

  return { ok: true, xml: updated, document: reparsed.document };
}

/**
 * A character that XML does not allow in a document: a control character other
 * than tab, line feed and carriage return, half of a surrogate pair, or one of
 * the two last characters of the basic plane.
 */
export const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/** A text read as one element and nothing beside it, by the scan and by the parser. */
function readOne(element: string): { node: OrderedNode; span: ElementSpan } | Failure {
  const notOne = fail(
    "the text given is not one element: it begins with the opening tag of the element and ends with its closing tag, with nothing before or after and no document type declaration in it",
  );
  if (typeof element !== "string") return notOne;
  let span: ElementSpan | undefined;
  try {
    span = elementTree(element);
  } catch {
    span = undefined;
  }
  if (span === undefined || span.start !== 0 || span.end !== element.length)
    return notOne;
  let nodes: OrderedNode[];
  try {
    nodes = parseOrdered(element, "as-written");
  } catch (error) {
    return fail(
      `the text given could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const node = nodes[0];
  if (nodes.length !== 1 || !isElement(node) || tagOf(node) !== span.name) return notOne;
  return { node, span };
}

/** A text given for an element: one element, in characters that XML allows. */
function readGiven(element: string): { node: OrderedNode; span: ElementSpan } | Failure {
  if (typeof element === "string" && NOT_XML.test(element)) {
    return fail("the text given holds a character that XML does not allow in a document");
  }
  const one = readOne(element);
  if (failed(one)) return one;
  // The library's parser resolves the entities of a document and leaves a
  // character reference as it is written, so an identifier written with one
  // (`REQ&#45;1`) would be another identifier to the library than to other
  // readers of the document.
  const withReference = (span: ElementSpan): boolean => {
    const id = span.attributes.get("id");
    if (id !== undefined && element.slice(id.valueStart, id.valueEnd).includes("&#")) {
      return true;
    }
    return span.children.some(withReference);
  };
  if (withReference(one.span)) {
    return fail(
      "an identifier in the text given is written with a character reference; an identifier is written with its own characters",
    );
  }
  return one;
}

/** Whether a request is an object at all, so that its fields can be read. */
function isRequest(request: unknown): boolean {
  return typeof request === "object" && request !== null;
}

const NO_REQUEST = "the request is not an object with the fields this edit needs";

const strip = (result: Done | Failure): ElementEditResult =>
  result.ok ? { ok: true, xml: result.xml } : result;

// ---------------------------------------------------------------------------
// Read, remove, replace
// ---------------------------------------------------------------------------

/**
 * The text of the element that the document declares under an identifier,
 * exactly as the document writes it, from the first character of its opening
 * tag to the last of its closing tag. Nothing where the document does not
 * declare the identifier exactly once, or where it cannot be read.
 */
export function elementText(xml: string, id: string): string | undefined {
  const reading = readDocument(xml);
  if (failed(reading)) return undefined;
  const located = locate(reading, id);
  if (failed(located)) return undefined;
  const text = xml.slice(located.span.start, located.span.end);
  // The read is confirmed as an edit is: the text, read on its own, must be the
  // element that the parser has at that place.
  const alone = readOne(text);
  if (failed(alone) || !same(alone.node, nodeAt(reading.written, located.path))) {
    return undefined;
  }
  return text;
}

/**
 * Take out the element declared under an identifier, with everything it holds
 * and with the lines it stood on where they hold nothing else. Refused where a
 * trace edge that stays still names the element or something in it.
 */
export function removeElement(
  xml: string,
  request: RemoveElementRequest,
): ElementEditResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const located = locate(reading, request.id);
  if (failed(located)) return located;
  return strip(removeLocated(reading, located, request.id));
}

/** Takes out an element that is already found, with the lines it stood on. */
export function removeLocated(
  reading: Reading,
  located: Located,
  id: string,
): Done | Failure {
  const index = located.path.at(-1);
  if (located.parent === undefined || index === undefined) {
    return fail(`"${id}" is the root of the document; it cannot be removed`);
  }
  const cut = withItsLines(reading.xml, located.span);
  return finish(
    reading,
    {
      ...cut,
      text: "",
      parentPath: located.path.slice(0, -1),
      index,
      removed: 1,
      added: [],
    },
    // Nothing comes with a removal, so no status can change by it.
    { what: `the removal of "${id}"`, statusWithText: true },
  );
}

/** Puts a text in the place of an element that is already found. */
export function replaceLocated(
  reading: Reading,
  located: Located,
  id: string,
  element: string,
  statusWithText: boolean,
): Done | Failure {
  const index = located.path.at(-1);
  if (located.parent === undefined || index === undefined) {
    return fail(`"${id}" is the root of the document; it cannot be replaced`);
  }
  const given = readGiven(element);
  if (failed(given)) return given;
  if (given.span.name !== located.span.name) {
    return fail(
      `the text given is a <${given.span.name}> element and "${id}" is a <${located.span.name}> element; a replacement is the same kind of element under the same identifier`,
    );
  }
  return finish(
    reading,
    {
      start: located.span.start,
      end: located.span.end,
      text: element,
      parentPath: located.path.slice(0, -1),
      index,
      removed: 1,
      added: [given.node],
    },
    {
      what: `the replacement of "${id}"`,
      statusWithText,
      declares: { path: located.path, id },
    },
  );
}

/**
 * Put a text in the place of the element declared under an identifier. The
 * text is written byte for byte. It must be one element of the same kind under
 * the same identifier.
 */
export function replaceElement(
  xml: string,
  request: ReplaceElementRequest,
): ElementEditResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const located = locate(reading, request.id);
  if (failed(located)) return located;
  return strip(
    replaceLocated(
      reading,
      located,
      request.id,
      request.element,
      // Only the value true says so; any other value is not a yes.
      request.statusWithText === true,
    ),
  );
}

// ---------------------------------------------------------------------------
// Add
// ---------------------------------------------------------------------------

/** Where the new element comes to stand, once the place is found in the document. */
type Spot =
  | { side: "before" | "after"; sibling: Located }
  | { side: "first" | "last"; container: Located };

/** The kinds of place a new element can be given. */
const PLACES = [
  "after",
  "before",
  "firstIn",
  "lastIn",
  "firstInSection",
  "lastInSection",
] as const;

function spotOf(reading: Reading, place: ElementPlace): Spot | Failure {
  const beside = (id: string, side: "before" | "after"): Spot | Failure => {
    const sibling = locate(reading, id);
    if (failed(sibling)) return sibling;
    if (sibling.parent === undefined) {
      return fail(`"${id}" is the root of the document; nothing stands beside it`);
    }
    return { side, sibling };
  };
  const inside = (
    container: Located | Failure,
    side: "first" | "last",
  ): Spot | Failure => (failed(container) ? container : { side, container });

  // A place is one of the six, with the text that names the element or section.
  const stated =
    typeof place === "object" && place !== null
      ? PLACES.flatMap((kind) => {
          const name = (place as Record<string, unknown>)[kind];
          return name === undefined ? [] : [{ kind, name }];
        })
      : [];
  const [only] = stated;
  if (only === undefined || stated.length > 1 || typeof only.name !== "string") {
    const fault =
      only === undefined
        ? "no place"
        : stated.length > 1
          ? "more than one place"
          : "a place that is not named by a text";
    return fail(
      `the request states ${fault} for the new element; a place is one of ${PLACES.join(", ")}, with the identifier or the section it names`,
    );
  }
  const { kind, name } = only;
  if (kind === "after" || kind === "before") return beside(name, kind);
  if (kind === "firstIn") return inside(locate(reading, name), "first");
  if (kind === "lastIn") return inside(locate(reading, name), "last");
  return inside(
    locateSection(reading, name),
    kind === "firstInSection" ? "first" : "last",
  );
}

/** The element of a container that stands at this number among its elements. */
function childOf(
  reading: Reading,
  container: Located,
  ordinal: number,
): Located | Failure {
  const children = childrenOf(nodeAt(reading.written, container.path));
  let seen = -1;
  const index = children.findIndex((child) => {
    if (isElement(child)) seen += 1;
    return isElement(child) && seen === ordinal;
  });
  if (index < 0) return fail(`${DIFFERENT_READINGS}; no edit is made`);
  return locatePath(
    reading,
    [...container.path, index],
    "the element beside the new one",
    true,
  );
}

/** A place in the text for a new element, before the text of the element is known. */
interface Plan {
  /** The indentation the new element gets. */
  indent: string;
  /** The change that puts this text there. The nodes it adds are filled in later. */
  change: (text: string) => Omit<Change, "added" | "removed">;
}

/** Comments that follow an element on its own line stay with it. */
const TRAILING_COMMENTS = /(?:[ \t]*<!--(?:(?!-->)[^\r\n])*-->)*/y;

/**
 * The offset after the end of an element and after the comments that follow it
 * on its line, and how many those are. Such a comment is about the element, so
 * what is put after the element goes after the comment.
 */
export function afterItsComments(
  xml: string,
  end: number,
): { offset: number; comments: number } {
  TRAILING_COMMENTS.lastIndex = end;
  const trailing = TRAILING_COMMENTS.exec(xml)?.[0] ?? "";
  return {
    offset: end + trailing.length,
    comments: trailing.match(/<!--/g)?.length ?? 0,
  };
}

function planBeside(reading: Reading, sibling: Located, side: "before" | "after"): Plan {
  const { xml } = reading;
  const { newline, step } = layoutOf(xml, reading.root);
  const own = indentAt(xml, sibling.span.start);
  const holder = sibling.parent ?? reading.root;
  const outer = indentAt(xml, holder.start).indent;
  const indent = own.alone ? own.indent : outer + step;
  const parentPath = sibling.path.slice(0, -1);
  const position = sibling.path.at(-1) ?? 0;

  if (side === "before") {
    const at = sibling.span.start;
    return {
      indent,
      change: (text) => ({
        start: at,
        end: at,
        // Where the sibling begins its line, the new element takes that place
        // and the sibling moves to a line of its own.
        text: own.alone
          ? `${text}${newline}${indent}`
          : `${newline}${indent}${text}${newline}${indent}`,
        parentPath,
        index: position,
      }),
    };
  }

  const { offset: at, comments: skipped } = afterItsComments(xml, sibling.span.end);
  const next = skipBlanks(xml, at);
  const index = position + 1 + skipped;
  if (lineEndsAt(xml, next)) {
    return {
      indent,
      change: (text) => ({
        start: at,
        end: at,
        text: `${newline}${indent}${text}`,
        parentPath,
        index,
      }),
    };
  }
  // More stands on the line after it: that goes to a line of its own.
  const follow = next === holder.contentEnd ? outer : indent;
  return {
    indent,
    change: (text) => ({
      start: at,
      end: next,
      text: `${newline}${indent}${text}${newline}${follow}`,
      parentPath,
      index,
    }),
  };
}

function planInside(
  reading: Reading,
  container: Located,
  side: "first" | "last",
): Plan | Failure {
  const { xml } = reading;
  const { span, path } = container;
  const { newline, step } = layoutOf(xml, reading.root);
  const outer = indentAt(xml, span.start).indent;
  const indent = outer + step;

  if (span.single) {
    // "<name attributes/>" becomes an opening and a closing tag.
    const slash = span.end - 2;
    if (xml[slash] !== "/") return fail(`${DIFFERENT_READINGS}; no edit is made`);
    let end = slash;
    while (end > span.start && /\s/.test(xml[end - 1] ?? "")) end -= 1;
    return {
      indent,
      change: (text) => ({
        start: end,
        end: span.end,
        text: `>${newline}${indent}${text}${newline}${outer}</${span.name}>`,
        parentPath: path,
        index: 0,
      }),
    };
  }

  const content = xml.slice(span.contentStart, span.contentEnd);
  if (trimSpaces(content) === "") {
    // Nothing in it. With its two tags on one line, they go to lines of their own.
    const onOneLine = !content.includes("\n");
    return {
      indent,
      change: (text) => ({
        start: span.contentStart,
        end: onOneLine ? span.contentEnd : span.contentStart,
        text: onOneLine
          ? `${newline}${indent}${text}${newline}${outer}`
          : `${newline}${indent}${text}`,
        parentPath: path,
        index: 0,
      }),
    };
  }

  // It holds a comment or text, and no element.
  if (!content.includes("\n")) {
    // All on one line with its two tags: what it holds, the new element and
    // the closing tag each get a line of their own.
    const held = trimSpaces(content);
    return {
      indent,
      change: (text) => ({
        start: span.contentStart,
        end: span.contentEnd,
        text:
          side === "first"
            ? `${newline}${indent}${text}${newline}${indent}${held}${newline}${outer}`
            : `${newline}${indent}${held}${newline}${indent}${text}${newline}${outer}`,
        parentPath: path,
        index: side === "first" ? 0 : childrenOf(nodeAt(reading.written, path)).length,
      }),
    };
  }
  if (side === "first") {
    const next = skipBlanks(xml, span.contentStart);
    const ends = lineEndsAt(xml, next);
    return {
      indent,
      change: (text) => ({
        start: span.contentStart,
        end: ends ? span.contentStart : next,
        text: ends
          ? `${newline}${indent}${text}`
          : `${newline}${indent}${text}${newline}${indent}`,
        parentPath: path,
        index: 0,
      }),
    };
  }
  const held = content.replace(/[ \t\r\n]+$/, "");
  const at = span.contentStart + held.length;
  const closesOnItsOwnLine = content.slice(held.length).includes("\n");
  return {
    indent,
    change: (text) => ({
      start: at,
      end: closesOnItsOwnLine ? at : span.contentEnd,
      text: closesOnItsOwnLine
        ? `${newline}${indent}${text}`
        : `${newline}${indent}${text}${newline}${outer}`,
      parentPath: path,
      index: childrenOf(nodeAt(reading.written, path)).length,
    }),
  };
}

function planOf(reading: Reading, spot: Spot): Plan | Failure {
  if ("sibling" in spot) return planBeside(reading, spot.sibling, spot.side);
  const count = spot.container.span.children.length;
  if (count === 0) return planInside(reading, spot.container, spot.side);
  // Among elements: before the first of them, or after the last.
  const sibling = childOf(reading, spot.container, spot.side === "first" ? 0 : count - 1);
  if (failed(sibling)) return sibling;
  return planBeside(reading, sibling, spot.side === "first" ? "before" : "after");
}

/**
 * Adds an element whose text is made once its place is known: `render` is given
 * the indentation the element gets and how the document sets its lines out.
 */
export function addIn(
  reading: Reading,
  place: ElementPlace,
  render: (at: { indent: string; layout: Layout }) => string,
  statusWithText: boolean,
): Done | Failure {
  const spot = spotOf(reading, place);
  if (failed(spot)) return spot;
  return addAt(reading, spot, render, statusWithText);
}

/** How many elements of a name the root element holds, by the parser's reading. */
export function sectionsNamed(reading: Reading, name: string): number {
  return childrenOf(reading.written[reading.rootIndex]).filter(
    (child) => isElement(child) && tagOf(child) === name,
  ).length;
}

/**
 * Adds an element inside the root element, for an edit of the library that
 * makes a section of the document: before the first section of the name given
 * where the root holds one, otherwise as the last element of the root. A
 * caller cannot name this place (a section has no identifier), so it is not
 * one of the places of {@link ElementPlace}.
 */
export function addInRoot(
  reading: Reading,
  before: string,
  render: (at: { indent: string; layout: Layout }) => string,
  statusWithText: boolean,
): Done | Failure {
  const root = locatePath(reading, [reading.rootIndex], "the root element");
  if (failed(root)) return root;
  const index = childrenOf(reading.written[reading.rootIndex]).findIndex(
    (child) => isElement(child) && tagOf(child) === before,
  );
  if (index < 0)
    return addAt(reading, { side: "last", container: root }, render, statusWithText);
  const sibling = locatePath(
    reading,
    [reading.rootIndex, index],
    `the section "${before}"`,
  );
  if (failed(sibling)) return sibling;
  return addAt(reading, { side: "before", sibling }, render, statusWithText);
}

function addAt(
  reading: Reading,
  spot: Spot,
  render: (at: { indent: string; layout: Layout }) => string,
  statusWithText: boolean,
): Done | Failure {
  const plan = planOf(reading, spot);
  if (failed(plan)) return plan;
  const text = render({
    indent: plan.indent,
    layout: layoutOf(reading.xml, reading.root),
  });
  const given = readGiven(text);
  if (failed(given)) return given;
  return finish(
    reading,
    { ...plan.change(text), removed: 0, added: [given.node] },
    { what: `the new <${given.span.name}> element`, statusWithText },
  );
}

/**
 * Add an element, given as text, at a stated place. The text is written byte
 * for byte, on a line of its own, with the indentation of the element it is
 * placed beside, or one step further in than its container where the container
 * holds no element yet.
 */
export function addElement(xml: string, request: AddElementRequest): ElementEditResult {
  if (!isRequest(request)) return fail(NO_REQUEST);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  return strip(
    addIn(reading, request.place, () => request.element, request.statusWithText === true),
  );
}

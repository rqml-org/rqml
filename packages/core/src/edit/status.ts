/**
 * Status-transition edit (REQ-CORE-SETSTATUS, REQ-CORE-SETSTATUS-DECLARED):
 * change a declared artifact's lifecycle `status` attribute in the document
 * text in place. A textual edit, so comments and hand formatting survive
 * (QGOAL-DIFF, ADR-0009).
 *
 * How the edit finds its place and how it knows that it succeeded is ADR-0020:
 * one scan of the markup finds the element's opening tag, and the result is
 * read back by comparing the parser's own trees of the text before and after.
 * They must differ in the status of the named element and in nothing else;
 * otherwise the edit is rejected.
 *
 * The trees that are compared leave entity references as they are written. An
 * attribute value in such a tree is decided by the text of its own tag alone,
 * so a difference at the element's status means that the change lies in that
 * element's opening tag. Resolved values would not show this: in a document
 * that declares entities of its own, the status the parser reads can change
 * through a change to a declaration, far from the tag.
 *
 * Deterministic: the same document and request always produce the same output.
 */

import { checkIntegrity } from "../analyze/integrity.js";
import { declaredElements } from "../model/types.js";
import { parse, parseTree } from "../parse/parse.js";
import {
  type OpeningTag,
  hasWellFormedAttributes,
  openingTags,
  writtenValue,
} from "./markup.js";

/** The RQML lifecycle status vocabulary (StatusType). */
export const STATUS_VALUES = ["draft", "review", "approved", "deprecated"] as const;
export type StatusValue = (typeof STATUS_VALUES)[number];

/**
 * The kinds of declared element to which the schema gives a status attribute.
 * A status change of any other kind is refused, since its result could not
 * validate. test/status.test.ts reads the schema files and fails when this list
 * and the schema differ.
 */
export const STATUS_KINDS = [
  "req",
  "goal",
  "qgoal",
  "decision",
  "issue",
  "approval",
  "edge",
] as const;

export interface SetStatusRequest {
  /** Declared artifact id (requirement, goal, …) whose status to change. */
  artifactId: string;
  /** Target lifecycle status. */
  status: string;
}

export type SetStatusResult =
  | { ok: true; xml: string; previousStatus?: string }
  | { ok: false; error: string };

/** A place in the parser's tree: the keys from the top to a node. */
type TreePath = string[];

const STATUS_KEY = "@_status";
const ID_KEY = "@_id";

/**
 * The element names a kind is written with. A trace edge is `<edge>` from
 * 2.1.0 on and `<traceEdge>` in a 2.0.1 document.
 */
function elementNames(kind: string): string[] {
  return kind === "edge" ? ["edge", "traceEdge"] : [kind];
}

function isBranch(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Where in the parser's tree the elements with one of `names` and the given id
 * stand. `name` is the element name the node was read under; the members of an
 * array of repeated elements share the name of the array.
 */
function elementsInTree(
  node: unknown,
  names: readonly string[],
  id: string,
  path: TreePath = [],
  name?: string,
  out: TreePath[] = [],
): TreePath[] {
  if (Array.isArray(node)) {
    node.forEach((member, i) => {
      elementsInTree(member, names, id, [...path, String(i)], name, out);
    });
    return out;
  }
  if (!isBranch(node)) return out;
  if (name !== undefined && names.includes(name) && node[ID_KEY] === id) out.push(path);
  for (const [key, value] of Object.entries(node)) {
    elementsInTree(value, names, id, [...path, key], key, out);
  }
  return out;
}

/**
 * The places where two trees of the parser differ. The search stops at the
 * second difference: the caller only asks whether there is exactly one.
 */
export function treeDifferences(
  before: unknown,
  after: unknown,
  path: TreePath = [],
  out: TreePath[] = [],
): TreePath[] {
  if (before === after || out.length > 1) return out;
  if (
    !isBranch(before) ||
    !isBranch(after) ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    out.push(path);
    return out;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    treeDifferences(before[key], after[key], [...path, key], out);
  }
  return out;
}

function valueAt(tree: unknown, path: TreePath): unknown {
  let node = tree;
  for (const key of path) node = isBranch(node) ? node[key] : undefined;
  return node;
}

function samePath(a: TreePath, b: TreePath): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

/**
 * The read-back. `before` and `after` are the parser's trees of the text before
 * and after the edit, with entity references as written. The change is
 * confirmed when the trees differ in exactly one place, that place is
 * `statusPlace` (the status of the declared element), and it holds `status`.
 */
export function statusChangeConfirmed(
  before: unknown,
  after: unknown,
  statusPlace: TreePath,
  status: string,
): boolean {
  const differences = treeDifferences(before, after);
  const difference = differences[0];
  return (
    difference !== undefined &&
    differences.length === 1 &&
    samePath(difference, statusPlace) &&
    valueAt(after, statusPlace) === status
  );
}

/** The scan, as a result: a text the pattern cannot get through is a refusal. */
function scanOpeningTags(xml: string): OpeningTag[] | undefined {
  try {
    return openingTags(xml);
  } catch {
    return undefined;
  }
}

/**
 * Transition the lifecycle status of `artifactId` to `status`. The edit changes
 * the value of that element's status attribute (or adds the attribute after the
 * id, in the id's quoting, where the tag has none) and no other byte. A no-op
 * (already at the target status) returns the input unchanged. The previous
 * status that is returned is the one the parsed document declared.
 *
 * Success is returned only after the result has been read back: the parsed
 * result differs from the parsed input in the status of the named element
 * alone, and that status is the requested one.
 */
export function setStatus(xml: string, request: SetStatusRequest): SetStatusResult {
  if (!(STATUS_VALUES as readonly string[]).includes(request.status)) {
    return {
      ok: false,
      error: `invalid status "${request.status}" (${STATUS_VALUES.join(" | ")})`,
    };
  }
  const id = request.artifactId;

  // 1. The id must be declared, and declared once: with two declarations there
  // is no one element the request names.
  const parsed = parse(xml);
  if (!parsed.ok) {
    return { ok: false, error: `document does not parse: ${parsed.error.message}` };
  }
  const declared = declaredElements(parsed.document).filter((ref) => ref.id === id);
  const ref = declared[0];
  if (ref === undefined) {
    return { ok: false, error: `artifact "${id}" is not declared in the document` };
  }
  if (declared.length > 1) {
    return {
      ok: false,
      error: `artifact "${id}" is declared ${declared.length} times in the document; a status change needs it declared once`,
    };
  }

  // 2. The schema must give this kind of element a status attribute.
  if (!(STATUS_KINDS as readonly string[]).includes(ref.kind)) {
    return {
      ok: false,
      error: `"${id}" is a <${ref.kind}> element, which carries no lifecycle status (a status belongs to: ${STATUS_KINDS.join(", ")})`,
    };
  }
  const names = elementNames(ref.kind);

  // What the parsed document declares: the element's place in the parser's
  // tree, and its status there.
  const resolved = parseTree(xml);
  const places = elementsInTree(resolved, names, id);
  const place = places[0];
  if (place === undefined || places.length > 1) {
    return {
      ok: false,
      error: `the parsed document holds ${places.length} <${ref.kind}> elements with id "${id}"; a status change needs exactly one`,
    };
  }
  const statusPlace = [...place, STATUS_KEY];
  const declaredStatus = valueAt(resolved, statusPlace);
  const previousStatus = typeof declaredStatus === "string" ? declaredStatus : undefined;
  if (previousStatus === request.status) return { ok: true, xml, previousStatus };

  // The same element with its attributes as they are written. Its id there is
  // what the scan looks for, so no table of entities is needed to find the tag.
  const writtenBefore = parseTree(xml, "as-written");
  const writtenId = valueAt(writtenBefore, [...place, ID_KEY]);
  if (typeof writtenId !== "string") {
    return { ok: false, error: `could not read the id of "${id}" as it is written` };
  }

  // 3. One scan of the markup: the opening tag with that name and id. Text in
  // a comment, a CDATA section or a processing instruction is never a tag.
  const scanned = scanOpeningTags(xml);
  if (scanned === undefined) {
    return { ok: false, error: "could not scan the markup of the document" };
  }
  const tags = scanned.filter((tag) => {
    const idSpan = tag.attributes.get("id");
    return (
      names.includes(tag.name) &&
      idSpan !== undefined &&
      writtenValue(xml, idSpan) === writtenId
    );
  });
  const tag = tags[0];
  if (tag === undefined || tags.length > 1) {
    return {
      ok: false,
      error: `found ${tags.length} <${ref.kind}> opening tags with id "${id}" in the document text; a status change needs exactly one`,
    };
  }
  if (!hasWellFormedAttributes(xml, tag)) {
    return {
      ok: false,
      error: `the opening tag of "${id}" holds more than name="value" attributes; a status change is not made in such a tag`,
    };
  }

  // 4. Replace the value between its quotes, or add the attribute after the id.
  const statusSpan = tag.attributes.get("status");
  const idSpan = tag.attributes.get("id");
  let updated: string;
  if (statusSpan !== undefined) {
    updated =
      xml.slice(0, statusSpan.valueStart) +
      request.status +
      xml.slice(statusSpan.valueEnd);
  } else if (idSpan !== undefined) {
    const afterId = idSpan.valueEnd + 1;
    const quote = idSpan.quote;
    updated = `${xml.slice(0, afterId)} status=${quote}${request.status}${quote}${xml.slice(afterId)}`;
  } else {
    return { ok: false, error: `could not locate the id attribute of "${id}"` };
  }

  // 5. Read back: the parser's trees of the two texts differ in exactly one
  // place, the status of the declared element, which holds the requested value.
  const reparsed = parse(updated);
  if (!reparsed.ok) {
    return {
      ok: false,
      error: `edit produced an unparseable document: ${reparsed.error.message}`,
    };
  }
  const writtenAfter = parseTree(updated, "as-written");
  if (!statusChangeConfirmed(writtenBefore, writtenAfter, statusPlace, request.status)) {
    return {
      ok: false,
      error: `could not confirm the status change of "${id}": read back, the document does not differ from the one before in that status alone; nothing changed`,
    };
  }

  // 6. The integrity check, as for every textual edit.
  if (checkIntegrity(updated).length > checkIntegrity(xml).length) {
    return {
      ok: false,
      error: "edit introduced an integrity violation; document left unchanged",
    };
  }

  return previousStatus !== undefined
    ? { ok: true, xml: updated, previousStatus }
    : { ok: true, xml: updated };
}

/**
 * Edits that take a requirement or a package as data (REQ-CORE-EDIT-REQUIREMENT):
 * add a requirement, revise one, add a package. Each writes text and then goes
 * through the edits of edit/element.ts, so it is confirmed as they are
 * (REQ-CORE-EDIT-CONFIRMED, ADR-0025).
 *
 * The data carry no status. A new requirement is written as a draft, and a
 * revised one keeps the status it has: a status is a recorded decision and
 * changes through the status-transition edit alone (REQ-CORE-SETSTATUS).
 *
 * A revise does not write the requirement anew from the data. The typed model
 * holds no comment and leaves out the content of markup that stands inside a
 * text, so that would lose both. It rewrites the parts that read differently,
 * and every other byte of the requirement stays.
 *
 * White space is the white space of XML: space, tab, carriage return and line
 * feed. A no-break space is a character like any other.
 */

import type { Criterion, Requirement } from "../model/types.js";
import { requirementIndex } from "../trace/index.js";
import {
  type Done,
  type ElementEditResult,
  type ElementPlace,
  type Layout,
  NOT_XML,
  addIn,
  afterItsComments,
  indentAt,
  layoutOf,
  locate,
  readDocument,
  replaceLocated,
  skipBlanks,
  trimSpaces,
  withItsLines,
} from "./element.js";
import type { AttributeSpan, ElementSpan } from "./markup.js";

/** A requirement as data: the typed model's requirement without its status. */
export type RequirementData = Omit<Requirement, "status">;

export interface AddRequirementRequest {
  requirement: RequirementData;
  /**
   * The identifier of the package it is added to, as its last requirement.
   * Without it the requirement is added last among those that stand in no
   * package.
   */
  package?: string;
}

export interface ReviseRequirementRequest {
  /** The requirement as it is to read; its `id` names the one to revise. */
  requirement: RequirementData;
  /**
   * Write the statement and the acceptance criteria anew although they read
   * the same, so that their text holds the data and nothing else (markup inside
   * them, which the typed model does not show, is gone).
   */
  anew?: boolean;
}

export interface AddPackageRequest {
  id: string;
  title: string;
}

type Failure = { ok: false; error: string };

const fail = (error: string): Failure => ({ ok: false, error });

function failed(value: object): value is Failure {
  return "error" in value;
}

const strip = (result: Done | Failure): ElementEditResult =>
  result.ok ? { ok: true, xml: result.xml } : result;

/** A text of the data that cannot be written so that it reads as the data. */
class Unwritable extends Error {}

/** Runs an edit, and gives a text that cannot be written as its refusal. */
function refusing(edit: () => ElementEditResult): ElementEditResult {
  try {
    return edit();
  } catch (error) {
    if (error instanceof Unwritable) return fail(error.message);
    throw error;
  }
}

function isRequest(request: unknown): boolean {
  return typeof request === "object" && request !== null;
}

const NO_REQUEST = "the request is not an object with the fields this edit needs";

// ---------------------------------------------------------------------------
// Writing a requirement as text
// ---------------------------------------------------------------------------

/** A text as it reads: every run of white space is one space. */
const collapse = (text: string): string => trimSpaces(text.replace(/[ \t\r\n]+/g, " "));

/** What a character reference looks like: `&#8212;` or `&#x2014;`. */
const CHARACTER_REFERENCE = /&#(?:[0-9]+|x[0-9A-Fa-f]+);/;

/**
 * A text of the data as it stands in the document.
 *
 * Two kinds of text are refused. A character that XML does not allow would
 * leave a document that is not well-formed. And the characters of a character
 * reference: the library's parser reads `&#8212;` and those eight characters
 * written out (`&amp;#8212;`) as one and the same text, so the library could
 * write either and not know what another reader of the document will see.
 */
function escapeText(text: string): string {
  if (NOT_XML.test(text)) {
    throw new Unwritable(
      "the data hold a character that XML does not allow in a document; nothing changed",
    );
  }
  const reference = CHARACTER_REFERENCE.exec(text)?.[0];
  if (reference !== undefined) {
    throw new Unwritable(
      `the data hold "${reference}" in a text that is to be written. The library's parser reads a character reference and these same characters written out as one text, so it cannot write them and know what another reader will see; give the character itself. Nothing changed`,
    );
  }
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** The value of an attribute, to stand between quotes of this kind. */
function attributeValue(value: string, quote: '"' | "'" = '"'): string {
  const escaped = escapeText(collapse(value));
  return quote === '"'
    ? escaped.replaceAll('"', "&quot;")
    : escaped.replaceAll("'", "&apos;");
}

/** An element that holds a text, with the line breaks of the document inside it. */
function textElement(name: string, text: string, layout: Layout): string {
  const written = escapeText(trimSpaces(text)).replace(/\r\n?|\n/g, layout.newline);
  return `<${name}>${written}</${name}>`;
}

/** Lines that stand at this indentation, each after a line break. */
const lines = (all: readonly string[], indent: string, layout: Layout): string =>
  all.map((line) => `${layout.newline}${indent}${line}`).join("");

/** A criterion whose opening tag stands at this indentation. */
function criterionText(criterion: Criterion, indent: string, layout: Layout): string {
  const parts = [
    ...(criterion.given === undefined
      ? []
      : [textElement("given", criterion.given, layout)]),
    ...(criterion.when === undefined
      ? []
      : [textElement("when", criterion.when, layout)]),
    textElement("then", criterion.then, layout),
  ];
  const open =
    criterion.id === undefined
      ? "<criterion>"
      : `<criterion id="${attributeValue(criterion.id)}">`;
  return `${open}${lines(parts, indent + layout.step, layout)}${layout.newline}${indent}</criterion>`;
}

/** The acceptance block of a requirement, its opening tag at this indentation. */
function acceptanceText(
  criteria: readonly Criterion[],
  indent: string,
  layout: Layout,
): string {
  const inner = indent + layout.step;
  const all = criteria.map((criterion) => criterionText(criterion, inner, layout));
  return `<acceptance>${lines(all, inner, layout)}${layout.newline}${indent}</acceptance>`;
}

/** A new requirement, which is a draft, its opening tag at this indentation. */
function requirementText(data: RequirementData, indent: string, layout: Layout): string {
  const optional = (name: string, value: string | undefined): string[] =>
    value === undefined ? [] : [`${name}="${attributeValue(value)}"`];
  const attributes = [
    `id="${attributeValue(data.id)}"`,
    `type="${attributeValue(data.type)}"`,
    `title="${attributeValue(data.title)}"`,
    'status="draft"',
    ...optional("priority", data.priority),
    ...optional("ownerRef", data.ownerRef),
    ...optional("appliesTo", data.appliesTo),
  ];
  const inner = indent + layout.step;
  const parts = [
    textElement("statement", data.statement, layout),
    ...(data.rationale === undefined
      ? []
      : [textElement("rationale", data.rationale, layout)]),
    ...(data.notes === undefined ? [] : [textElement("notes", data.notes, layout)]),
    ...(data.acceptance.length === 0
      ? []
      : [acceptanceText(data.acceptance, inner, layout)]),
  ];
  return `<req ${attributes.join(" ")}>${lines(parts, inner, layout)}${layout.newline}${indent}</req>`;
}

// ---------------------------------------------------------------------------
// Whether a requirement reads as data
// ---------------------------------------------------------------------------

/** Whether two texts read the same; a text that is not there reads as no other. */
function sameText(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return collapse(a) === collapse(b);
}

function sameCriterion(a: Criterion, b: Criterion): boolean {
  return (
    sameText(a.id, b.id) &&
    sameText(a.given, b.given) &&
    sameText(a.when, b.when) &&
    sameText(a.then, b.then)
  );
}

/** Whether a parsed requirement reads as the data, its status aside. */
function readsAs(parsed: Requirement, data: RequirementData): boolean {
  return (
    parsed.id === data.id &&
    sameText(parsed.type, data.type) &&
    sameText(parsed.title, data.title) &&
    sameText(parsed.priority, data.priority) &&
    sameText(parsed.ownerRef, data.ownerRef) &&
    sameText(parsed.appliesTo, data.appliesTo) &&
    sameText(parsed.statement, data.statement) &&
    sameText(parsed.rationale, data.rationale) &&
    sameText(parsed.notes, data.notes) &&
    parsed.acceptance.length === data.acceptance.length &&
    parsed.acceptance.every((criterion, index) => {
      const other = data.acceptance[index];
      return other !== undefined && sameCriterion(criterion, other);
    })
  );
}

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrAbsent = (value: unknown): boolean => value === undefined || isText(value);

/**
 * What is wrong with the shape of the data, if anything. The data may come
 * from outside the type system (a tool call), and data that cannot be written
 * are refused with a reason, as every edit that is not made.
 */
function dataFault(data: RequirementData): string | undefined {
  if (typeof data !== "object" || data === null) return "no requirement is given";
  if (!isText(data.id) || data.id.trim() === "") {
    return "the requirement given has no identifier";
  }
  const given = `the requirement given for "${data.id}"`;
  if (!isText(data.type) || !isText(data.title) || !isText(data.statement)) {
    return `${given} needs a type, a title and a statement, each a text`;
  }
  const optional = [
    data.priority,
    data.ownerRef,
    data.appliesTo,
    data.rationale,
    data.notes,
  ];
  if (!optional.every(isTextOrAbsent)) {
    return `${given} has a priority, an owner, an applies-to, a rationale or notes that is not a text`;
  }
  if (!Array.isArray(data.acceptance)) {
    return `${given} has no list of acceptance criteria; a requirement without criteria has an empty list`;
  }
  const criteria: unknown[] = data.acceptance;
  const sound = criteria.every((criterion) => {
    if (typeof criterion !== "object" || criterion === null) return false;
    const { id, given: before, when, then } = criterion as Partial<Criterion>;
    return isText(then) && [id, before, when].every(isTextOrAbsent);
  });
  if (!sound) {
    return `${given} has an acceptance criterion without a then-text, or with a part that is not a text`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Add
// ---------------------------------------------------------------------------

/**
 * Add a requirement given as data: last in the named package, or last among
 * the requirements that stand in no package. It is written as a draft, with the
 * document's indentation step and line breaks.
 */
export function addRequirement(
  xml: string,
  request: AddRequirementRequest,
): ElementEditResult {
  return refusing(() => (isRequest(request) ? add(xml, request) : fail(NO_REQUEST)));
}

function add(xml: string, request: AddRequirementRequest): ElementEditResult {
  const data = request.requirement;
  const fault = dataFault(data);
  if (fault !== undefined) return fail(fault);
  const within = request.package;
  if (!isTextOrAbsent(within)) {
    return fail("the package of the request is not named by a text");
  }
  const reading = readDocument(xml);
  if (failed(reading)) return reading;

  if (
    within !== undefined &&
    !reading.document.packages.some(({ id }) => id === within)
  ) {
    return fail(`"${within}" is not a requirement package of the document`);
  }
  const place: ElementPlace =
    within === undefined ? { lastInSection: "requirements" } : { lastIn: within };
  const added = addIn(
    reading,
    place,
    ({ indent, layout }) => requirementText(data, indent, layout),
    false,
  );
  if (failed(added)) return added;

  // The parsed requirement must read as the data, as a draft, at that place.
  // The edit itself is confirmed already; this holds the writing of the data to
  // the same standard, so that a text written wrongly is refused and not returned.
  const { document } = added;
  const home =
    within === undefined
      ? document.looseRequirements
      : (document.packages.find(({ id }) => id === within)?.requirements ?? []);
  const written = home.at(-1);
  if (written === undefined || written.status !== "draft" || !readsAs(written, data)) {
    return fail(
      `could not confirm the new requirement "${data.id}": read back, it does not read as the data given; nothing changed`,
    );
  }
  return strip(added);
}

/**
 * Add a package given as data, after the last package of the requirements
 * section, or first in that section where it holds none.
 */
export function addPackage(xml: string, request: AddPackageRequest): ElementEditResult {
  return refusing(() =>
    isRequest(request) ? pack(xml, request) : fail("no package is given"),
  );
}

function pack(xml: string, request: AddPackageRequest): ElementEditResult {
  if (!isText(request.id) || request.id.trim() === "") {
    return fail("the package given has no identifier");
  }
  if (!isText(request.title)) {
    return fail(`the package given for "${request.id}" has no title`);
  }
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const last = reading.document.packages.at(-1);
  const place: ElementPlace =
    last === undefined ? { firstInSection: "requirements" } : { after: last.id };
  const element = `<reqPackage id="${attributeValue(request.id)}" title="${attributeValue(request.title)}"/>`;
  const added = addIn(reading, place, () => element, false);
  if (failed(added)) return added;

  const written = added.document.packages.at(-1);
  if (
    written === undefined ||
    written.id !== request.id ||
    !sameText(written.title, request.title) ||
    written.requirements.length > 0
  ) {
    return fail(
      `could not confirm the new package "${request.id}": read back, it does not read as the data given; nothing changed`,
    );
  }
  return strip(added);
}

// ---------------------------------------------------------------------------
// Revise
// ---------------------------------------------------------------------------

/** One part of the text that is written anew, put in, or taken out. */
interface TextEdit {
  start: number;
  end: number;
  text: string;
  /** For a text that is put in: the element it is put into. */
  into?: ElementSpan;
}

/**
 * The text with every edit made. The edits name offsets of the text as it is,
 * and none reaches into another. Of two at one place, the one that only puts
 * something in comes first, and of two of those the one that was asked first.
 */
function applyEdits(xml: string, edits: readonly TextEdit[]): string | undefined {
  const inOrder = [...edits].sort(
    (a, b) => a.start - b.start || Number(a.end > a.start) - Number(b.end > b.start),
  );
  let out = "";
  let cursor = 0;
  for (const edit of inOrder) {
    if (edit.start < cursor) return undefined;
    out += xml.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + xml.slice(cursor);
}

/**
 * Which criteria of the two lists read the same, in order: the longest run of
 * pairs that can be kept while both lists keep their order.
 */
function matchCriteria(
  present: readonly Criterion[],
  wanted: readonly Criterion[],
): [number, number][] {
  const rows = present.length;
  const columns = wanted.length;
  // longest[i][j]: how many pairs the lists share from i and from j on.
  const longest: number[][] = Array.from({ length: rows + 1 }, () =>
    new Array<number>(columns + 1).fill(0),
  );
  const at = (i: number, j: number): number => longest[i]?.[j] ?? 0;
  const pair = (i: number, j: number): boolean => {
    const a = present[i];
    const b = wanted[j];
    return a !== undefined && b !== undefined && sameCriterion(a, b);
  };
  for (let i = rows - 1; i >= 0; i -= 1) {
    const row = longest[i];
    if (row === undefined) continue;
    for (let j = columns - 1; j >= 0; j -= 1) {
      row[j] = pair(i, j) ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (pair(i, j)) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) i += 1;
    else j += 1;
  }
  return pairs;
}

/** The attributes of a requirement that a revise may write, in the order it adds them. */
const ATTRIBUTES = ["type", "title", "priority", "ownerRef", "appliesTo"] as const;

/** The texts of a requirement that stand before its acceptance block, in the schema's order. */
const TEXTS = ["statement", "rationale", "notes"] as const;

/**
 * Make the requirement declared under the identifier of the data read as the
 * data. Only the parts that read differently are written anew: an attribute's
 * value, the statement, the rationale, the notes, one acceptance criterion.
 * Every other byte of the requirement stays, and so does its status. Data that
 * read as the requirement already does return the document unchanged.
 */
export function reviseRequirement(
  xml: string,
  request: ReviseRequirementRequest,
): ElementEditResult {
  return refusing(() => (isRequest(request) ? revise(xml, request) : fail(NO_REQUEST)));
}

function revise(xml: string, request: ReviseRequirementRequest): ElementEditResult {
  const data = request.requirement;
  // Only the value true asks for it; any other value is not a yes.
  const anew = request.anew === true;
  const fault = dataFault(data);
  if (fault !== undefined) return fail(fault);
  const reading = readDocument(xml);
  if (failed(reading)) return reading;
  const present = requirementIndex(reading.document).get(data.id);
  const located = locate(reading, data.id);
  if (failed(located)) return located;
  const requirement = located.span;
  if (present === undefined || requirement.name !== "req") {
    return fail(`"${data.id}" is not a requirement of the document`);
  }

  const layout = layoutOf(xml, reading.root);
  const { newline, step } = layout;
  const part = (name: string): ElementSpan | undefined =>
    requirement.children.find((child) => child.name === name);
  /** The indentation of an element where it begins its line, or this one. */
  const indentOf = (element: ElementSpan | undefined, otherwise: string): string => {
    const own = element === undefined ? undefined : indentAt(xml, element.start);
    return own?.alone ? own.indent : otherwise;
  };
  const inner = indentOf(
    requirement.children[0],
    indentAt(xml, requirement.start).indent + step,
  );
  const edits: TextEdit[] = [];
  const text = (span: { start: number; end: number }): string =>
    xml.slice(span.start, span.end);
  /**
   * Puts a text on a line of its own after an element of a container, and after
   * the comments that follow that element on its line.
   */
  const putAfter = (
    container: ElementSpan,
    element: ElementSpan,
    indent: string,
    written: string,
  ): void => {
    const { offset } = afterItsComments(xml, element.end);
    edits.push({
      start: offset,
      end: offset,
      text: `${newline}${indent}${written}`,
      into: container,
    });
  };

  // The attributes: a value that reads differently is written anew, one that
  // the data do not have goes, one that the tag does not have is added last.
  const id = requirement.attributes.get("id");
  if (id === undefined) return fail(`could not locate the id attribute of "${data.id}"`);
  const lastAttribute = Math.max(
    ...[...requirement.attributes.values()].map(
      (span: AttributeSpan) => span.valueEnd + 1,
    ),
  );
  for (const name of ATTRIBUTES) {
    const span = requirement.attributes.get(name);
    const wanted = data[name];
    if (wanted === undefined) {
      if (span === undefined) continue;
      let start = span.start;
      while (/[ \t\r\n]/.test(xml[start - 1] ?? "")) start -= 1;
      edits.push({ start, end: span.valueEnd + 1, text: "" });
    } else if (span === undefined) {
      edits.push({
        start: lastAttribute,
        end: lastAttribute,
        text: ` ${name}=${id.quote}${attributeValue(wanted, id.quote)}${id.quote}`,
      });
    } else if (!sameText(present[name], wanted)) {
      edits.push({
        start: span.valueStart,
        end: span.valueEnd,
        text: attributeValue(wanted, span.quote),
      });
    }
  }

  // The texts. `anchor` is the last part that stays and after which a new one
  // is put on a line of its own.
  const statement = part("statement");
  if (statement === undefined) {
    return fail(
      `the requirement "${data.id}" has no statement element; a revise does not write one`,
    );
  }
  let anchor: ElementSpan = statement;
  for (const name of TEXTS) {
    const element = part(name);
    const wanted = data[name];
    if (wanted === undefined) {
      if (element === undefined) continue;
      // A part of which the parser reads nothing, because it holds markup and
      // no text of its own, is not one that the data could have. It reads the
      // same with it and without, so it stays, byte for byte.
      if (present[name] === undefined) anchor = element;
      else edits.push({ ...withItsLines(xml, element), text: "" });
      continue;
    }
    if (element === undefined) {
      putAfter(requirement, anchor, inner, textElement(name, wanted, layout));
      continue;
    }
    // A text is written only where it is to change: what stays is not written,
    // and so is not held to what can be written.
    const differs = !sameText(present[name], wanted);
    if (differs || (name === "statement" && anew)) {
      const written = textElement(name, wanted, layout);
      if (differs || text(element) !== written) {
        edits.push({ start: element.start, end: element.end, text: written });
      }
    }
    anchor = element;
  }

  // The acceptance criteria.
  const acceptance = part("acceptance");
  const criteria =
    acceptance?.children.filter((child) => child.name === "criterion") ?? [];
  if (criteria.length !== present.acceptance.length) {
    return fail(
      `the scan of the markup and the parser read the acceptance criteria of "${data.id}" differently; no edit is made`,
    );
  }
  if (data.acceptance.length === 0) {
    if (acceptance !== undefined)
      edits.push({ ...withItsLines(xml, acceptance), text: "" });
  } else if (acceptance === undefined) {
    putAfter(requirement, anchor, inner, acceptanceText(data.acceptance, inner, layout));
  } else if (acceptance.single) {
    edits.push({
      start: acceptance.start,
      end: acceptance.end,
      text: acceptanceText(data.acceptance, indentOf(acceptance, inner), layout),
    });
  } else {
    const within = indentOf(criteria[0], indentAt(xml, acceptance.start).indent + step);
    const pairs = [...matchCriteria(present.acceptance, data.acceptance)];
    pairs.push([criteria.length, data.acceptance.length]);
    let nextPresent = 0;
    let nextWanted = 0;
    /** The last criterion that stays, after which a new one is put. */
    let kept: ElementSpan | undefined;
    const rewrite = (criterion: ElementSpan, wanted: Criterion): void => {
      const written = criterionText(wanted, indentOf(criterion, within), layout);
      if (text(criterion) !== written) {
        edits.push({ start: criterion.start, end: criterion.end, text: written });
      }
      kept = criterion;
    };
    for (const [matchedPresent, matchedWanted] of pairs) {
      // Between two pairs that read the same: the ones that read differently.
      // They are taken one for one; what is left over goes, or is put in.
      while (nextPresent < matchedPresent || nextWanted < matchedWanted) {
        const criterion =
          nextPresent < matchedPresent ? criteria[nextPresent] : undefined;
        const wanted =
          nextWanted < matchedWanted ? data.acceptance[nextWanted] : undefined;
        if (criterion !== undefined && wanted !== undefined) rewrite(criterion, wanted);
        else if (criterion !== undefined) {
          edits.push({ ...withItsLines(xml, criterion), text: "" });
        } else if (wanted !== undefined) {
          const written = criterionText(wanted, within, layout);
          if (kept === undefined) {
            edits.push({
              start: acceptance.contentStart,
              end: acceptance.contentStart,
              text: `${newline}${within}${written}`,
              into: acceptance,
            });
          } else putAfter(acceptance, kept, within, written);
        }
        if (criterion !== undefined) nextPresent += 1;
        if (wanted !== undefined) nextWanted += 1;
      }
      // The pair itself reads the same and keeps its text, unless it is to be
      // written anew.
      const criterion = criteria[matchedPresent];
      const wanted = data.acceptance[matchedWanted];
      if (criterion !== undefined && wanted !== undefined) {
        if (anew) rewrite(criterion, wanted);
        else kept = criterion;
      }
      nextPresent = matchedPresent + 1;
      nextWanted = matchedWanted + 1;
    }
  }

  // Data that read as the requirement already does change nothing.
  if (edits.length === 0) return { ok: true, xml };

  // Where the closing tag of a container stands on the line of the last text
  // put into it, the tag goes to a line of its own.
  for (const container of [requirement, acceptance]) {
    if (container === undefined || container.single) continue;
    let last: TextEdit | undefined;
    for (const edit of edits) {
      const putIn = edit.into === container && edit.end === edit.start;
      if (putIn && skipBlanks(xml, edit.start) === container.contentEnd) last = edit;
    }
    if (last === undefined) continue;
    last.end = container.contentEnd;
    last.text += `${newline}${indentAt(xml, container.start).indent}`;
  }
  const updated = applyEdits(xml, edits);
  if (updated === undefined) {
    return fail(`could not put the parts of "${data.id}" together; nothing changed`);
  }
  const element = updated.slice(
    requirement.start,
    requirement.end + updated.length - xml.length,
  );

  // The requirement's new text takes the place of the old, and is confirmed as
  // every replacement is. Its status attribute was not touched.
  const replaced = replaceLocated(reading, located, data.id, element, false);
  if (failed(replaced)) return replaced;
  const revised = requirementIndex(replaced.document).get(data.id);
  if (
    revised === undefined ||
    revised.status !== present.status ||
    !readsAs(revised, data)
  ) {
    return fail(
      `could not confirm the revise of "${data.id}": read back, the requirement does not read as the data given; nothing changed`,
    );
  }
  return strip(replaced);
}

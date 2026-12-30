/**
 * One scan of a document's markup (ADR-0020). A textual edit has to know where
 * an element's opening tag lies in the text, and the parser gives no positions.
 * The scan knows the four things that begin with "<" in a spec: a comment, a
 * CDATA section, a processing instruction, and a tag whose attribute values are
 * quoted with either quote. Text inside the first three is never a tag, so a
 * copy of a tag that stands there is never taken for the element.
 *
 * Internal to `@rqml/core` and not exported from the package. The scan is a
 * second reader of markup beside the parser, and it does not know everything
 * the parser knows: a document type declaration is not one of its four things,
 * so text inside one can look like a tag to it. An edit that uses the scan
 * therefore reads its result back through the parser and refuses where the two
 * disagree (edit/status.ts).
 *
 * The same scan also reads closing tags and single tags (ADR-0025), and so
 * gives every element with where it begins, where it ends and what it holds:
 * see {@link elementTree}. That reading passes over a document type
 * declaration as one piece of markup, and {@link standsAlone} says whether what
 * it took for the root is the root. It is checked by the parser in the same
 * way (edit/element.ts).
 */

/** Where one attribute of an opening tag lies in the document text. */
export interface AttributeSpan {
  /** Offset of the first character of the attribute's name. */
  start: number;
  /** Offset of the first character of the value, after the opening quote. */
  valueStart: number;
  /** Offset of the closing quote. */
  valueEnd: number;
  /** The quote character the value is written with. */
  quote: '"' | "'";
}

/** One opening (or self-closing) tag that is markup. */
export interface OpeningTag {
  /** The element name as written. */
  name: string;
  /** Offset of the "<". */
  start: number;
  /** Offset just past the ">". */
  end: number;
  /** The tag's attributes by name as written. */
  attributes: Map<string, AttributeSpan>;
}

/**
 * A comment, a CDATA section, a processing instruction, or a tag. Only the tag
 * captures: group 1 is the element name, group 2 the rest of the tag up to its
 * ">". A quoted value may hold ">", so it is consumed whole.
 */
const MARKUP =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<([A-Za-z_][^\s/>"'=]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

/** One attribute inside the rest of a tag: name, then a value in either quote. */
const ATTRIBUTE = /([^\s=<>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Every opening tag of the document that is markup, in document order, with
 * where it lies and where each attribute value lies. Offsets index the given
 * text, so a span found here can be replaced in that text directly.
 */
export function openingTags(xml: string): OpeningTag[] {
  const tags: OpeningTag[] = [];
  for (const match of xml.matchAll(MARKUP)) {
    const name = match[1];
    // A comment, a CDATA section or a processing instruction: not a tag.
    if (name === undefined) continue;
    const start = match.index;
    const attributes = attributeSpans(xml, match[2] ?? "", start + 1 + name.length);
    tags.push({ name, start, end: start + match[0].length, attributes });
  }
  return tags;
}

/**
 * Where each attribute of a tag lies. `rest` is the text of the tag after its
 * name, and `restStart` the offset of that text in the document.
 */
function attributeSpans(
  xml: string,
  rest: string,
  restStart: number,
): Map<string, AttributeSpan> {
  const attributes = new Map<string, AttributeSpan>();
  for (const attribute of rest.matchAll(ATTRIBUTE)) {
    const attributeName = attribute[1];
    if (attributeName === undefined) continue;
    const value = attribute[2] ?? attribute[3] ?? "";
    const attributeStart = restStart + attribute.index;
    const valueEnd = attributeStart + attribute[0].length - 1;
    attributes.set(attributeName, {
      start: attributeStart,
      valueStart: valueEnd - value.length,
      valueEnd,
      quote: xml[valueEnd] === "'" ? "'" : '"',
    });
  }
  return attributes;
}

/**
 * The value of an attribute as it is written: the text between its quotes,
 * trimmed, with every entity reference left as it stands. This is what the
 * parser gives for the attribute when it is told not to resolve references
 * (`parseTree(xml, "as-written")`), so a tag found here can be matched to an
 * element of that tree without a table of entities.
 */
export function writtenValue(xml: string, span: AttributeSpan): string {
  return xml.slice(span.valueStart, span.valueEnd).trim();
}

/** The rest of a tag after its name: attributes only, each after white space. */
const ATTRIBUTES_ONLY = /^(?:\s+[^\s=<>"'/]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?$/;

/**
 * Whether a tag is written as well-formed XML writes one: after the name,
 * nothing but attributes, each a name, an equals sign and a quoted value, each
 * after white space, and no name twice. The library's parser also accepts a
 * tag that holds other text (a bare quoted string, an attribute without a
 * value); in such a tag the spans the scan gives are not to be relied on.
 */
export function hasWellFormedAttributes(xml: string, tag: OpeningTag): boolean {
  const rest = xml.slice(tag.start + 1 + tag.name.length, tag.end - 1);
  if (!ATTRIBUTES_ONLY.test(rest)) return false;
  return [...rest.matchAll(ATTRIBUTE)].length === tag.attributes.size;
}

/** One element of the document text: where it lies and what it holds. */
export interface ElementSpan {
  /** The element name as written. */
  name: string;
  /** Offset of the "<" of its opening tag. */
  start: number;
  /**
   * Offset just past the ">" of its opening tag, where its content begins. For
   * a single tag this is the end of the element.
   */
  contentStart: number;
  /**
   * Offset of the "<" of its closing tag, where its content ends. For a single
   * tag this is the end of the element.
   */
  contentEnd: number;
  /** Offset just past the ">" of its closing tag, or of the single tag. */
  end: number;
  /** Whether it is written as a single tag, such as `<trace/>`. */
  single: boolean;
  /** The attributes of its opening tag by name as written. */
  attributes: Map<string, AttributeSpan>;
  /** The elements it holds, in document order. */
  children: ElementSpan[];
}

/** A comment, ended by the first "-->" after it begins. */
const COMMENT = String.raw`<!--(?:(?!-->)[\s\S])*-->`;

/** A processing instruction, ended by the first "?>" after it begins. */
const INSTRUCTION = String.raw`<\?(?:(?!\?>)[\s\S])*\?>`;

/**
 * A document type declaration, taken as one piece: its name and identifiers,
 * then its internal subset in square brackets where it has one, then its ">".
 * Inside the subset a quoted literal, a comment and a processing instruction
 * are each passed over whole, so a "]" or a ">" that stands in the text of an
 * entity does not end the declaration. Every character can be matched in one
 * way only, so a declaration that does not end costs no more than its length.
 */
const DOCTYPE = String.raw`<!DOCTYPE(?:[^\[>"']|"[^"]*"|'[^']*')*(?:\[(?:${COMMENT}|${INSTRUCTION}|"[^"]*"|'[^']*'|<(?!!--|\?)|[^\]"'<])*\]\s*)?>`;

/**
 * The name of an element as the scan takes it: anything that is not white space
 * and not a character of the markup itself. Which names XML allows is for the
 * parser to say; a scan that took fewer for names than the parser does would
 * read tags out of the attribute values of the others.
 */
const NAME = String.raw`[^\s/>"'=<!?][^\s/>"'=<]*`;

/**
 * A comment, a CDATA section, a processing instruction, a document type
 * declaration, a closing tag, or an opening or single tag. Group 1 is a
 * declaration, or the beginning of one that cannot be followed to its end;
 * group 2 the name of a closing tag; group 3 the name of an opening
 * or single tag and group 4 the rest of it up to its ">".
 */
const NESTED_MARKUP = new RegExp(
  String.raw`<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|(${DOCTYPE}|<!DOCTYPE)|<\/(${NAME})\s*>|<(${NAME})((?:[^>"']|"[^"]*"|'[^']*')*)>`,
  "g",
);

/**
 * The one element a text is made of, with every element it holds, or nothing
 * where the text is not of that kind: a closing tag that closes another element
 * than the one that is open, an element that is never closed, two elements
 * side by side at the top, or a document type declaration that stands anywhere
 * but before the first element. Offsets index the given text.
 *
 * The opening tag of an element lies between `start` and `contentStart`, so
 * `{ name, start, end: contentStart, attributes }` is its {@link OpeningTag}.
 */
export function elementTree(xml: string): ElementSpan | undefined {
  const open: ElementSpan[] = [];
  let root: ElementSpan | undefined;
  for (const match of xml.matchAll(NESTED_MARKUP)) {
    const end = match.index + match[0].length;
    if (match[1] !== undefined) {
      // A declaration belongs before the root. One that stands later could
      // give the entities of the whole document another text.
      if (root !== undefined) return undefined;
      continue;
    }
    const closing = match[2];
    if (closing !== undefined) {
      const element = open.pop();
      if (element === undefined || element.name !== closing) return undefined;
      element.contentEnd = match.index;
      element.end = end;
      continue;
    }
    const name = match[3];
    // A comment, a CDATA section or a processing instruction.
    if (name === undefined) continue;
    const rest = match[4] ?? "";
    const single = rest.endsWith("/");
    const element: ElementSpan = {
      name,
      start: match.index,
      contentStart: end,
      contentEnd: end,
      end,
      single,
      attributes: attributeSpans(xml, rest, match.index + 1 + name.length),
      children: [],
    };
    const parent = open.at(-1);
    if (parent !== undefined) parent.children.push(element);
    else if (root === undefined) root = element;
    else return undefined;
    if (!single) open.push(element);
  }
  return open.length === 0 ? root : undefined;
}

/** White space, comments and processing instructions: what may stand beside the root. */
const BESIDE_ROOT = String.raw`(?:\s|${COMMENT}|${INSTRUCTION})*`;
const BEFORE_ROOT = new RegExp(
  String.raw`^\uFEFF?${BESIDE_ROOT}(?:${DOCTYPE}${BESIDE_ROOT})?$`,
);
const AFTER_ROOT = new RegExp(`^${BESIDE_ROOT}$`);

/**
 * Whether what the scan took for the root of a document is its root: before it
 * stand at most one document type declaration, comments and processing
 * instructions, and after it only the last two. Where this does not hold the
 * scan has lost its way before the root, in a declaration it could not follow,
 * and what it then reads as elements may be the text of an entity.
 */
export function standsAlone(xml: string, root: ElementSpan): boolean {
  return (
    BEFORE_ROOT.test(xml.slice(0, root.start)) && AFTER_ROOT.test(xml.slice(root.end))
  );
}

/** The opening tag of an element, as {@link hasWellFormedAttributes} takes it. */
export function openingTagOf(element: ElementSpan): OpeningTag {
  return {
    name: element.name,
    start: element.start,
    end: element.contentStart,
    attributes: element.attributes,
  };
}

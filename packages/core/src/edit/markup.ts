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
    const restStart = start + 1 + name.length;
    const attributes = new Map<string, AttributeSpan>();
    for (const attribute of (match[2] ?? "").matchAll(ATTRIBUTE)) {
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
    tags.push({ name, start, end: start + match[0].length, attributes });
  }
  return tags;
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

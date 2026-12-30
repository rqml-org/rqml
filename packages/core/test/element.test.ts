import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkIntegrity } from "../src/analyze/integrity.js";
import {
  type ElementEditResult,
  type ElementPlace,
  addElement,
  changeConfirmed,
  elementText,
  locate,
  readDocument,
  removeElement,
  replaceElement,
} from "../src/edit/element.js";
import { type ElementSpan, elementTree, standsAlone } from "../src/edit/markup.js";
import { allRequirements, declaredElements } from "../src/model/types.js";
import { parse, parseOrdered } from "../src/parse/parse.js";
import { validate } from "../src/validate/index.js";

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="EDIT-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
`;

const ONE = `<req id="REQ-1" type="FR"   title="One" status="draft">
        <statement>One SHALL work.</statement>
      </req>`;
const TWO = `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two SHALL work.</statement></req>`;
const EDGE = `<edge id="E-1" type="dependsOn" from="REQ-2" to="REQ-1"/>`;

/** A valid spec with comments and hand formatting; its package holds two requirements. */
const DOC = `${HEAD}  <!-- what the system does -->
  <requirements>
    <reqPackage id="PKG-A" title="A">
      <!-- the first -->
      ${ONE}
      ${TWO}
    </reqPackage>
  </requirements>
  <trace>
    ${EDGE}
    <edge id="E-2" type="refines" from="REQ-2" to="REQ-1"/>
  </trace>
</rqml>
`;

/** The same spec with no trace edge, so that no edge names a requirement. */
const UNLINKED = DOC.replace(/ {2}<trace>[\s\S]*<\/trace>\n/, "");

/** The text of a third requirement, set out by hand. */
const THREE = `<req id="REQ-3" type="FR" title="Three">
  <statement>Three SHALL work.</statement>
</req>`;

function made(result: ElementEditResult): string {
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result.xml;
}

function refused(result: ElementEditResult): string {
  expect(result.ok).toBe(false);
  expect("xml" in result).toBe(false);
  return result.ok ? "" : result.error;
}

function document(xml: string) {
  const parsed = parse(xml);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.document;
}

const inPackage = (xml: string, id: string): string[] =>
  document(xml)
    .packages.find((each) => each.id === id)
    ?.requirements.map((each) => each.id) ?? [];

const declared = (xml: string): string[] =>
  declaredElements(document(xml))
    .map((each) => each.id)
    .sort();

describe("the fixtures", () => {
  it("are valid specs", () => {
    expect(validate(DOC).valid).toBe(true);
    expect(validate(UNLINKED).valid).toBe(true);
  });
});

describe("add, replace, remove and read one element (REQ-CORE-EDIT-ELEMENT)", () => {
  it("adds the given text at the stated place (CRIT-EDIT-ADD)", () => {
    const after = made(addElement(DOC, { element: THREE, place: { after: "REQ-1" } }));
    // Byte for byte, on a line of its own, indented as the requirement beside it.
    expect(after).toBe(DOC.replace(`${ONE}\n`, `${ONE}\n      ${THREE}\n`));
    expect(inPackage(after, "PKG-A")).toEqual(["REQ-1", "REQ-3", "REQ-2"]);

    const last = made(addElement(DOC, { element: THREE, place: { lastIn: "PKG-A" } }));
    expect(last).toBe(DOC.replace(`${TWO}\n`, `${TWO}\n      ${THREE}\n`));
    expect(inPackage(last, "PKG-A")).toEqual(["REQ-1", "REQ-2", "REQ-3"]);
    expect(validate(last).valid).toBe(true);
  });

  it("adds before a named element and first in a container", () => {
    const before = made(addElement(DOC, { element: THREE, place: { before: "REQ-2" } }));
    expect(before).toBe(DOC.replace(`      ${TWO}`, `      ${THREE}\n      ${TWO}`));
    // First among the elements: the comment before the first of them stays where it is.
    const first = made(addElement(DOC, { element: THREE, place: { firstIn: "PKG-A" } }));
    expect(first).toBe(DOC.replace(`      ${ONE}`, `      ${THREE}\n      ${ONE}`));
    expect(inPackage(first, "PKG-A")).toEqual(["REQ-3", "REQ-1", "REQ-2"]);
  });

  it("adds first and last in a section named by its path", () => {
    const edge = `<edge id="E-3" type="conflictsWith" from="REQ-1" to="REQ-2"/>`;
    const last = made(
      addElement(DOC, { element: edge, place: { lastInSection: "trace" } }),
    );
    expect(last).toBe(DOC.replace("  </trace>", `    ${edge}\n  </trace>`));
    const first = made(
      addElement(DOC, { element: edge, place: { firstInSection: "trace" } }),
    );
    expect(first).toBe(DOC.replace(`    ${EDGE}`, `    ${edge}\n    ${EDGE}`));
    expect(validate(first).valid).toBe(true);

    const none = refused(
      addElement(DOC, { element: edge, place: { lastInSection: "goals" } }),
    );
    expect(none).toContain('"goals"');
    expect(
      refused(addElement(DOC, { element: edge, place: { lastInSection: " " } })),
    ).toContain("section");
  });

  it("opens a container that holds no element yet (CRIT-EDIT-ADD-EMPTY)", () => {
    const opened = `    <reqPackage id="PKG-B" title="B">
      ${THREE}
    </reqPackage>
  </requirements>`;
    for (const empty of [
      `<reqPackage id="PKG-B" title="B"/>`,
      `<reqPackage id="PKG-B" title="B" />`,
      `<reqPackage id="PKG-B" title="B"></reqPackage>`,
      `<reqPackage id="PKG-B" title="B">  </reqPackage>`,
    ]) {
      const doc = DOC.replace("  </requirements>", `    ${empty}\n  </requirements>`);
      expect(validate(doc).valid).toBe(true);
      for (const place of [{ firstIn: "PKG-B" }, { lastIn: "PKG-B" }] as ElementPlace[]) {
        const result = made(addElement(doc, { element: THREE, place }));
        // An opening tag, the requirement one step further in, a closing tag;
        // every byte outside the package as it was.
        expect(result).toBe(DOC.replace("  </requirements>", opened));
        expect(validate(result).valid).toBe(true);
      }
    }
  });

  it("adds into a container that holds a comment and no element", () => {
    const doc = DOC.replace(
      "  </requirements>",
      `    <reqPackage id="PKG-B" title="B">
      <!-- nothing yet -->
    </reqPackage>
  </requirements>`,
    );
    const first = made(addElement(doc, { element: THREE, place: { firstIn: "PKG-B" } }));
    expect(first).toBe(
      doc.replace(
        "      <!-- nothing yet -->",
        `      ${THREE}\n      <!-- nothing yet -->`,
      ),
    );
    const last = made(addElement(doc, { element: THREE, place: { lastIn: "PKG-B" } }));
    expect(last).toBe(
      doc.replace(
        "      <!-- nothing yet -->",
        `      <!-- nothing yet -->\n      ${THREE}`,
      ),
    );
  });

  it("leaves a comment that follows an element on its line with that element", () => {
    const doc = DOC.replace(`${ONE}\n`, `${ONE} <!-- about one -->\n`);
    const after = made(addElement(doc, { element: THREE, place: { after: "REQ-1" } }));
    expect(after).toBe(
      doc.replace("<!-- about one -->\n", `<!-- about one -->\n      ${THREE}\n`),
    );
    // Removing the element leaves the comment, and so the line.
    const gone = made(
      removeElement(doc.replace(/ {2}<trace>[\s\S]*<\/trace>\n/, ""), { id: "REQ-1" }),
    );
    expect(gone).toContain("      <!-- the first -->\n       <!-- about one -->\n");
  });

  it("gives every element a line of its own where the container is written on one line", () => {
    const doc = UNLINKED.replace(
      /<reqPackage id="PKG-A"[\s\S]*<\/reqPackage>/,
      `<reqPackage id="PKG-A" title="A">${TWO}</reqPackage>`,
    );
    const after = made(addElement(doc, { element: THREE, place: { after: "REQ-2" } }));
    expect(after).toContain(
      `    <reqPackage id="PKG-A" title="A">${TWO}\n      ${THREE}\n    </reqPackage>`,
    );
    const before = made(addElement(doc, { element: THREE, place: { before: "REQ-2" } }));
    expect(before).toContain(
      `    <reqPackage id="PKG-A" title="A">\n      ${THREE}\n      ${TWO}</reqPackage>`,
    );
    expect(inPackage(before, "PKG-A")).toEqual(["REQ-3", "REQ-2"]);
  });

  it("gives what a one-line container holds, the new element and the closing tag a line each", () => {
    const holder = /<reqPackage id="PKG-A"[\s\S]*<\/reqPackage>/;
    const doc = UNLINKED.replace(
      holder,
      `<reqPackage id="PKG-A" title="A"> <!-- none yet --> </reqPackage>`,
    );
    const lines = (first: string, second: string): string =>
      doc.replace(
        holder,
        `<reqPackage id="PKG-A" title="A">\n      ${first}\n      ${second}\n    </reqPackage>`,
      );
    expect(made(addElement(doc, { element: TWO, place: { firstIn: "PKG-A" } }))).toBe(
      lines(TWO, "<!-- none yet -->"),
    );
    expect(made(addElement(doc, { element: TWO, place: { lastIn: "PKG-A" } }))).toBe(
      lines("<!-- none yet -->", TWO),
    );
  });

  it("takes the line break of a document from its first line", () => {
    const four = TWO.replace("REQ-2", "REQ-4");
    // A carriage return inside a comment does not make the lines end with one.
    const doc = UNLINKED.replace("<!-- the first -->", "<!-- the\r\n first -->");
    expect(made(addElement(doc, { element: four, place: { after: "REQ-2" } }))).toBe(
      doc.replace(TWO, `${TWO}\n      ${four}`),
    );
    // And a lone line feed in a document of the other kind does not either.
    const crlf = UNLINKED.replaceAll("\n", "\r\n").replace(
      "<!-- the first -->",
      "<!-- the\n first -->",
    );
    expect(made(addElement(crlf, { element: four, place: { after: "REQ-2" } }))).toBe(
      crlf.replace(TWO, `${TWO}\r\n      ${four}`),
    );
  });

  it("puts the given text in the place of the element (CRIT-EDIT-REPLACE)", () => {
    const given = TWO.replace("Two SHALL work.", "Two SHALL work at night.");
    const result = made(replaceElement(DOC, { id: "REQ-2", element: given }));
    expect(result).toBe(DOC.replace(TWO, given));
    expect(elementText(result, "REQ-2")).toBe(given);
    const two = allRequirements(document(result)).find((each) => each.id === "REQ-2");
    expect(two?.statement).toBe("Two SHALL work at night.");
  });

  it("takes an element out with the lines it stood on (CRIT-EDIT-REMOVE)", () => {
    const three = made(addElement(DOC, { element: THREE, place: { after: "REQ-1" } }));
    // A requirement that no trace edge names, on lines of its own.
    const without = made(removeElement(three, { id: "REQ-3" }));
    expect(without).toBe(DOC);
    expect(declared(without)).not.toContain("REQ-3");
    expect(validate(without).valid).toBe(true);
    // A trace edge.
    const edgeless = made(removeElement(DOC, { id: "E-1" }));
    expect(edgeless).toBe(DOC.replace(`    ${EDGE}\n`, ""));
    expect(declared(edgeless)).not.toContain("E-1");
    expect(validate(edgeless).valid).toBe(true);
  });

  it("reads the text as it is written, and puts it back (CRIT-EDIT-PUT-BACK)", () => {
    const read = elementText(DOC, "REQ-1");
    expect(read).toBe(ONE);
    const other = made(
      replaceElement(DOC, {
        id: "REQ-1",
        element: `<req id="REQ-1" type="FR" title="One" status="draft"><statement>Else.</statement></req>`,
      }),
    );
    expect(other).not.toBe(DOC);
    expect(made(replaceElement(other, { id: "REQ-1", element: read ?? "" }))).toBe(DOC);
  });

  it("ends the lines it adds as the document ends its lines (CRIT-EDIT-LINE-ENDS)", () => {
    const crlf = DOC.replace(/\n/g, "\r\n");
    const allCrlf = (xml: string): boolean => !/(^|[^\r])\n/.test(xml);
    expect(allCrlf(crlf)).toBe(true);
    const single = `<req id="REQ-3" type="FR" title="Three"><statement>Three.</statement></req>`;
    const added = made(addElement(crlf, { element: single, place: { after: "REQ-1" } }));
    expect(allCrlf(added)).toBe(true);
    expect(added).toBe(
      crlf.replace("      </req>\r\n", `      </req>\r\n      ${single}\r\n`),
    );
    const removed = made(removeElement(crlf, { id: "E-1" }));
    expect(allCrlf(removed)).toBe(true);
    expect(removed).toBe(crlf.replace(`    ${EDGE}\r\n`, ""));
    // An empty container is opened with the same line ends.
    const opened = made(
      addElement(
        crlf.replace(
          "  </requirements>",
          `    <reqPackage id="PKG-B" title="B"/>\r\n  </requirements>`,
        ),
        {
          element: single,
          place: { firstIn: "PKG-B" },
        },
      ),
    );
    expect(allCrlf(opened)).toBe(true);
  });
});

describe("an element edit lands on the declared element (REQ-CORE-EDIT-CONFIRMED)", () => {
  const COPY = `<req id="REQ-2" type="FR" title="Old" status="deprecated"><statement>Old.</statement></req>`;
  const COPIES = [
    {
      name: "an XML comment",
      doc: UNLINKED.replace("<!-- the first -->", `<!-- ${COPY} -->`),
    },
    {
      name: "a CDATA section in another element's text",
      doc: UNLINKED.replace(
        "<statement>One SHALL work.</statement>",
        `<statement>One <![CDATA[${COPY}]]> SHALL work.</statement>`,
      ),
    },
    {
      name: "a processing instruction",
      doc: UNLINKED.replace("<!-- the first -->", `<?note ${COPY} ?>`),
    },
  ];

  it.each(COPIES)(
    "never takes a copy inside $name for the element (CRIT-EDIT-NOT-A-DECLARATION)",
    ({ doc }) => {
      expect(doc.indexOf(COPY)).toBeLessThan(doc.indexOf(TWO));
      expect(elementText(doc, "REQ-2")).toBe(TWO);
      const given = TWO.replace("Two SHALL work.", "Two SHALL work at night.");
      const replaced = made(replaceElement(doc, { id: "REQ-2", element: given }));
      expect(replaced).toBe(doc.replace(TWO, given));
      expect(replaced).toContain(COPY);
      const removed = made(removeElement(doc, { id: "REQ-2" }));
      expect(removed).toBe(doc.replace(`      ${TWO}\n`, ""));
      expect(removed).toContain(COPY);
    },
  );

  const SPELLINGS = [
    {
      name: "single-quoted attribute values",
      id: "REQ-2",
      written: `<req id='REQ-2' type='FR' title='Two' status='draft'><statement>Two SHALL work.</statement></req>`,
      given: `<req id='REQ-2' type='FR' title='Two' status='draft'><statement>Two.</statement></req>`,
    },
    {
      name: 'a ">" in an attribute value before the id',
      id: "REQ-2",
      written: `<req title="a > b" id="REQ-2" type="FR" status="draft"><statement>Two SHALL work.</statement></req>`,
      given: `<req title="a > b" id="REQ-2" type="FR" status="draft"><statement>Two.</statement></req>`,
    },
    {
      name: "white space around the id",
      id: "REQ-2",
      written: `<req id=" REQ-2 " type="FR" title="Two" status="draft"><statement>Two SHALL work.</statement></req>`,
      given: `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two.</statement></req>`,
    },
    {
      name: "a closing tag with white space in it",
      id: "REQ-2",
      written: `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two SHALL work.</statement></req  >`,
      given: `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two.</statement></req>`,
    },
  ];

  it.each(SPELLINGS)(
    "finds the element written with $name (CRIT-EDIT-ANY-SPELLING)",
    ({ id, written, given }) => {
      const doc = UNLINKED.replace(TWO, written);
      expect(validate(doc).valid).toBe(true);
      expect(elementText(doc, id)).toBe(written);
      expect(made(replaceElement(doc, { id, element: given }))).toBe(
        doc.replace(written, given),
      );
      expect(made(removeElement(doc, { id }))).toBe(
        doc.replace(`      ${written}\n`, ""),
      );
    },
  );

  it("finds a package and a trace edge written as a single empty tag (CRIT-EDIT-ANY-SPELLING)", () => {
    const empty = `<reqPackage id="PKG-B" title="B"/>`;
    const doc = DOC.replace("  </requirements>", `    ${empty}\n  </requirements>`);
    expect(validate(doc).valid).toBe(true);
    expect(elementText(doc, "PKG-B")).toBe(empty);
    const renamed = `<reqPackage id="PKG-B" title="Bee"/>`;
    expect(made(replaceElement(doc, { id: "PKG-B", element: renamed }))).toBe(
      doc.replace(empty, renamed),
    );
    expect(made(removeElement(doc, { id: "PKG-B" }))).toBe(DOC);

    expect(elementText(doc, "E-1")).toBe(EDGE);
    const turned = `<edge id="E-1" type="dependsOn" from="REQ-1" to="REQ-2"/>`;
    expect(made(replaceElement(doc, { id: "E-1", element: turned }))).toBe(
      doc.replace(EDGE, turned),
    );
    expect(made(removeElement(doc, { id: "E-1" }))).toBe(
      doc.replace(`    ${EDGE}\n`, ""),
    );
  });

  it("finds an id that is written through an entity of the document", () => {
    const doc = UNLINKED.replace(
      "<rqml ",
      `<!DOCTYPE rqml [ <!ENTITY two "REQ-2"> <!ENTITY fake "<req id='REQ-2'></req>"> ]>\n<rqml `,
    ).replace(`id="REQ-2"`, `id="&two;"`);
    const written = TWO.replace(`id="REQ-2"`, `id="&two;"`);
    expect(elementText(doc, "REQ-2")).toBe(written);
    const given = written.replace("Two SHALL work.", "Two.");
    expect(made(replaceElement(doc, { id: "REQ-2", element: given }))).toBe(
      doc.replace(written, given),
    );
    // The identifier is the same one, though it is written plainly now.
    const plain = TWO.replace("Two SHALL work.", "Two.");
    expect(made(replaceElement(doc, { id: "REQ-2", element: plain }))).toBe(
      doc.replace(written, plain),
    );
    expect(made(removeElement(doc, { id: "REQ-2" }))).toBe(
      doc.replace(`      ${written}\n`, ""),
    );
  });

  it("edits the element, and not a copy of it in the text of an entity", () => {
    // The text of the first entity holds what would end a declaration, that of
    // the third what would begin a comment; the second holds a spec in which
    // REQ-2 says something else.
    const doc = UNLINKED.replace(
      "<rqml ",
      `<!DOCTYPE rqml [
  <!ENTITY a "<]>">
  <!ENTITY b "<rqml><requirements><reqPackage id='PKG-A'><req id='REQ-1'></req><req id='REQ-2' type='FR' title='Two' status='draft'><statement>A copy.</statement></req></reqPackage></requirements></rqml>">
  <!ENTITY c "<!-- >">
]>
<rqml `,
    );
    expect(parse(doc).ok).toBe(true);
    expect(elementText(doc, "REQ-2")).toBe(TWO);
    const given = TWO.replace("Two SHALL work.", "Two.");
    const result = made(replaceElement(doc, { id: "REQ-2", element: given }));
    expect(result).toBe(doc.replace(TWO, given));
    expect(result.indexOf(given)).toBeGreaterThan(result.indexOf("]>\n<rqml "));
    expect(made(removeElement(doc, { id: "REQ-2" }))).toBe(
      doc.replace(`      ${TWO}\n`, ""),
    );
  });

  it.each([
    [
      "a quote that is not closed",
      `<!DOCTYPE rqml [ <!ENTITY a "x"> ' ]>`,
      "beside what the scan takes for the root",
    ],
    [
      "a bracket outside a literal",
      `<!DOCTYPE rqml [ <!ENTITY a "x"> ] <!ENTITY b "<req id='REQ-2'></req>"> ]>`,
      "could not scan the markup",
    ],
    [
      "a second declaration after it",
      `<!DOCTYPE rqml [ <!ENTITY a "x"> ]>\n<!DOCTYPE rqml [ <!ENTITY b "y"> ]>`,
      "beside what the scan takes for the root",
    ],
  ])(
    "refuses a document whose declaration has %s, which the scan cannot follow",
    (_name, declaration, reason) => {
      const doc = UNLINKED.replace("<rqml ", `${declaration}\n<rqml `);
      // The parser reads the document; the scan cannot be shown to read it alike.
      expect(parse(doc).ok).toBe(true);
      expect(elementText(doc, "REQ-2")).toBeUndefined();
      for (const refusal of [
        refused(removeElement(doc, { id: "REQ-2" })),
        refused(replaceElement(doc, { id: "REQ-2", element: TWO })),
        refused(addElement(doc, { element: THREE, place: { after: "REQ-2" } })),
      ]) {
        expect(refusal).toContain(reason);
      }
    },
  );

  it("refuses a document with a declaration after its first element has begun", () => {
    for (const doc of [
      UNLINKED.replace("<!-- the first -->", `<!DOCTYPE x [ <!ENTITY y "z"> ]>`),
      `${UNLINKED}<!DOCTYPE x>\n`,
    ]) {
      expect(parse(doc).ok).toBe(true);
      expect(elementText(doc, "REQ-2")).toBeUndefined();
      expect(refused(removeElement(doc, { id: "REQ-2" }))).toContain(
        "a document type declaration stands after the first element has begun",
      );
    }
  });

  it("refuses a text given that holds a document type declaration", () => {
    // Inside an element the parser still reads a declaration, and lets it give
    // the entities of the whole document another text.
    const doc = UNLINKED.replace(`title="Two"`, `title="R&amp;D"`);
    const element = `<req id="REQ-0" type="FR" title="Zero"><!DOCTYPE x [<!ENTITY amp "AND">]><statement>Zero.</statement></req>`;
    // One that cannot be followed to its end is a declaration all the same.
    const open = element.replace(`"AND">]>`, `"AND">`);
    for (const given of [element, open]) {
      expect(
        refused(addElement(doc, { element: given, place: { before: "REQ-1" } })),
      ).toContain("no document type declaration in it");
      expect(
        refused(
          replaceElement(doc, { id: "REQ-1", element: given.replace("REQ-0", "REQ-1") }),
        ),
      ).toContain("no document type declaration in it");
    }
    // In a comment the same characters are text.
    const result = made(
      addElement(doc, {
        element: `<req id="REQ-0" type="FR" title="Zero"><!-- <!DOCTYPE x> --><statement>Zero.</statement></req>`,
        place: { before: "REQ-1" },
      }),
    );
    expect(allRequirements(document(result)).map((each) => each.title)).toEqual([
      "Zero",
      "One",
      "R&D",
    ]);
  });

  it("refuses a text given with a character that XML does not allow", () => {
    for (const bad of ["\u0000", "\u0008", "\uFFFE", "\uD800"]) {
      const text = TWO.replace("Two SHALL", `Two${bad}SHALL`);
      expect(refused(replaceElement(UNLINKED, { id: "REQ-2", element: text }))).toContain(
        "a character that XML does not allow",
      );
      expect(
        refused(
          addElement(UNLINKED, {
            element: text.replace("REQ-2", "REQ-3"),
            place: { after: "REQ-2" },
          }),
        ),
      ).toContain("a character that XML does not allow");
    }
    // A tab, a line break and a character beyond the basic plane are allowed.
    const fine = TWO.replace("Two SHALL", "Two\t\n\u{1F600} SHALL");
    expect(made(replaceElement(UNLINKED, { id: "REQ-2", element: fine }))).toBe(
      UNLINKED.replace(TWO, fine),
    );
  });

  it("refuses an identifier that is written with a character reference", () => {
    // The library's parser leaves such a reference as it is written, and would
    // read another identifier than other readers of the document do.
    const element = `<req id="REQ&#45;2" type="FR" title="Again"><statement>x</statement></req>`;
    expect(
      refused(addElement(UNLINKED, { element, place: { after: "REQ-2" } })),
    ).toContain("written with a character reference");
    expect(
      refused(
        addElement(UNLINKED, {
          element: `<reqPackage id="PKG-B" title="B">${element}</reqPackage>`,
          place: { after: "PKG-A" },
        }),
      ),
    ).toContain("written with a character reference");
    // In a text or another attribute a character reference is as good as any.
    made(
      addElement(UNLINKED, {
        element: `<req id="REQ-3" type="FR" title="A &#8212; B"><statement>x &#8212; y</statement></req>`,
        place: { after: "REQ-2" },
      }),
    );
  });

  it("does not take the text of a processing instruction for an element", () => {
    const doc = DOC.replace(
      "<!-- the first -->",
      `<?keep id="REQ-1" status="approved"?>`,
    );
    // REQ-1 is declared once, and two trace edges name it.
    expect(checkIntegrity(doc)).toEqual([]);
    expect(refused(removeElement(doc, { id: "REQ-1" }))).toContain("integrity finding");
    expect(elementText(doc, "REQ-1")).toBe(ONE);
    const given = ONE.replace("One SHALL work.", "One.");
    expect(made(replaceElement(doc, { id: "REQ-1", element: given }))).toBe(
      doc.replace(ONE, given),
    );
  });

  it("refuses a request that is not of the kind it needs, without an exception", () => {
    const not = <T>(value: unknown): T => value as T;
    for (const doc of [undefined, null, 42, {}]) {
      expect(elementText(not(doc), "REQ-2")).toBeUndefined();
      expect(refused(removeElement(not(doc), { id: "REQ-2" }))).toBe(
        "no document text is given",
      );
      refused(replaceElement(not(doc), { id: "REQ-2", element: TWO }));
      refused(addElement(not(doc), { element: THREE, place: { after: "REQ-2" } }));
    }
    for (const request of [undefined, null, "REQ-2"]) {
      expect(refused(removeElement(UNLINKED, not(request)))).toContain("not an object");
      expect(refused(replaceElement(UNLINKED, not(request)))).toContain("not an object");
      expect(refused(addElement(UNLINKED, not(request)))).toContain("not an object");
    }
    for (const id of [
      undefined,
      null,
      7,
      Symbol("REQ-2"),
      { toString: null },
      "",
      "  ",
    ]) {
      expect(elementText(UNLINKED, not(id))).toBeUndefined();
      expect(refused(removeElement(UNLINKED, { id: not(id) }))).toBe(
        "no identifier is given for the element",
      );
      refused(replaceElement(UNLINKED, { id: not(id), element: TWO }));
      refused(addElement(UNLINKED, { element: THREE, place: { lastIn: not(id) } }));
    }
    for (const element of [undefined, null, 7, {}]) {
      expect(
        refused(replaceElement(UNLINKED, { id: "REQ-2", element: not(element) })),
      ).toContain("not one element");
      refused(addElement(UNLINKED, { element: not(element), place: { after: "REQ-2" } }));
    }
    for (const section of [null, 7, {}]) {
      expect(
        refused(
          addElement(UNLINKED, {
            element: THREE,
            place: not({ lastInSection: section }),
          }),
        ),
      ).toContain("a place that is not named by a text");
    }
  });

  it("takes one place, and refuses a request that states two or none", () => {
    const place = (stated: object): ElementPlace => stated as ElementPlace;
    expect(
      refused(
        addElement(UNLINKED, {
          element: THREE,
          place: place({ after: "REQ-2", lastIn: "PKG-A" }),
        }),
      ),
    ).toContain("more than one place");
    for (const none of [
      {},
      { after: undefined },
      { inside: "PKG-A" },
      undefined,
      "REQ-2",
    ]) {
      expect(
        refused(addElement(UNLINKED, { element: THREE, place: none as ElementPlace })),
      ).toContain("states no place");
    }
    // A kind of place that is named without a value is not stated.
    const result = made(
      addElement(UNLINKED, {
        element: THREE,
        place: place({ after: undefined, lastIn: "PKG-A" }),
      }),
    );
    expect(inPackage(result, "PKG-A")).toEqual(["REQ-1", "REQ-2", "REQ-3"]);
  });

  it.each([
    ["a bare quoted string", `status="draft" note "id='REQ-2'">`],
    ["an attribute without a value", `status="draft" hidden>`],
  ])("refuses an element whose tag holds %s", (_name, end) => {
    const doc = UNLINKED.replace(`title="Two" status="draft">`, `title="Two" ${end}`);
    expect(doc).not.toBe(UNLINKED);
    // The parser reads such a tag; where its attributes lie is not to be relied on.
    expect(parse(doc).ok).toBe(true);
    expect(elementText(doc, "REQ-2")).toBeUndefined();
    for (const reason of [
      refused(removeElement(doc, { id: "REQ-2" })),
      refused(replaceElement(doc, { id: "REQ-2", element: TWO })),
      refused(addElement(doc, { element: THREE, place: { after: "REQ-2" } })),
    ]) {
      expect(reason).toContain('holds more than name="value" attributes');
    }
    // Another element of the same document is edited as ever.
    made(removeElement(doc, { id: "REQ-1" }));
  });

  it("refuses where the scan holds the element twice", () => {
    const reading = readDocument(UNLINKED);
    if ("error" in reading) throw new Error(reading.error);
    expect("error" in locate(reading, "REQ-2")).toBe(false);
    // A second element of that name and identifier in the scan alone, away from
    // the place of the first: what a scan that misread some markup would hold.
    const title = reading.root.children[0]?.children[0];
    const two = reading.root.children[1]?.children[0]?.children[1];
    if (title === undefined || two === undefined) throw new Error("not the fixture");
    title.children.push(two);
    const located = locate(reading, "REQ-2");
    expect("error" in located ? located.error : "").toContain("found 2 <req> elements");
  });

  it("refuses where the scan and the parser hold other elements at the place", () => {
    const scanned = () => {
      const reading = readDocument(UNLINKED);
      if ("error" in reading) throw new Error(reading.error);
      const held = reading.root.children[1]?.children[0];
      const [one, two] = held?.children ?? [];
      if (held === undefined || one === undefined || two === undefined) {
        throw new Error("not the fixture");
      }
      return { reading, held, one, two };
    };
    const reason = (located: ReturnType<typeof locate>): string =>
      "error" in located ? located.error : "";
    const different =
      "the scan of the markup and the parser read the document differently";

    // The scan has another identifier on the element than the parser reads.
    const other = scanned();
    const id = other.one.attributes.get("id");
    if (id === undefined) throw new Error("not the fixture");
    other.two.attributes.set("id", id);
    expect(reason(locate(other.reading, "REQ-2"))).toContain(different);

    // The scan holds one element more beside it than the parser reads, so the
    // place of the element among them means something else in each.
    const more = scanned();
    more.held.children.push(more.one);
    expect(reason(locate(more.reading, "REQ-2"))).toContain(different);

    // The scan has an element of another name at the place.
    const named = scanned();
    named.two.name = "goal";
    expect(reason(locate(named.reading, "REQ-2"))).toContain(different);
  });

  it("refuses to remove or replace the root, or to put an element beside it", () => {
    const doc = UNLINKED.replace("<rqml ", `<rqml id="ROOT" `);
    expect(doc).not.toBe(UNLINKED);
    const root = "is the root of the document";
    expect(refused(removeElement(doc, { id: "ROOT" }))).toContain(root);
    expect(
      refused(replaceElement(doc, { id: "ROOT", element: `<rqml id="ROOT"/>` })),
    ).toContain(root);
    expect(
      refused(addElement(doc, { element: THREE, place: { after: "ROOT" } })),
    ).toContain(root);
    expect(
      refused(addElement(doc, { element: THREE, place: { before: "ROOT" } })),
    ).toContain(root);
    // It is read, and an element is added inside it.
    expect(elementText(doc, "ROOT")).toBe(
      doc.slice(doc.indexOf("<rqml "), doc.lastIndexOf(">") + 1),
    );
    const added = made(
      addElement(doc, { element: "<trace/>", place: { lastIn: "ROOT" } }),
    );
    expect(added).toBe(
      doc.replace("  </requirements>\n", "  </requirements>\n  <trace/>\n"),
    );
  });

  it("confirms a change by the ordered reading, and only that change (CRIT-EDIT-READ-BACK)", () => {
    const before = parseOrdered(UNLINKED);
    const reading = (xml: string) => parseOrdered(xml);
    // The requirements section is the third node of the root; the package the
    // first element in it; the requirements its second and third nodes.
    const root = before.findIndex((node) => "rqml" in node);
    const inPackagePath = [root, 2, 0];
    const cut = (text: string): string => UNLINKED.replace(text, "");
    const gone = { parentPath: inPackagePath, index: 2, removed: 1, added: [] };
    // REQ-2 gone, with its line: confirmed.
    expect(changeConfirmed(before, reading(cut(`      ${TWO}\n`)), gone)).toBe(true);
    // Nothing gone, the other requirement gone, or a comment gone with it: not.
    expect(changeConfirmed(before, before, gone)).toBe(false);
    expect(changeConfirmed(before, reading(cut(`      ${ONE}\n`)), gone)).toBe(false);
    expect(
      changeConfirmed(
        before,
        reading(cut(`      ${TWO}\n`).replace("<!-- the first -->", "")),
        gone,
      ),
    ).toBe(false);
    expect(
      changeConfirmed(
        before,
        reading(cut(`      ${TWO}\n`).replace("<!-- what the system does -->", "")),
        gone,
      ),
    ).toBe(false);
    // The element is gone, and beside an element that holds it something else
    // reads differently, or such an element has another attribute value: this
    // is not that change alone.
    const without = cut(`      ${TWO}\n`);
    for (const [from, to] of [
      ["what the system does", "what it does"],
      ["<title>t</title>", "<title>u</title>"],
      [`title="A"`, `title="B"`],
      [`docId="EDIT-1"`, `docId="EDIT-9"`],
      [`encoding="UTF-8"`, `encoding="utf-8"`],
    ] as const) {
      expect(without).toContain(from);
      expect(changeConfirmed(before, reading(without.replace(from, to)), gone)).toBe(
        false,
      );
    }
    // The two requirements in the other order: not the same document.
    const swapped = UNLINKED.replace(`${ONE}\n      ${TWO}`, `${TWO}\n      ${ONE}`);
    expect(same(before, reading(swapped))).toBe(false);
    expect(reading(UNLINKED)).toEqual(before);
  });

  it("confirms a removal from between two texts only where the two are left as one", () => {
    const before = parseOrdered("<a>one <b/> two<c/></a>");
    const gone = { parentPath: [0], index: 1, removed: 1, added: [] };
    const confirmed = (xml: string): boolean =>
      changeConfirmed(before, parseOrdered(xml), gone);
    expect(confirmed("<a>one  two<c/></a>")).toBe(true);
    expect(confirmed("<a>one two<c/></a>")).toBe(true);
    expect(confirmed("<a>one\n two<c/></a>")).toBe(true);
    // Another word between them, one of the two cut short, or more gone: not.
    expect(confirmed("<a>one and two<c/></a>")).toBe(false);
    expect(confirmed("<a>one\u00A0two<c/></a>")).toBe(false);
    expect(confirmed("<a>on  two<c/></a>")).toBe(false);
    expect(confirmed("<a>one  tw<c/></a>")).toBe(false);
    expect(confirmed("<a>one  two</a>")).toBe(false);
    expect(confirmed("<a>one  two<d/></a>")).toBe(false);
    expect(confirmed("<a>one <b/> two<c/></a>")).toBe(false);
    expect(confirmed("<a> two<c/></a>")).toBe(false);
  });

  it("takes an element out from between two texts", () => {
    const doc = UNLINKED.replace(
      "One SHALL work.",
      `The <term id="T-1">system</term> SHALL work.`,
    );
    const result = made(removeElement(doc, { id: "T-1" }));
    expect(result).toBe(doc.replace(`<term id="T-1">system</term>`, ""));
    expect(allRequirements(document(result))[0]?.statement).toBe("The  SHALL work.");
  });

  it("compares what stands around a change where it is told to look at that alone", () => {
    const before = parseOrdered("<a><b/><c/><d/></a>");
    const [given] = parseOrdered("<x/>");
    if (given === undefined) throw new Error("no node");
    const change = { parentPath: [0], index: 1, removed: 1, added: [given] };
    const confirmed = (xml: string, compare?: "around"): boolean =>
      changeConfirmed(before, parseOrdered(xml), change, compare);
    expect(confirmed("<a><b/><x/><d/></a>")).toBe(true);
    // What came is another element than the one given: seen, unless told not to look.
    expect(confirmed("<a><b/><y/><d/></a>")).toBe(false);
    expect(confirmed("<a><b/><y/><d/></a>", "around")).toBe(true);
    // Around it, everything is as it was, in either way of looking.
    expect(confirmed(`<a><b z="1"/><y/><d/></a>`, "around")).toBe(false);
    expect(confirmed("<a><b/><y/><e/></a>", "around")).toBe(false);
    expect(confirmed("<a><b/><y/><y/><d/></a>", "around")).toBe(false);
    expect(confirmed("<a><b/><d/></a>", "around")).toBe(false);
  });

  it("refuses an edit that would leave a new integrity finding (CRIT-EDIT-INTEGRITY)", () => {
    // A requirement that trace edges name.
    const named = refused(removeElement(DOC, { id: "REQ-1" }));
    expect(named).toContain('"E-1"');
    expect(named).toContain('"E-2"');
    // A new requirement under an identifier that is declared already.
    const twice = refused(
      addElement(DOC, {
        element: THREE.replace("REQ-3", "REQ-2"),
        place: { lastIn: "PKG-A" },
      }),
    );
    expect(twice).toContain('"REQ-2"');
    // With the edges removed first, the requirement can go.
    const noEdges = made(
      removeElement(made(removeElement(DOC, { id: "E-1" })), { id: "E-2" }),
    );
    const gone = made(removeElement(noEdges, { id: "REQ-1" }));
    expect(declared(gone)).not.toContain("REQ-1");
  });

  it("does not hold a finding that was there against the edit", () => {
    // The document already has an edge that names nothing.
    const dangling = DOC.replace(
      `to="REQ-1"/>\n  </trace>`,
      `to="REQ-GONE"/>\n  </trace>`,
    );
    const result = made(
      addElement(dangling, { element: THREE, place: { lastIn: "PKG-A" } }),
    );
    expect(inPackage(result, "PKG-A")).toEqual(["REQ-1", "REQ-2", "REQ-3"]);
  });

  it("replaces only with the same kind of element under the same identifier (CRIT-EDIT-SAME-ELEMENT)", () => {
    const attempts = [
      THREE,
      `<goal id="REQ-2" title="Two" status="draft"><statement>Two.</statement></goal>`,
      `${TWO}${THREE}`,
      `${TWO}<!-- and a comment -->`,
      ` ${TWO}`,
      `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two.</req>`,
      `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two.</statement>`,
      "Two SHALL work.",
      "",
    ];
    for (const element of attempts) {
      refused(replaceElement(DOC, { id: "REQ-2", element }));
    }
    expect(refused(replaceElement(DOC, { id: "REQ-2", element: THREE }))).toContain(
      '"REQ-2"',
    );
    // Where no trace edge names the element, it is the identifier itself that
    // refuses a text under another one.
    expect(refused(replaceElement(UNLINKED, { id: "REQ-2", element: THREE }))).toContain(
      'does not declare the identifier "REQ-2"',
    );
    expect(
      refused(
        replaceElement(UNLINKED, {
          id: "REQ-2",
          element: `<goal id="REQ-2" title="Two" status="draft"><statement>Two.</statement></goal>`,
        }),
      ),
    ).toContain("is a <goal> element");
  });

  it("changes no status unless the request says so (CRIT-EDIT-NO-STATUS-CHANGE)", () => {
    const approved = TWO.replace(`status="draft"`, `status="approved"`);
    const newApproved = THREE.replace(`title="Three"`, `title="Three" status="approved"`);
    const place: ElementPlace = { lastIn: "PKG-A" };

    expect(refused(replaceElement(DOC, { id: "REQ-2", element: approved }))).toContain(
      '"REQ-2" from draft to approved',
    );
    expect(refused(addElement(DOC, { element: newApproved, place }))).toContain(
      '"REQ-3" is new and declares the status approved',
    );
    // A status that is left out is another status too.
    refused(
      replaceElement(DOC, { id: "REQ-2", element: TWO.replace(` status="draft"`, "") }),
    );

    const status = (xml: string, id: string) =>
      allRequirements(document(xml)).find((each) => each.id === id)?.status;
    const replaced = made(
      replaceElement(DOC, { id: "REQ-2", element: approved, statusWithText: true }),
    );
    expect(status(replaced, "REQ-2")).toBe("approved");
    const added = made(
      addElement(DOC, { element: newApproved, place, statusWithText: true }),
    );
    expect(status(added, "REQ-3")).toBe("approved");
    // A draft, or no status, comes in without the request saying anything.
    made(addElement(DOC, { element: THREE, place }));
    made(
      addElement(DOC, {
        element: THREE.replace(`title="Three"`, `title="Three" status="draft"`),
        place,
      }),
    );
  });

  it("holds an element without an identifier to the same rule", () => {
    const nameless = `<req type="FR" title="None" status="approved"><statement>x</statement></req>`;
    const place: ElementPlace = { after: "REQ-2" };
    expect(refused(addElement(UNLINKED, { element: nameless, place }))).toContain(
      "a <req> element without an identifier declares the status approved",
    );
    // Inside the text given for another element as well.
    expect(
      refused(
        replaceElement(UNLINKED, {
          id: "PKG-A",
          element: `<reqPackage id="PKG-A" title="A">${nameless}</reqPackage>`,
        }),
      ),
    ).toContain("without an identifier declares the status approved");
    made(addElement(UNLINKED, { element: nameless, place, statusWithText: true }));
    made(addElement(UNLINKED, { element: nameless.replace("approved", "draft"), place }));
    made(
      addElement(UNLINKED, {
        element: nameless.replace(` status="approved"`, ""),
        place,
      }),
    );
    // One that is there already is not held against a later edit.
    const withOne = made(
      addElement(UNLINKED, { element: nameless, place, statusWithText: true }),
    );
    made(addElement(withOne, { element: THREE, place }));
    expect(refused(addElement(withOne, { element: nameless, place }))).toContain(
      "without an identifier",
    );
  });

  it("takes only the value true for a status that is stated with the text", () => {
    const approved = TWO.replace(`status="draft"`, `status="approved"`);
    for (const flag of ["false", "true", 1, {}]) {
      const statusWithText = flag as unknown as boolean;
      refused(
        replaceElement(UNLINKED, { id: "REQ-2", element: approved, statusWithText }),
      );
      refused(
        addElement(UNLINKED, {
          element: approved.replace("REQ-2", "REQ-3"),
          place: { after: "REQ-2" },
          statusWithText,
        }),
      );
    }
    made(
      replaceElement(UNLINKED, { id: "REQ-2", element: approved, statusWithText: true }),
    );
  });

  it("refuses an identifier that the document does not declare (CRIT-EDIT-UNKNOWN)", () => {
    expect(elementText(DOC, "REQ-NONE")).toBeUndefined();
    for (const reason of [
      refused(replaceElement(DOC, { id: "REQ-NONE", element: TWO })),
      refused(removeElement(DOC, { id: "REQ-NONE" })),
      refused(addElement(DOC, { element: THREE, place: { after: "REQ-NONE" } })),
      refused(addElement(DOC, { element: THREE, place: { before: "REQ-NONE" } })),
      refused(addElement(DOC, { element: THREE, place: { firstIn: "REQ-NONE" } })),
      refused(addElement(DOC, { element: THREE, place: { lastIn: "REQ-NONE" } })),
    ]) {
      expect(reason).toContain('"REQ-NONE"');
    }
  });

  it("refuses an identifier that is declared twice, and a document that does not parse", () => {
    const twice = DOC.replace(`id="REQ-2"`, `id="REQ-1"`);
    expect(elementText(twice, "REQ-1")).toBeUndefined();
    expect(refused(removeElement(twice, { id: "REQ-1" }))).toContain("declared 2 times");
    expect(refused(removeElement("<rqml><oops></rqml>", { id: "REQ-1" }))).toContain(
      "does not parse",
    );
    // An id on a locator names another element; it declares none.
    const located = DOC.replace(
      EDGE,
      `<edge id="E-1" type="dependsOn"><from><locator><local id="REQ-2"/></locator></from><to><locator><local id="REQ-1"/></locator></to></edge>`,
    );
    expect(elementText(located, "REQ-2")).toBe(TWO);
  });
});

/** Whether two readings are the same (the test's own comparison). */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

describe("the ordered reading keeps what the typed model does not hold", () => {
  it("gives comments, CDATA and processing instructions as nodes, in document order", () => {
    const xml = `<!DOCTYPE a [ <!ENTITY e "x"> ]>
<a x="&e;"><!-- one --><b id="B"/>text &amp; &e;<![CDATA[<b id="C"/>]]><?pi <b id="D"/> ?><b id="E">t</b></a>`;
    const [root] = parseOrdered(xml).filter((node) => "a" in node);
    const children = (root?.a ?? []) as Record<string, unknown>[];
    expect(
      children.map((node) => Object.keys(node).filter((key) => key !== ":@")[0]),
    ).toEqual(["#comment", "b", "#text", "#cdata", "?pi", "b"]);
    // References stay as they are written, so two spellings are two readings.
    expect(root?.[":@"]).toEqual({ "@_x": "&e;" });
    expect(children[2]).toEqual({ "#text": "text &amp; &e;" });
    // With the references resolved, the same document reads with their values.
    const [resolved] = parseOrdered(xml, "resolved").filter((node) => "a" in node);
    expect(resolved?.[":@"]).toEqual({ "@_x": "x" });
  });

  it("reads two documents alike only where their nodes are alike, in the same order", () => {
    const one = parseOrdered(`<a><b id="1"/><!-- c --><b id="2"/></a>`);
    expect(parseOrdered(`<a>\n  <b id="1"/>\n  <!-- c -->\n  <b id="2"/>\n</a>`)).toEqual(
      one,
    );
    expect(parseOrdered(`<a><b id="2"/><!-- c --><b id="1"/></a>`)).not.toEqual(one);
    expect(parseOrdered(`<a><b id="1"/><b id="2"/></a>`)).not.toEqual(one);
    expect(parseOrdered(`<a><b id="1"/><!-- d --><b id="2"/></a>`)).not.toEqual(one);
  });
});

describe("the scan reads where an element ends and what it holds", () => {
  it("gives every element with its ends and its children", () => {
    const xml = `<a x="1"><!-- <b> --><b/><c y='>'>text<![CDATA[</c>]]><d></d></c><?pi </a> ?></a  >`;
    const a = elementTree(xml);
    expect(a?.name).toBe("a");
    expect(a?.children.map((child) => child.name)).toEqual(["b", "c"]);
    expect(xml.slice(a?.start, a?.end)).toBe(xml);
    const [b, c] = a?.children ?? [];
    expect(b?.single).toBe(true);
    expect(xml.slice(b?.start, b?.end)).toBe("<b/>");
    expect(xml.slice(c?.start, c?.end)).toBe("<c y='>'>text<![CDATA[</c>]]><d></d></c>");
    expect(xml.slice(c?.contentStart, c?.contentEnd)).toBe("text<![CDATA[</c>]]><d></d>");
    expect(c?.children.map((child) => child.name)).toEqual(["d"]);
    expect(xml.slice(a?.contentStart, a?.contentEnd)).toBe(xml.slice(9, xml.length - 6));
  });

  it("passes over a document type declaration", () => {
    const xml = `<?xml version="1.0"?>\n<!DOCTYPE a [ <!ENTITY e "<b></b>"> ]>\n<a><b/></a>`;
    expect(elementTree(xml)?.children.map((child) => child.name)).toEqual(["b"]);
    expect(elementTree(`<!DOCTYPE a SYSTEM "a.dtd">\n<a/>`)?.single).toBe(true);
  });

  it("reads a name as the parser does, whatever its first character", () => {
    // A scan that took fewer for names than the parser does would read a tag
    // out of the attribute value of such an element.
    const xml = `<a><é:x note="<b></b>"/><_y note='<b>'></_y><b/></a>`;
    expect(parse(`<rqml>${xml}</rqml>`).ok).toBe(true);
    expect(elementTree(xml)?.children.map((child) => child.name)).toEqual([
      "é:x",
      "_y",
      "b",
    ]);
  });

  it("passes over a declaration whose literals and comments hold what would end it", () => {
    const declaration = `<!DOCTYPE a [ <!ENTITY e "<]> <b></b>"> <!ENTITY f '<]> <b>'> <!-- ]> <b> --> <?pi ]> <b> ?> ]>`;
    const xml = `${declaration}\n<a><c/></a>`;
    const root = elementTree(xml);
    expect(root?.name).toBe("a");
    expect(root?.children.map((child) => child.name)).toEqual(["c"]);
    expect(root !== undefined && standsAlone(xml, root)).toBe(true);
  });

  it("gives nothing where a declaration stands after the first element has begun", () => {
    expect(elementTree(`<a><!DOCTYPE a [ <!ENTITY e "x"> ]><b/></a>`)).toBeUndefined();
    expect(elementTree("<a/><!DOCTYPE a>")).toBeUndefined();
    // One that cannot be followed to its end is a declaration all the same.
    expect(elementTree("<a><!DOCTYPE a [ <b/></a>")).toBeUndefined();
    // In a comment or a CDATA section the same characters are text.
    expect(
      elementTree("<a><!-- <!DOCTYPE a> --><![CDATA[<!DOCTYPE a>]]></a>")?.name,
    ).toBe("a");
  });

  it("says whether what it took for the root stands alone", () => {
    const alone = (xml: string): boolean => {
      const root = elementTree(xml);
      if (root === undefined) throw new Error("the scan reads no root");
      return standsAlone(xml, root);
    };
    expect(
      alone(
        `<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE a [ <!ENTITY e "x"> ]>\n<?pi?>\n<a/>\n<!-- end -->\n<?pi?>\n`,
      ),
    ).toBe(true);
    expect(alone("\uFEFF<a/>")).toBe(true);
    expect(alone("text <a/>")).toBe(false);
    expect(alone("<a/> text")).toBe(false);
    expect(alone("<!DOCTYPE a>\n<!DOCTYPE a>\n<a/>")).toBe(false);
    // The scan cannot follow this declaration, and reads an element out of it.
    expect(alone("<!DOCTYPE a [ ' <b/> ]>")).toBe(false);
  });

  it("gives nothing where the tags do not balance", () => {
    expect(elementTree("<a><b></a></b>")).toBeUndefined();
    expect(elementTree("<a><b></b>")).toBeUndefined();
    expect(elementTree("<a></a><b></b>")).toBeUndefined();
    expect(elementTree("</a>")).toBeUndefined();
    expect(elementTree("no markup")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Every element of the spec files of this repository
// ---------------------------------------------------------------------------

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const EXAMPLES = here("../../schema/examples");
/**
 * Of a large file every nth element is tried, so that the tests stay quick: an
 * edit reads the whole document several times. Each of these tests has a time
 * limit of its own, since a slower machine takes longer over the same files.
 */
const UNHURRIED = 60_000;

const SAMPLING: Record<string, number> = { "carrental.rqml": 12, "telemedicine.rqml": 2 };
const CORPUS = [
  ...readdirSync(EXAMPLES)
    .filter((name) => name.endsWith(".rqml"))
    .map((name) => ({
      name,
      every: SAMPLING[name] ?? 1,
      xml: readFileSync(`${EXAMPLES}/${name}`, "utf8"),
    })),
  {
    name: "fixtures/rqml-core.rqml",
    every: 4,
    xml: readFileSync(here("./fixtures/rqml-core.rqml"), "utf8"),
  },
  {
    name: "requirements.rqml",
    every: 60,
    xml: readFileSync(here("../../../requirements.rqml"), "utf8"),
  },
];

interface Named {
  id: string;
  span: ElementSpan;
  /** The identifiers of the elements that hold it. */
  holders: string[];
  /**
   * A place that names where the element stands, where it stands on a line of
   * its own directly beside a neighbour that has an identifier: nothing but a
   * line break and indentation lies between the two.
   */
  place: ElementPlace | undefined;
}

function idOf(xml: string, span: ElementSpan | undefined): string | undefined {
  const id = span?.attributes.get("id");
  return id === undefined || span === undefined || ["local", "doc"].includes(span.name)
    ? undefined
    : xml.slice(id.valueStart, id.valueEnd).trim();
}

/** Whether nothing but one line break and indentation lies between two offsets. */
const oneBreak = (xml: string, from: number, to: number): boolean =>
  /^[ \t]*\r?\n[ \t]*$/.test(xml.slice(from, to));

function named(
  xml: string,
  span: ElementSpan,
  holders: string[] = [],
  out: Named[] = [],
): Named[] {
  const holder = idOf(xml, span);
  const within = holder === undefined ? holders : [...holders, holder];
  span.children.forEach((child, index) => {
    const id = idOf(xml, child);
    const before = span.children[index - 1];
    const after = span.children[index + 1];
    const beforeId = idOf(xml, before);
    const afterId = idOf(xml, after);
    let place: ElementPlace | undefined;
    if (before !== undefined && beforeId !== undefined) {
      if (oneBreak(xml, before.end, child.start)) place = { after: beforeId };
    } else if (after !== undefined && afterId !== undefined) {
      if (oneBreak(xml, child.end, after.start)) place = { before: afterId };
    } else if (holder !== undefined && span.children.length === 1) {
      const only =
        oneBreak(xml, span.contentStart, child.start) &&
        oneBreak(xml, child.end, span.contentEnd);
      if (only) place = { firstIn: holder };
    }
    if (id !== undefined) out.push({ id, span: child, holders: within, place });
    named(xml, child, within, out);
  });
  return out;
}

/**
 * Where each element that has an identifier begins and ends, read by walking
 * the text one character at a time. It is a second reader, which shares nothing
 * with the scan of the library, so that the one can be held against the other.
 */
function walked(xml: string): Map<string, { start: number; end: number }[]> {
  const found = new Map<string, { start: number; end: number }[]>();
  const open: { name: string; id: string | undefined; start: number }[] = [];
  let at = 0;
  const pass = (mark: string): void => {
    const end = xml.indexOf(mark, at);
    if (end < 0) throw new Error(`"${mark}" is missing`);
    at = end + mark.length;
  };
  const note = (
    id: string | undefined,
    name: string,
    start: number,
    end: number,
  ): void => {
    if (id === undefined || name === "local" || name === "doc") return;
    found.set(id, [...(found.get(id) ?? []), { start, end }]);
  };
  const isSpace = (character: string | undefined): boolean =>
    character === " " || character === "\t" || character === "\n" || character === "\r";
  while (at < xml.length) {
    if (xml[at] !== "<") at += 1;
    else if (xml.startsWith("<!--", at)) pass("-->");
    else if (xml.startsWith("<![CDATA[", at)) pass("]]>");
    else if (xml.startsWith("<?", at)) pass("?>");
    else if (xml[at + 1] === "!") throw new Error("a declaration: these files have none");
    else if (xml[at + 1] === "/") {
      pass(">");
      const element = open.pop();
      if (element === undefined) throw new Error("a closing tag too many");
      note(element.id, element.name, element.start, at);
    } else {
      // An opening tag: its name, then its attributes, each with a quoted value.
      const start = at;
      at += 1;
      while (!isSpace(xml[at]) && xml[at] !== "/" && xml[at] !== ">") at += 1;
      const name = xml.slice(start + 1, at);
      let id: string | undefined;
      let single = false;
      while (xml[at] !== ">") {
        if (at >= xml.length) throw new Error("a tag is not closed");
        if (isSpace(xml[at])) at += 1;
        else if (xml[at] === "/") {
          single = true;
          at += 1;
        } else {
          const equals = xml.indexOf("=", at);
          const attribute = xml.slice(at, equals).trim();
          at = equals + 1;
          while (isSpace(xml[at])) at += 1;
          const closing = xml.indexOf(xml[at] ?? "", at + 1);
          if (equals < 0 || closing < 0) throw new Error("an attribute has no value");
          if (attribute === "id") id = xml.slice(at + 1, closing).trim();
          at = closing + 1;
        }
      }
      at += 1;
      if (single) note(id, name, start, at);
      else open.push({ name, id, start });
    }
  }
  if (open.length > 0) throw new Error("an element is not closed");
  return found;
}

/** How many elements were removed and added again in all, over every file. */
let restoredInAll = 0;
const RESTORED_AT_LEAST = 40;

describe.each(CORPUS)("every element of $name", ({ xml, every }) => {
  const root = elementTree(xml);
  if (root === undefined) throw new Error("the scan does not read the file");
  const all = named(xml, root).filter((_, index) => index % every === 0);
  const read = (text: string) => {
    const parsed = parse(text);
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.document;
  };

  it(
    "is read whole, and is replaced by its own text without a change",
    { timeout: UNHURRIED },
    () => {
      expect(all.length).toBeGreaterThan(0);
      // Where each element lies is taken from the second reader, not from the
      // scan that the library itself reads with.
      const second = walked(xml);
      expect([...second.keys()].sort()).toEqual(
        named(xml, root)
          .map((each) => each.id)
          .sort(),
      );
      for (const { id, span } of all) {
        const places = second.get(id) ?? [];
        expect(places).toEqual([{ start: span.start, end: span.end }]);
        const text = xml.slice(places[0]?.start, places[0]?.end);
        expect(elementText(xml, id)).toBe(text);
        expect(replaceElement(xml, { id, element: text })).toEqual({ ok: true, xml });
      }
    },
  );

  it(
    "is removed, or refused for a trace edge that names it; added again, the file is as it was",
    { timeout: UNHURRIED },
    () => {
      const before = read(xml);
      for (const { id, span, holders, place } of all) {
        const result = removeElement(xml, { id });
        if (!result.ok) {
          // The only reason in a valid spec: something that stays still names it.
          expect(result.error).toContain("integrity finding");
          continue;
        }
        // What is declared after is what was declared before, less the element
        // and what it held; and every requirement that did not hold it reads as
        // it did (CRIT-EDIT-READ-BACK, by the typed model).
        const inside = new Set(named(xml, span).map((each) => each.id));
        inside.add(id);
        const after = read(result.xml);
        expect(declaredElements(after)).toEqual(
          declaredElements(before).filter((each) => !inside.has(each.id)),
        );
        const untouched = (document: typeof before) =>
          allRequirements(document).filter((each) => !holders.includes(each.id));
        expect(untouched(after)).toEqual(
          untouched(before).filter((each) => !inside.has(each.id)),
        );

        if (place === undefined) continue;
        const text = xml.slice(span.start, span.end);
        const again = addElement(result.xml, {
          element: text,
          place,
          statusWithText: true,
        });
        expect(again.ok).toBe(true);
        // Compared as a flag first, so that a difference does not print two files.
        expect(again.ok && again.xml === xml).toBe(true);
        restoredInAll += 1;
      }
    },
  );
});

describe("over every file", () => {
  it("many elements were removed and added again at their place", () => {
    expect(restoredInAll).toBeGreaterThan(RESTORED_AT_LEAST);
  });
});

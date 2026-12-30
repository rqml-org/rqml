import { afterEach, describe, expect, it, vi } from "vitest";
import type { ElementEditResult } from "../src/edit/element.js";
import type { RequirementData } from "../src/edit/requirement.js";
import type { OrderedNode, ParseResult } from "../src/parse/parse.js";

/**
 * An edit is confirmed by reading its result back (REQ-CORE-EDIT-CONFIRMED,
 * ADR-0025). No text that the edits can be given makes that reading differ from
 * what was asked: the edits are written so that it does not. These tests
 * therefore put another answer in the parser's mouth, and hold the edits to
 * refusing whenever the parser does not read what was asked for.
 *
 * The parser is called in a fixed order by each edit. Of the typed reading: the
 * document, then the result. Of the ordered reading: the document as written
 * and with its entity references resolved, then a text that is given (where the
 * edit has one), then the result in the same two ways.
 */
const tamper = vi.hoisted(() => ({
  typedCalls: 0,
  orderedCalls: 0,
  typed: undefined as undefined | ((result: unknown, call: number) => unknown),
  ordered: undefined as undefined | ((nodes: unknown[], call: number) => unknown[]),
}));

vi.mock("../src/parse/parse.js", async (original) => {
  const actual = await original<typeof import("../src/parse/parse.js")>();
  return {
    ...actual,
    parse: (xml: string): ParseResult => {
      tamper.typedCalls += 1;
      const result = actual.parse(xml);
      return (tamper.typed?.(result, tamper.typedCalls) ?? result) as ParseResult;
    },
    parseOrdered: (
      xml: string,
      references?: "as-written" | "resolved",
    ): OrderedNode[] => {
      tamper.orderedCalls += 1;
      const nodes = actual.parseOrdered(xml, references);
      return (tamper.ordered?.(nodes, tamper.orderedCalls) ?? nodes) as OrderedNode[];
    },
  };
});

const { addElement, elementText, removeElement, replaceElement } = await import(
  "../src/edit/element.js"
);
const { addPackage, addRequirement, reviseRequirement } = await import(
  "../src/edit/requirement.js"
);

afterEach(() => {
  tamper.typed = undefined;
  tamper.ordered = undefined;
  tamper.typedCalls = 0;
  tamper.orderedCalls = 0;
});

/** Changes what one call of the ordered reading gives; counts calls from here. */
function ordered(call: number, change: (nodes: unknown[]) => unknown[]): void {
  tamper.orderedCalls = 0;
  tamper.ordered = (nodes, at) => (at === call ? change(nodes) : nodes);
}

/** Changes what one call of the typed reading gives; counts calls from here. */
function typed(call: number, change: (result: ParseResult) => unknown): void {
  tamper.typedCalls = 0;
  tamper.typed = (result, at) => (at === call ? change(result as ParseResult) : result);
}

function refused(result: ElementEditResult): string {
  expect(result.ok).toBe(false);
  expect("xml" in result).toBe(false);
  return result.ok ? "" : result.error;
}

const TWO = `<req id="REQ-2" type="FR" title="Two" status="draft"><statement>Two SHALL work.</statement></req>`;
const DOC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="EDIT-3" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <reqPackage id="PKG-A" title="A">
      <req id="REQ-1" type="FR" title="One" status="draft">
        <statement>One SHALL work.</statement>
      </req>
      ${TWO}
    </reqPackage>
  </requirements>
</rqml>
`;
const GIVEN = TWO.replace("Two SHALL work.", "Two.");
const THREE = TWO.replace("REQ-2", "REQ-3");
const COMMENT = { "#comment": [{ "#text": " not in the document " }] };
const beside = (nodes: unknown[]): unknown[] => [...nodes, COMMENT];

/** The three edits that have a text given: each reads it before its result. */
const WITH_A_TEXT: [string, () => ElementEditResult][] = [
  ["replace", () => replaceElement(DOC, { id: "REQ-2", element: GIVEN })],
  ["add", () => addElement(DOC, { element: THREE, place: { after: "REQ-2" } })],
];

describe("an edit is refused where the parser does not read back what was asked", () => {
  it("makes every edit while the parser reads as it does", () => {
    expect(removeElement(DOC, { id: "REQ-2" }).ok).toBe(true);
    for (const [, edit] of WITH_A_TEXT) expect(edit().ok).toBe(true);
    expect(elementText(DOC, "REQ-2")).toBe(TWO);
  });

  it("refuses a result that the parser does not read", () => {
    const unread = () => ({ ok: false, error: { message: "tampered" } });
    typed(2, unread);
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toBe(
      "edit produced an unparseable document: tampered",
    );
    for (const [, edit] of WITH_A_TEXT) {
      typed(2, unread);
      expect(refused(edit())).toContain("edit produced an unparseable document");
    }
  });

  it("refuses a result that cannot be read in order", () => {
    ordered(3, () => {
      throw new Error("tampered");
    });
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toContain(
      "could not be read in order",
    );
  });

  it("refuses a result in which more than the one element reads differently", () => {
    // Read as it is written, the result holds a comment that the document did not.
    ordered(3, beside);
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toContain(
      "does not differ from the one before in that element alone",
    );
    for (const [, edit] of WITH_A_TEXT) {
      ordered(4, beside);
      expect(refused(edit())).toContain("in that element alone");
    }
  });

  it("refuses a result that reads differently once its entity references are resolved", () => {
    ordered(4, beside);
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toContain(
      "with its entity references resolved, the document differs",
    );
    for (const [, edit] of WITH_A_TEXT) {
      ordered(5, beside);
      expect(refused(edit())).toContain("with its entity references resolved");
    }
  });

  it("refuses a result in which the element given reads as another", () => {
    const other = (nodes: unknown[]): unknown[] =>
      JSON.parse(JSON.stringify(nodes).replace("Two.", "Not what was given."));
    ordered(4, other);
    expect(refused(replaceElement(DOC, { id: "REQ-2", element: GIVEN }))).toContain(
      "in that element alone",
    );
  });

  it("refuses a document in which the parser reads other elements with its entities resolved", () => {
    const element = { extra: [], ":@": { "@_id": "X-1" } };
    const within = (nodes: unknown[]): unknown[] => {
      const copy = JSON.parse(JSON.stringify(nodes)) as { rqml?: unknown[] }[];
      copy.find((node) => node.rqml !== undefined)?.rqml?.push(element);
      return copy;
    };
    ordered(2, within);
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toContain(
      "the parser reads other elements in the document once its entity references are resolved",
    );
    ordered(2, within);
    expect(elementText(DOC, "REQ-2")).toBeUndefined();
  });

  it("refuses a document that cannot be read in order", () => {
    ordered(1, () => {
      throw new Error("tampered");
    });
    expect(refused(removeElement(DOC, { id: "REQ-2" }))).toBe(
      "could not read the document in order: tampered",
    );
  });

  it("refuses a text given that the parser reads as more than one node", () => {
    for (const [, edit] of WITH_A_TEXT) {
      ordered(3, beside);
      expect(refused(edit())).toContain("the text given is not one element");
    }
  });

  it("gives no text of an element that, read on its own, is not what the parser has there", () => {
    ordered(3, (nodes) =>
      JSON.parse(JSON.stringify(nodes).replace("Two SHALL work.", "Something else.")),
    );
    expect(elementText(DOC, "REQ-2")).toBeUndefined();
    ordered(3, beside);
    expect(elementText(DOC, "REQ-2")).toBeUndefined();
  });
});

describe("an edit of data is refused where the result does not read as the data", () => {
  /** The result, with one title of the typed model changed. */
  const retitled = (result: ParseResult): unknown => {
    if (!result.ok) return result;
    const copy = structuredClone(result.document);
    for (const each of copy.packages) {
      each.title = `${each.title}?`;
      for (const requirement of each.requirements) requirement.title += "?";
    }
    return { ok: true, document: copy };
  };
  const NINE: RequirementData = {
    id: "REQ-9",
    type: "FR",
    title: "Nine",
    statement: "Nine.",
    acceptance: [],
  };

  it("refuses a revise", () => {
    typed(2, retitled);
    expect(
      refused(reviseRequirement(DOC, { requirement: { ...NINE, id: "REQ-2" } })),
    ).toBe(
      'could not confirm the revise of "REQ-2": read back, the requirement does not read as the data given; nothing changed',
    );
  });

  it("refuses an add of a requirement and of a package", () => {
    typed(2, retitled);
    expect(
      refused(addRequirement(DOC, { requirement: NINE, package: "PKG-A" })),
    ).toContain('could not confirm the new requirement "REQ-9"');
    typed(2, retitled);
    expect(refused(addPackage(DOC, { id: "PKG-B", title: "B" }))).toContain(
      'could not confirm the new package "PKG-B"',
    );
  });

  it("makes each of them while the parser reads as it does", () => {
    expect(reviseRequirement(DOC, { requirement: { ...NINE, id: "REQ-2" } }).ok).toBe(
      true,
    );
    expect(addRequirement(DOC, { requirement: NINE, package: "PKG-A" }).ok).toBe(true);
    expect(addPackage(DOC, { id: "PKG-B", title: "B" }).ok).toBe(true);
  });
});

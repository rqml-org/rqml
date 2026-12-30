import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  STATUS_KINDS,
  setStatus,
  statusChangeConfirmed,
  treeDifferences,
} from "../src/edit/status.js";
import { allRequirements } from "../src/model/types.js";
import { parse } from "../src/parse/parse.js";
import { validate } from "../src/validate/index.js";

const DOC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="STATUSTEST-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft"><statement>one SHALL work.</statement></req>
  </requirements>
</rqml>`;

describe("setStatus (REQ-CORE-SETSTATUS)", () => {
  it("transitions only the named requirement's status (CRIT-SETSTATUS-INPLACE)", () => {
    const r = setStatus(DOC, { artifactId: "REQ-1", status: "approved" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.previousStatus).toBe("draft");
    // Only the req tag's status changed; the rest (incl. the root status) is byte-identical.
    expect(r.xml).toBe(
      DOC.replace('status="draft"><statement>', 'status="approved"><statement>'),
    );
    expect(r.xml).toContain('docId="STATUSTEST-1" status="draft"'); // root untouched
  });

  it("rejects an invalid status without changing the document", () => {
    const r = setStatus(DOC, { artifactId: "REQ-1", status: "done" });
    expect(r.ok).toBe(false);
  });

  it("rejects an unknown artifact", () => {
    const r = setStatus(DOC, { artifactId: "REQ-NOPE", status: "approved" });
    expect(r.ok).toBe(false);
  });

  it("is a no-op when already at the target status", () => {
    const r = setStatus(DOC, { artifactId: "REQ-1", status: "draft" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.xml).toBe(DOC);
  });
});

// ---------------------------------------------------------------------------
// REQ-CORE-SETSTATUS-DECLARED (ADR-0020)
// ---------------------------------------------------------------------------

const REQ_TAG =
  '<req id="REQ-GREET" type="FR" title="Greets" priority="must" status="draft">';
/** The same opening tag as a copy that is not a declaration. */
const COPY = REQ_TAG.replace('status="draft"', 'status="deprecated"');

interface SpecParts {
  /** The text of the goal's statement element. */
  goalText?: string;
  /** Stands between the goals and the requirements section. */
  ahead?: string;
  /** Stands inside the requirements section, before the requirement. */
  aheadOfReq?: string;
  /** The requirement's opening tag. */
  reqTag?: string;
}

/** A valid 2.2.0 spec with one goal, one draft requirement and one trace edge. */
function spec(parts: SpecParts = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="STATUSTEST-2" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <goals>
    <goal id="GOAL-A" title="A goal"><statement>${parts.goalText ?? "Users get greeted."}</statement></goal>
  </goals>${parts.ahead ?? ""}
  <requirements>${parts.aheadOfReq ?? ""}
    ${parts.reqTag ?? REQ_TAG}
      <statement>The system SHALL greet the user by name.</statement>
      <acceptance>
        <criterion id="CRIT-GREET-1">
          <given>A user named Ann</given>
          <when>The program starts</when>
          <then>It prints a greeting.</then>
        </criterion>
      </acceptance>
    </req>
  </requirements>
  <trace>
    <edge id="E-SAT-1" type="satisfies" from="REQ-GREET" to="GOAL-A"/>
  </trace>
</rqml>
`;
}

/** The status the parsed document declares for an artifact of any status-bearing kind. */
function declaredStatus(xml: string, id: string): string | undefined {
  const parsed = parse(xml);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const doc = parsed.document;
  const candidates: Array<{ id: string; status?: string }> = [
    ...allRequirements(doc),
    ...(doc.goals?.goals ?? []),
    ...(doc.goals?.qualityGoals ?? []),
    ...(doc.catalogs?.decisions ?? []),
    ...(doc.governance?.issues ?? []),
    ...(doc.governance?.approvals ?? []),
    ...doc.trace,
  ];
  const found = candidates.filter((c) => c.id === id);
  if (found.length !== 1) throw new Error(`${found.length} artifacts with id ${id}`);
  return found[0]?.status;
}

/**
 * One document on which the edit must succeed: the input, the request, and the
 * exact text expected back (the input with one attribute changed).
 */
interface SuccessCase {
  name: string;
  input: string;
  id: string;
  status: string;
  expected: string;
  previousStatus?: string;
}

const approvedTag = REQ_TAG.replace('status="draft"', 'status="approved"');

/** A copy of the tag standing before the declared requirement, in text that is not markup. */
const NOT_A_DECLARATION: SuccessCase[] = [
  {
    name: "a copy inside an XML comment",
    input: spec({ aheadOfReq: `\n    <!-- ${COPY} an older wording </req> -->` }),
  },
  {
    name: "a copy inside a CDATA section in another element's text",
    input: spec({ goalText: `<![CDATA[Users get greeted. Formerly ${COPY}]]>` }),
  },
  {
    name: "a copy inside a processing instruction",
    input: spec({ ahead: `\n  <?editor-note ${COPY} ?>` }),
  },
].map((c) => ({
  ...c,
  id: "REQ-GREET",
  status: "approved",
  previousStatus: "draft",
  expected: c.input.replace(REQ_TAG, approvedTag),
}));

const SINGLE_QUOTED =
  "<req id='REQ-GREET' type='FR' title='Greets' priority='must' status='draft'>";
const GT_BEFORE_ID =
  '<req title="Greets > waves" id="REQ-GREET" type="FR" priority="must" status="draft">';
const MANY_LINES = `<req
        id = "REQ-GREET"
        type="FR"
        title="Greets"
        status =
          "draft"
        priority="must"
    >`;

/** Well-formed spellings of the opening tag. */
const ANY_SPELLING: SuccessCase[] = [
  {
    name: "single-quoted attribute values",
    input: spec({ reqTag: SINGLE_QUOTED }),
    expected: spec({ reqTag: SINGLE_QUOTED.replace("'draft'", "'approved'") }),
  },
  {
    name: 'a ">" inside an attribute value that stands before the id',
    input: spec({ reqTag: GT_BEFORE_ID }),
    expected: spec({ reqTag: GT_BEFORE_ID.replace('"draft"', '"approved"') }),
  },
].map((c) => ({ ...c, id: "REQ-GREET", status: "approved", previousStatus: "draft" }));

const OTHER_SUCCESSES: SuccessCase[] = [
  {
    name: "a tag written over several lines, with spaces around the equals signs",
    input: spec({ reqTag: MANY_LINES }),
    id: "REQ-GREET",
    status: "approved",
    previousStatus: "draft",
    expected: spec({ reqTag: MANY_LINES.replace('"draft"', '"approved"') }),
  },
  {
    name: "CRLF line ends",
    input: spec().replace(/\n/g, "\r\n"),
    id: "REQ-GREET",
    status: "approved",
    previousStatus: "draft",
    expected: spec({ reqTag: approvedTag }).replace(/\n/g, "\r\n"),
  },
  {
    name: "a byte order mark",
    input: `\uFEFF${spec()}`,
    id: "REQ-GREET",
    status: "approved",
    previousStatus: "draft",
    expected: `\uFEFF${spec({ reqTag: approvedTag })}`,
  },
  {
    name: "a copy in a comment after the declared requirement",
    input: spec().replace("</requirements>", `<!-- ${COPY} --></requirements>`),
    id: "REQ-GREET",
    status: "review",
    previousStatus: "draft",
    expected: spec({ reqTag: REQ_TAG.replace('"draft"', '"review"') }).replace(
      "</requirements>",
      `<!-- ${COPY} --></requirements>`,
    ),
  },
  {
    name: "a goal that has no status attribute yet",
    input: spec(),
    id: "GOAL-A",
    status: "approved",
    expected: spec().replace('<goal id="GOAL-A"', '<goal id="GOAL-A" status="approved"'),
  },
  {
    name: "a trace edge that has no status attribute yet",
    input: spec(),
    id: "E-SAT-1",
    status: "review",
    expected: spec().replace('<edge id="E-SAT-1"', '<edge id="E-SAT-1" status="review"'),
  },
  {
    name: "a single-quoted element that has no status attribute yet",
    input: spec().replace(
      '<goal id="GOAL-A" title="A goal">',
      "<goal id='GOAL-A' title='A goal'>",
    ),
    id: "GOAL-A",
    status: "draft",
    expected: spec().replace(
      '<goal id="GOAL-A" title="A goal">',
      "<goal id='GOAL-A' status='draft' title='A goal'>",
    ),
  },
  {
    name: "an id written with white space around it",
    input: spec({ reqTag: REQ_TAG.replace('id="REQ-GREET"', 'id=" REQ-GREET\n"') }),
    id: "REQ-GREET",
    status: "approved",
    previousStatus: "draft",
    expected: spec({
      reqTag: approvedTag.replace('id="REQ-GREET"', 'id=" REQ-GREET\n"'),
    }),
  },
  {
    name: "a status written with white space around it",
    input: spec({ reqTag: REQ_TAG.replace('"draft"', '" draft "') }),
    id: "REQ-GREET",
    status: "approved",
    previousStatus: "draft",
    expected: spec({ reqTag: approvedTag }),
  },
];

/** A document type declaration that declares entities of the document's own. */
const OWN_ENTITIES = `<!DOCTYPE rqml [
  <!ENTITY rid "REQ-GREET">
  <!ENTITY st "draft">
]>
`;
/** The same, with an entity whose text reads as the requirement's opening tag. */
const OWN_ENTITIES_AND_A_TAG_LIKE_TEXT = OWN_ENTITIES.replace(
  "]>",
  `  <!ENTITY note "<req id='REQ-GREET' status='deprecated'>">\n]>`,
);
const declaring = (declaration: string, xml: string): string =>
  xml.replace("<rqml ", `${declaration}<rqml `);

/**
 * Documents that declare entities of their own. What the parser reads in the
 * requirement's tag is then decided in part by text that stands elsewhere; the
 * change must still be made in the tag, and nowhere else.
 */
const OWN_ENTITY_CASES: SuccessCase[] = [
  {
    name: "a plain tag in a document that declares entities",
    input: declaring(OWN_ENTITIES, spec()),
    expected: declaring(OWN_ENTITIES, spec({ reqTag: approvedTag })),
  },
  {
    name: "an id written through an entity, beside an entity that holds a tag-like text",
    input: declaring(
      OWN_ENTITIES_AND_A_TAG_LIKE_TEXT,
      spec({ reqTag: REQ_TAG.replace('id="REQ-GREET"', 'id="&rid;"') }),
    ),
    expected: declaring(
      OWN_ENTITIES_AND_A_TAG_LIKE_TEXT,
      spec({ reqTag: approvedTag.replace('id="REQ-GREET"', 'id="&rid;"') }),
    ),
  },
  {
    name: "a status written through an entity",
    input: declaring(
      OWN_ENTITIES,
      spec({ reqTag: REQ_TAG.replace('"draft"', '"&st;"') }),
    ),
    expected: declaring(OWN_ENTITIES, spec({ reqTag: approvedTag })),
  },
].map((c) => ({ ...c, id: "REQ-GREET", status: "approved", previousStatus: "draft" }));

const ALL_SUCCESSES = [
  ...NOT_A_DECLARATION,
  ...ANY_SPELLING,
  ...OTHER_SUCCESSES,
  ...OWN_ENTITY_CASES,
];

describe("setStatus lands on the declared element (REQ-CORE-SETSTATUS-DECLARED)", () => {
  it.each(NOT_A_DECLARATION)(
    "changes the declared requirement, not $name (CRIT-SETSTATUS-NOT-A-DECLARATION)",
    ({ input, id, status, expected }) => {
      const r = setStatus(input, { artifactId: id, status });
      // The declared requirement becomes approved, the previous status is the
      // declared one (not the copy's), and every other byte is identical.
      expect(r).toEqual({ ok: true, xml: expected, previousStatus: "draft" });
      expect(expected).toContain(COPY);
    },
  );

  it.each(ANY_SPELLING)(
    "finds the element written with $name (CRIT-SETSTATUS-ANY-SPELLING)",
    ({ input, id, status, expected }) => {
      expect(validate(input).valid).toBe(true);
      const r = setStatus(input, { artifactId: id, status });
      // Only the value of the status attribute changes; its quoting is kept.
      expect(r).toEqual({ ok: true, xml: expected, previousStatus: "draft" });
      expect(validate(expected).valid).toBe(true);
    },
  );

  it.each(ALL_SUCCESSES)(
    "a reported success holds when the result is parsed: $name (CRIT-SETSTATUS-READ-BACK)",
    ({ input, id, status, expected, previousStatus }) => {
      const r = setStatus(input, { artifactId: id, status });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      // The named artifact carries the requested status in the parsed result…
      expect(declaredStatus(r.xml, id)).toBe(status);
      // …the previous status is the one the parsed input declared…
      expect(r.previousStatus).toBe(previousStatus);
      expect(declaredStatus(input, id)).toBe(previousStatus);
      // …and the text differs from the input inside that one attribute only.
      expect(r.xml).toBe(expected);
    },
  );

  it("rejects the edit where the result cannot be confirmed (CRIT-SETSTATUS-READ-BACK)", () => {
    // A valid document in which the scan, by itself, would change the wrong
    // text. It does not know a document type declaration, so it reads the text
    // held by the first entity as an opening tag whose last value runs on to
    // the apostrophe in the statement. The declared requirement stands inside
    // that "value" and is never seen. Changing the status the scan found
    // changes the entity's text and leaves the parsed document as it was: read
    // back, the change is not confirmed, and no text is returned.
    const doc = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE rqml [
  <!ENTITY o "<req id='REQ-GREET' status='draft' x='">
  <!ENTITY g ">">
]>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="STATUSTEST-4" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    ${REQ_TAG}
      <statement>The system SHALL greet the user by name ('>' stands for later).</statement>
    </req>
  </requirements>
</rqml>
`;
    expect(validate(doc).valid).toBe(true);
    expect(declaredStatus(doc, "REQ-GREET")).toBe("draft");
    const r = setStatus(doc, { artifactId: "REQ-GREET", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("could not confirm");
    expect("xml" in r).toBe(false);
  });

  it("changes the tag, not a declaration that decides what the parser reads in it (CRIT-SETSTATUS-READ-BACK)", () => {
    // The requirement's status is written through an entity that is declared
    // twice; the parser takes the later declaration, "draft". The text of the
    // entity "o" looks to the scan like a requirement's opening tag whose
    // status value runs over that later declaration. Replacing that "value"
    // would delete the declaration, the parser would then read "approved" in
    // the requirement, and the requirement's own tag would be untouched. The
    // change must be made in the tag instead: every byte of the declaration
    // stays as it was.
    const declaration = `<!DOCTYPE rqml [
  <!ENTITY st "approved">
  <!ENTITY rid "REQ-GREET">
  <!ENTITY o "<req id='REQ-GREET' status=">
  <!ENTITY st 'draft'>
  <!-- " -->
  <!ENTITY g '>'>
]>
`;
    const written =
      '<req id="&rid;" type="FR" title="Greets" priority="must" status="&st;">';
    const doc = spec({ reqTag: written }).replace("<rqml ", `${declaration}<rqml `);
    expect(declaredStatus(doc, "REQ-GREET")).toBe("draft");

    const r = setStatus(doc, { artifactId: "REQ-GREET", status: "approved" });
    expect(r).toEqual({
      ok: true,
      previousStatus: "draft",
      xml: doc.replace(written, written.replace('"&st;"', '"approved"')),
    });
    if (r.ok) expect(r.xml).toContain(declaration);
  });

  it("refuses where an entity's text reads as the same opening tag as the declared one", () => {
    // The scan cannot tell the two apart, so there is no one tag to change.
    const doc = declaring(OWN_ENTITIES_AND_A_TAG_LIKE_TEXT, spec());
    expect(declaredStatus(doc, "REQ-GREET")).toBe("draft");
    const r = setStatus(doc, { artifactId: "REQ-GREET", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("found 2 <req> opening tags");
  });

  it("confirms a change only where the trees differ in that one status", () => {
    const place = ["rqml", "req", "0", "@_status"];
    const tree = (status: string, title = "One", other = "draft") => ({
      rqml: {
        req: [
          { "@_id": "A", "@_title": title, "@_status": status },
          { "@_id": "B", "@_status": other },
        ],
      },
    });
    const before = tree("draft");
    expect(statusChangeConfirmed(before, tree("approved"), place, "approved")).toBe(true);
    // Nothing changed.
    expect(statusChangeConfirmed(before, tree("draft"), place, "approved")).toBe(false);
    // That status changed, and something else with it.
    expect(
      statusChangeConfirmed(before, tree("approved", "Two"), place, "approved"),
    ).toBe(false);
    // One thing changed, but it is another element's status.
    expect(
      statusChangeConfirmed(before, tree("draft", "One", "approved"), place, "approved"),
    ).toBe(false);
    // That status changed, but not to what was asked for.
    expect(statusChangeConfirmed(before, tree("review"), place, "approved")).toBe(false);
  });

  it.each([
    ["a bare quoted string", `<goal id="GOAL-A" title="A goal" note "id='GOAL-A'">`],
    ["an attribute without a value", '<goal id="GOAL-A" title="A goal" hidden>'],
  ])("refuses a tag that holds %s, which the parser lets through", (_name, goalTag) => {
    const doc = spec().replace('<goal id="GOAL-A" title="A goal">', goalTag);
    expect(parse(doc).ok).toBe(true);
    const r = setStatus(doc, { artifactId: "GOAL-A", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('holds more than name="value" attributes');
  });

  it("refuses an id that a section outside the model declares a second time", () => {
    const doc = spec().replace(
      "</rqml>",
      '<extras><req id="REQ-GREET" status="draft"/></extras></rqml>',
    );
    const r = setStatus(doc, { artifactId: "REQ-GREET", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("holds 2 <req> elements");
  });

  it("compares the parser's trees place by place", () => {
    const tree = { rqml: { req: [{ "@_id": "A", "@_status": "draft" }], goal: "g" } };
    expect(treeDifferences(tree, structuredClone(tree))).toEqual([]);
    expect(
      treeDifferences(tree, {
        rqml: { req: [{ "@_id": "A", "@_status": "approved" }], goal: "g" },
      }),
    ).toEqual([["rqml", "req", "0", "@_status"]]);
    // An attribute that appears, a text that changes: two places.
    expect(
      treeDifferences(tree, {
        rqml: { req: [{ "@_id": "A", "@_status": "draft", "@_x": "1" }], goal: "h" },
      }),
    ).toHaveLength(2);
  });

  it("refuses an element to which the schema gives no status (CRIT-APPROVE-KEEPS-VALID)", () => {
    const r = setStatus(spec(), { artifactId: "CRIT-GREET-1", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("<criterion>");
    expect(r.error).toContain("carries no lifecycle status");
  });

  it("refuses an id that is declared twice", () => {
    const twice = spec().replace(
      "</requirements>",
      `  ${REQ_TAG}<statement>A second one SHALL not be.</statement></req>\n  </requirements>`,
    );
    const r = setStatus(twice, { artifactId: "REQ-GREET", status: "approved" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("declared 2 times");
  });

  it("finds a trace edge under its 2.0.1 element name", () => {
    const old = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.0.1" version="2.0.1" docId="STATUSTEST-3" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <goals>
    <goal id="GOAL-A" title="A goal"><statement>s</statement></goal>
  </goals>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft"><statement>one SHALL work.</statement></req>
  </requirements>
  <trace>
    <traceEdge id="T-1" from="REQ-1" to="GOAL-A" type="satisfies" status="draft"/>
  </trace>
</rqml>
`;
    expect(validate(old).valid).toBe(true);
    const r = setStatus(old, { artifactId: "T-1", status: "approved" });
    expect(r).toEqual({
      ok: true,
      previousStatus: "draft",
      xml: old.replace(
        'type="satisfies" status="draft"',
        'type="satisfies" status="approved"',
      ),
    });
  });

  it("lists exactly the kinds of element the schema gives a status attribute", () => {
    const versions = fileURLToPath(new URL("../../schema/versions", import.meta.url));
    for (const version of readdirSync(versions)) {
      const xsd = readFileSync(`${versions}/${version}/rqml-${version}.xsd`, "utf8");
      const typesWithStatus = new Set<string>();
      for (const type of xsd.matchAll(
        /<xs:complexType name="([^"]+)"[^>]*>([\s\S]*?)<\/xs:complexType>/g,
      )) {
        if (/<xs:attribute name="status"/.test(type[2] ?? "")) {
          typesWithStatus.add(type[1] ?? "");
        }
      }
      const elements = new Set<string>();
      for (const element of xsd.matchAll(
        /<xs:element name="([^"]+)"[^>]*\btype="([^"]+)"/g,
      )) {
        if (typesWithStatus.has(element[2] ?? "")) elements.add(element[1] ?? "");
      }
      // The document element carries a status too, but has no id to name it by.
      elements.delete("rqml");
      // A trace edge is <traceEdge> in 2.0.1 and <edge> from 2.1.0 on: one kind.
      if (elements.delete("traceEdge")) elements.add("edge");
      expect([...elements].sort(), `schema ${version}`).toEqual([...STATUS_KINDS].sort());
    }
  });
});

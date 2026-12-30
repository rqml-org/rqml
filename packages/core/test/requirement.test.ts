import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ElementEditResult } from "../src/edit/element.js";
import {
  type RequirementData,
  addPackage,
  addRequirement,
  reviseRequirement,
} from "../src/edit/requirement.js";
import { type Requirement, allRequirements } from "../src/model/types.js";
import { parse } from "../src/parse/parse.js";
import { validate } from "../src/validate/index.js";

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="EDIT-2" status="draft">
  <meta><title>t</title><system>s</system></meta>
`;

/** A package with one requirement. */
const BASE = `${HEAD}  <requirements>
    <reqPackage id="PKG-A" title="A">
      <req id="REQ-1" type="FR" title="One" status="draft">
        <statement>One SHALL work.</statement>
      </req>
    </reqPackage>
  </requirements>
</rqml>
`;

/** A requirement as data, with a rationale and two acceptance criteria. */
const NINE: RequirementData = {
  id: "REQ-9",
  type: "NFR",
  title: 'Nine & "ten"',
  priority: "should",
  statement: "Nine SHALL be < ten.",
  rationale: "Because it is so,\nand has been.",
  acceptance: [{ id: "CRIT-9", given: "a", when: "b", then: "c" }, { then: "d" }],
};

/** NINE as it is written at the indentation of a requirement in a package. */
const NINE_TEXT = `      <req id="REQ-9" type="NFR" title="Nine &amp; &quot;ten&quot;" status="draft" priority="should">
        <statement>Nine SHALL be &lt; ten.</statement>
        <rationale>Because it is so,
and has been.</rationale>
        <acceptance>
          <criterion id="CRIT-9">
            <given>a</given>
            <when>b</when>
            <then>c</then>
          </criterion>
          <criterion>
            <then>d</then>
          </criterion>
        </acceptance>
      </req>
`;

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

const requirement = (xml: string, id: string): Requirement => {
  const found = allRequirements(document(xml)).find((each) => each.id === id);
  if (found === undefined) throw new Error(`no requirement "${id}"`);
  return found;
};

/** A requirement as data: what the parser reads of it, without its status. */
function asData(xml: string, id: string): RequirementData {
  const { status: _status, ...data } = requirement(xml, id);
  return data;
}

/**
 * A text as it reads: its words, one space between them. White space is that of
 * XML: space, tab, carriage return and line feed.
 */
const reads = (text: string | undefined): string | undefined =>
  text
    ?.split(/[ \t\r\n]/)
    .filter((word) => word !== "")
    .join(" ");

/** What a requirement says, with every text as it reads. */
const said = (data: RequirementData & { status?: unknown }) => ({
  id: data.id,
  type: data.type,
  title: reads(data.title),
  priority: data.priority,
  ownerRef: data.ownerRef,
  appliesTo: data.appliesTo,
  statement: reads(data.statement),
  rationale: reads(data.rationale),
  notes: reads(data.notes),
  acceptance: data.acceptance.map((each) => ({
    id: each.id,
    given: reads(each.given),
    when: reads(each.when),
    then: reads(each.then),
  })),
});

describe("a requirement and a package given as data (REQ-CORE-EDIT-REQUIREMENT)", () => {
  it.each([
    { ends: "a line feed", newline: "\n" },
    { ends: "a carriage return and a line feed", newline: "\r\n" },
  ])(
    "adds a requirement to a package whose lines end in $ends (CRIT-EDIT-REQ-ADD)",
    ({ newline }) => {
      const doc = BASE.replace(/\n/g, newline);
      expect(validate(doc).valid).toBe(true);
      const result = made(addRequirement(doc, { requirement: NINE, package: "PKG-A" }));
      // The added lines are indented by the document's step and end as its
      // lines do; every byte outside them is identical.
      const expected = BASE.replace("      </req>\n", `      </req>\n${NINE_TEXT}`);
      expect(result).toBe(expected.replace(/\n/g, newline));
      const last = document(result).packages[0]?.requirements.at(-1);
      expect(last?.status).toBe("draft");
      expect(last && said(last)).toEqual(said(NINE));
      expect(validate(result).valid).toBe(true);
    },
  );

  it("writes a new requirement as a draft whatever the data say of a status", () => {
    const approved = { ...NINE, status: "approved" };
    const result = made(
      addRequirement(BASE, { requirement: approved, package: "PKG-A" }),
    );
    expect(requirement(result, "REQ-9").status).toBe("draft");
  });

  it("follows the indentation step of the document", () => {
    const tabs = BASE.replace(/^( {2})+/gm, (spaces) => "\t".repeat(spaces.length / 2));
    const result = made(addRequirement(tabs, { requirement: NINE, package: "PKG-A" }));
    const expected = NINE_TEXT.replace(/^( {2})+/gm, (spaces) =>
      "\t".repeat(spaces.length / 2),
    );
    expect(result).toBe(tabs.replace("\t\t\t</req>\n", `\t\t\t</req>\n${expected}`));
  });

  const TWO_PACKAGES = BASE.replace(
    "  </requirements>",
    `    <reqPackage id="PKG-B" title="B">
      <req id="REQ-2" type="FR" title="Two" status="draft">
        <statement>Two SHALL work.</statement>
      </req>
    </reqPackage>
  </requirements>`,
  );
  const LOOSE = `    <req id="REQ-L" type="FR" title="Loose" status="draft">
      <statement>Loose SHALL work.</statement>
    </req>
`;
  const WITH_LOOSE = TWO_PACKAGES.replace(
    "  </requirements>",
    `${LOOSE}  </requirements>`,
  );

  it("adds a requirement to no package, after the last package (CRIT-EDIT-REQ-ADD-NO-PACKAGE)", () => {
    expect(validate(TWO_PACKAGES).valid).toBe(true);
    const result = made(addRequirement(TWO_PACKAGES, { requirement: NINE }));
    // One step further out than in a package: it stands beside the packages.
    const text = NINE_TEXT.replace(/^ {2}/gm, "");
    expect(result).toBe(
      TWO_PACKAGES.replace("  </requirements>", `${text}  </requirements>`),
    );
    const parsed = document(result);
    expect(parsed.looseRequirements.map((each) => each.id)).toEqual(["REQ-9"]);
    expect(parsed.packages.map((each) => each.requirements.length)).toEqual([1, 1]);
    expect(validate(result).valid).toBe(true);
  });

  it("adds a requirement to no package after the last one that stands in none", () => {
    const result = made(addRequirement(WITH_LOOSE, { requirement: NINE }));
    expect(document(result).looseRequirements.map((each) => each.id)).toEqual([
      "REQ-L",
      "REQ-9",
    ]);
    expect(validate(result).valid).toBe(true);
  });

  it("adds a package after the last package (CRIT-EDIT-PACKAGE-ADD)", () => {
    expect(validate(WITH_LOOSE).valid).toBe(true);
    const result = made(addPackage(WITH_LOOSE, { id: "PKG-C", title: "C & more" }));
    expect(result).toBe(
      WITH_LOOSE.replace(
        LOOSE,
        `    <reqPackage id="PKG-C" title="C &amp; more"/>\n${LOOSE}`,
      ),
    );
    const parsed = document(result);
    expect(parsed.packages.map((each) => each.id)).toEqual(["PKG-A", "PKG-B", "PKG-C"]);
    expect(parsed.packages[2]?.title).toBe("C & more");
    expect(parsed.looseRequirements.map((each) => each.id)).toEqual(["REQ-L"]);
    expect(validate(result).valid).toBe(true);
    // A requirement can then be added to it; the single tag is opened.
    const filled = made(addRequirement(result, { requirement: NINE, package: "PKG-C" }));
    expect(filled).toContain(
      `    <reqPackage id="PKG-C" title="C &amp; more">\n${NINE_TEXT}    </reqPackage>\n`,
    );
    expect(validate(filled).valid).toBe(true);
  });

  it("adds the first package before the requirements that stand in none", () => {
    const none = `${HEAD}  <requirements>\n${LOOSE}  </requirements>\n</rqml>\n`;
    expect(validate(none).valid).toBe(true);
    const result = made(addPackage(none, { id: "PKG-A", title: "A" }));
    expect(result).toBe(
      none.replace(LOOSE, `    <reqPackage id="PKG-A" title="A"/>\n${LOOSE}`),
    );
    expect(validate(result).valid).toBe(true);

    const empty = `${HEAD}  <requirements/>\n</rqml>\n`;
    expect(made(addPackage(empty, { id: "PKG-A", title: "A" }))).toBe(
      `${HEAD}  <requirements>\n    <reqPackage id="PKG-A" title="A"/>\n  </requirements>\n</rqml>\n`,
    );
  });

  it("refuses an add that names no package of the document, or an identifier in use", () => {
    expect(
      refused(addRequirement(BASE, { requirement: NINE, package: "PKG-NONE" })),
    ).toContain('"PKG-NONE"');
    // A requirement is not a package.
    expect(
      refused(addRequirement(BASE, { requirement: NINE, package: "REQ-1" })),
    ).toContain('"REQ-1" is not a requirement package');
    expect(
      refused(
        addRequirement(BASE, { requirement: { ...NINE, id: "REQ-1" }, package: "PKG-A" }),
      ),
    ).toContain('"REQ-1"');
    expect(refused(addPackage(BASE, { id: "PKG-A", title: "Again" }))).toContain(
      '"PKG-A"',
    );
    refused(addPackage(BASE, { id: " ", title: "No id" }));
    refused(addRequirement(BASE, { requirement: { ...NINE, id: "" }, package: "PKG-A" }));
    const noSection = `${HEAD}</rqml>\n`;
    expect(refused(addRequirement(noSection, { requirement: NINE }))).toContain(
      "requirements",
    );
    expect(refused(addPackage(noSection, { id: "PKG-A", title: "A" }))).toContain(
      "requirements",
    );
  });

  it("refuses an add whose result does not read as the data", () => {
    // An identifier is written without the white space around it, so the
    // element would stand under another identifier than the data state.
    expect(
      refused(
        addRequirement(BASE, {
          requirement: { ...NINE, id: " REQ-9 " },
          package: "PKG-A",
        }),
      ),
    ).toContain("does not read as the data given");
    expect(refused(addPackage(BASE, { id: " PKG-B ", title: "B" }))).toContain(
      "does not read as the data given",
    );
  });

  it("refuses data that cannot be written, with a reason and without an exception", () => {
    const broken = [
      { ...NINE, statement: undefined },
      { ...NINE, title: 7 },
      { ...NINE, rationale: ["a"] },
      { ...NINE, acceptance: undefined },
      { ...NINE, acceptance: [{ id: "CRIT-9" }] },
      { ...NINE, acceptance: [{ then: "x", given: 1 }] },
      { ...NINE, acceptance: [null] },
      null,
    ] as unknown as RequirementData[];
    for (const data of broken) {
      refused(addRequirement(BASE, { requirement: data, package: "PKG-A" }));
      refused(reviseRequirement(BASE, { requirement: data && { ...data, id: "REQ-1" } }));
    }
    refused(
      addPackage(BASE, { id: "PKG-B" } as unknown as { id: string; title: string }),
    );
  });

  // -------------------------------------------------------------------------
  // Revise
  // -------------------------------------------------------------------------

  const SECOND = `          <criterion id="CRIT-B">
            <then>the second holds</then>
          </criterion>
`;
  /** A statement with markup, a rationale with a comment, two criteria. */
  const RICH = `${HEAD}  <requirements>
    <reqPackage id="PKG-A" title="A">
      <req id="REQ-1" type="FR"
           title="One" status="approved" priority="must">
        <!-- why this is here -->
        <statement>One SHALL <em>always</em> work,
          day and night.</statement>
        <rationale>Because. <!-- see the minutes --></rationale>
        <acceptance>
          <criterion id="CRIT-A">
            <given>a   day</given> <!-- any day -->
            <when>it is used</when>
            <then>it works</then>
          </criterion>
${SECOND}        </acceptance>
      </req>
    </reqPackage>
  </requirements>
</rqml>
`;

  it("rewrites only the parts that read differently (CRIT-EDIT-REVISE-PARTS)", () => {
    expect(validate(RICH).valid).toBe(true);
    const data = asData(RICH, "REQ-1");
    const second = data.acceptance[1];
    if (second === undefined) throw new Error("no second criterion");
    const wanted: RequirementData = {
      ...data,
      title: "One, revised",
      acceptance: [
        ...data.acceptance.slice(0, 1),
        { ...second, then: "the second holds at night" },
      ],
    };
    const result = made(reviseRequirement(RICH, { requirement: wanted }));
    // The value of the title and the text of that criterion: nothing else.
    expect(result).toBe(
      RICH.replace(`title="One"`, `title="One, revised"`).replace(
        "<then>the second holds</then>",
        "<then>the second holds at night</then>",
      ),
    );
    expect(said(requirement(result, "REQ-1"))).toEqual(said(wanted));
    expect(validate(result).valid).toBe(true);
  });

  it("returns the document unchanged where the data read the same (CRIT-EDIT-REVISE-UNCHANGED)", () => {
    const data = asData(RICH, "REQ-1");
    expect(reviseRequirement(RICH, { requirement: data })).toEqual({
      ok: true,
      xml: RICH,
    });
    // White space is not content: the same words, set out otherwise.
    const spaced = {
      ...data,
      title: "  One ",
      statement: data.statement.replace(/ /g, "\n   "),
      rationale: `${data.rationale}\n`,
    };
    expect(reviseRequirement(RICH, { requirement: spaced })).toEqual({
      ok: true,
      xml: RICH,
    });
    // A status in the data is not looked at.
    const withStatus = { ...data, status: "draft" };
    expect(reviseRequirement(RICH, { requirement: withStatus })).toEqual({
      ok: true,
      xml: RICH,
    });
  });

  it("removes the parts that the data do not have (CRIT-EDIT-REVISE-REMOVES)", () => {
    const { rationale: _rationale, priority: _priority, ...rest } = asData(RICH, "REQ-1");
    const wanted: RequirementData = { ...rest, acceptance: [] };
    const result = made(reviseRequirement(RICH, { requirement: wanted }));
    expect(result).toBe(
      RICH.replace(` priority="must"`, "")
        .replace("        <rationale>Because. <!-- see the minutes --></rationale>\n", "")
        .replace(/ {8}<acceptance>[\s\S]*<\/acceptance>\n/, ""),
    );
    const parsed = requirement(result, "REQ-1");
    expect(said(parsed)).toEqual(said(wanted));
    expect(parsed.rationale).toBeUndefined();
    expect(parsed.priority).toBeUndefined();
    expect(parsed.acceptance).toEqual([]);
    expect(validate(result).valid).toBe(true);
  });

  it("keeps the status of the requirement (CRIT-EDIT-REVISE-KEEPS-STATUS)", () => {
    const data = asData(RICH, "REQ-1");
    const wanted = { ...data, statement: "One SHALL work on weekdays." };
    const result = made(reviseRequirement(RICH, { requirement: wanted }));
    expect(result).toBe(
      RICH.replace(
        /<statement>[\s\S]*<\/statement>/,
        "<statement>One SHALL work on weekdays.</statement>",
      ),
    );
    expect(result).toContain(`title="One" status="approved" priority="must">`);
    const parsed = requirement(result, "REQ-1");
    expect(parsed.statement).toBe("One SHALL work on weekdays.");
    expect(parsed.status).toBe("approved");
    // Nor does a status in the data change it.
    const withStatus = { ...wanted, status: "draft" };
    expect(made(reviseRequirement(RICH, { requirement: withStatus }))).toBe(result);
  });

  /** RICH with its criteria set out as the library sets them out. */
  const PLAIN = RICH.replace(
    "<given>a   day</given> <!-- any day -->",
    "<given>a day</given>",
  );
  const STATEMENT = /<statement>[\s\S]*<\/statement>/;

  it("writes the statement anew on request (CRIT-EDIT-REVISE-ANEW)", () => {
    expect(validate(PLAIN).valid).toBe(true);
    const data = asData(PLAIN, "REQ-1");
    // The parser leaves the marked-up word out of what it reads.
    expect(data.statement).not.toContain("always");
    expect(PLAIN).toContain("<em>always</em>");
    const result = made(reviseRequirement(PLAIN, { requirement: data, anew: true }));
    // The statement holds the text of the data and no markup; every byte
    // outside the statement element is identical.
    const written = `<statement>${data.statement}</statement>`;
    expect(written).not.toContain("<em>");
    expect(result).toBe(PLAIN.replace(STATEMENT, written));
    expect(said(requirement(result, "REQ-1"))).toEqual(said(data));
    // Written anew a second time, nothing is left to write.
    expect(reviseRequirement(result, { requirement: data, anew: true })).toEqual({
      ok: true,
      xml: result,
    });
    // Without the request, a statement that reads the same keeps its markup.
    expect(reviseRequirement(PLAIN, { requirement: data })).toEqual({
      ok: true,
      xml: PLAIN,
    });
  });

  it("writes a criterion anew as well, where it holds more than the data", () => {
    const data = asData(RICH, "REQ-1");
    const result = made(reviseRequirement(RICH, { requirement: data, anew: true }));
    // The comment in the first criterion and the run of spaces in its text go.
    expect(result).toBe(
      RICH.replace(STATEMENT, `<statement>${data.statement}</statement>`).replace(
        "<given>a   day</given> <!-- any day -->",
        `<given>${data.acceptance[0]?.given}</given>`,
      ),
    );
    // The comments outside the statement and the criteria stay.
    expect(result).toContain("<!-- why this is here -->");
    expect(result).toContain("<!-- see the minutes -->");
    expect(said(requirement(result, "REQ-1"))).toEqual(said(data));
  });

  it("adds the parts that the requirement does not have", () => {
    const data = asData(BASE, "REQ-1");
    const wanted: RequirementData = {
      ...data,
      priority: "should",
      ownerRef: "STK-1",
      rationale: "Why.",
      notes: "A note.",
      acceptance: [{ id: "CRIT-1", then: "it works" }],
    };
    const result = made(reviseRequirement(BASE, { requirement: wanted }));
    expect(result).toBe(
      BASE.replace(
        `title="One" status="draft">`,
        `title="One" status="draft" priority="should" ownerRef="STK-1">`,
      ).replace(
        "        <statement>One SHALL work.</statement>\n",
        `        <statement>One SHALL work.</statement>
        <rationale>Why.</rationale>
        <notes>A note.</notes>
        <acceptance>
          <criterion id="CRIT-1">
            <then>it works</then>
          </criterion>
        </acceptance>
`,
      ),
    );
    expect(said(requirement(result, "REQ-1"))).toEqual(said(wanted));
    expect(validate(result).valid).toBe(true);
    // And back again: the document is as it was.
    expect(made(reviseRequirement(result, { requirement: data }))).toBe(BASE);
  });

  it("puts a new part where the schema has it, between the parts that stay", () => {
    const data = asData(RICH, "REQ-1");
    const result = made(
      reviseRequirement(RICH, { requirement: { ...data, notes: "A note." } }),
    );
    expect(result).toBe(
      RICH.replace(
        "<!-- see the minutes --></rationale>\n",
        "<!-- see the minutes --></rationale>\n        <notes>A note.</notes>\n",
      ),
    );
    expect(validate(result).valid).toBe(true);
    // A rationale that goes while notes come: the notes follow the statement.
    const { rationale: _rationale, ...without } = data;
    const swapped = made(
      reviseRequirement(RICH, { requirement: { ...without, notes: "A note." } }),
    );
    expect(swapped).toBe(
      RICH.replace(
        "        <rationale>Because. <!-- see the minutes --></rationale>\n",
        "        <notes>A note.</notes>\n",
      ),
    );
    expect(validate(swapped).valid).toBe(true);
  });

  it("keeps the criteria that read the same where others come, go or change place", () => {
    const data = asData(RICH, "REQ-1");
    const [first, second] = data.acceptance;
    if (first === undefined || second === undefined)
      throw new Error("two criteria expected");
    const fresh = { id: "CRIT-N", given: "a < b", then: "new & good" };
    const freshText = `          <criterion id="CRIT-N">
            <given>a &lt; b</given>
            <then>new &amp; good</then>
          </criterion>
`;
    const firstText = RICH.slice(
      RICH.indexOf(`          <criterion id="CRIT-A">`),
      RICH.indexOf(SECOND),
    );
    const revise = (acceptance: RequirementData["acceptance"]) =>
      made(reviseRequirement(RICH, { requirement: { ...data, acceptance } }));

    // One between the two, one after, one before: the two stay byte for byte.
    expect(revise([first, fresh, second])).toBe(
      RICH.replace(SECOND, `${freshText}${SECOND}`),
    );
    expect(revise([first, second, fresh])).toBe(
      RICH.replace(SECOND, `${SECOND}${freshText}`),
    );
    expect(revise([fresh, first, second])).toBe(
      RICH.replace(firstText, `${freshText}${firstText}`),
    );
    // The first goes, with its lines and its comment; the second stays.
    expect(revise([second])).toBe(RICH.replace(firstText, ""));
    // The second goes; the first stays with its comment.
    expect(revise([first])).toBe(RICH.replace(SECOND, ""));
    // The two change place: one of them is kept, the other is written anew.
    const turned = revise([second, first]);
    expect(said(requirement(turned, "REQ-1")).acceptance).toEqual(
      said({ ...data, acceptance: [second, first] }).acceptance,
    );
    expect(turned).toContain(SECOND);
    for (const result of [revise([first, fresh, second]), revise([second]), turned]) {
      expect(validate(result).valid).toBe(true);
    }
  });

  it("writes an attribute's value in the quotes the tag uses", () => {
    const single = BASE.replace(
      `<req id="REQ-1" type="FR" title="One" status="draft">`,
      `<req id='REQ-1' type='FR' title='One' status='draft'>`,
    );
    const data = asData(single, "REQ-1");
    const wanted = { ...data, title: `It's "one" & <more>`, priority: "must" as const };
    const result = made(reviseRequirement(single, { requirement: wanted }));
    expect(result).toContain(
      `<req id='REQ-1' type='FR' title='It&apos;s "one" &amp; &lt;more&gt;' status='draft' priority='must'>`,
    );
    expect(requirement(result, "REQ-1").title).toBe(`It's "one" & <more>`);
    expect(requirement(result, "REQ-1").priority).toBe("must");
  });

  it("leaves a part that holds markup and no text of its own (CRIT-EDIT-REVISE-UNCHANGED)", () => {
    const rationale = "<rationale><p>First reason.</p><p>Second reason.</p></rationale>";
    const doc = BASE.replace(
      "<statement>One SHALL work.</statement>",
      `<statement>One SHALL work.</statement>
        ${rationale}
        <notes><p>A note.</p></notes>`,
    );
    // The parser reads nothing of such a part, so the data it gives have none.
    const data = asData(doc, "REQ-1");
    expect(data.rationale).toBeUndefined();
    expect(data.notes).toBeUndefined();
    expect(reviseRequirement(doc, { requirement: data })).toEqual({ ok: true, xml: doc });
    expect(reviseRequirement(doc, { requirement: data, anew: true })).toEqual({
      ok: true,
      xml: doc,
    });
    expect(
      made(reviseRequirement(doc, { requirement: { ...data, title: "Other" } })),
    ).toBe(doc.replace(`title="One"`, `title="Other"`));
    // A new part goes where the schema has it: after the parts that stay.
    expect(
      made(
        reviseRequirement(doc, {
          requirement: { ...data, acceptance: [{ then: "It works." }] },
        }),
      ),
    ).toContain("<notes><p>A note.</p></notes>\n        <acceptance>");
    // Data that give the part a text put that text in its place.
    expect(
      made(reviseRequirement(doc, { requirement: { ...data, rationale: "Because." } })),
    ).toBe(doc.replace(rationale, "<rationale>Because.</rationale>"));
    // A part of which the parser reads a text goes where the data have none.
    const plain = doc.replace(rationale, "<rationale>Because.</rationale>");
    expect(made(reviseRequirement(plain, { requirement: data }))).toBe(
      doc.replace(`        ${rationale}\n`, ""),
    );
  });

  it("does not write a text that holds a character reference, and leaves one that stays", () => {
    const doc = BASE.replace("One SHALL work.", "One SHALL &#8212; work &#x2014; well.");
    const data = asData(doc, "REQ-1");
    // The parser gives a character reference as it is written.
    expect(data.statement).toBe("One SHALL &#8212; work &#x2014; well.");
    // A part that stays is not written: the title changes, the statement keeps
    // its bytes.
    expect(
      made(reviseRequirement(doc, { requirement: { ...data, title: "Other" } })),
    ).toBe(doc.replace(`title="One"`, `title="Other"`));
    expect(reviseRequirement(doc, { requirement: data })).toEqual({ ok: true, xml: doc });
    // Written, the reference would be these eight characters to another reader.
    for (const requirement of [
      { ...data, statement: "One SHALL &#8212; run." },
      { ...data, title: "A &#x2014; B" },
      { ...data, rationale: "&#65;" },
      { ...data, acceptance: [{ then: "&#65;" }] },
      { ...data, acceptance: [{ id: "CRIT&#45;1", then: "x" }] },
    ]) {
      expect(refused(reviseRequirement(doc, { requirement }))).toContain(
        "give the character itself",
      );
    }
    expect(refused(reviseRequirement(doc, { requirement: data, anew: true }))).toContain(
      '"&#8212;"',
    );
    expect(
      refused(
        addRequirement(BASE, {
          requirement: { ...NINE, statement: "Nine &#60; ten." },
          package: "PKG-A",
        }),
      ),
    ).toContain("give the character itself");
    expect(
      refused(
        addRequirement(BASE, {
          requirement: { ...NINE, id: "REQ&#45;9" },
          package: "PKG-A",
        }),
      ),
    ).toContain("give the character itself");
    expect(refused(addPackage(BASE, { id: "PKG-B", title: "B &#38; C" }))).toContain(
      "give the character itself",
    );
    // The character itself is written, and so is an ampersand that begins no
    // character reference.
    const statement = "One SHALL \u2014 run, & #1; &# 2; &#x; &amp;";
    const written = made(reviseRequirement(doc, { requirement: { ...data, statement } }));
    expect(asData(written, "REQ-1").statement).toBe(statement);
    expect(written).toContain("\u2014 run, &amp; #1; &amp;# 2; &amp;#x; &amp;amp;<");
  });

  it("refuses data with a character that XML does not allow", () => {
    // The reason is the one for data: such a text is not written to begin with.
    for (const bad of ["\u0000", "\u000B", "\uFFFF", "\uDC00"]) {
      for (const requirement of [
        { ...NINE, statement: `a${bad}b` },
        { ...NINE, title: `a${bad}b` },
        { ...NINE, acceptance: [{ then: `a${bad}b` }] },
      ]) {
        expect(
          refused(addRequirement(BASE, { requirement, package: "PKG-A" })),
        ).toContain("the data hold a character that XML does not allow");
        expect(
          refused(
            reviseRequirement(BASE, { requirement: { ...requirement, id: "REQ-1" } }),
          ),
        ).toContain("the data hold a character that XML does not allow");
      }
      expect(refused(addPackage(BASE, { id: "PKG-B", title: `a${bad}b` }))).toContain(
        "the data hold a character that XML does not allow",
      );
    }
    // A character beyond the basic plane is allowed.
    made(
      addRequirement(BASE, {
        requirement: { ...NINE, statement: "Nine \u{1F600} ten." },
        package: "PKG-A",
      }),
    );
  });

  it("takes only the white space of XML for white space", () => {
    const data = asData(BASE, "REQ-1");
    // A no-break space is a character: put for a space it is a change, and the
    // change is made.
    const result = made(
      reviseRequirement(BASE, {
        requirement: { ...data, statement: "One\u00A0SHALL work." },
      }),
    );
    expect(result).toBe(BASE.replace("One SHALL work.", "One\u00A0SHALL work."));
    expect(
      reviseRequirement(result, {
        requirement: { ...data, statement: "One\u00A0SHALL \t work." },
      }),
    ).toEqual({ ok: true, xml: result });
    // Spaces, tabs and line breaks read as one space.
    expect(
      reviseRequirement(BASE, {
        requirement: { ...data, statement: " One\tSHALL\r\n  work. " },
      }),
    ).toEqual({ ok: true, xml: BASE });
  });

  it("takes only the value true for writing anew", () => {
    const data = asData(RICH, "REQ-1");
    for (const flag of ["false", "true", 1, {}]) {
      expect(
        reviseRequirement(RICH, { requirement: data, anew: flag as unknown as boolean }),
      ).toEqual({ ok: true, xml: RICH });
    }
    expect(made(reviseRequirement(RICH, { requirement: data, anew: true }))).not.toBe(
      RICH,
    );
  });

  it("refuses a request that is not of the kind it needs, without an exception", () => {
    const not = <T>(value: unknown): T => value as T;
    for (const request of [undefined, null, "REQ-1", 7]) {
      refused(addRequirement(BASE, not(request)));
      refused(reviseRequirement(BASE, not(request)));
      refused(addPackage(BASE, not(request)));
    }
    for (const doc of [undefined, null, 7]) {
      expect(refused(addRequirement(not(doc), { requirement: NINE }))).toBe(
        "no document text is given",
      );
      refused(reviseRequirement(not(doc), { requirement: { ...NINE, id: "REQ-1" } }));
      refused(addPackage(not(doc), { id: "PKG-B", title: "B" }));
    }
    expect(
      refused(addRequirement(BASE, { requirement: NINE, package: not(7) })),
    ).toContain("not named by a text");
  });

  it("gives the closing tag a line of its own where a part is put into a requirement written on one line", () => {
    const doc = BASE.replace(
      /<req id="REQ-1"[\s\S]*<\/req>/,
      `<req id="REQ-1" type="FR" title="One" status="draft"><statement>One SHALL work.</statement></req>`,
    );
    const data = asData(doc, "REQ-1");
    expect(
      made(
        reviseRequirement(doc, {
          requirement: {
            ...data,
            rationale: "Because.",
            acceptance: [{ then: "It works." }],
          },
        }),
      ),
    ).toBe(
      doc.replace(
        "</statement></req>",
        `</statement>
        <rationale>Because.</rationale>
        <acceptance>
          <criterion>
            <then>It works.</then>
          </criterion>
        </acceptance>
      </req>`,
      ),
    );
  });

  it("puts a new part after the comment that follows a part on its line", () => {
    const doc = BASE.replace(
      "</statement>",
      `</statement> <!-- the heart -->
        <acceptance>
          <criterion id="CRIT-A">
            <then>a</then>
          </criterion> <!-- the first -->
        </acceptance>`,
    );
    const data = asData(doc, "REQ-1");
    expect(
      made(reviseRequirement(doc, { requirement: { ...data, rationale: "Because." } })),
    ).toBe(
      doc.replace(
        "<!-- the heart -->",
        "<!-- the heart -->\n        <rationale>Because.</rationale>",
      ),
    );
    expect(
      made(
        reviseRequirement(doc, {
          requirement: {
            ...data,
            acceptance: [...data.acceptance, { id: "CRIT-B", then: "b" }],
          },
        }),
      ),
    ).toBe(
      doc.replace(
        "<!-- the first -->",
        `<!-- the first -->
          <criterion id="CRIT-B">
            <then>b</then>
          </criterion>`,
      ),
    );
  });

  it.each(["<acceptance></acceptance>", "<acceptance> </acceptance>", "<acceptance/>"])(
    "opens an acceptance block that is written as %s",
    (block) => {
      const doc = BASE.replace("</statement>", `</statement>\n        ${block}`);
      expect(
        made(
          reviseRequirement(doc, {
            requirement: {
              ...asData(doc, "REQ-1"),
              acceptance: [{ id: "CRIT-1", then: "It works." }],
            },
          }),
        ),
      ).toBe(
        doc.replace(
          block,
          `<acceptance>
          <criterion id="CRIT-1">
            <then>It works.</then>
          </criterion>
        </acceptance>`,
        ),
      );
    },
  );

  it("refuses a revise of what is not a requirement of the document", () => {
    const data = asData(BASE, "REQ-1");
    expect(
      refused(reviseRequirement(BASE, { requirement: { ...data, id: "REQ-NONE" } })),
    ).toContain('"REQ-NONE"');
    expect(
      refused(reviseRequirement(BASE, { requirement: { ...data, id: "PKG-A" } })),
    ).toContain('"PKG-A"');
  });

  it("refuses a revise that would leave a new integrity finding", () => {
    const data = asData(RICH, "REQ-1");
    // A criterion under an identifier that the document declares already.
    const reason = refused(
      reviseRequirement(RICH, {
        requirement: {
          ...data,
          acceptance: [...data.acceptance, { id: "PKG-A", then: "x" }],
        },
      }),
    );
    expect(reason).toContain('"PKG-A"');
    // A criterion that a trace edge names cannot go while the edge stays.
    const linked = RICH.replace(
      "  </requirements>\n",
      `  </requirements>
  <trace>
    <edge id="E-1" type="dependsOn" from="REQ-1" to="CRIT-B"/>
  </trace>
`,
    );
    expect(validate(linked).valid).toBe(true);
    const named = refused(
      reviseRequirement(linked, {
        requirement: { ...data, acceptance: data.acceptance.slice(0, 1) },
      }),
    );
    expect(named).toContain('"E-1"');
    expect(named).toContain('"CRIT-B"');
    // The other criterion is not named, and goes.
    made(
      reviseRequirement(linked, {
        requirement: { ...data, acceptance: data.acceptance.slice(1) },
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Every requirement of the spec files of this repository
// ---------------------------------------------------------------------------

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const CORPUS = [
  {
    name: "examples/carrental.rqml",
    every: 2,
    path: "../../schema/examples/carrental.rqml",
  },
  {
    name: "examples/telemedicine.rqml",
    every: 1,
    path: "../../schema/examples/telemedicine.rqml",
  },
  { name: "fixtures/rqml-core.rqml", every: 1, path: "./fixtures/rqml-core.rqml" },
  { name: "requirements.rqml", every: 12, path: "../../../requirements.rqml" },
].map((each) => ({ ...each, xml: readFileSync(here(each.path), "utf8") }));

/** A time limit of their own: a slower machine takes longer over the same files. */
const UNHURRIED = 60_000;

describe.each(CORPUS)("every requirement of $name", ({ xml, every }) => {
  const all = allRequirements(document(xml)).filter((_, index) => index % every === 0);

  it(
    "revised with what it reads as, is unchanged; with another title, differs in the title alone",
    { timeout: UNHURRIED },
    () => {
      expect(all.length).toBeGreaterThan(0);
      for (const { status: _status, ...data } of all) {
        expect(reviseRequirement(xml, { requirement: data })).toEqual({ ok: true, xml });

        const result = made(
          reviseRequirement(xml, {
            requirement: { ...data, title: "Another title & more" },
          }),
        );
        const after = allRequirements(document(result));
        const before = allRequirements(document(xml));
        expect(
          after.map((each) => (each.id === data.id ? { ...each, title: "" } : each)),
        ).toEqual(
          before.map((each) => (each.id === data.id ? { ...each, title: "" } : each)),
        );
        expect(after.find((each) => each.id === data.id)?.title).toBe(
          "Another title & more",
        );
        // The bytes that differ lie inside the opening tag of that requirement.
        let from = 0;
        while (xml[from] === result[from]) from += 1;
        let back = 0;
        while (xml[xml.length - 1 - back] === result[result.length - 1 - back]) back += 1;
        const changed = xml.slice(from, xml.length - back);
        expect(changed).not.toMatch(/[<>]/);
      }
    },
  );

  it("written anew, reads as it did", { timeout: UNHURRIED }, () => {
    for (const { status, ...data } of all) {
      const result = made(reviseRequirement(xml, { requirement: data, anew: true }));
      const revised = allRequirements(document(result)).find(
        (each) => each.id === data.id,
      );
      expect(revised && said(revised)).toEqual(said(data));
      expect(revised?.status).toBe(status);
      // Written anew a second time, nothing is left to write.
      expect(reviseRequirement(result, { requirement: data, anew: true })).toEqual({
        ok: true,
        xml: result,
      });
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  type LinkRequest,
  appendTraceEdge,
  removeTraceEdge,
  updateTraceEdge,
} from "../src/edit/link.js";
import { parse } from "../src/parse/parse.js";
import { validate } from "../src/validate/index.js";

/**
 * A link edit lands in the trace section the parser reads, and is read back
 * (REQ-CORE-LINK-CONFIRMED, ADR-0027). Each case here was tried on the build
 * before this one: a link was reported that did not exist, a repoint was
 * reported that did not happen, or a valid spelling was refused.
 */

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft">
      <statement>The system SHALL one.</statement>
    </req>
    <req id="REQ-2" type="FR" title="Two" status="draft">
      <statement>The system SHALL two.</statement>
    </req>
  </requirements>
`;
const E0 = `    <edge id="E-0" type="dependsOn" from="REQ-1" to="REQ-2"/>\n`;
const OLD = `<edge id="E-IMPL-1" type="implements" from="src/old.ts" fromKind="code" to="REQ-1"/>`;
const TAIL = "</rqml>\n";

/** A spec: what stands in the trace section, and what stands after it. */
const spec = (inTrace: string, after = "") =>
  `${HEAD}  <trace>\n${inTrace}  </trace>\n${after}${TAIL}`;

const LINK: LinkRequest = { from: "src/a.ts", to: "REQ-2", type: "implements" };
const REPOINT = {
  artifactId: "REQ-1",
  uri: "src/new.ts",
  type: "implements",
} as const;

/** The typed model of a text that must parse. */
function model(xml: string) {
  const parsed = parse(xml);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.document;
}

/** What the parser reads of the edges: id, then the two ends. */
function edges(xml: string): string[] {
  const end = (locator: { kind: string; id?: string; uri?: string }) =>
    locator.kind === "external" ? locator.uri : locator.id;
  return model(xml).trace.map((edge) => `${edge.id} ${end(edge.from)} ${end(edge.to)}`);
}

function traceSections(xml: string): number {
  return (xml.match(/<trace[\s/>]/g) ?? []).length;
}

function made<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error((result as unknown as { error: string }).error);
  return result as Extract<T, { ok: true }>;
}

function refused(result: { ok: boolean }): string {
  expect(result.ok).toBe(false);
  expect("xml" in result).toBe(false);
  return (result as unknown as { error: string }).error;
}

/**
 * CRIT-LINK-READ-BACK, held for every edit that these tests see succeed: the
 * parsed result differs from the parsed input in the one edge, and in nothing
 * else. `edgeId` is the edge that was added, repointed or removed.
 */
function onlyThatEdge(before: string, after: string, edgeId: string): void {
  const was = model(before);
  const is = model(after);
  expect({ ...is, trace: [] }).toEqual({ ...was, trace: [] });
  expect(is.trace.filter((edge) => edge.id !== edgeId)).toEqual(
    was.trace.filter((edge) => edge.id !== edgeId),
  );
}

describe("a link edit takes no text for markup (REQ-CORE-LINK-CONFIRMED)", () => {
  const AFTER_TRACE = [
    ["an XML comment", "  <!-- the old\n  </trace>\n  stood here -->\n"],
    [
      "a CDATA section",
      '  <governance>\n    <issue id="ISS-1" status="draft">\n      <statement><![CDATA[see\n  </trace>\n  there]]></statement>\n    </issue>\n  </governance>\n',
    ],
    ["a processing instruction", "  <?note the old\n  </trace>\n  stood here ?>\n"],
  ] as const;

  it.each(AFTER_TRACE)(
    "appends into the trace section, not into %s that holds a closing trace tag (CRIT-LINK-NOT-MARKUP)",
    (_name, host) => {
      const xml = spec(E0, host);
      expect(validate(xml).valid).toBe(true);
      const result = made(appendTraceEdge(xml, LINK));
      expect(edges(result.xml)).toEqual(["E-0 REQ-1 REQ-2", "E-IMPL-2 src/a.ts REQ-2"]);
      // The host is byte-identical, and the edge stands before it.
      expect(result.xml.endsWith(`${host}${TAIL}`)).toBe(true);
      expect(result.xml.indexOf("E-IMPL-2")).toBeLessThan(result.xml.indexOf(host));
      expect(validate(result.xml).valid).toBe(true);
      onlyThatEdge(xml, result.xml, "E-IMPL-2");
    },
  );

  // The copy is the edge byte for byte, so nothing but its place tells them apart.
  const COPY = OLD;
  const COPIES = [
    ["an XML comment", `    <!-- was ${COPY} -->\n`],
    [
      "a CDATA section",
      `    <edge id="E-9" type="dependsOn" from="REQ-2" to="REQ-1">\n      <notes><![CDATA[was ${COPY}]]></notes>\n    </edge>\n`,
    ],
    ["a processing instruction", `    <?was ${COPY} ?>\n`],
  ] as const;

  it.each(COPIES)(
    "repoints the edge, not its copy in %s (CRIT-RELINK-NOT-A-COPY)",
    (_name, copy) => {
      const xml = spec(`${copy}    ${OLD}\n`);
      expect(validate(xml).valid).toBe(true);
      const result = made(updateTraceEdge(xml, REPOINT));
      expect(edges(result.xml)).toContain("E-IMPL-1 src/new.ts REQ-1");
      expect(result.xml).toContain(copy);
      // The text differs in the address of the edge, which stands after its
      // copy, and in nothing else.
      const address = 'from="src/old.ts"';
      const at = xml.lastIndexOf(address);
      expect(xml.indexOf(address)).toBeLessThan(at);
      expect(result.xml).toBe(
        `${xml.slice(0, at)}from="src/new.ts"${xml.slice(at + address.length)}`,
      );
      expect(result.previousUri).toBe("src/old.ts");
      onlyThatEdge(xml, result.xml, "E-IMPL-1");
    },
  );

  it.each(COPIES)("removes the edge, not its copy in %s", (_name, copy) => {
    const xml = spec(`${copy}    ${OLD}\n`);
    const result = made(removeTraceEdge(xml, { edgeId: "E-IMPL-1" }));
    expect(result.xml).toBe(spec(copy));
    expect(result.edgeXml).toBe(OLD);
    onlyThatEdge(xml, result.xml, "E-IMPL-1");
  });
});

describe("a link edit finds every well-formed spelling (CRIT-LINK-ANY-SPELLING)", () => {
  it("appends where the closing tag of the trace section has a space", () => {
    const xml = `${HEAD}  <trace>\n${E0}  </trace >\n${TAIL}`;
    const result = made(appendTraceEdge(xml, LINK));
    expect(traceSections(result.xml)).toBe(1);
    expect(edges(result.xml)).toEqual(["E-0 REQ-1 REQ-2", "E-IMPL-2 src/a.ts REQ-2"]);
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-2");
  });

  it("appends where the trace section is a single empty tag", () => {
    const xml = `${HEAD}  <trace/>\n${TAIL}`;
    expect(validate(xml).valid).toBe(true);
    const result = made(appendTraceEdge(xml, LINK));
    expect(result.xml).toBe(
      `${HEAD}  <trace>\n    <edge id="E-IMPL-2" type="implements" from="src/a.ts" fromKind="code" to="REQ-2" status="draft" createdBy="rqml"/>\n  </trace>\n${TAIL}`,
    );
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-2");
  });

  it("repoints an edge whose id stands in single quotes", () => {
    const xml = spec(`    ${OLD.replace('id="E-IMPL-1"', "id='E-IMPL-1'")}\n`);
    const result = made(updateTraceEdge(xml, REPOINT));
    expect(result.xml).toBe(xml.replace("src/old.ts", "src/new.ts"));
    expect(traceSections(result.xml)).toBe(1);
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-1");
  });

  it('repoints an edge that carries a ">" inside an attribute value', () => {
    const xml = spec(`    ${OLD.replace(" to=", ' fromTitle="a > b" to=')}\n`);
    expect(validate(xml).valid).toBe(true);
    const result = made(updateTraceEdge(xml, REPOINT));
    expect(result.xml).toBe(xml.replace("src/old.ts", "src/new.ts"));
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-1");
  });

  it("refuses a document with two trace sections, and makes no third", () => {
    const xml = `${HEAD}  <trace>\n${E0}  </trace>\n  <trace>\n  </trace>\n${TAIL}`;
    expect(refused(appendTraceEdge(xml, LINK))).toMatch(/holds 2 trace sections/);
  });
});

describe("a document with no trace section gets one", () => {
  const EDGE = `<edge id="E-IMPL-2" type="implements" from="src/a.ts" fromKind="code" to="REQ-2" status="draft" createdBy="rqml"/>`;

  it("as the last section where there is no governance section", () => {
    const xml = `${HEAD}${TAIL}`;
    const result = made(appendTraceEdge(xml, LINK));
    expect(result.xml).toBe(`${HEAD}  <trace>\n    ${EDGE}\n  </trace>\n${TAIL}`);
    expect(result.edgeXml).toBe(EDGE);
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-2");
  });

  it("before the governance section where there is one", () => {
    const governance =
      '  <governance>\n    <issue id="ISS-1" status="draft">\n      <statement>Open.</statement>\n    </issue>\n  </governance>\n';
    const xml = `${HEAD}${governance}${TAIL}`;
    const result = made(appendTraceEdge(xml, LINK));
    expect(result.xml).toBe(
      `${HEAD}  <trace>\n    ${EDGE}\n  </trace>\n${governance}${TAIL}`,
    );
    expect(validate(result.xml).valid).toBe(true);
  });

  it("after the last section where a comment only speaks of a governance section", () => {
    const comment = "  <!-- <governance> comes later -->\n";
    const xml = `${HEAD}${comment}${TAIL}`;
    const result = made(appendTraceEdge(xml, LINK));
    expect(result.xml).toBe(
      `${HEAD}  <trace>\n    ${EDGE}\n  </trace>\n${comment}${TAIL}`,
    );
    expect(validate(result.xml).valid).toBe(true);
  });
});

describe("what a link edit adds has the line ends of the document (CRIT-LINK-LINE-ENDS)", () => {
  const crlf = (text: string) => text.replace(/\n/g, "\r\n");
  const everyLineEndsInCrLf = (text: string) =>
    text
      .split("\n")
      .slice(0, -1)
      .every((line) => line.endsWith("\r"));

  it.each([
    ["with a trace section", crlf(spec(E0))],
    ["without one", crlf(`${HEAD}${TAIL}`)],
  ])("in a document %s", (_name, xml) => {
    expect(everyLineEndsInCrLf(xml)).toBe(true);
    const result = made(appendTraceEdge(xml, { ...LINK, notes: "Because it does." }));
    expect(everyLineEndsInCrLf(result.xml)).toBe(true);
    expect(result.xml).toContain("<notes>Because it does.</notes>\r\n");
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-2");
  });

  const NESTED = (xml: string) =>
    xml
      .replace("schema/2.2.0", "schema/2.1.0")
      .replace('version="2.2.0"', 'version="2.1.0"')
      .replace(
        /<edge id="E-0"[^>]*\/>/,
        '<edge id="E-0" type="dependsOn"><from><locator><local id="REQ-1"/></locator></from><to><locator><local id="REQ-2"/></locator></to></edge>',
      );

  // Notes of several lines are text that the edit adds, like the edge itself
  // (ADR-0028). Tried on the first build: a line feed inside the notes went
  // into a document of the other kind as it was given.
  it.each([
    ["the compact form", crlf(spec(E0))],
    ["the nested form", crlf(NESTED(spec(E0)))],
    ["a document without a trace section", crlf(`${HEAD}${TAIL}`)],
  ])("also inside notes of several lines, in %s", (_name, xml) => {
    expect(validate(xml).valid).toBe(true);
    for (const notes of [
      "line one\nline two\n\nline four",
      "line one\r\nline two\rline three",
    ]) {
      const result = made(appendTraceEdge(xml, { ...LINK, notes }));
      expect(everyLineEndsInCrLf(result.xml)).toBe(true);
      // No carriage return stands alone either.
      expect(result.xml.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
      expect(result.xml).toContain("<notes>line one\r\nline two\r\n");
      expect(validate(result.xml).valid).toBe(true);
      onlyThatEdge(xml, result.xml, "E-IMPL-2");
    }
  });

  it("and notes given with carriage returns get line feeds in a document of line feeds", () => {
    const xml = spec(E0);
    const result = made(appendTraceEdge(xml, { ...LINK, notes: "one\r\ntwo\rthree" }));
    expect(result.xml).not.toContain("\r");
    expect(result.xml).toContain("<notes>one\ntwo\nthree</notes>");
  });

  it("and its step of indentation", () => {
    const tabbed = spec(E0).replace(/^( {2})+/gm, (run) => "\t".repeat(run.length / 2));
    const result = made(appendTraceEdge(tabbed, { ...LINK, notes: "Why." }));
    expect(result.xml).toContain(
      '\t\t<edge id="E-IMPL-2" type="implements" from="src/a.ts" fromKind="code" to="REQ-2" status="draft" createdBy="rqml">\n\t\t\t<notes>Why.</notes>\n\t\t</edge>\n\t</trace>',
    );
  });
});

describe("a repoint changes the address and nothing else (ADR-0027)", () => {
  it("keeps the order of the attributes and adds no hint that was not asked for", () => {
    const edge =
      '<edge to="REQ-1" createdBy="someone" from="src/old.ts" type="implements" id="E-IMPL-1"/>';
    const xml = spec(`    ${edge}\n`);
    const result = made(updateTraceEdge(xml, REPOINT));
    expect(result.xml).toBe(xml.replace("src/old.ts", "src/new.ts"));
    expect(result.edgeXml).toBe(edge.replace("src/old.ts", "src/new.ts"));
  });

  it("changes a kind and a title in place, and writes them beside the address where the edge has none", () => {
    const hinted = spec(`    ${OLD.replace(" to=", ' fromTitle="Old" to=')}\n`);
    const changed = made(
      updateTraceEdge(hinted, { ...REPOINT, kind: "doc", title: 'New "one"' }),
    );
    expect(changed.xml).toContain(
      'from="src/new.ts" fromKind="doc" fromTitle="New &quot;one&quot;" to="REQ-1"/>',
    );

    const bare = spec(
      '    <edge id="E-IMPL-1" type="implements" from="src/old.ts" to="REQ-1"/>\n',
    );
    const added = made(updateTraceEdge(bare, { ...REPOINT, kind: "code", title: "T" }));
    expect(added.xml).toContain(
      'from="src/new.ts" fromKind="code" fromTitle="T" to="REQ-1"/>',
    );
    const title = made(updateTraceEdge(bare, { ...REPOINT, title: "T" }));
    expect(title.xml).toContain('from="src/new.ts" fromTitle="T" to="REQ-1"/>');
    for (const result of [changed, added, title]) {
      expect(validate(result.xml).valid).toBe(true);
    }
  });

  it("writes a value in the quotes that the attribute has", () => {
    const xml = spec(`    ${OLD.replace('from="src/old.ts"', "from='src/old.ts'")}\n`);
    const result = made(updateTraceEdge(xml, { ...REPOINT, uri: "src/it's.ts" }));
    expect(result.xml).toContain("from='src/it&apos;s.ts' fromKind");
    expect(edges(result.xml)).toEqual(["E-IMPL-1 src/it's.ts REQ-1"]);
  });

  it("changes the one external locator of an edge in the nested form, comments kept", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft">
      <statement>The system SHALL one.</statement>
    </req>
  </requirements>
  <trace>
    <edge id="E-IMPL-1" type="implements">
      <!-- kept -->
      <from><locator><external uri="src/old.ts" kind="code"/></locator></from>
      <to><locator><local id="REQ-1"/></locator></to>
    </edge>
  </trace>
</rqml>
`;
    expect(validate(xml).valid).toBe(true);
    const result = made(updateTraceEdge(xml, { ...REPOINT, title: "New" }));
    expect(result.xml).toBe(
      xml.replace(
        '<external uri="src/old.ts" kind="code"/>',
        '<external uri="src/new.ts" kind="code" title="New"/>',
      ),
    );
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-1");
  });

  it("writes a bare file name so that it reads as a path and not as an identifier", () => {
    const xml = spec(`    ${OLD}\n`);
    const result = made(updateTraceEdge(xml, { ...REPOINT, uri: "Makefile" }));
    expect(result.xml).toContain('from="./Makefile" fromKind="code"');
    expect(edges(result.xml)).toEqual(["E-IMPL-1 Makefile REQ-1"]);
    expect(result.previousUri).toBe("src/old.ts");
  });

  it("writes into the nested form in the quotes that its attributes have", () => {
    const nested = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft">
      <statement>The system SHALL one.</statement>
    </req>
  </requirements>
  <trace>
    <edge id="E-IMPL-1" type="implements">
      <from><locator><external uri='src/old.ts' kind='code'/></locator></from>
      <to><locator><local id="REQ-1"/></locator></to>
    </edge>
  </trace>
</rqml>
`;
    const result = made(
      updateTraceEdge(nested, {
        ...REPOINT,
        uri: "src/it's.ts",
        kind: "it's",
        title: "T",
      }),
    );
    expect(result.xml).toContain(
      `<external uri='src/it&apos;s.ts' kind='it&apos;s' title="T"/>`,
    );
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(nested, result.xml, "E-IMPL-1");
  });

  it("refuses an edge in the nested form that holds more than one external locator", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft">
      <statement>The system SHALL one.</statement>
    </req>
  </requirements>
  <trace>
    <edge id="E-IMPL-1" type="implements">
      <from><locator><external uri="src/old.ts"/></locator></from>
      <to><locator><local id="REQ-1"/></locator></to>
      <notes>Moved from <external uri="src/other.ts"/>.</notes>
    </edge>
  </trace>
</rqml>
`;
    expect(refused(updateTraceEdge(xml, REPOINT))).toMatch(
      /does not contain exactly one external locator element/,
    );
  });

  it("refuses an address with white space in it", () => {
    const xml = spec(`    ${OLD}\n`);
    expect(refused(updateTraceEdge(xml, { ...REPOINT, uri: "src/new file.ts" }))).toMatch(
      /contains whitespace/,
    );
  });
});

describe("a link is taken out as an element (removeTraceEdge)", () => {
  it("with the line it stood on, and the trace section stays", () => {
    const xml = spec(`${E0}    ${OLD}\n`);
    const result = made(removeTraceEdge(xml, { edgeId: "E-IMPL-1" }));
    expect(result.xml).toBe(spec(E0));
    const last = made(removeTraceEdge(result.xml, { edgeId: "E-0" }));
    expect(last.xml).toBe(spec(""));
    expect(validate(last.xml).valid).toBe(true);
  });

  it("refuses an id that names something other than a trace edge, or nothing", () => {
    const xml = spec(`    ${OLD}\n`);
    expect(refused(removeTraceEdge(xml, { edgeId: "REQ-1" }))).toMatch(
      /no trace edge with id "REQ-1"/,
    );
    expect(refused(removeTraceEdge(xml, { edgeId: "E-NONE" }))).toMatch(
      /no trace edge with id "E-NONE"/,
    );
    expect(refused(removeTraceEdge(xml, { edgeId: "" }))).toMatch(/no identifier/);
  });
});

describe("a link edit that cannot be confirmed is refused without a text (CRIT-LINK-REFUSED-NO-TEXT)", () => {
  const xml = spec(E0);

  it("where the parser does not read the endpoint that was written", () => {
    // Not an id and not a path: the parser drops an edge with such an endpoint.
    const reason = refused(appendTraceEdge(xml, { ...LINK, from: "a b" }));
    expect(reason).toMatch(/integrity finding/);
  });

  it("where a value cannot be written as it was given", () => {
    // Too small for the decimal the schema allows: it would be written as 0.
    const reason = refused(appendTraceEdge(xml, { ...LINK, confidence: 1e-25 }));
    expect(reason).toMatch(/could not confirm the new edge "E-IMPL-2"/);
  });

  it.each([
    ["no request", null],
    ["a request that is no object", 7],
    ["a request without endpoints", { type: "implements" }],
  ])("where it is given %s, without an exception", (_name, request) => {
    refused(appendTraceEdge(xml, request as unknown as LinkRequest));
    refused(updateTraceEdge(xml, request as never));
    refused(removeTraceEdge(xml, request as never));
  });

  it("where a field of the request is of another kind than it is given as", () => {
    const edged = spec(`${E0}    ${OLD}\n`);
    const appends = [
      { kind: 7 },
      { title: {} },
      { notes: 7 },
      { createdBy: 7 },
      { tags: "a b" },
      { tags: ["a", 7] },
      { confidence: "0.5" },
      { status: 7 },
      { edgeId: 7 },
      { type: 7 },
      { from: 7 },
    ];
    for (const field of appends) {
      refused(appendTraceEdge(xml, { ...LINK, ...field } as unknown as LinkRequest));
    }
    const repoints = [
      { artifactId: undefined },
      { artifactId: 7 },
      { edgeId: 7 },
      { kind: 7 },
      { title: [] },
      { uri: 7 },
      { type: 7 },
    ];
    for (const field of repoints) {
      refused(updateTraceEdge(edged, { ...REPOINT, ...field } as never));
    }
    refused(removeTraceEdge(edged, { edgeId: 7 } as never));
  });

  it("where the document is one that the element edits refuse", () => {
    // A document type declaration after the first element has begun.
    const odd = xml.replace(
      "  <trace>",
      '  <!DOCTYPE rqml [<!ENTITY x "y">]>\n  <trace>',
    );
    for (const result of [
      appendTraceEdge(odd, LINK),
      updateTraceEdge(odd, REPOINT),
      removeTraceEdge(odd, { edgeId: "E-0" }),
    ]) {
      refused(result);
    }
  });
});

describe("a link as the request asked (CRIT-LINK-READ-BACK)", () => {
  it("holds for a request with every field, in both forms of an edge", () => {
    const request: LinkRequest = {
      from: "REQ-1",
      to: "test/one.test.ts#case",
      type: "verifiedBy",
      edgeId: "E-VER-ONE",
      kind: "test",
      title: 'It "does" & more',
      status: "approved",
      createdBy: "someone",
      notes: "Checked by hand, and by <the suite>.",
      confidence: 0.75,
      tags: ["a", "b"],
    };
    for (const xml of [
      spec(E0),
      spec(E0)
        .replace("schema/2.2.0", "schema/2.1.0")
        .replace('version="2.2.0"', 'version="2.1.0"')
        .replace(
          E0,
          '    <edge id="E-0" type="dependsOn">\n      <from><locator><local id="REQ-1"/></locator></from>\n      <to><locator><local id="REQ-2"/></locator></to>\n    </edge>\n',
        ),
    ]) {
      expect(validate(xml).valid).toBe(true);
      const result = made(appendTraceEdge(xml, request));
      expect(validate(result.xml).valid).toBe(true);
      onlyThatEdge(xml, result.xml, "E-VER-ONE");
      expect(model(result.xml).trace.at(-1)).toEqual({
        id: "E-VER-ONE",
        type: "verifiedBy",
        from: { kind: "local", id: "REQ-1" },
        to: {
          kind: "external",
          uri: "test/one.test.ts#case",
          hintKind: "test",
          title: 'It "does" & more',
        },
        status: "approved",
        createdBy: "someone",
        notes: "Checked by hand, and by <the suite>.",
        confidence: 0.75,
        tags: ["a", "b"],
      });
    }
  });
});

describe("repairs after an independent read of the build (ADR-0028)", () => {
  // An XML processor reads a line break or a tab inside an attribute value as
  // a space, and the library's parser reads it as it stands. The two would
  // read a title of two lines differently, so none is written.
  it("writes a kind, a title and an author on one line, as the requirement edits write an attribute", () => {
    const xml = spec(E0);
    const result = made(
      appendTraceEdge(xml, {
        ...LINK,
        kind: "code\tmodule",
        title: "  The first line\r\n  and the second ",
        createdBy: "an\nagent",
      }),
    );
    expect(result.edgeXml).toBe(
      '<edge id="E-IMPL-2" type="implements" from="src/a.ts" fromKind="code module" fromTitle="The first line and the second" to="REQ-2" status="draft" createdBy="an agent"/>',
    );
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(xml, result.xml, "E-IMPL-2");

    // The nested form of 2.1.0 writes the kind and the title on the locator.
    const nested = `${HEAD}${TAIL}`
      .replace("schema/2.2.0", "schema/2.1.0")
      .replace('version="2.2.0"', 'version="2.1.0"');
    const older = made(
      appendTraceEdge(nested, {
        ...LINK,
        kind: "code\tmodule",
        title: "The first line\r\nand the second",
        createdBy: "an\nagent",
      }),
    );
    expect(older.edgeXml).toContain(
      '<external uri="src/a.ts" kind="code module" title="The first line and the second"/>',
    );
    expect(older.edgeXml).toContain('createdBy="an agent"');
    expect(validate(older.xml).valid).toBe(true);
  });

  it("and so does a repoint, in both forms of an edge", () => {
    const compact = spec(`    ${OLD}\n`);
    const one = made(
      updateTraceEdge(compact, { ...REPOINT, kind: "a\nkind", title: "two\r\n\tlines" }),
    );
    expect(one.edgeXml).toBe(
      '<edge id="E-IMPL-1" type="implements" from="src/new.ts" fromKind="a kind" fromTitle="two lines" to="REQ-1"/>',
    );
    const nested = compact
      .replace("schema/2.2.0", "schema/2.1.0")
      .replace('version="2.2.0"', 'version="2.1.0"')
      .replace(
        OLD,
        '<edge id="E-IMPL-1" type="implements"><from><locator><external uri="src/old.ts"/></locator></from><to><locator><local id="REQ-1"/></locator></to></edge>',
      );
    expect(validate(nested).valid).toBe(true);
    const two = made(
      updateTraceEdge(nested, { ...REPOINT, kind: "a\nkind", title: "two\r\n\tlines" }),
    );
    expect(two.edgeXml).toContain(
      '<external uri="src/new.ts" kind="a kind" title="two lines"/>',
    );
    expect(validate(two.xml).valid).toBe(true);
  });

  // The schema of 2.1.0 does not hold identifiers to being unique, so this
  // document validates. The neighbour of the new edge only marks its place.
  const TWICE = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="draft">
      <statement>The system SHALL one.</statement>
    </req>
    <req id="REQ-2" type="FR" title="Two" status="draft">
      <statement>The system SHALL two.</statement>
    </req>
  </requirements>
  <trace>
FIRST
SECOND
  </trace>
</rqml>
`;
  const nestedEdge = (id: string, uri: string) =>
    `    <edge id="${id}" type="implements"><from><locator><external uri="${uri}"/></locator></from><to><locator><local id="REQ-1"/></locator></to></edge>`;

  it.each([
    ["last", "E-A", "E-DUP", "E-DUP"],
    ["first", "E-DUP", "E-DUP", "E-B"],
  ])(
    "adds a link where an identifier written twice stands on the %s edges of the trace section",
    (_name, a, b, c) => {
      const xml = TWICE.replace(
        "FIRST",
        `${nestedEdge(a, "src/one.ts")}\n${nestedEdge(b, "src/two.ts")}`,
      ).replace("SECOND", nestedEdge(c, "src/three.ts"));
      expect(validate(xml).valid).toBe(true);
      const result = made(appendTraceEdge(xml, LINK));
      // The new edge is the last of the section, and every byte before it stays.
      const added = result.xml.indexOf('<edge id="E-IMPL-2"');
      expect(result.xml.slice(0, added).trimEnd()).toBe(
        xml.slice(0, xml.indexOf("  </trace>")).trimEnd(),
      );
      expect(model(result.xml).trace.at(-1)?.id).toBe("E-IMPL-2");
      expect(validate(result.xml).valid).toBe(true);
      onlyThatEdge(xml, result.xml, "E-IMPL-2");
    },
  );

  // A 2.0.1 document writes an edge as <traceEdge>. The typed model reads it
  // as an edge, and so the removal takes it out.
  const FLAT = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.0.1" version="2.0.1" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <reqPackage id="PKG-1" title="P">
      <req id="REQ-1" type="FR" title="One" status="draft">
        <statement>The system SHALL one.</statement>
      </req>
      <req id="REQ-2" type="FR" title="Two" status="draft">
        <statement>The system SHALL two.</statement>
      </req>
    </reqPackage>
  </requirements>
  <trace>
    <traceEdge id="E-IMPL-1" type="implements" fromUri="src/old.ts" to="REQ-1"/>
    <traceEdge id="E-DEP" type="dependsOn" from="REQ-2" to="REQ-1"/>
  </trace>
</rqml>
`;

  it("takes out an edge of a 2.0.1 document, which is written as traceEdge", () => {
    expect(validate(FLAT).valid).toBe(true);
    expect(edges(FLAT)).toEqual(["E-IMPL-1 src/old.ts REQ-1", "E-DEP REQ-2 REQ-1"]);
    const line =
      '    <traceEdge id="E-IMPL-1" type="implements" fromUri="src/old.ts" to="REQ-1"/>\n';
    const result = made(removeTraceEdge(FLAT, { edgeId: "E-IMPL-1" }));
    expect(result.xml).toBe(FLAT.replace(line, ""));
    expect(result.edgeXml).toBe(line.trim());
    expect(edges(result.xml)).toEqual(["E-DEP REQ-2 REQ-1"]);
    expect(validate(result.xml).valid).toBe(true);
    onlyThatEdge(FLAT, result.xml, "E-IMPL-1");
  });

  it("still refuses an id that names anything but an edge", () => {
    expect(refused(removeTraceEdge(FLAT, { edgeId: "REQ-1" }))).toMatch(
      /no trace edge with id "REQ-1"/,
    );
    expect(refused(removeTraceEdge(FLAT, { edgeId: "PKG-1" }))).toMatch(
      /no trace edge with id "PKG-1"/,
    );
  });

  it("refuses a repoint at a document of another spec in the words of the append", () => {
    const xml = spec(`    ${OLD}\n`);
    const words = /rqml: document locators are not supported by link yet/;
    expect(
      refused(updateTraceEdge(xml, { ...REPOINT, uri: "rqml:other#REQ-9" })),
    ).toMatch(words);
    expect(
      refused(updateTraceEdge(xml, { ...REPOINT, uri: " RQML:other#REQ-9 " })),
    ).toMatch(words);
    expect(refused(appendTraceEdge(xml, { ...LINK, from: "rqml:other#REQ-9" }))).toMatch(
      words,
    );
  });

  it("refuses a repoint of an edge of another type than the two it maintains", () => {
    const xml = spec(
      '    <edge id="E-S" type="satisfies" from="REQ-1" to="docs/goal.md"/>\n',
    );
    for (const type of ["satisfies", "bogus", undefined, 7]) {
      const request = {
        artifactId: "REQ-1",
        edgeId: "E-S",
        uri: "docs/new.md",
        type,
      } as unknown as Parameters<typeof updateTraceEdge>[1];
      expect(refused(updateTraceEdge(xml, request))).toMatch(
        /a repoint maintains implements and verifiedBy edges only/,
      );
    }
  });
});

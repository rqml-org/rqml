import { afterEach, describe, expect, it, vi } from "vitest";
import type { TraceEdge } from "../src/model/types.js";
import type { OrderedNode, ParseResult } from "../src/parse/parse.js";

/**
 * A link edit is confirmed by reading its result back (REQ-CORE-LINK-CONFIRMED,
 * CRIT-LINK-REFUSED-NO-TEXT; ADR-0027, point 6). The edits are written so that
 * the parser reads back what was asked, so no text makes the reading differ.
 * These tests therefore put another answer in the parser's mouth, and hold each
 * edit to refusing, without a text, whenever the parser does not read what was
 * asked for.
 *
 * Each edit calls the typed reading twice: for the document, then for its
 * result. The ordered reading is called for the document (twice), for the text
 * that an append or a repoint brings (once), and for the result (twice).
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

const { appendTraceEdge, removeTraceEdge, updateTraceEdge } = await import(
  "../src/edit/link.js"
);

afterEach(() => {
  tamper.typed = undefined;
  tamper.ordered = undefined;
  tamper.typedCalls = 0;
  tamper.orderedCalls = 0;
});

/** Changes the edges that the typed reading of the result gives. */
function resultReads(change: (trace: TraceEdge[]) => TraceEdge[]): void {
  tamper.typedCalls = 0;
  tamper.typed = (result, call) => {
    const parsed = result as ParseResult;
    if (call !== 2 || !parsed.ok) return result;
    return {
      ...parsed,
      document: { ...parsed.document, trace: change(parsed.document.trace) },
    };
  };
}

function refused(result: { ok: boolean }): string {
  expect(result.ok).toBe(false);
  expect("xml" in result).toBe(false);
  return (result as unknown as { error: string }).error;
}

const XML = `<?xml version="1.0" encoding="UTF-8"?>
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
  <trace>
    <edge id="E-0" type="dependsOn" from="REQ-1" to="REQ-2"/>
    <edge id="E-IMPL-1" type="implements" from="src/old.ts" fromKind="code" to="REQ-1"/>
  </trace>
</rqml>
`;
const LINK = { from: "src/a.ts", to: "REQ-2", type: "implements" } as const;
const REPOINT = { artifactId: "REQ-1", uri: "src/new.ts", type: "implements" } as const;

const external = (edge: TraceEdge, uri: string): TraceEdge => ({
  ...edge,
  from: { ...edge.from, kind: "external", uri } as TraceEdge["from"],
});

describe("an append is refused where the parser does not read back the edge that was asked for", () => {
  it("makes the edit where nothing is tampered with", () => {
    expect(appendTraceEdge(XML, LINK).ok).toBe(true);
    expect(updateTraceEdge(XML, REPOINT).ok).toBe(true);
    expect(removeTraceEdge(XML, { edgeId: "E-IMPL-1" }).ok).toBe(true);
  });

  it.each([
    ["no such edge", (trace: TraceEdge[]) => trace.filter((e) => e.id !== "E-IMPL-2")],
    [
      "the edge twice",
      (trace: TraceEdge[]) => [...trace, ...trace.filter((e) => e.id === "E-IMPL-2")],
    ],
    [
      "another address",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-IMPL-2" ? external(e, "src/other.ts") : e)),
    ],
    [
      "another type",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-IMPL-2" ? { ...e, type: "covers" as const } : e)),
    ],
    [
      "another status",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-2" ? { ...e, status: "approved" as const } : e,
        ),
    ],
    [
      "another requirement at its other end",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-2" ? { ...e, to: { kind: "local" as const, id: "REQ-1" } } : e,
        ),
    ],
    [
      "no hint of its kind",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-2"
            ? { ...e, from: { kind: "external" as const, uri: "src/a.ts" } }
            : e,
        ),
    ],
    ["another edge gone", (trace: TraceEdge[]) => trace.filter((e) => e.id !== "E-0")],
    [
      "another edge changed",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-IMPL-1" ? external(e, "src/moved.ts") : e)),
    ],
  ])("the result reads with %s", (_name, change) => {
    resultReads(change);
    expect(refused(appendTraceEdge(XML, LINK))).toMatch(
      /could not confirm the new edge "E-IMPL-2"/,
    );
  });

  it.each([
    ["notes", { notes: "Why." }, (e: TraceEdge) => ({ ...e, notes: "Why not." })],
    ["a confidence", { confidence: 0.5 }, (e: TraceEdge) => ({ ...e, confidence: 0.4 })],
    ["tags", { tags: ["a", "b"] }, (e: TraceEdge) => ({ ...e, tags: ["a"] })],
    ["an author", { createdBy: "someone" }, (e: TraceEdge) => ({ ...e, createdBy: "x" })],
    [
      "a title",
      { title: "The file" },
      (e: TraceEdge) => ({
        ...e,
        from: { ...e.from, title: "A file" } as TraceEdge["from"],
      }),
    ],
  ])("the request gives %s and the result reads another", (_name, extra, change) => {
    resultReads((trace) => trace.map((e) => (e.id === "E-IMPL-2" ? change(e) : e)));
    expect(refused(appendTraceEdge(XML, { ...LINK, ...extra }))).toMatch(
      /could not confirm the new edge/,
    );
  });

  it("the ordered reading of the result differs outside the new edge", () => {
    tamper.orderedCalls = 0;
    // The fourth call reads the result as written: take its last top node away.
    tamper.ordered = (nodes, call) => (call === 4 ? nodes.slice(0, -1) : nodes);
    expect(refused(appendTraceEdge(XML, LINK))).toMatch(/could not confirm/);
  });
});

describe("a repoint is refused where the parser does not read back the new address", () => {
  it.each([
    [
      "the old address",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-IMPL-1" ? external(e, "src/old.ts") : e)),
    ],
    ["no such edge", (trace: TraceEdge[]) => trace.filter((e) => e.id !== "E-IMPL-1")],
    [
      "another kind",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-1"
            ? { ...e, from: { ...e.from, hintKind: "doc" } as TraceEdge["from"] }
            : e,
        ),
    ],
    [
      "the edge twice",
      (trace: TraceEdge[]) => [...trace, ...trace.filter((e) => e.id === "E-IMPL-1")],
    ],
    [
      "a title the edge did not have",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-1"
            ? { ...e, from: { ...e.from, title: "Another" } as TraceEdge["from"] }
            : e,
        ),
    ],
    [
      "its address at the other end",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-IMPL-1" ? { ...e, from: e.to, to: e.from } : e)),
    ],
    [
      "a status the edge did not have",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-1" ? { ...e, status: "approved" as const } : e,
        ),
    ],
    [
      "another requirement at its other end",
      (trace: TraceEdge[]) =>
        trace.map((e) =>
          e.id === "E-IMPL-1" ? { ...e, to: { kind: "local" as const, id: "REQ-2" } } : e,
        ),
    ],
    [
      "another edge changed",
      (trace: TraceEdge[]) =>
        trace.map((e) => (e.id === "E-0" ? { ...e, type: "refines" as const } : e)),
    ],
  ])("the result reads with %s", (_name, change) => {
    resultReads(change);
    expect(refused(updateTraceEdge(XML, REPOINT))).toMatch(
      /could not confirm the repoint of "E-IMPL-1"/,
    );
  });
});

describe("a removal is refused where the parser still reads the edge, or reads another differently", () => {
  it.each([
    [
      "the edge still there",
      (trace: TraceEdge[]) => [
        ...trace,
        {
          id: "E-IMPL-1",
          type: "implements" as const,
          from: { kind: "external" as const, uri: "src/old.ts" },
          to: { kind: "local" as const, id: "REQ-1" },
        },
      ],
    ],
    ["another edge gone", (_trace: TraceEdge[]) => []],
    [
      "another edge changed",
      (trace: TraceEdge[]) => trace.map((e) => ({ ...e, type: "refines" as const })),
    ],
  ])("the result reads with %s", (_name, change) => {
    resultReads(change);
    expect(refused(removeTraceEdge(XML, { edgeId: "E-IMPL-1" }))).toMatch(
      /could not confirm the removal of "E-IMPL-1"/,
    );
  });
});

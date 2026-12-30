---
title: "@rqml/core — the engine"
sidebar_label: "@rqml/core"
sidebar_position: 1
description: The RQML engine — parse, serialize, validate, lint, trace, coverage, and drift, as a typed TS/JS library.
---

# @rqml/core

The engine that every other RQML surface reuses. It turns a `.rqml` document into
a typed model and answers structural, semantic, and traceability questions about
it — deterministically and offline.

```bash
npm install @rqml/core
```

ESM, TypeScript types included, Node 18+.

## What it does

- **Parse / serialize** — `parse()` turns a document string into a typed
  `RqmlDocument`; `serialize()` writes a model back to XML. Round-tripping
  preserves structure.
- **Validate** — XSD validation (via a bundled libxml2 WebAssembly build) plus an
  in-code referential-integrity pass: id uniqueness, trace keyref rules, and
  state-machine references (the `initial` state resolves, transition endpoints
  resolve within their machine, `final` states have no outgoing transitions).
- **Lint** — strictness-aware semantic checks beyond what the schema can express.
- **Trace** — resolve trace edges, index declared ids, and flag dangling local
  references.
- **Impact** — `impactOf()` traverses the trace graph transitively in both
  directions: what is affected if this artifact changes, with paths, grouped by
  edge type and direction.
- **Coverage** — which goals lack a satisfying requirement, which requirements are
  unverified, unimplemented, or orphaned — plus lifecycle-aware views: the
  **approved-only** implementation gap, and *premature implementations*
  (an `implements` edge pointing at a requirement that is not approved).
- **Approval gate** — `approvalGate()` reports implementation linked to a
  requirement that is not approved (optionally scoped to a set of changed
  paths), so an editor/agent hook or CI can block before non-approved code lands.
- **Drift** — resolve the external locators of `implements` edges and report links
  whose target is **missing** or — against a recorded content-hash baseline —
  **changed**. Where the locator names a `#fragment` with exact semantics, a
  file that changed around unchanged evidence is separated out as
  **context-changed** rather than reported as drift.
- **Check** — `check()` gives the gate's verdict for a project at a strictness
  level: the same function `rqml check` and the MCP `rqml_check` tool call.
  `declaredStrictness()` reads the level a project declares in `AGENTS.md`.
- **Extract** — `extractArtifact()` returns one artifact's statement, acceptance
  criteria, and trace neighborhood; `sliceToMarkdown()` renders it for agent
  context, so a consumer reads a slice instead of the whole document.
- **Edit** — `appendTraceEdge()` records an `implements`/`verifiedBy` edge as a
  *textual* insertion, preserving XML comments and hand formatting, with
  deterministic edge-id derivation and integrity checking of the result;
  `updateTraceEdge()` repoints an existing edge's external locator in place
  under the same guarantees; `setStatus()` transitions an artifact's lifecycle
  status (e.g. draft → approved) as the same kind of safe textual edit. It
  changes the element the parsed document declares under the id, never a copy
  in a comment, a CDATA section or a processing instruction, and returns
  success only after it has read its result back: the parsed result must differ
  from the parsed input in that one status alone. `addElement()`,
  `replaceElement()`, `removeElement()` and `elementText()` add, replace, remove
  and read any one element by its identifier, the element given as text;
  `addRequirement()`, `reviseRequirement()` and `addPackage()` take a requirement
  or a package as data, and a revise rewrites only the parts that read
  differently. Each of these edits is confirmed the same way before it is
  returned, is refused where it would leave an integrity finding the document
  did not have (a duplicate identifier, a trace edge that names nothing), and
  changes no lifecycle status unless the request says so.
- **Skeletons** — `skeleton()` emits schema-valid snippets for `req`, `edge`,
  `testCase`, and `stateMachine`.
- **Project / export** — a document outline and a Markdown serializer
  (`buildOutline`/`outlineToMarkdown`); `projectOutline()` scopes the outline to
  chosen sections or ids; `buildMatrix()` derives the traceability matrix — one
  row per requirement (status, goals, implementing code, verifying tests,
  coverage), the single source every surface renders.

## Three entry points

Validation pulls in the libxml2 WASM runtime, so it lives behind a **separate,
lazily loaded** entry, and so does the check, which validates. Consumers that only
parse, lint, or trace never pay for it.

```ts
import {
  parse, serialize, lint, resolveTrace, computeCoverage, detectDrift,
  impactOf, extractArtifact, appendTraceEdge, updateTraceEdge, setStatus,
  addElement, replaceElement, removeElement, elementText,
  addRequirement, reviseRequirement, addPackage,
  skeleton, computeBaseline, buildMatrix, projectOutline, approvalGate,
  resolveStrictness,
} from "@rqml/core";
import { validate } from "@rqml/core/validate"; // loads the XSD engine
import { check } from "@rqml/core/check";       // loads it too
```

:::info Stable contract
The `.`, `@rqml/core/validate`, and `@rqml/core/check` entry points and the ESM
output are a stable contract — the VS Code extension consumes the first two
directly.
:::

## Examples

### Parse and inspect

```ts
import { parse } from "@rqml/core";

const result = parse(xmlString);
if (!result.ok) {
  console.error(result.error.message); // structured parse error with line/column
} else {
  const doc = result.document;
  console.log(doc.docId, doc.version, doc.status);
}
```

### Validate (XSD + referential integrity)

```ts
import { checkIntegrity } from "@rqml/core";
import { validate } from "@rqml/core/validate";

const v = validate(xmlString);                 // { valid, schemaVersion, diagnostics }
const integrity = v.valid ? checkIntegrity(xmlString) : [];
const ok = v.valid && integrity.length === 0;
```

The schema version is detected from the document's namespace
(`xmlns="https://rqml.org/schema/2.2.0"`); pass `{ schemaVersion }` to force one.
The XSD text is bundled from `@rqml/schema`, so this works with no network access.

### The gate's verdict

```ts
import { resolveStrictness } from "@rqml/core";
import { check } from "@rqml/core/check";

// The level given, else the one AGENTS.md declares, else "standard".
const { level } = resolveStrictness(projectDir);

const result = check({ dir: projectDir, strictness: level });
// or, for a document you already hold: check({ xml, baseDir, strictness: level })

switch (result.verdict) {
  case "pass":
    break;
  case "fail":
    // result.failed      = { validation, drift, coverage }: what made it fail
    // result.diagnostics = the findings, as `rqml check` prints them
    break;
  case "none":
    // no single spec governs the directory; result.reason says why
    break;
}
```

Use this when you need the verdict, rather than combining validation, coverage and
drift yourself: what fails at which level is decided in this function and nowhere
else. The level is required, so a level can never be assumed by accident.
`"none"` occurs only for a directory, and it is not a pass.

### Coverage and drift

```ts
import { parse, computeCoverage, detectDrift, loadBaseline } from "@rqml/core";

const { document } = parse(xmlString) as { document: import("@rqml/core").RqmlDocument };

const coverage = computeCoverage(document);
// → { uncoveredGoals, unverifiedRequirements, unimplementedRequirements,
//     unimplementedApprovedRequirements, prematureImplementations,
//     orphanRequirements, ... }

const drift = detectDrift(document, {
  baseDir: process.cwd(),
  baseline: loadBaseline(process.cwd()),   // .rqml/baseline.json, written by `rqml link`
});
// → { links, drifted, contextChanged, diagnostics }
//   drifted        = implements links whose code is missing — or changed vs. its baseline hash
//   contextChanged = the file changed, but the `#fragment` the locator names did not
```

`detectDrift` accepts an injectable `resolve` function, so it stays deterministic
and testable without touching the filesystem. `computeBaseline()` /
`saveBaseline()` produce and persist the content hashes the `changed` state is
judged against.

`contextChanged` is kept out of `drifted` so existing blocking logic is
unchanged; it is advisory unless you choose to block on it. It is populated only
for a locator that names a fragment in a media type with exact fragment
semantics — currently `.json`, read as a member name (`#bin`) or an RFC 6901
pointer (`#/scripts/build`). The whole-file hash remains the detector: a
fragment can only reclassify an alarm, never suppress one, and any fragment that
fails to resolve leaves the alarm standing.

### Impact, extraction, and link recording

```ts
import { impactOf, extractArtifact, sliceToMarkdown, appendTraceEdge } from "@rqml/core";

const impact = impactOf(document, "REQ-PAY-001");
// → { affected: [{ id, kind, distance, path }], groups: [{ direction, type, ids }] }

const slice = extractArtifact(document, "REQ-PAY-001");
if (slice) console.log(sliceToMarkdown(slice));
// one requirement — statement, acceptance criteria, trace neighborhood — and nothing else

const linked = appendTraceEdge(xmlString, {
  artifactId: "REQ-PAY-001",
  uri: "src/payments/capture.ts#capture",
  type: "implements",
});
if (linked.ok) {
  // linked.xml is the full document with the new edge; comments and formatting intact
  // linked.edgeId is deterministic: "E-IMPL-PAY-001"
}

const repointed = updateTraceEdge(linked.ok ? linked.xml : xmlString, {
  artifactId: "REQ-PAY-001",
  uri: "src/payments/charge.ts#charge",   // the implementation moved
  type: "implements",                      // matches E-IMPL-PAY-001; pass edgeId for a custom id
});
if (repointed.ok) {
  // only the <external> locator changed — same edge id, same orientation;
  // existing kind/title are preserved, and repointed.previousUri holds the old URI
}
```

### Edit an element, or a requirement as data

```ts
import { addRequirement, reviseRequirement, elementText, replaceElement, removeElement } from "@rqml/core";
import { validate } from "@rqml/core/validate";

// A requirement as data: the typed model's requirement, without a status.
const added = addRequirement(xmlString, {
  package: "PKG-PAY",
  requirement: {
    id: "REQ-PAY-014",
    type: "FR",
    title: "Refund a captured payment",
    statement: "The system SHALL refund a captured payment in full or in part.",
    acceptance: [{ given: "A captured payment", when: "A refund is asked for", then: "The amount is returned." }],
  },
});
// added.ok === false carries the reason in added.error, and no text.
if (added.ok && validate(added.xml).valid) {
  // added.xml is the whole document: the requirement is the last of its package,
  // written as a draft, in the document's own indentation and line ends.
}

// Revise rewrites only the parts that read differently. Comments, markup inside
// a text and the requirement's status stay as they are.
const revised = reviseRequirement(xmlString, {
  requirement: { ...requirementAsData, title: "Refund a payment" },
});

// Any element by its identifier, as text: read it, put another in its place,
// take it out. A removal is refused while a trace edge still names the element.
const before = elementText(xmlString, "GOAL-REFUNDS");
const replaced = replaceElement(xmlString, {
  id: "GOAL-REFUNDS",
  element: '<goal id="GOAL-REFUNDS" title="Refunds without a support call" status="draft"/>',
});
const removed = removeElement(xmlString, { id: "E-REF-PAY-014-PAY-001" });
```

These edits do not consult the schema: validate a result before writing it, as
with a link or a status change.

An edit that cannot be confirmed is refused with its reason, never guessed at. Beyond
an unknown identifier, a broken reference and a changed status, that covers a document
whose document type declaration the library cannot follow, a text that holds such a
declaration or a character that XML does not allow, and data with a character
reference such as `&#8212;` in a text that is to be written. The library's parser
does not resolve character references, so give the character itself.

## Guarantees

- **Dependency-clean.** `@rqml/core` declares no CLI argument-parser or MCP SDK as
  a runtime dependency, so editors and agents can embed it without dragging in the
  toolchain edges.
- **No model in the engine.** Validation, coverage, and drift are pure functions of
  their inputs — identical inputs yield identical results.
- **Offline.** The schema is inlined at build time; nothing is fetched at runtime.

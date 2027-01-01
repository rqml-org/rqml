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
  **changed**, or **unrecorded** where the baseline holds no entry for a file
  that is there. Where the locator names a `#fragment` with exact semantics, a
  file that changed around unchanged evidence is separated out as
  **context-changed** rather than reported as drift.
- **Check** — `check()` gives the gate's verdict for a project at a strictness
  level: the same function `rqml check` and the MCP `rqml_check` tool call.
  `declaredStrictness()` reads the level a project declares in `AGENTS.md`.
- **Extract** — `extractArtifact()` returns one artifact's statement, acceptance
  criteria, and trace neighborhood; `sliceToMarkdown()` renders it for agent
  context, so a consumer reads a slice instead of the whole document.
- **Edit** — `appendTraceEdge()` records a trace edge as a *textual* insertion
  at the end of the trace section, preserving XML comments and hand formatting,
  with deterministic edge-id derivation; `updateTraceEdge()` repoints an existing
  edge's external locator in place and writes nothing else in the edge;
  `removeTraceEdge()` takes an edge out; `setStatus()` transitions an artifact's lifecycle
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
  changes no lifecycle status unless the request says so. The three link edits
  are such edits: they find the trace section and the edge that the parsed
  document has, never text that only looks like them, and a link is reported
  only once the parsed result holds it as the request asked.
- **Link with its baseline** (`@rqml/core/link`) — `recordLink()`,
  `repointLink()`, `refreshBaselines()` and `removeLink()` are the whole
  operations on a spec file and the baseline store of its project: the edit, the
  validation, the hash of the linked file and the two writes, in one fixed order.
  This is what `rqml link` and the MCP `rqml_link` tool call.
- **Skeletons** — `skeleton()` emits schema-valid snippets for `req`, `edge`,
  `testCase`, and `stateMachine`.
- **Project / export** — a document outline and a Markdown serializer
  (`buildOutline`/`outlineToMarkdown`); `projectOutline()` scopes the outline to
  chosen sections or ids; `buildMatrix()` derives the traceability matrix — one
  row per requirement (status, goals, implementing code, verifying tests,
  coverage), the single source every surface renders.

## Entry points

Validation pulls in the libxml2 WASM runtime, so it lives behind a **separate,
lazily loaded** entry, and so do the check and the link operations, which
validate. Consumers that only parse, lint, or trace never pay for it.

```ts
import {
  parse, serialize, lint, resolveTrace, computeCoverage, detectDrift,
  impactOf, extractArtifact, appendTraceEdge, updateTraceEdge, removeTraceEdge, setStatus,
  addElement, replaceElement, removeElement, elementText,
  addRequirement, reviseRequirement, addPackage,
  skeleton, computeBaseline, buildMatrix, projectOutline, approvalGate,
  resolveStrictness,
} from "@rqml/core";
import { validate } from "@rqml/core/validate"; // loads the XSD engine
import { check } from "@rqml/core/check";       // loads it too
import { recordLink, repointLink, refreshBaselines, removeLink } from "@rqml/core/link"; // loads it, and writes files
```

:::info Stable contract
The `.`, `@rqml/core/validate`, `@rqml/core/check`, and `@rqml/core/link` entry
points and the ESM output are a stable contract — the VS Code extension consumes
the first two directly.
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

The function reads the baseline store itself, with the reader of the link
operations (`readBaselineStore`), from the directory that code links resolve
against. A store that is not there is a store without entries: no finding speaks
of the store, and every link to a file that exists is then `unrecorded`. A store
that is there and cannot be read (it cannot be opened, its text is not JSON, or
the JSON is not an object) fails the check at every level: `failed.drift` is true, and
`diagnostics` holds one finding with `source: "drift"`, `severity: "error"` and
`rule: "unreadable-baseline-store"`, whose message names the file and the reason.
`drift` then lists the linked files that are missing and no other, since what the
others were compared with is not known. An entry that is not a text in a form
this version reads makes its link `changed`. So no store that `recordLink`
refuses passes the check.

`drift` lists the links the check fails on at every level, and the `status` of
each says why: `missing` (the file is not there), `changed` (it does not match
the entry recorded for the link) or `unrecorded` (the file or directory is there,
and the store holds no entry for the link). The finding of an unrecorded link has
`rule: "unrecorded-implementation"`. For a file it names the command that records
the baseline; for a directory it says that a directory has no content to record
and that the link has to name a file. A directory is `unrecorded` also where the
store holds an entry under its edge, as it does after a repoint from a file: the
entry is the record of that file, and a directory has no content to compare it
with. A link to an address that is no file on the
machine (`https:`, `urn:`) is not compared. Before 0.14.0 a link without an entry
passed, whatever its file held, so deleting the store or one entry of it switched
the comparison off.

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
//   drifted        = implements links whose code is missing, changed vs. its baseline hash,
//                    or without an entry in the baseline given (status: "unrecorded")
//   contextChanged = the file changed, but the `#fragment` the locator names did not
```

`detectDrift` accepts an injectable `resolve` function, so it stays deterministic
and testable without touching the filesystem. `computeBaseline()` /
`saveBaseline()` produce and persist the content hashes the `changed` state is
judged against.

Whether a link without an entry is reported depends on whether you give a
baseline. With one, also an empty one, a link to a file that exists and has no
entry is `unrecorded`, and is among `drifted`. Without one (`baseline` left out,
or `undefined`), `detectDrift` judges whether the files exist and nothing else,
as it always did. `ArtifactStatus` has the value `"unrecorded"` since 0.14.0, so
code that handles each value of the type has one more to handle.

`loadBaseline()` is the lenient reader: it answers `undefined` for a store that
cannot be read, as for one that is not there, and leaves out every entry that is
not a text. With it, a project without a store is judged by existence alone, and
an entry that is no text reads as no entry. That is right for a report and wrong
for a gate, and `check()` does not use it. To tell the two cases apart yourself, call `readBaselineStore()` and
pass its `entries`: `detectDrift` takes entries of any kind, and reports a link
whose entry it cannot read as `changed`.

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
  // only the address in the locator changed — same edge id, same orientation,
  // every other byte of the edge as it was; a kind or a title changes only where
  // the request gives one, and repointed.previousUri holds the old URI
}
```

These two and `removeTraceEdge()` work on the text and return a text. They
neither validate nor touch a file, and they know nothing of the drift baseline.

### A link together with its baseline

```ts
import { recordLink, repointLink, refreshBaselines, removeLink } from "@rqml/core/link";

const target = { specPath: "requirements.rqml" }; // baseDir, if code links resolve elsewhere

const linked = recordLink(target, {
  from: "src/payments/capture.ts",
  to: "REQ-PAY-001",
  type: "implements",
});
if (linked.ok) {
  // The edge is in the spec file. linked.baseline says whether a hash of the
  // linked file was recorded in .rqml/baseline.json, and why not where it was not:
  // a file that does not exist, a web address, or a link type that carries none.
  // baseline.cause says which as a value, baseline.reason in words.
  linked.baseline.recorded ? linked.baseline.hash : linked.baseline.reason;
  // Where the link carries a baseline and none could be recorded
  // (cause "unhashable"), the result also says what the address names and
  // whether the check fails on the link as it stands:
  if (!linked.baseline.recorded && linked.baseline.cause === "unhashable") {
    linked.baseline.artifact;   // "missing-file" | "directory" | "unreadable-file" | "not-a-file"
    linked.baseline.checkFails; // the judgement of check() itself, for this link
  }
} else {
  // Nothing was written. linked.error says why; linked.diagnostics holds the
  // validator's findings where the edited document would not validate, and
  // linked.cause says which file it was where a file is the reason
  // ("spec-not-read", "spec-not-written", "store-not-read", "store-not-written").
}

repointLink(target, { artifactId: "REQ-PAY-001", uri: "src/payments/charge.ts", type: "implements" });

// Accept intentional changes: one edge, or several in one call. Several are
// recorded for all of them or for none, and the spec file is never written.
const refreshed = refreshBaselines(target, ["E-IMPL-PAY-001", "E-IMPL-PAY-002"]);
if (!refreshed.ok) refreshed.edges; // each edge that cannot be refreshed, with its reason,
                                    // and with what its address names where that is why

// Takes the edge out of the spec file and its entry out of the baseline store.
removeLink(target, { edgeId: "E-IMPL-PAY-001" });
```

Each operation reads the spec, makes the edit, validates the result, reads the
baseline store and hashes the linked file before it writes anything; then it
writes the spec, then the store. They change the entries of the edges they were
given and no other entry.

No operation throws for a refusal. That holds for a request that cannot be met,
for a file that cannot be read or written, for a document that the validator
cannot take, and for a `file:` address that this machine cannot read as the
address of a file. A spec file that is not UTF-8 is refused by every operation
that would write it, since writing it back would change the bytes that are not.

The store has a part only where the edge carries a baseline: an implements edge
with an external locator. Any other link is written, repointed and removed
without the store being read. Where a repoint names a file that cannot be hashed,
the entry recorded for the edge before stays, and the result says so: the file
is then compared with what was last accepted once it is there.

Where an implements link is written and no baseline can be recorded for it, the
reason is worded for what the address names — a file that is not there, a
directory, a file that cannot be read, or no file on this machine — and
`baseline.artifact` holds the same as a value. `baseline.checkFails` says whether
`check()` fails on the link as it stands. It is the judgement of the check
itself, made against the store as the operation left it: true for a file that is
missing, for a directory and for a file that cannot be read, and false for an
address that is no file, which the check does not compare. These two fields are
required in that one case of the result's type, so code that builds such a
result itself (a stand-in for `recordLink` in a test, say) has to give them;
code that reads a result compiles as before. `rqml link` and
`rqml_link` pass both on, so neither holds a rule of its own about it. A link
that carries no baseline, and one whose baseline was recorded, are answered as
before.

What an operation adds is written as the document is written: with its line
ends, also inside notes of several lines, and with its step of indentation. A
kind, a title and an author stand in attributes and are written on one line.

The requests are those of the edits on the text, exported under the operations'
names as well: `RecordLinkRequest`, `RepointLinkRequest`, `RemoveLinkRequest`.

A path in a request is read from the directory of the spec file (or from
`baseDir`, where the target names one). Where a person typed the path somewhere
else, `addressFrom()` writes it as the address that names the same file from the
spec's directory:

```ts
import { addressFrom } from "@rqml/core/link";

addressFrom("./a.ts", "/work/p/src", "/work/p");        // "src/a.ts"
addressFrom("../top.ts", "/work/p/src", "/work/p");     // "./top.ts": a bare name would read as an identifier
addressFrom("./a.ts#capture", "/work/p/src", "/work/p"); // "src/a.ts#capture"
addressFrom("REQ-PAY-001", "/work/p/src", "/work/p");   // as given: an identifier
addressFrom("file:src/a.ts", "/work/p/src", "/work/p"); // as given: an address with a scheme
```

It reads no file. An identifier, an address with a scheme and an absolute path
come back as given, and so does everything where the two directories are one.
A bare file name has the form of an identifier. Where you know that the text
names a file and never an element of the spec, as the new address of a repoint
does, say so, and the name is read as a path:

```ts
addressFrom("index.ts", "/work/p/src", "/work/p");                     // "index.ts": an identifier by its form
addressFrom("index.ts", "/work/p/src", "/work/p", { external: true }); // "src/index.ts"
```

Give both directories by the names they have on disk (`fs.realpathSync.native`)
where the spec may be named through a symbolic link, or in other letters on a
file system that does not tell upper and lower case apart. Name the same
directory to the link operation as `baseDir`, so that the file hashed is the
file the address names.
`rqml link` passes what it was given through it, which is how a link made in a
subdirectory names the file that `rqml check` then finds.

A baseline store that is there and cannot be read as a JSON object (a file left
with merge conflict markers, for example) is a refusal: neither file is written.
Reading it as empty would replace it, and every other recorded hash would be
lost. A store that cannot be written after the spec was written is not thrown
either: the link stands, the result says that no baseline was recorded
(`cause: "store-not-written"`) and why, and a later `refreshBaselines()` records
it. `rqml link` and `rqml_link` report that one case as an error, as they always
have.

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

# @rqml/core

The RQML engine — the **dependency-clean** library that every RQML surface (the
`rqml` CLI, the `@rqml/mcp` server, the VS Code extension, and third-party tools)
reuses, so there is one implementation of how RQML is parsed and checked
(`GOAL-REUSABLE-ENGINE`).

## Capabilities

- **Parse / serialize** — `parse()` turns a `.rqml` string into a typed model;
  `serialize()` writes it back. Round-trip preserves structure.
- **Validate** (`@rqml/core/validate`) — XSD validation via a libxml2 engine plus
  in-code referential integrity (id uniqueness, trace keyrefs) that the XSD alone
  does not enforce. Schema text is bundled from `@rqml/schema`, so validation is
  offline and deterministic (`REQ-CORE-VALIDATE`, `REQ-CORE-NO-LLM`).
- **Lint** — strictness-aware semantic checks (`lint()`).
- **Trace** — resolve trace edges, index declared ids, find dangling references.
- **Coverage / gate** — deterministic coverage, drift, and impact over the trace
  graph; `approvalGate()` flags implementation linked to non-approved requirements.
- **Check** (`@rqml/core/check`) — `check()` gives the gate's verdict for a project
  at a strictness level. `rqml check` and the MCP `rqml_check` tool both call it, so
  the rules for what fails at which level exist once (`REQ-CORE-CHECK-VERDICT`).
  It reads the baseline store as the link operations do, and fails where the store
  is there and cannot be read (`REQ-CORE-CHECK-STORE-READ`). It fails as well on a
  link to code that is there and has no recorded baseline, whatever the reason
  that there is none (`REQ-CORE-CHECK-UNRECORDED`).
  `declaredStrictness()` and `resolveStrictness()` read the level a project declares
  in `AGENTS.md`.
- **Edit** — `appendTraceEdge`/`updateTraceEdge`/`removeTraceEdge` record, repoint
  and remove trace links and `setStatus` transitions a requirement's status, all
  as safe textual edits.
  `addElement`/`replaceElement`/`removeElement`/`elementText` edit any one
  element by its identifier, and `addRequirement`/`reviseRequirement`/`addPackage`
  take a requirement or a package as data. Every edit is read back before it is
  returned and is refused where it would break an identifier or a trace link.
- **Link** (`@rqml/core/link`) — `recordLink`, `repointLink`, `refreshBaselines`
  and `removeLink` work on a spec file and the baseline store of its project
  together: the edit, the validation, the hash of the linked file and the two
  writes, in one order. `rqml link` and the MCP `rqml_link` tool both call them
  (`REQ-CORE-LINK-BASELINE`). Where no baseline is recorded for a link to code,
  the result says what the address names and whether the check fails on the link
  as it stands (`REQ-LOOP-LINK-UNRECORDED`). `addressFrom` writes a path typed in
  another directory as the address from the directory of the spec file.
- **Export** — document outline + Markdown (`buildOutline`/`outlineToMarkdown`,
  `projectOutline` to scope), and the **traceability matrix** (`buildMatrix`):
  one row per requirement with status, goals, code, tests, and coverage.

## Entry points

```ts
import { parse, serialize, lint, resolveTrace, buildMatrix, projectOutline, setStatus, approvalGate } from "@rqml/core";
import { validate } from "@rqml/core/validate"; // separate entry: loads the XSD engine
import { check } from "@rqml/core/check"; // separate entry: validates, so it loads it too
import { recordLink } from "@rqml/core/link"; // separate entry: validates, and writes files
```

The main entry never loads the validation engine, so consumers that only parse,
lint, or trace stay lean. The `.`, `./validate`, `./check`, and `./link` entry points
and the ESM output are a **stable contract**; the VS Code extension depends on the
first two.

## Boundaries

`@rqml/core` carries **no** CLI argument-parsing or MCP SDK dependency and invokes
**no** language model (`REQ-CORE-DEPS`, `REQ-CORE-NO-LLM`); those live in the `rqml`
CLI and `@rqml/mcp`. Target runtime is **Node 18+** (`CON-OFFLINE`); the code avoids
DOM globals so it remains portable, but the browser is not a supported target.

## Provenance

This package is the former standalone `rqml-core` library, merged into the RQML
monorepo and renamed `@rqml/core`. Its bundled XSD copies were removed in favor of
the single canonical source in `@rqml/schema`. Core's requirements live in the
root `requirements.rqml`, and the engine's design decisions are recorded in the
root ADR set: [ADR-0013](../../.rqml/adr/0013-core-engine-runtime-and-packaging.md)
(runtime & packaging), [ADR-0014](../../.rqml/adr/0014-core-typed-model-and-versioned-roundtrip.md)
(typed model & round-trip), and [ADR-0015](../../.rqml/adr/0015-core-outline-and-markdown-projection.md)
(outline & markdown), which consolidate the original project's ADRs.

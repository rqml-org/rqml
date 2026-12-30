# @rqml/schema

## 0.2.3

### Patch Changes

- d8c3e0a: **Packages name their source repository, and releases carry provenance**

  Each package's manifest now names the repository and the directory it is built from.

  From this release on, versions are published by the release workflow under the run's
  own short-lived identity (npm trusted publishing), not with a stored token. The
  registry attaches to each version a provenance statement: the repository, the
  workflow and the commit it was built from. `npm audit signatures` verifies it for
  anyone who installs.

  Nothing changes in what the packages do.

## 0.2.2

### Patch Changes

- 8d7a49a: Name the requirements-engineering activity, and the finding rather than the gate

  The AGENTS.md template told agents to "use as much of the RQML tagset as is
  necessary" and left it there. That supplies no occasion for reaching: the
  element families with a CLI writer and a gate read-back get used, and the ones
  without get replaced by prose in `<notes>`, where `check`, `matrix` and `impact`
  cannot see it.

  The template's workflow section now names the ISO/IEC/IEEE 29148 activities each
  of the five stages carries, and its schema guidance replaces the tagset line
  with observable triggers — a boundary number wants `<rule>`/`<examples>`, a
  lifecycle noun wants a `<stateMachine>`, two goals in tension want a
  `conflictsWith` goalLink, a SHALL sitting in a note wants promoting — framed as
  signs to watch for rather than sections to fill. It states plainly that analysis
  raises no finding at all, so a passing check is not read as evidence the
  activity happened.

  Agent-facing text now reports each finding by the artifact it names — the goal
  no requirement satisfies, the requirement with no verification edge, the file
  that changed after its edge was recorded — rather than by the state of the gate,
  and describes drift as a suspect link to re-read rather than a defect. The same
  distinction reaches `rqml validate`'s and `rqml check`'s help text and the
  `rqml_validate` / `rqml_check` MCP descriptions: `rqml validate` performs
  _document_ validation, and requirements validation in the 29148 sense is what a
  person records by approving a requirement — so no passing check attests it.

  Strings only. Command names, JSON keys, rule codes, exit codes and every enum
  are unchanged.

## 0.2.1

### Patch Changes

- 4c1f0fa: Migrate the seven bundled example specs to RQML 2.2.0.

  They were still 2.1.0 and none of them validated against the current schema,
  so the documents shipped as "what a real RQML spec looks like" taught the
  endpoint form 2.2.0 removed. Rewritten with `rqml migrate`; content is
  otherwise unchanged.

- fa145af: Stop `rqml init` seeding new projects with the previous schema generation.

  The scaffolded `requirements.rqml` hardcoded `2.1.0` and the bundled `AGENTS.md`
  template hardcoded `rqml-2.1.0.xsd`, so every project created after the 2.2.0
  release started on the superseded schema — with an `AGENTS.md` that pointed its
  agent at the wrong XSD. Both now derive from `DEFAULT_SCHEMA_VERSION`, and the
  scaffolded spec carries an `xsi:schemaLocation`.

  The template also documents `rqml migrate` and describes `rqml link` as recording
  any trace type rather than only `implements`/`verifiedBy`.

  Tests assert that the scaffolded spec is XSD-valid at the default version and
  that the template's schema URL agrees with it, so neither can fall behind a
  future schema release.

## 0.2.0

### Minor Changes

- d2f9678: Compact trace-edge serialization (RQML 2.2.0, RFC-0003) and generalized `rqml link`.

  - **`rqml link` / `rqml_link`** now record any of the 15 trace types between two
    endpoints (declared id or external URI), auto-orienting implements/verifiedBy,
    stamping `status="draft"` + `createdBy`, and accepting `--notes`/`--confidence`/
    `--tags`. Undeclared bare ids are rejected rather than treated as external.
  - **RQML 2.2.0** makes the compact attribute-form edge (`<edge id type from to/>`)
    the single serialization (−43% edge bytes, lossless). Endpoint values use a
    micro-syntax: bare id = local, `rqml:uri#id` with `;version`/`;git`/`;docId`
    pins = doc, other-scheme URI or schemeless relative path = external.
  - The 2.2.0 schema requires `@from`/`@to`, repairs the identity constraints, and
    drops the (inert) trace keyrefs; referential integrity is processor-enforced.
  - New **`rqml migrate`** rewrites 2.0.1/2.1.0 documents to 2.2.0 in place
    (byte-minimal, comment-safe, drift baselines untouched).

  Breaking: `@rqml/core`'s `LinkRequest` interface changed shape, and the default
  emitted serialization is now the 2.2.0 compact form. Existing documents migrate
  with `rqml migrate`.

## 0.1.4

### Patch Changes

- 1ce372d: Monorepo support: nearest-wins spec discovery and workspace fan-out (ADR-0012).

  A repository can host many specs — one per project unit. A file is governed by the
  spec in its nearest ancestor directory; a nested spec takes over its own subtree
  and never governs a parent (no inheritance or merging across specs).

  - **@rqml/core** — new `resolveGoverningSpec` and `discoverSpecs` (pure filesystem,
    no git dependency): resolve the governing spec for any path, and enumerate every
    governing spec beneath a root.
  - **rqml CLI** — resolves the governing spec by walking up from the working
    directory (backward-compatible; `--spec`/`--base-dir` still override), and adds a
    `--workspace`/`--all` mode that runs validate/status/check across every spec with
    one aggregated exit code (`--ignore` to skip directories).
  - **@rqml/mcp** — new `rqml_discover` tool and `file`-based spec resolution, staying
    tools-only.
  - **@rqml/schema** — the bundled `AGENTS.md` template is reworded off the umbrella
    model to the nearest-wins governance model.

## 0.1.3

### Patch Changes

- 5292f71: Add the rest of the interactive-RQML capabilities (2–5).

  - **Spec overview (cap 5):** `@rqml/core` `projectOutline` scopes the document outline by section or id; `rqml overview` (CLI) and `rqml_overview` (MCP) render the whole spec or a subset as markdown + JSON.
  - **Status transition / approve (cap 4):** `@rqml/core` `setStatus` performs a textual, comment-preserving status edit; `rqml approve` (CLI) and `rqml_approve` (MCP) transition a requirement's lifecycle status as an explicit-intent write.
  - **Approval gate (cap 3):** `@rqml/core` `approvalGate` flags implementation linked to non-approved requirements; `rqml gate` (CLI, exit 2 when blocked) and `rqml_gate` (MCP) expose it so editor/agent/CI hooks can block — no language model in the verdict path.
  - **MCP data-plane boundary (cap 2):** the server advertises only the `tools` capability and depends on no optional MCP client feature, keeping every capability reachable on tools-only hosts at CLI parity.
  - The bundled `AGENTS.md` template and the website tooling docs document the new commands and tools.

## 0.1.2

### Patch Changes

- 33ac705: Teach the bundled `AGENTS.md` template about `rqml matrix` — the traceability-matrix read surface added in 0.4.0 — so `rqml init` scaffolds a process contract that mentions it. The website tooling docs (`cli.md`, `mcp.md`) document the `rqml matrix` command and the `rqml_matrix` MCP tool alongside.

## 0.1.1

### Patch Changes

- b374d8c: Agent-loop toolchain (PKG-LOOP): `rqml link` records implements/verifiedBy
  trace edges mechanically and captures a drift baseline (`.rqml/baseline.json`)
  so `rqml check` detects changed artifacts, not just missing ones. New
  `rqml show` (single-artifact slice with acceptance criteria and trace
  neighborhood), `rqml impact` (transitive trace traversal), and `rqml skeleton`
  (schema-valid snippets). The core engine now enforces state-machine references
  in `checkIntegrity` (unresolved initial states, dangling transitions, outgoing
  transitions from final states) and reports lifecycle-aware coverage
  (approved-only implementation gap, premature-implementation findings). Every
  MCP tool accepts a `path` input alternative to inline XML, and the server
  gains `rqml_show`, `rqml_impact`, `rqml_skeleton`, and `rqml_link` (explicit
  write). The AGENTS.md template now routes agents to the rqml CLI instead of
  raw xmllint.

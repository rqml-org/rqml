# ADR-0019: One check function in `@rqml/core`, and a plain `rqml check` runs at the declared level

- Status: Accepted
- Date: 2026-12-23
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-CHECK-VERDICT, REQ-CORE-CHECK-LEVELS, REQ-CORE-DECLARED-STRICTNESS, REQ-CHECK-DECLARED-LEVEL, REQ-CORE-API, REQ-MCP-PARITY, REQ-ENFORCE-DETERMINISM
- Related ADRs: ADR-0003 (deterministic checking), ADR-0012 (spec discovery), ADR-0013 (core entry points), ADR-0016 (the managed block in AGENTS.md)
- Affected components: core (`check/verdict.ts`, `check/strictness.ts`, the `./check` entry), cli (check, init), mcp (`rqml_check`)

## Context

The gate's verdict was assembled twice: in the CLI's check command and in the
MCP server. Both took validation, integrity, coverage and drift from
`@rqml/core` and then applied their own copy of the rules for what fails at
which strictness level. Nothing but care kept the copies equal, and a third
program that needs the verdict would have written a third.

The strictness level had a similar problem. `rqml init` writes a
`## Strictness:` heading into `AGENTS.md`, and three plugins read it back, each
with code of its own. Those readers already differ: one accepts any text that
says "Strictness:", one accepts deeper headings, and one does not stop at the
repository boundary. `rqml check` did not read the line at all, so a project
that declared `strict` was gated at `strict` by its plugin and at `standard` by
its build.

## Decision drivers

- Equal verdicts must follow from the structure, not from keeping copies in
  step.
- Importing the default entry of `@rqml/core` must not load the WebAssembly
  validator (ADR-0013).
- The same project must get the same verdict whichever directory the command is
  started in, and on every machine.
- A level given explicitly must be used as given, with no way for a file in the
  project to change it.

## Options considered

### Where the check function lives

1. **The default entry, loading the validator with an internal `import()`.**
   One import path, but ADR-0013 rejected exactly this: a consumer cannot see
   the boundary, and bundlers split it inconsistently.
2. **The default entry, with the validation result passed in by the caller.**
   Stays free of WebAssembly, but every caller then has to run validation and
   hand over the right result, which is part of the assembly that must not be
   repeated.
3. **An entry of its own, `@rqml/core/check` (chosen).** The import path says
   that it validates, as `./validate` does.

### Where the declared level is read

1. **Inside the check function, when no level is passed.** Convenient, but a
   caller that forgets the level gets a silent default from a file. Rejected:
   the level is a required argument.
2. **In each caller.** This is the duplication being removed.
3. **In a separate library function that callers use before the check
   (chosen).** `declaredStrictness` reads the declaration, and
   `resolveStrictness` applies the order: the level given, else the level
   declared, else `standard`.

### Which directory the search starts in

1. **The directory the command is started in**, as the plugins do. The verdict
   for one spec could then depend on where the command was started, if a
   subdirectory declares a level of its own.
2. **The directory the spec is in (chosen).** Code links and the drift baseline
   already resolve against it, and in workspace mode each spec gets the level
   declared for its own directory.

## Decision

`@rqml/core/check` exports `check`. It takes a strictness level and either a
project directory (`{ dir }`) or a document's text with the directory its code
links resolve against (`{ xml, baseDir }`). It returns the verdict, which of
validation, drift and coverage failed, and the findings. For a directory it
finds the spec by the discovery of ADR-0012. If there is none, or several with
none preferred, the result's verdict is `"none"`. A level that is not one of
the four is an error, as is a directory that does not exist.

What fails at each level is one table in `check/verdict.ts`. The CLI turns the
result into output and an exit code, and the MCP server into a tool result.
Neither looks at the level again.

`declaredStrictness` and `resolveStrictness` are in the default entry, since
they only read files. The heading they accept is the one `rqml init` writes and
preserves: one to three `#`, `Strictness:`, and one of the four levels, with or
without backticks. The search stops at the boundary that spec discovery uses.

When the level was declared, the CLI's verdict line names the file, and the
JSON report and the MCP result carry its path in `strictnessDeclaredIn`. When
the level was given, or fell back to `standard`, the output is what it was
before.

## Consequences

### Positive

- The CLI, the MCP server and any other caller of the library get one verdict
  from one place, and tests hold all three to the same sample projects.
- A project's declared level now holds on the command line and in its build,
  not only in the plugins.
- The plugins can replace their own readers with the library's answer.

### Negative

- A published command changes. For a project that declares `strict` or
  `certified`, a plain `rqml check` can fail where it passed. The change is
  released as a minor version, named as a behaviour change, and
  `--strictness standard` keeps the earlier verdict.
- An edit to `AGENTS.md` can now lower the level a build runs at. A build that
  must not depend on that file should give the level explicitly.
- A misspelled level is passed over, as the plugins do, and the check falls
  back to `standard`. The output then names no file, which is the only sign.
- `rqml lint` still defaults to `standard`.
- `@rqml/core` has a third entry point to keep stable.

## Supersession

None. This applies ADR-0013's split to a function that needs both sides of it.

# ADR-0031: A link to code without a recorded baseline is a fourth drift status, and the link operations say why none was recorded

- Status: Accepted
- Date: 2026-12-31
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-CHECK-UNRECORDED, REQ-LOOP-LINK-UNRECORDED, REQ-CLI-REFRESH-SEVERAL, REQ-CORE-CHECK-LEVELS, REQ-CORE-CHECK-STORE-READ, REQ-CORE-LINK-BASELINE, REQ-LOOP-RELINK
- Related ADRs: ADR-0019 (the one check function, and what its callers return of it), ADR-0027 (the link operations and what their result says of a baseline), ADR-0029 and ADR-0030 (how the check reads the baseline store)
- Affected components: core (`check/drift.ts`, `check/verdict.ts`, `link/index.ts`), cli (`commands/link.ts`), mcp (`tools.ts`), the documentation

## Context

The check compares a linked file with the content recorded for it in the
baseline store. Where the store holds no entry for a link, the check looks
for the file only. Tried on the released build (cli 0.12.5): a changed file
fails the check while its entry is in place, and nothing is reported for it
once the entry is taken out or the store is deleted. A link written before
its file gets no entry, `rqml link` does not say so, and the link passes for
good once the file is there. REQ-CORE-CHECK-UNRECORDED closes this: such a
link fails the check at every level. REQ-LOOP-LINK-UNRECORDED has the link
operations say when they record no baseline, and REQ-CLI-REFRESH-SEVERAL lets
one run of the command record several.

What the code has today:

- **Four states of a linked artifact.** `detectDrift` gives each link one of
  `present`, `missing`, `changed` and `context-changed`. The links that are
  missing or changed are the list `drifted`, which the check function returns
  as `drift`, and any link in it fails the check at every level. `rqml check
  --json` and the MCP check tool pass that list on as it is.
- **A baseline is an option.** `detectDrift` takes the entries of a store as
  an option. Without it, it judges existence only, and the documentation says
  so. The check function passes the entries where the store can be read, and
  none where it cannot (ADR-0029).
- **One reason for three cases.** Where a link operation records no baseline,
  the library's result says `"…" cannot be hashed (missing file or
  non-filesystem URI)`, whether the file is not there, the address names a
  directory, or the address names no file on the machine. The command prints
  none of it, and the MCP tool answers `baselineRecorded: false`.
- **One identifier in a refresh.** `rqml link --refresh` reads the value of
  the option and nothing else. A second identifier is passed over, and the
  command exits with 0. The library's refresh takes several, for all or for
  none.
- **Who is affected.** Counted in the checkouts of this organisation's
  repositories: one of 146 links to code in this repository has no entry
  (`E-IMPL-CORE-ADR-REFS`), and seven each in `rqml-claude` and `rqml-codex`.
  Both of those run `npx -y @rqml/cli check` in their build, which takes the
  newest release. No spec links a directory, and none links an address that
  is no file.

## Decision drivers

- A link to code that the check cannot compare does not pass.
- The check function, `rqml check` and the MCP check tool give one verdict and
  name the same links (REQ-CORE-CHECK-VERDICT).
- No caller holds a rule of its own about a baseline; the library says what
  happened and why (REQ-CORE-LINK-BASELINE).
- A caller that did nothing wrong keeps working: a reader of the drift list,
  a caller of `detectDrift` without a baseline, a script that reads the first
  line `rqml link` prints.
- Recording a baseline stays an act that names its edges (REQ-LOOP-RELINK).

## Options considered

### How the result carries such a link

1. **A list of its own**, beside `drift` and `contextChanged`. A reader of
   `drift` would see that drift failed and an empty list, as with a store that
   cannot be read. The MCP tool's answer would need a new field.
2. **Findings only.** The requirement asks that the three callers name every
   such link, and the MCP tool's answer holds no findings.
3. **A fourth status in the drift list (chosen).** The list already means
   "these links fail the check at every level", and all three callers already
   return it.

### When `detectDrift` reports it

1. **Always**, also where the caller gives no baseline. A caller that asks
   for the existence of files only would get a finding for every link.
2. **Only where a baseline is given (chosen).** The check function gives one
   wherever the store can be read, also where the store is not there.

### A link to a directory

1. **Record the content of the directory.** A new kind of baseline, and a
   change to every file below it would count as a change.
2. **Pass it over.** The link then passes whatever changes in the directory,
   and a repoint from a file to its directory would be a way past the gate.
3. **Report it, with its own words (chosen).** The requirement says so.

### What `rqml link` does where it records no baseline

1. **Refuse to write the link.** A link written before its file is a usual
   order of work, and the requirement keeps it.
2. **Write it and exit non-zero.** A script that links first would stop on a
   link that was written as asked.
3. **Write it, exit with 0, and say so (chosen).**

### Where the reason comes from

1. **Each caller words it.** The command and the MCP tool would each tell a
   missing file from a directory, and could come to disagree.
2. **The library's result names the case (chosen).**

### Recording several baselines

1. **A form that records every link without an entry.** With the store
   deleted that is every link of the project at once, which is what
   REQ-LOOP-RELINK keeps out.
2. **Several identifiers in one refresh (chosen).** The requirement asks for
   it, and each edge is still named by whoever runs the command.

## Decision

**The check**

1. **A fourth status.** The state of a linked artifact gains the value
   `unrecorded`. A link has it where its address names something that exists
   on the machine and the baseline given holds no entry under the identifier
   of its edge. Such a link is put in the list of drifted links, so the check
   fails on it at every level by the rule that is there, and `rqml check
   --json` and the MCP check tool carry it in the list they return today. No
   answer gets a new field.
2. **The order of judging a link.** An address that names no file on the
   machine: nothing is reported, as before. A file that is not there:
   `missing`, as before. No entry: `unrecorded`. Then the entry is compared,
   as before.
3. **The finding.** Its rule is `unrecorded-implementation`, under drift, and
   it is an error. For a file it names the edge, the address and the command
   that records the baseline, `rqml link --refresh <edge>`. For a directory
   it says that a directory has no content to record and that the link has to
   name a file. Both have the one status and the one rule; the words tell
   them apart. There is one finding for each link, also where the store is
   not there.
4. **Only where a baseline is given.** `detectDrift` reports `unrecorded`
   where the caller gives it a baseline, also an empty one. Without one it
   judges existence only, as before. The check function gives the entries of
   the store wherever the store can be read, so a store that is not there
   makes every link to an existing file `unrecorded`. Where the store cannot
   be read, the one finding on the store stands and no link is reported as
   `unrecorded`, since nothing is known about its entry (ADR-0029).

**The link operations**

5. **The library names the case.** Where no baseline is recorded for an
   implements link, the result of the library says what the address names: a
   file that is not there, a directory, a file that cannot be read, or no
   file on this machine. It also says whether the check fails on the link as
   it stands. The reason it gives is worded for that case. What the result
   says today stays in it.
6. **What `rqml link` prints.** The first line stays as it is. A second line
   follows where no baseline was recorded for an implements link: that none
   was recorded, why, and whether the check fails on the link. The command
   exits with 0, since the link was written. With `--json` the report gains
   `baselineReason` and `checkFails` beside `baselineRecorded: false`.
7. **The MCP link tool's answer** gains the same two fields in the same
   cases.
8. **A link that carries no baseline** (every type but implements) is
   answered as before, with no second line and no new field.

**The refresh**

9. **Several identifiers.** In `rqml link --refresh` the value of the option
   and every further argument that is not an option is an edge identifier.
   They go to the library's refresh in one call, which records all or none.
   An identifier given twice counts once. The command prints one line for
   each edge. Where the library refuses, the command prints its message,
   which names each edge that cannot be refreshed with its reason, and exits
   non-zero as today. With `--json` and one identifier the report is as
   today; with several it holds the list of what was recorded.

**This repository and the release**

10. **This repository's own link.** The baseline of `E-IMPL-CORE-ADR-REFS` is
    recorded in the build, with `rqml link --refresh`.
11. **The version step.** `@rqml/core`, `@rqml/cli` and `@rqml/mcp` each go
    up a minor version: a project can fail where it passed, and a public type
    has a new value.

## Consequences

### Positive

- Deleting the baseline store, or one entry of it, fails the check and no
  longer switches it off.
- A link written before its file is said to be without a baseline when it is
  written, and fails the check once the file is there until its baseline is
  recorded.
- The three callers of the check name the same links, with no change to the
  shape of any answer.
- One run of the command records the baselines of several links, for all or
  for none.

### Negative

- **A project with links without an entry fails its first check on this
  version.** `rqml-claude` and `rqml-codex` have seven each, and their builds
  take the newest release, so they fail on the day of the release unless
  their baselines are recorded before it. The released command records them.
- Recording the baseline of such a link accepts the file as it is, since
  there is nothing to compare it with. It shows in the baseline store as one
  new line for the link.
- A caller that tells the states of a linked artifact apart meets a fourth.
  In TypeScript, code that handles each value of the type no longer compiles
  until it handles the new one.
- A link to a directory cannot pass any more. It has to name a file.
- A project whose store is gone gets one finding for each link to code.

### Not part of this

- An implements link to an address that is no file on the machine (https,
  urn) is still never compared, and still counts as implemented.
- A verifiedBy link carries no baseline, so a linked test that is deleted
  still passes.
- The MCP link tool's refresh takes one edge, as before.
- A form that records every link without an entry in one go, and a line of
  `rqml check` that names one command for all of them.

## Supersession

None.

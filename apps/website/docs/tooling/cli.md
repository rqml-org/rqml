---
title: "rqml — the command line"
sidebar_label: "@rqml/cli (rqml)"
sidebar_position: 2
description: The rqml command line — validate, status, and the deterministic check gate for RQML projects.
---

# @rqml/cli (the `rqml` command)

The command-line interface, and the universal substrate every integration can
invoke. It is published as **`@rqml/cli`**; the installed command is **`rqml`**.

```bash
npm install -g @rqml/cli      # then: rqml <command>
# or, no install:
npx @rqml/cli <command>
```

It bundles `@rqml/core`, so it runs fully offline and its verdicts match the
engine and the [`@rqml/mcp`](./mcp.md) server.

## Commands

```text
rqml <command> [spec.rqml] [options]

  init [path]        Scaffold a starter spec and merge the RQML block into AGENTS.md
  validate [path]    XML well-formedness, XSD, and referential integrity
  status [path]      Spec summary: requirement count, coverage, lint findings
  lint [path]        Semantic lint findings; severity scales with --strictness (exit 1 on error)
  check [path]       Deterministic enforcement gate (validation + coverage + drift)
  link <id> <uri>    Record an implements/verifiedBy trace edge and its drift baseline
                     (--update repoints an existing edge; --refresh <edge-id> ...
                     re-records only the baseline of each edge named)
  show <id>          One artifact: statement, acceptance criteria, trace neighborhood
  impact <id>        What is affected, transitively, if this artifact changes
  overview [path]    Readable spec projection (whole, or --section/--id scoped)
  matrix [path]      Traceability matrix: status, goals, code, tests, coverage gaps
  approve <id>       Transition a requirement's status (--status, default approved)
  gate [paths...]    Block implementation of non-approved requirements (exit 2)
  skeleton <kind>    Print a schema-valid snippet (--list names every kind)
  migrate [path]     Rewrite a 2.0.1/2.1.0 spec to the current schema version
                     (compact trace edges, RFC-0003; --dry-run to preview)
```

When no path is given, `rqml` resolves the **governing spec** by walking up from the
working directory to the nearest `*.rqml` (preferring `requirements.rqml`), stopping
at the repository root — so commands work from anywhere inside a project unit. A
directory with several `*.rqml` files and no `requirements.rqml` is reported as
ambiguous. In a repository with multiple specs, see the
[Monorepo guide](/docs/monorepo).

`migrate` is the one command that rewrites your spec rather than reporting on it;
what it changes, what it leaves byte-for-byte alone, and why it never touches the
drift baseline are covered in the [Migration guide](/docs/migration).

## Options

| Flag | Meaning |
|------|---------|
| `--json` | Emit machine-readable JSON, for every command but `init` — for control loops and editor hooks |
| `--strictness <level>` | `relaxed` · `standard` · `strict` · `certified` — how aggressively `check` gates. Without it, `check` runs at the level the project declares in `AGENTS.md`, or at `standard` when none is declared; `lint` defaults to `standard` |
| `--base-dir <dir>` | Where spec discovery starts (and the `--workspace` root), and where a spec path and a path given to `link` are read from; code links resolve against the spec's own directory. It has to name a directory that is there and can be read: any other name is refused with exit `64` |
| `--workspace`, `--all` | Run `validate` / `status` / `check` across every spec in the repository, with one aggregated exit code (non-zero if any unit fails) — see the [Monorepo guide](/docs/monorepo). The two names are one option. It takes no spec path and no `--spec`: the directory is named with `--base-dir` |
| `--ignore <names>` | Comma-separated directory names to skip during `--workspace` discovery. Refused without `--workspace` |
| `--spec <path>` | Explicit spec file, for every command that reads one. It is how `link`, `show`, `impact`, `approve` and `gate` are pointed at a spec, since their positional arguments are ids and paths of code; for the commands that take the spec path positionally it is an equivalent spelling, and giving both a positional and a *different* `--spec` is an error rather than one silently winning |
| `--type <type>` | Link type: `implements` (default) · `verifiedBy` |
| `--id <id>` | Explicit edge id for `link`, or the root id for `skeleton` |
| `--kind`, `--title` | Optional locator hints recorded on the edge by `link` (preserved on `--update` unless re-stated) |
| `--update` | For `link`: replace the external locator of the *existing* edge — matched by `--id` or the derived id — instead of appending, and re-record its baseline entry |
| `--refresh <edge-id> ...` | For `link`: re-record the drift baseline of each edge named — for an artifact that was changed on purpose, or for a link that has no baseline yet. All of the edges or none; the spec file is not touched |
| `--dry-run` | For `migrate`: report the version change, edge count, and size delta without writing anything |

## How arguments are read

Every command declares the arguments it takes, and `rqml` places each word of an
invocation against that declaration before the command reads or writes anything.
A word it cannot place is refused: the command exits `64`, names the argument on
the error stream with its own usage after it, prints nothing on the output
stream, and writes no file.

- **An option that takes no value never takes the word after it.** These are
  `--json`, `--workspace` / `--all`, `--dry-run`, `--update` and `--list`. So
  `rqml check --json other.rqml` checks `other.rqml` and answers in JSON. Such
  an option may be written `--json=true` or `--json=false`; any other value is
  refused.
- **An option that takes a value** is written `--name value` or `--name=value`.
  A value that begins with a dash is written with `=`, as in `--title=-draft-`:
  after `--title` alone, a word that begins with a dash is not taken for the
  value, and the run is refused.
- **`--` ends the options.** Every word after it is a plain argument, so a path
  that begins with a dash can be named: `rqml check -- -odd-name.rqml`. In
  `rqml link --refresh`, every word after it is an edge.
- **An empty word names nothing**, so it is refused wherever it stands: as a
  plain argument, as the value of an option (`--spec=`, `--changed ""`), and as
  a list that holds only commas (`--ignore ,`). A script that gives an empty
  variable for a path or a filter would otherwise run as if the argument was not
  there, on every file and unfiltered.
- **`-h` or `--help` anywhere before a `--`** prints the help and does nothing
  else, whatever the other arguments are.

What is refused:

| Refused | Example |
|---------|---------|
| An option the command does not take | `rqml check --strictnes strict`, `rqml approve REQ-PAY-001 --staus review` |
| An option that takes a value and has none | `rqml approve REQ-PAY-001 --status` |
| An option that takes no value, given one | `rqml check --json=yes` |
| An option given more than once | `rqml check --strictness strict --strictness relaxed` |
| A plain argument too many, or one too few | `rqml check a.rqml b.rqml`, `rqml approve REQ-PAY-001 REQ-PAY-002`, `rqml show` |
| A word that begins with one dash | `rqml migrate -n` |
| An empty argument, an empty value, and a list that names nothing | `rqml gate --changed ""`, `rqml overview --id=`, `rqml check --workspace --ignore ,` |
| `--workspace` with a spec path or `--spec`, and `--ignore` without `--workspace` | `rqml check --workspace .` |
| `rqml gate` with `--changed` and plain paths | `rqml gate --changed src/a.ts src/b.ts` |
| `rqml skeleton --list` with a kind, `--id` or `--json` | `rqml skeleton --list req`; the list is printed as text |
| `rqml link --update` with `--notes`, `--confidence`, `--tags`, `--status` or `--by`, or with a `--type` other than `implements` and `verifiedBy` | a repoint moves the address of a link and leaves the rest of it |
| `rqml link` with a `--type` that is no trace type, or a `--confidence` that is no number from 0 to 1 written as a decimal | `rqml link REQ-PAY-001 src/a.ts --confidence 0x1` |
| A word after `--version` | `rqml --version --json` |
| A `--status` that is none of `draft`, `review`, `approved` and `deprecated`, for `approve` and for `link` | `rqml approve REQ-PAY-001 --status aproved` |
| A `--base-dir` that names no directory that can be read | `rqml check --base-dir packages/cor`, where the directory is `packages/core` |

`--strictness` is taken by `validate` and `status` and has no effect there: it is
accepted so that one set of arguments can be passed to `validate`, `status` and
`check` alike. Its value must still be one of the four levels.

What is judged here is what the words of the invocation show by themselves. A
value that only the spec can judge is judged by the command, after it has read
the spec. For `approve` and `link`, a status of the four that the element does
not take, or an id that the spec does not hold, ends in exit `1` and writes
nothing. For `show` and `impact`, an id that the spec does not hold ends in
exit `64`.

One thing is judged by a look at the disk, after the words and before the
command does anything else: **the directory that `--base-dir` names**. It is
refused where the name names nothing, where it names a file or anything else
that is no directory, where it is a symbolic link that leads nowhere, where the
directory cannot be listed or cannot be entered, and where it cannot be reached
because a directory on the way to it cannot be entered. The refusal names the
directory as it was typed. For `rqml check --base-dir packages/cor`, where the
directory is `packages/core`, its first line is
`rqml: check is given --base-dir "packages/cor", and no directory of that name is there`,
and the usage of `check` follows it.

The name is read as the operating system reads it, part by part. So
`nothere/..` names nothing where `nothere` is not there, although `..` after it
would lead back. One kind of name is read in two ways: where `..` follows a
symbolic link, the operating system goes to the parent directory of what the
link leads to, and the text of the name goes to the directory the link lies in.
Where the two do not lead to one directory the name is refused, since a run
could start from either; where they do, it is taken. On Windows the system
itself takes `..` out of a name by its text before it looks, so there
`nothere\..` is the directory before it and no name is read in two ways.

A symbolic link to a directory is a directory. A directory that is there and
holds no spec is not refused: the search for the spec goes on in its parent
directories, as it always has. Only a directory that is named is judged;
without `--base-dir` a command starts from the directory it is run in.

Where no spec is found, the refusal has the same form, the command first and
its usage after: a spec path that names no file, names a directory, is a
symbolic link that leads nowhere or cannot be reached; a plain path and
`--spec` that name different files; no `.rqml` document found in the base
directory or its parent directories; and several `.rqml` documents in one
directory with no `requirements.rqml`.

Before `@rqml/cli` 0.15.0 a base directory was not looked at. A name that named
nothing was taken for a file that is about to be made, and the search started
from the directory it would lie in. So `rqml check --base-dir packages/cor`
passed on the spec of a parent directory, the spec in `packages/core` was never
read, and `rqml approve` and `rqml link` wrote into the spec that was found.
Only a `--workspace` run refused such a name. A status that is none of the four
ended in exit `1`, and the refusals where no spec is found were one line without
the command and its usage.

Before `@rqml/cli` 0.14.0 very little of this was refused: only `migrate` and
the refresh of a link, which read their arguments themselves, refused an option
they did not know. For the other commands the word after any option was taken
for its value, an option the command did not know was passed over, the last of
a repeated option won, and surplus arguments were dropped. So
`rqml check --json other.rqml` reported on the spec of the working directory, a
mistyped `--strictness` ran the check at the declared level, and
`rqml migrate other.rqml` rewrote `requirements.rqml`. A script that relied on
one of these now fails with exit `64` and a line that says which argument, which
is the point: each of them was a run that did something other than what it was
asked and reported success.

## The agent loop

`validate` and `check` guard the *ends* of a spec-first task. The loop commands
serve the middle — choosing work, reading one artifact, and recording what was
done — so an agent (or a human) never has to hold the whole document in view or
hand-edit trace XML. This is the **Code** and **Verify** half of the
[five-stage development process](../development-process/index.md):

```bash
rqml show REQ-PAY-001                                  # read the requirement: statement,
                                                       # acceptance criteria, trace neighborhood
rqml impact REQ-PAY-001                                # blast radius before touching anything
# … implement …
rqml link REQ-PAY-001 src/payments/capture.ts#capture # record the implements edge
rqml link REQ-PAY-001 test/capture.test.ts --type verifiedBy
rqml check                                             # the gate — must exit 0
```

`link` is the workhorse:

- It appends a schema-valid edge **textually**, as the last element of the trace
  section — XML comments and hand formatting in the spec survive untouched, and
  the new lines get the line ends and the indentation of the document.
- It writes the file **only if the edited document still validates**; otherwise
  nothing changes.
- It derives a deterministic edge id (`REQ-PAY-001` → `E-IMPL-PAY-001`); pass
  `--id` to override.
- For `implements` links it records a **drift baseline**: a content hash of the
  linked artifact, stored in `.rqml/baseline.json` (commit it — see below).
- Where it writes an `implements` link and records **no** baseline, it says so
  on a second line, with the reason and with whether `check` fails on the link
  as it stands. The link is written all the same, and the exit code is `0`: a
  link written before its file is a usual order of work (see [A link without a
  recorded baseline](#a-link-without-a-recorded-baseline)).
- It also **maintains** links as they age: `--update` repoints the existing edge
  in place — same id, same orientation, only the locator changes — and
  `--refresh <edge-id> ...` re-blesses the baseline of each edge named without
  re-stating the URI (see [Drift baselines](#drift-baselines)).
- It reports a link only once the parsed document holds it as you asked, in the
  trace section that the parser reads. Text that only looks like the end of the
  trace section or like the edge (in a comment, a CDATA section or a processing
  instruction) is not taken for it.
- For a link that carries a baseline (an implements link to a file), it refuses,
  and writes nothing, where `.rqml/baseline.json` is there and cannot be read as
  a JSON object — a file left with merge conflict markers, for example. Repair
  the file first: reading it as empty would replace every recorded hash.
- It refuses a spec file that is not UTF-8, and a `file:` address that this
  machine cannot read as the address of a file. Nothing is written in either
  case.
- It works against the **directory of the spec file**, as `check` does, wherever
  you run it. A path you type is read from where you stand (or from
  `--base-dir`), and written into the spec as the address that names the same
  file from the spec's directory: in a subdirectory `src`, `rqml link ./a.ts
  REQ-PAY-001` writes `src/a.ts`. The baseline goes into the
  `.rqml/baseline.json` beside the spec and nowhere else. An identifier, an
  address with a scheme (`file:src/a.ts`) and an absolute path are written as
  you gave them. The new address of `--update` is never an identifier, so a
  bare file name there (`rqml link REQ-PAY-001 capture.ts --update`) is a path
  as well, read from where you stand. In a new link a bare name is an
  identifier, as before: write `./capture.ts` for the file.
  Before 0.12.5 the command used the directory it was run in for
  both, so a link made in a subdirectory named no file the check could find. A
  script that changes into a subdirectory and gives paths as they read from the
  spec's directory must now give them from where it stands, or pass `--base-dir`
  with the spec's directory.

All of this is the library's: `rqml link` calls the operations of
[`@rqml/core/link`](./core.md#a-link-together-with-its-baseline), as the MCP
`rqml_link` tool does.

`approve` changes one attribute and reports what it did only when that is true:

- It changes the status of the element the document **declares** under that id.
  A copy of the element inside an XML comment, a CDATA section or a processing
  instruction is never taken for it, and the tag is found however it is written
  (either kind of quote, a `>` inside an attribute value, several lines).
- Before it reports `draft → approved` it reads its result back: the parsed
  document must differ from the one before in that one status and nothing else.
  If it cannot confirm that, it changes nothing and exits non-zero.
- It writes the file **only if the result validates**, as `link` does. An id
  that names an element without a lifecycle status (an acceptance criterion, a
  glossary term) is refused, and so is an id that is declared twice.

`skeleton` exists so nobody hand-rolls invalid structure. It covers every
authorable element — requirements and trace edges, but equally goals, scenarios,
glossary terms, business rules and entities — so "never invent element shapes"
is advice an author can actually follow:

```bash
rqml skeleton --list                  # every kind, grouped by the section it belongs under
rqml skeleton req --id REQ-PAY-002    # a ready-to-fill <req> with acceptance criteria
rqml skeleton rule                    # a business rule with the boundary examples slot
```

Standard output is the snippet and nothing else, so redirecting it into a file
is safe; the section it belongs under goes to standard error as a hint, and
`--json` returns it as a `section` field alongside the snippet.

`matrix` is the spec-health view: one row per requirement with its status, the
goals it satisfies, the code that implements it, the tests that verify it, and
any coverage warnings — derived from the same coverage pass as `check`, as a
markdown table or `--json`, and filterable by `--status` / `--type` / `--warning`:

```bash
rqml matrix --warning unverified      # requirements still lacking a test
```

## The `check` gate

`rqml check` is the deterministic enforcement gate. It composes XSD + integrity
validation, trace coverage, and implementation drift into a single pass/fail
verdict, and exits **non-zero** only when the document is invalid or has blocking
drift/coverage. Coverage findings block at `strict` and `certified` — including
the lifecycle-aware ones: **approved** requirements with no `implements` link,
and `implements` edges that point at a requirement that is *not yet* approved
(premature implementation).

Integrity validation also covers state machines: an unresolved `initial` state,
a dangling transition endpoint, or an outgoing transition from a `final` state
fails validation at every strictness level.

Because it invokes no language model, the verdict is reproducible — which is what
makes it safe to wire into a save hook, a pre-commit hook, or CI.

```bash
rqml check         # at the level AGENTS.md declares, else standard
echo $?            # 0 = pass
rqml check --strictness strict   # at this level, whatever is declared
```

The declared level is the `## Strictness:` heading that `rqml init` writes into
`AGENTS.md`. `check` uses the nearest `AGENTS.md` that has one, looking in the
spec's directory and then in each parent directory as far as the repository
boundary. The verdict line names that file, and `--json` carries its path in
`strictnessDeclaredIn`. Versions before 0.12.0 did not read the heading and ran at
`standard`; see [Where the level comes from](../ci/index.md#where-the-level-comes-from).

### Drift baselines

`rqml link` records a sha256 hash of each linked artifact in
`.rqml/baseline.json`. `check` compares every `implements` link to a file with
the hash recorded for it, and reports the link as

- **missing** (`missing-implementation`): the file is not there;
- **changed** (`changed-implementation`): its content no longer matches the hash
  recorded at link time;
- **unrecorded** (`unrecorded-implementation`): the file is there and no hash is
  recorded for the link, so there is nothing to compare it with.

Each of the three fails the check at every level, with exit `2`. Commit the
baseline so CI has it:

```bash
rqml link REQ-PAY-001 src/payments/capture.ts   # writes the edge + the baseline entry
git add requirements.rqml .rqml/baseline.json
# later, someone edits capture.ts without touching the spec…
rqml check                                       # ✗ changed-implementation, exit 2
```

When the failure is *unintentional* drift, fix the code or the spec. When the
change is **intentional** — the implementation was legitimately revised, or it
moved — bless it explicitly instead of hand-editing the trace XML or the
baseline file:

```bash
rqml link --refresh E-IMPL-PAY-001                       # content changed: re-record this edge's hash
rqml link REQ-PAY-001 src/payments/charge.ts --update    # artifact moved: repoint the edge + baseline
rqml check                                               # ✓ exit 0
```

Both forms are deliberately **edge-scoped**: nothing else is re-hashed, so
unrelated drift is never silently blessed along the way. `--refresh` takes
several edges in one run, and records the baselines of all of them or of none:
where one cannot be refreshed, the command names each such edge with its reason,
records nothing, and exits non-zero.

```bash
rqml link --refresh E-IMPL-PAY-001 E-IMPL-PAY-002 E-IMPL-PAY-003
```

Every argument of a refresh that is not an option, and not the value of `--spec`
or `--base-dir`, is an edge: before `--refresh` or after it, and also after
`--json`, which takes no value. `--refresh` may stand more than once. The edges
are refreshed and printed in the order they were typed, and an edge named twice
counts once. So that no edge is passed over without a word, the refresh refuses
what it cannot place, as a usage error with exit `64`: an option it does not
read (anything but `--spec`, `--base-dir` and `--json`); `--spec`, `--base-dir`
or `--json` given more than once; `--spec` or `--base-dir` without its value; a
word that begins with one dash; an empty word; and a refresh that names no
edge. `--` ends the options, so every word after it is an edge. Before 0.13.0
the command read one edge and passed the others over without a word.

With `--json`, a refresh of one edge is reported as before, and a refresh of
several as the list of them:

```json
{
  "spec": "/repo/requirements.rqml",
  "mode": "refresh",
  "baselines": [
    { "edgeId": "E-IMPL-PAY-001", "uri": "src/payments/capture.ts", "hash": "…", "scope": "file" },
    { "edgeId": "E-IMPL-PAY-002", "uri": "src/payments/refund.ts", "hash": "…", "scope": "file" }
  ]
}
```

Which of the two it is depends on the number of different edges named. A refresh
that is refused prints its reason on the error stream and no JSON.

#### A link without a recorded baseline

A link has no recorded baseline where it was written before its file existed,
where its entry was taken out of `.rqml/baseline.json`, and where that file is
not there at all — also where a symbolic link in its place leads nowhere.
Whatever the reason, `check` fails on the link, and the finding names the
command that settles it:

```text
error (drift) [unrecorded-implementation]: implements edge "E-IMPL-PAY-001" points at
"src/payments/capture.ts", for which no baseline is recorded, so a change to it cannot
be seen. Run `rqml link --refresh E-IMPL-PAY-001` to record the baseline.
```

Recording the baseline accepts the file as it is now, since there is nothing to
compare it with: read the file first. Each link that is recorded shows as one
new line in `.rqml/baseline.json`.

`rqml link` says when it writes such a link, on a second line:

```text
$ rqml link REQ-PAY-002 src/payments/refund.ts
✓ src/payments/refund.ts —implements→ REQ-PAY-002 (E-IMPL-PAY-002, draft)
! no baseline recorded for E-IMPL-PAY-002: "src/payments/refund.ts" names a file that is not there. rqml check fails on this link as it stands.
```

With `--json` the report then holds `baselineReason` and `checkFails` beside
`baselineRecorded: false`. The reason names what the address holds: a file that
is not there, a directory, a file that cannot be read, or no file on this
machine.

What `check` reports for a link without a recorded baseline depends on the same:

| The address names | `check` reports the link as | What settles it |
|-------------------|------------------------------|-----------------|
| a file that is not there | `missing-implementation` | write the file, then `rqml link --refresh <edge-id>` |
| a file that is there | `unrecorded-implementation` | `rqml link --refresh <edge-id>` (where the file cannot be read, make it readable first) |
| a directory | `unrecorded-implementation`, in words of its own, whatever `.rqml/baseline.json` holds for the edge | repoint the link at a file with `--update`: a directory has no content to record |
| no file on this machine (`https:`, `urn:`) | nothing: the link is not compared | — |

A `verifiedBy` link carries no baseline, so none of this applies to it.

Before 0.13.0 a link without a recorded baseline passed, whatever its file
held. Deleting `.rqml/baseline.json`, or one line of it, switched the comparison
off without a word. A project that has such links fails its first `check` on
0.13.0: see [Upgrading to 0.13.0](../ci/index.md#upgrading-to-0130).

A baseline file that is there and **cannot be read** fails the check, at every
level, with the finding `unreadable-baseline-store` and exit `2`: a file with
merge conflict markers in it, an empty file, JSON that is not an object, a file
that cannot be opened. The finding names the file and the reason. Linked files
that are missing are still reported; nothing is said of the others, since what
they were compared with is not known. `rqml link` refuses the same files, so the
command and the gate agree on what a readable baseline is. Before 0.12.5 the
check took such a file for no baseline, and passed.

An entry the CLI cannot read makes its link `changed-implementation`, whatever
kind of value it is. Before 0.12.5 that held for a text in an unknown form alone:
a number, an object, a list or `null` in the place of an entry was dropped, and
the link passed as one without a baseline.

A baseline file that is **not there** is a store without entries: no finding
speaks of the file, and every link to a file that exists is reported as
`unrecorded-implementation`. That includes a symbolic link in its place that
leads nowhere.

### Fragment scope

A locator may name a fragment: `packages/cli/package.json#bin` says the `bin`
entry is the evidence, not the whole manifest. `rqml link` records that
fragment's content alongside the file hash, so when the file later changes,
`check` can tell the two cases apart:

| Outcome | Means | Blocks |
|---------|-------|--------|
| `changed-implementation` | the evidence itself changed | yes |
| `context-changed-implementation` | the file changed, the named fragment did not | only at `certified` |

That is what stops a routine `version` bump from failing the build on an edge
that was never about the version. Refresh it when convenient to clear the
notice; nothing is waiting on you.

Three rules keep this from weakening the gate:

- The whole-file hash is still the detector. Fragment scope can only ever
  *downgrade* an alarm it has already raised.
- **Only `.json` fragments are interpreted**, as a member name (`#bin`) or an
  RFC 6901 pointer (`#/scripts/build`). TypeScript, JavaScript and XSD
  fragments are used to locate the file and nothing more, so those edges behave
  exactly as they always have.
- Anything uncertain — a fragment that no longer resolves, a file that stops
  being valid JSON, a member declared twice — is reported as drift, not as a
  pass.

A locator with no fragment is never narrowed. That is the point: a requirement
like "no model SDK in the dependency tree" links the whole `package.json`, so
`scripts`, `peerDependencies` and every other channel stay in scope by
construction.

Existing baselines keep working untouched — a bare sha256 still means whole-file
scope — and an edge gains fragment scope the next time you `link` or
`--refresh` it. Do that *after* everything that runs the gate is on a version
that understands it: CI, editor hooks, and contributors' global installs. An
older `rqml` treats the newer entry as drift rather than trusting it, which is
the safe direction, but it will turn the gate red for everyone still on the old
version.

## Exit codes

Stable and documented, so scripts can branch on them:

| Code | Meaning |
|------|---------|
| `0` | success |
| `1` | validation failure (not well-formed, schema-invalid, or integrity error), and a write that is refused for what the spec holds (`approve`, `link`) |
| `2` | check-gate failure (blocking drift or coverage) |
| `64` | usage error: an argument the command cannot place (see [How arguments are read](#how-arguments-are-read)), a value that the words alone show to be wrong (an unknown level of `--strictness`, an unknown link type, status or kind of snippet), a `--base-dir` that names no directory that can be read, a spec that is not found, or an id given to `show` or `impact` that the spec does not hold |

## Examples

```bash
rqml init                       # scaffold requirements.rqml + merge the RQML block into AGENTS.md
rqml validate                   # is the spec structurally valid?
rqml status --json | jq .       # coverage/lint summary as JSON
rqml lint --strictness strict   # the lint findings one by one, at a stricter level
rqml show REQ-PAY-001           # one requirement as markdown (add --json for data)
rqml impact GOAL-CHECKOUT       # everything that traces to/from this goal, transitively
rqml link REQ-PAY-001 src/payments/capture.ts#capture
rqml link --refresh E-IMPL-PAY-001   # bless an intentional change to linked code
rqml skeleton stateMachine      # a valid lifecycle snippet to fill in
rqml check                      # CI gate, at the project's declared level
```

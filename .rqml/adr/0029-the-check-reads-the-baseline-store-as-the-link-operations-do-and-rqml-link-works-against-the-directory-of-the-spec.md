# ADR-0029: The check reads the baseline store as the link operations do, and rqml link works against the directory of the spec

- Status: Accepted
- Date: 2026-12-31
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-CHECK-STORE-READ, REQ-CLI-LINK-SPEC-DIRECTORY, REQ-CORE-CHECK-VERDICT, REQ-CORE-CHECK-LEVELS, REQ-CORE-DRIFT-BASELINE, REQ-CORE-LINK-BASELINE, REQ-LOOP-LINK, REQ-LOOP-RELINK
- Related ADRs: ADR-0019 (the one check function), ADR-0027 (point 10, the store read strictly for a change; point 12, the command keeps its arguments, which stands, and its use of the working directory, which changes here), ADR-0028 (point 3, which edges read the store), ADR-0018 (the forms of an entry), ADR-0012 (one spec for each unit, in its own directory)
- Affected components: core (`check/verdict.ts`, `check/drift.ts`, `edit/link.ts`, `link/index.ts`), cli (`commands/link.ts`), the docs on the command, the library and continuous integration

## Context

A drift baseline is recorded by a link operation and read by the check. The
two do not agree on two things: what a baseline store is when it cannot be
read, and which directory it lies in. Both were tried on the released build
(cli 0.12.4) before anything was changed.

**A store that cannot be read.** The check reads the store with
`loadBaseline`, which answers "none" for every store it cannot read, and
which drops every entry that is not a text. A link without a recorded hash
passes as long as its file exists. With a linked file changed after its
baseline was recorded:

- the check fails while the store is whole;
- it passes with merge conflict markers in the store, with an empty file,
  with a JSON list, `null` or a text in it, with a byte order mark before the
  JSON, with a file that cannot be opened, and with a directory in its
  place;
- it passes where the entry of the changed file's edge is a number, an object
  or `null`.

The link operations read the same file with `readBaselineStore` since
ADR-0027. They refuse each of these stores and say that the file must be
repaired first. So the command that records a baseline stops, and the gate
that depends on it passes. An implements edge whose identifier is
`constructor`, and that has no entry, ends the check with an exception,
because the entries are looked up in a plain object.

**The directory.** The check resolves the address of a link and reads the
store against the directory of the spec file. The library's link operations
do that by default, the MCP link tool does, and the documentation of
`--base-dir` says so. `rqml link` alone passes on the directory it is run in.
In a subdirectory `src` of the spec's directory:

- `rqml link ./a.ts REQ-1` reports "baseline recorded", writes the address
  `./a.ts`, which the check reads as a file beside the spec, and writes a
  second store in `src` that no check reads;
- `rqml link src/a.ts REQ-1` writes the link without a baseline and does not
  say so, and the check then passes however the file changes;
- `rqml link --refresh` is refused for a missing file.

Run from the parent directory with `--spec`, the first of these happens
again. The docs on continuous integration describe both faults as pitfalls
that a reader has to guard against.

## Decision drivers

- A gate that cannot read what it compares against has no verdict to give,
  and "pass" is the one answer it may not give then.
- One reader of the store. Two readers with two ideas of "readable" are how
  the command and the gate came to disagree.
- A missing store keeps its meaning (REQ-CORE-CHECK-STORE-READ). A project
  that never recorded a baseline is not failed by this change.
- The address in a spec means one file, whoever reads it and wherever a
  command is run. A path on a command line means what it means in a shell.
- Run in the directory of the spec, the command writes what it writes today.

## Options considered

### What the check makes of a store it cannot read

1. **Pass, with a warning.** A warning does not stop a merge, and the case is
   the one where a changed file goes unseen.
2. **Report every implements link as changed.** It fails the check, and it
   says something that is not known: most of the files are unchanged, and
   the list would bury the one cause.
3. **Fail with one finding on the store, and judge what needs no store
   (chosen).** A linked file that is missing is still reported. The finding
   names the file and the reason, and its rule name tells it apart from a
   changed file.

### Where the failure shows in the verdict

1. **A fourth part beside validation, drift and coverage.** Every caller that
   reads the three would have to learn of a fourth to see why a check failed.
2. **Drift failed (chosen).** That is what could not be judged, and
   REQ-CORE-CHECK-VERDICT names three parts. The list of drifted links may
   then be empty while drift failed. The finding says why.

### Which reader

1. **Make `loadBaseline` strict.** It is exported and answers "none" by its
   contract; other callers lean on that.
2. **A second strict reader for the check.** Two again.
3. **The check calls `readBaselineStore` (chosen).** `loadBaseline` stays
   exported and unchanged, and the check no longer uses it.

### A path given to rqml link in another directory than the spec's

1. **Refuse**, and tell the user to change directory. Safe, and it stops an
   agent that works from a parent directory of a unit at every link.
2. **Take every path as read from the spec's directory.** That is what the
   address means, and it is not what a path on a command line means: tab
   completion and `./a.ts` give the path from where the user stands.
3. **Read the path from where the command is run and write the address from
   the spec's directory (chosen).** `git add` does the same with a path
   given in a subdirectory.

### Where the rule for a path lies

1. **In the command.** It would need its own copy of what counts as an
   identifier and what as an address with a scheme. The library decides that
   today, and the command already has one copy too many.
2. **One function in the library, which the command calls (chosen).**

## Decision

**The check and the store**

1. **One reader.** The check function reads the baseline store with
   `readBaselineStore`, the reader of the link operations. It reads it once
   for every check that has a spec, also where the document does not parse or
   holds no implements link. `loadBaseline` stays exported as it is.
2. **A store that is not there** is a store without entries. Nothing changes
   for it.
3. **A store that is there and cannot be read** fails the check at every
   level. The result says `fail` and that drift failed, and carries one
   finding: source `drift`, severity `error`, rule
   `unreadable-baseline-store`, and the reader's message, which names the
   file and the reason. Drift is then judged without a baseline: a linked
   file that is missing is reported as before, and nothing is said of a
   file that exists. `rqml check` exits
   as it does for drift, and the MCP check tool returns the same result.
4. **What cannot be read** is what the reader refuses today (ADR-0027, point
   10): a file that cannot be opened, text that is not JSON, JSON that is not
   an object. A byte order mark before the JSON makes it text that is not
   JSON.
5. **An entry** belongs to an edge only where the store holds it under the
   identifier of that edge itself. An entry that is there counts as a
   recorded hash: a text in a known form is compared as before (ADR-0018),
   and every other value makes the link changed, whether it is a text in
   another form, a number, an object, a list, a truth value or `null`.
6. **`detectDrift`** takes a baseline whose entries may be of any kind, and
   reads it by rule 5. A caller that passes texts sees no difference.

**The command and the directory**

7. **`rqml link` names the spec file to the library and no directory.** The
   library's default, the directory of the spec file, is then where the
   address of a link resolves and where the store lies, for a new link, a
   repoint and a refresh. The command writes no store anywhere else.
8. **`--base-dir`** keeps the meaning its documentation gives it: where the
   search for the spec starts. It is also where a path argument is read from.
   Without it, that is the directory the command is run in.
9. **A path argument becomes an address.** A new function of the library,
   `addressFrom` in `@rqml/core/link`, takes an endpoint as it was typed, the
   base directory and the spec's directory. It returns the endpoint as given
   where it is an identifier by its form, where it carries a scheme, where it
   is an absolute path, and where the two directories are the same. Otherwise
   it returns the path that names the same file from the spec's directory,
   with `/` between its parts, with `./` in front where it would otherwise
   read as an identifier, and with its `#fragment` kept. The function reads
   no file. What counts as an identifier and as a scheme is the rule the
   link edit already has, used by both.
10. **The command passes both endpoints of a new link, and the address of a
    repoint, through that function.** It gives the two directories with their
    symbolic links resolved where the directories exist. Run in the spec's
    directory it passes on what was typed.
11. **The MCP link tool and the library's operations do not change.** They
    take an address, not a path from a shell, and already work against the
    spec's directory.

## Consequences

### Positive

- A baseline store with conflict markers in it stops the gate, with a message
  that names the file, where it let every change through.
- The command and the gate cannot disagree on a store: one function reads it
  for both.
- An edge named `constructor` no longer ends the check.
- A link recorded in a subdirectory, or from a parent directory with
  `--spec`, is the link the check reads, with its baseline.
- Nothing changes for a command run in the directory of the spec, for a store
  that can be read, or for a project without a store.

### Negative

- A project whose store cannot be read fails its check from the release on.
  That is the intent, and it will be met first as a build that turns red
  with no change to the code.
- Such a project fails also where it has no implements link, and where no
  linked file has changed.
- Drift can have failed while the list of drifted links is empty. A program
  that reads the list alone has to read the findings as well.
- The reason in the finding holds the words of the JSON reader of the
  runtime, which differ between its versions. The verdict and the rule name
  do not.
- A script that ran `rqml link` outside the spec's directory and gave the
  path as it reads from the spec's directory gets another address than
  before, and a failing check for a missing file where it got a link without
  a baseline. Giving `--base-dir` with the spec's directory keeps its path
  as it is.
- The library gains one exported function.

### Not part of this

- **A link to code with no recorded baseline** passes as long as its file
  exists: with the store deleted, with the entry taken out, or never
  recorded. Closing it fails projects that pass today, so it is a decision
  of its own.
- **`rqml link` does not say when it records no baseline** for a link to
  code. The library's result says why.
- **A store that an earlier version wrote in another directory** stays where
  it is. Nothing reads it, and nothing takes it away.
- **A key written twice in the store** is read as its last value, as JSON
  readers do. A merge can leave that behind without a marker.
- **A file whose path holds a space** cannot be linked: the command refuses
  the space, and the check does not read `%20` in a path as a space.
- **A base directory named to the library or to the MCP tools** is used for
  the link and for the check alike only where the caller names it for both.
- **A path that starts with a drive letter** is read as an address with a
  scheme, as before.
- The command's own rule for which argument of `--update` is the address
  stays as it is.

## Supersession

None. ADR-0027 stands; of its point 12, the command's arguments, output and
exit codes stay, and the directory the command works against changes as
decided here.

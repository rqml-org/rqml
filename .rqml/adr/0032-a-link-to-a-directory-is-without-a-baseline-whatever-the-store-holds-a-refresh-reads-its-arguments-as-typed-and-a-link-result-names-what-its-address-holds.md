# ADR-0032: A link to a directory is without a baseline whatever the store holds, a refresh reads its arguments as typed, and a link result names what its address holds by a value

- Status: Accepted
- Date: 2027-01-01
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-CHECK-UNRECORDED, REQ-LOOP-LINK-UNRECORDED, REQ-CLI-REFRESH-SEVERAL, REQ-CORE-LINK-BASELINE, REQ-CORE-DRIFT-SCOPE, REQ-RELEASE-REPIN
- Related ADRs: ADR-0031 (made exact here in points 3, 5, 6, 7 and 9 of its decision, and changed in point 2), ADR-0027 and ADR-0028 (the link operations and what their results say), ADR-0029 (the check and the baseline store), ADR-0018 (the fail-closed rule for a recorded artifact)
- Affected components: core (`check/drift.ts`, `link/index.ts`), cli (`commands/link.ts`), mcp (`tools.ts`), the release (`scripts/repin-release-baselines.mjs`)

## Context

ADR-0031 decided that a link to code without a recorded baseline fails the
check, that the link operations say when they record none, and that a refresh
takes several edges. The build that followed met places where the record did
not decide. It then passed its tests and a run of planted faults, and an
independent read went through it. The read found the check right in every
state it tried, from the library, the command and the tool, and what the link
operations say of the check true in every case. It found one fault in the
refresh, one reader of the drift list that the build had not looked at, and
one place where the record's own order gave a misleading finding. Each was
reproduced before anything was changed.

What the build met:

- **Where the new parts of a link result belong.** The record says that the
  result of the library names what the address holds and whether the check
  fails (point 5). A result says "no baseline recorded" for four reasons: the
  edge does not exist, the link is of a type that carries none, the content of
  what the address names cannot be recorded, or the baseline store could not
  be written after the spec file was. The record speaks of the third.
- **An argument after an option.** The reader of arguments that every command
  shares gives the word after any option to that option as its value, and
  keeps an option it does not know without a word. In `rqml link --refresh A
  --json B`, the edge `B` became the value of `--json`. In `rqml link
  --refresh A --force B` it became the value of an option nobody reads. Both
  left `B` as it was and said nothing, which is what REQ-CLI-REFRESH-SEVERAL
  rules out.
- **A caller's own resolver.** `detectDrift` takes a function of the caller
  that says what state a link is in. It says nothing of whether the address
  names a directory, and the finding has two wordings (point 3).
- **The old reason.** A link result said `cannot be hashed (missing file or
  non-filesystem URI)` for every case. The record asks for a reason worded for
  the case, so these words are gone from the results and from the messages of
  a refused refresh.

What the independent read found:

- **A repeated option dropped an edge.** The shared reader keeps one value of
  an option. `rqml link --refresh A --refresh B` refreshed `B`, said nothing of
  `A`, and exited with 0. Two words after two `--json` did the same, and so did
  an edge whose identifier is `true` or `false` after `--json`.
- **The release's re-pin script would record a baseline nobody read.** After a
  version bump the script refreshes the baseline of every link in the check's
  drift list whose manifest the bump changed in its version field alone. It
  never read the status. A link without a recorded baseline is now in that
  list, so the script would have recorded one for a file that was never
  accepted by anybody. This repository has no such link today.
- **A directory under an edge that holds an entry.** A repoint from a file to
  a directory leaves the entry of the file (ADR-0028). By the order of
  ADR-0031, point 2, the check then compared the directory with that entry and
  reported `changed-implementation`: "has changed since approval". The command
  that settles a changed file, `rqml link --refresh`, is refused for a
  directory. The acceptance criterion for a directory
  (CRIT-UNRECORDED-DIRECTORY) asks for the finding that says a directory
  cannot be recorded, and names no state of the store.
- **Smaller.** The refresh took `--strictness` without reading it, where the
  docs named three options. The description of the link tool named three of
  the four cases. The website did not show the report of a refresh of several
  edges. The changeset said that the results are unchanged, which holds for
  their values and not for their type.

## Decision drivers

- The command and the tool hold no rule of their own on whether the check
  fails. They pass on what the library says (REQ-LOOP-LINK-UNRECORDED).
- What a link operation says of the check is what a check run right after it
  finds.
- No argument of a refresh is passed over without a word
  (REQ-CLI-REFRESH-SEVERAL).
- A finding names what settles it. A finding whose remedy is refused sends its
  reader the wrong way.
- Recording a baseline accepts a file. Nothing records one for a file that
  nobody read (REQ-RELEASE-REPIN).
- A link that records its baseline, and a link that carries none, are answered
  to the letter as before (ADR-0031, point 8).

## Options considered

### A directory under an edge that holds an entry

1. **Compare it with the entry (ADR-0031, point 2, by the letter).** The
   finding speaks of a changed file, and its remedy is refused.
2. **Keep the status `changed`, with words of its own for a directory.** A
   third wording, and a caller that reads the status still meets a "changed"
   artifact that no refresh can settle.
3. **Take the entry out of the store when a link is repointed to a
   directory.** It changes what a repoint leaves behind (ADR-0028), and does
   nothing for a file that was replaced by a directory of the same name.
4. **Judge a directory before looking for an entry (chosen).** A directory has
   no content that an entry could be the record of, so it is without a
   recorded baseline whatever the store holds.

### Which results carry the two new parts

1. **Every result that records no baseline.** A verifiedBy link would then
   carry them, against point 8 of the record.
2. **Also where the baseline store could not be written.** That case is a
   fault, and the command and the tool report it as an error and have always
   done so. Nothing reads the fields there.
3. **Only where the link carries a baseline and its content cannot be
   recorded (chosen).**

### Whether the check fails on the link

1. **A rule in the link operations**: true for a missing file, a directory and
   a file that cannot be read, false for an address that is no file. It gives
   the same answers today. It would be a second copy of the check's rule, and
   wrong the day the check changes.
2. **The check's own judgement of this one link, against the baseline store
   as the operation left it (chosen).**

### How a refresh finds its edges

1. **From the result of the shared reader, with repairs for each case** (the
   word after `--json`, an unknown option). This was the first build. A
   repeated option cannot be repaired there, since the reader has already
   dropped the first value.
2. **Change the shared reader for every command.** It is the right repair of
   the reader, and a larger matter: every command's arguments would be read
   anew. Recorded as a matter of its own.
3. **The refresh reads its arguments itself, as they were typed (chosen).**

### An argument the refresh cannot place

1. **Leave it.** The word after it is passed over without a word.
2. **Read the word after an unknown option as an edge.** The option itself
   would still be dropped without a word, and an option that belongs to a new
   link (`--type`, `--id`) would lose its value.
3. **Refuse the command (chosen)**, as a usage error that names the argument.

### Where the second line goes

1. **The error stream.** The link was written, and nothing failed.
2. **The output stream, after the first line (chosen).** A script that reads
   the first line reads what it read before.

### What the release's script takes for stale

1. **Every link in the drift list whose manifest the bump changed.** This is
   the fault the read found.
2. **Only a link whose status is `changed`, and the fragment-scoped notice of
   the same (chosen).** Every other status is reported and left alone.

## Decision

ADR-0031 stands, with these parts made exact or changed.

**The check**

1. **A directory** (point 2, changed). A link whose address names a directory
   is without a recorded baseline whatever the baseline holds under its edge.
   The order of judging a link is: an address that is no file on the machine,
   a file that is not there, a directory, no entry, and then the comparison
   with the entry. The finding for a directory is the one of ADR-0031,
   point 3. This holds where a baseline is given; without one, a directory
   that exists is there, as before. A recorded file that was replaced by a
   directory of the same name is reported the same way. A recorded file that
   exists and cannot be read is still `changed`, by the rule of ADR-0018.
2. **A caller's own resolver** (point 3). Where the caller of `detectDrift`
   gives a function that says what state a link is in, a link it calls
   `unrecorded` gets the finding worded for a file. The words for a directory
   are given only where the library itself looks at the file system.
3. **What the tool's check answer does not say** (points 1 and 3). The answer
   of `rqml_check` holds the status of a link and not the words of its
   finding, so it does not tell a directory from a file. A caller learns it
   from the refusal of the refresh, which says that the link names a
   directory. No field is added for it.

**The result of a link operation**

4. **Which results say more** (point 5). A result carries what the address
   names and whether the check fails only where the link carries a baseline
   and its content could not be recorded (`cause: "unhashable"`). Where the
   baseline store could not be written after the spec file was, the result is
   as before, and the command and the tool report an error, as before.
5. **The four cases by value** (point 5). The result names the case in a field
   `artifact`: `missing-file`, `directory`, `unreadable-file` or `not-a-file`.
   The reason in words is: "names a file that is not there", "names a
   directory, and a directory has no content to record; the link has to name a
   file", "names a file that cannot be read", with the system's reason in
   brackets, and "names no file on this machine". Each starts with the address
   in quotes. The words `cannot be hashed (missing file or non-filesystem URI)`
   are no longer in any result or message.
6. **Whether the check fails** (point 5) is the check's own judgement of the
   link, made against the baseline store as the operation left it.
7. **A refused refresh** (point 9). Each edge that a refusal lists carries the
   same `artifact` where the content of what its address names cannot be
   recorded.
8. **The type.** The two new fields are required in the one case that carries
   them. Code that reads a result compiles as before. Code that builds such a
   result itself has to give them.

**The command**

9. **The second line** (point 6) goes to the output stream, after the first.
   It starts with `!` and reads `! no baseline recorded for <edge>: <reason>.`
   followed by `rqml check fails on this link as it stands.` or by `rqml check
   passes this link without comparing it.` It is printed for a new link and for
   a repoint.
10. **The edges of a refresh** (point 9). The refresh reads its arguments as
    they were typed. An edge is the value of `--refresh`, and every other word
    that is neither an option nor the value of `--spec` or `--base-dir`. That
    includes a word before `--refresh` and a word after `--json`, which takes
    no value. `--refresh` may stand more than once. The edges are refreshed
    and printed in the order they were typed.
11. **What a refresh refuses** as a usage error that names the argument (exit
    `64`), with nothing recorded: an option it does not read, which is every
    option but `--spec`, `--base-dir` and `--json`; `--spec` or `--base-dir`
    given twice; and a value for `--json` that is neither `true` nor `false`.
12. **The report of a refresh with `--json`** (point 9). Whether it is the
    report of one edge or the list is decided by the number of different edges
    named. The list is `baselines`, and each entry holds `edgeId`, `uri`,
    `hash` and `scope`, which are the fields of the report of one edge. A
    refused refresh prints its reason on the error stream and no JSON, as
    before.

**The release**

13. **The re-pin after a version bump** takes for stale only a link whose
    status is `changed`, and the fragment-scoped notice of the same. A link
    with any other status, also one it does not know, is named in its output
    and left as it is.

## Consequences

### Positive

- A link to a directory gets one finding, in the same words, in every state
  of the store, and the finding says what settles it.
- One field tells a caller of the library what the address holds, without
  reading words.
- What the command and the tool say of the check cannot differ from the check.
- A refresh either refreshes every edge it was given or says which argument
  it did not take.
- The release records no baseline for a file that nobody read.

### Negative

- A recorded file that is replaced by a directory of the same name is now
  reported as a link without a recorded baseline, where it was reported as
  changed. It fails the check as before.
- A script that ran a refresh with an option the refresh never read now gets
  a usage error. That includes `--strictness`. Before, the option was dropped
  without a word.
- A caller of the library that matched on the old words `cannot be hashed`
  no longer finds them. The field `cause` is as it was.
- The report of a refresh with `--json` has two shapes, one for one edge and
  one for several.
- The refresh reads its arguments by its own small reader, beside the one the
  commands share.
- Through the tool's check answer a link to a directory reads like a link to
  a file until its refresh is refused.

### Not part of this

Seen in the same work and recorded as matters of their own. Each is as it was
before this work.

- The reader of arguments that the commands share gives the word after any
  option to that option, keeps one value of a repeated option, and drops
  unknown options without a word. `rqml check --json requirements.rqml` reads
  the spec path as the value of `--json`.
- An address `./`, which names the directory of the spec file, is read as the
  empty text, so the finding for such a link shows `""` as its address.
- An address whose scheme is written in upper case (`FILE:///…`) is never
  compared, and `rqml link` says of it that it names no file on this machine.
- A `file:` address with a host ends the check with an exception. The link
  operations refuse to write such a link.
- A link to a named pipe makes the check and the refresh wait without end.
- A link to the spec file itself is recorded, and reported as changed by the
  next check, since writing the link changed the file.
- After a repoint to an address that is no file, the entry of the edge stays
  in the store and is never compared again.
- The example in the repository's README shows a first line of `rqml link`
  that the command does not print.

## Supersession

None. ADR-0031 stands as made exact and changed above.

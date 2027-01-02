# @rqml/cli

## 0.15.0

### Minor Changes

- 933ecc6: **Changed:** a command starts from the base directory it was given, or is refused

  `--base-dir` was turned into a path and never looked at. A name that named
  nothing was taken for a file that is about to be made, and the search for the
  spec started from the directory it would lie in. So, on the released build:

  - `rqml check --base-dir packages/cor`, with a letter missing, passed on the
    spec of a parent directory and exited `0`; the spec in `packages/core` was
    never read. `validate`, `status`, `lint`, `overview`, `matrix`, `show`,
    `impact`, `gate`, `migrate` and `link --refresh` did the same;
  - `rqml approve REQ-A --base-dir nothere` approved `REQ-A` in the spec of the
    working directory, `rqml link` wrote a link into it, and `rqml link --refresh`
    recorded a baseline again;
  - the same happened where the name was that of a file, of a symbolic link that
    leads nowhere, and of a directory that cannot be read: a spec in that
    directory on which the check fails was passed over for the spec of its parent
    directory, which passed.

  **A base directory that is named is judged before the command does anything.**
  Where `--base-dir` names nothing, a file or anything else that is no directory,
  a symbolic link that leads nowhere, or a directory that cannot be read, the run
  exits `64`, the error stream names the command and the directory as it was
  typed and shows the usage of the command, nothing is printed on the output
  stream, and no file is written:

  ```text
  $ rqml check --base-dir packages/cor
  rqml: check is given --base-dir "packages/cor", and no directory of that name is there
  usage: rqml check [path] [--strictness <level>] [--json] [--spec <path>] [--base-dir <dir>]
         rqml check --workspace [--ignore <names>] [--strictness <level>] [--json] [--base-dir <dir>]
  ```

  This holds for every command that takes `--base-dir`, also beside a spec path,
  for a `--workspace` run, for `rqml init` (which does not make the directory)
  and for the refresh of a link. A word that cannot be placed is still refused
  first, and `-h` or `--help` still prints the help whatever else is given.

  The name is read as the operating system reads it, part by part: `nothere/..`
  names nothing where `nothere` is not there. A name in which `..` follows a
  symbolic link leads to one directory by the link and to another, or to
  nothing, by its text; where the two do not lead to one directory, it is
  refused. On Windows the system takes `..` out of a name by its text before it
  looks, so neither happens there. A directory that is there and cannot be
  reached, because a directory on the way to it cannot be entered, is refused as
  one that cannot be reached.

  **What stays as it was.** A symbolic link to a directory is a directory. A
  directory that is there and holds no spec is not refused: the search goes on in
  its parent directories. Without `--base-dir` a command starts from the
  directory it is run in, and nothing is asked about it. `@rqml/core` and
  `@rqml/mcp` are unchanged: the search of the library still takes a path that is
  not there for a file that is about to be made, which is what the plugins and
  the MCP server ask it.

  **The refusals where no spec is found have the form of the others**: one line
  that begins with the command, then the usage of the command. The exit status is
  `64` as before. The words changed: `spec file not found`, `is a directory, not
an .rqml file`, `conflicting spec paths`, `multiple .rqml documents` and
  `workspace root is not a directory` are no longer printed; `no .rqml document
found` still is, and the line now names the directory the search started from.
  A spec path that is a symbolic link that leads nowhere, or that cannot be
  reached, is said to be that. A script that matched the old text has to match
  the new one.

  **A `--status` that is none of `draft`, `review`, `approved` and `deprecated`**
  is refused from the words alone, for `rqml approve` and for `rqml link`, with
  exit `64`, where the library refused it with exit `1` after the spec was read.
  A status of the four that the element does not take, and an identifier that
  the spec does not hold, end with exit `1` as before.

  **What a script may have to change.** A step that named a directory which is
  not there was running on another spec than it said; it now fails with a line
  that names the directory. `rqml init --base-dir <dir>` exits `64` where the
  directory is not there; it ended with `1` before, on an error of the runtime.
  No answer in JSON has a new or a changed field, and the exit codes are the same
  four.

## 0.14.0

### Minor Changes

- 7dcd0c7: **Changed:** every command places each argument it is given, or refuses the run

  The commands shared one reader of arguments, and it knew nothing of the command
  it read for. It gave the word after any option to that option, kept an option it
  did not know, kept the last value of an option given twice, and left surplus
  arguments to the commands, which passed them over. Each of these ended in a run
  that did something other than what it was asked and reported success:

  - `rqml check --json other.rqml` checked the spec of the working directory, in
    plain text, and exited `0`; `validate`, `status`, `lint` and `overview` did the
    same, and so did `--workspace` before a path;
  - `rqml migrate other.rqml` rewrote `requirements.rqml` and left `other.rqml` as
    it was, `rqml migrate --dry-run other.rqml` rewrote `requirements.rqml` for
    good, and `rqml matrix other.rqml` reported on `requirements.rqml`;
  - `rqml check --strictnes certified`, one letter short, ran at the declared level
    and passed; `--strictness certified --strictness relaxed` ran at relaxed;
  - `rqml approve REQ-A --staus review` approved `REQ-A`, and so did
    `rqml approve REQ-A --status` with no value; `rqml approve REQ-A REQ-B` approved
    the first and exited `0`;
  - `rqml link REQ-A src/a.ts --typ verifiedBy` wrote an `implements` link and
    recorded its baseline; `rqml link --refresh E-1 --spec` passed `--spec` over.

  Each command now declares the arguments it takes, and each word of an invocation
  is placed against that declaration before the command reads or writes anything.

  **A command works on the spec file it was given.** An option that takes no value
  (`--json`, `--workspace` / `--all`, `--dry-run`, `--update`, `--list`) never takes
  the word after it, so a path after such an option is still the file named. The
  plain argument of `rqml migrate` and of `rqml matrix` is the spec file, as their
  usage has always shown.

  **An argument that cannot be placed is refused.** The run exits `64`, the error
  stream names the command and the argument and shows the usage of the command,
  nothing is printed on the output stream, and no file is written:

  ```text
  $ rqml check --strictnes certified
  rqml: check does not take the option --strictnes
  usage: rqml check [path] [--strictness <level>] [--json] [--spec <path>] [--base-dir <dir>]
         rqml check --workspace [--ignore <names>] [--strictness <level>] [--json] [--base-dir <dir>]
  ```

  Refused from here on, in every command:

  - an option the command does not take;
  - an option that takes a value and has none: no word follows it, or the next
    word begins with a dash;
  - an option that takes no value, given one other than `true` or `false`;
  - an option given more than once (`--workspace` and `--all` are one option);
  - more plain arguments than the command takes, or fewer than it needs;
  - a word that begins with one dash, such as `-n`, and a lone `-`;
  - an empty word: as a plain argument, as the value of an option (`--spec=`,
    `--changed ""`), and as a list that holds only commas (`--ignore ,`). A script
    that gave an empty variable for a path or a filter ran as if the argument was
    not there: `rqml gate --changed ""` judged every requirement, and
    `--base-dir ""` was the working directory.

  And these forms, in which one argument was passed over because of another:

  - `--workspace` with a spec path or with `--spec` (`rqml check --workspace .`),
    and `--ignore` without `--workspace`;
  - `rqml gate` with `--changed` and plain paths;
  - `rqml skeleton --list` with a kind, with `--id` or with `--json` (the list is
    printed as text);
  - `rqml link --update` with `--notes`, `--confidence`, `--tags`, `--status` or
    `--by`;
  - a word after `rqml --version`.

  `rqml link` judges what the words alone show before it looks for the spec, as a
  usage error: a `--type` that is no trace type, and a `--confidence` that is no
  number from 0 to 1 written as a decimal. A blank was written into the spec as
  `confidence="0"` and `0x1` as `1`; both are refused.

  **How to write what is still wanted.** A value that begins with a dash is written
  with `=`: `--title=-draft-`. `--` ends the options, so every word after it is a
  plain argument: `rqml check -- -odd-name.rqml`. `-h` or `--help` before a `--`
  prints the help and does nothing else, as before.

  **What a script may have to change.** A run that gave an option twice, misspelt
  one, or put a path after `--workspace` was doing something other than it said;
  it now fails with a line that says which argument. `rqml migrate` no longer takes
  `--strictness`, which it never read. `--strictness` is still taken by `validate`
  and `status`, where it has no effect, so that one set of arguments can be passed
  to `validate`, `status` and `check` alike; its value must be one of the four
  levels. Every invocation shown in the documentation and in the help text is
  placed as before, and so is every form in which the plugins run the tool.

  The wording of the refusals of `rqml link --refresh` follows the other commands:
  each begins with `link`, and an option given twice is said to be given "more than
  once". The refresh also refuses `--spec` or `--base-dir` without its value, a
  repeated `--json` (the last one won), an empty word, and a word that begins with
  one dash, which it took for the id of an edge. `--` ends its options as it does
  elsewhere: every word after it is an edge.

  The wording of four older usage errors follows the others as well, each with the
  command first and its usage after: an unknown level of `--strictness`, an
  unknown link type, a `--confidence` that is no number, and `rqml skeleton` with
  no kind or an unknown one. A script that matched their text must match the new
  one; the exit code is `64` as before, except that a `--confidence` above 1 is
  now refused as a usage error (`64`) where the library refused it with `1`.

  The help text names every option of every command. No answer in JSON has a new
  or a changed field, and the exit codes are the same four.

## 0.13.0

### Minor Changes

- 1d629d3: **Changed:** `rqml check` fails on a link to code that has no recorded baseline

  The check compares a linked file with the hash recorded for it in
  `.rqml/baseline.json`. Where nothing was recorded for a link, it looked for the
  file only, and passed whatever the file held. So:

  - deleting `.rqml/baseline.json`, or one line of it, switched the comparison off,
    and nothing reported that;
  - a link written before its file got no baseline, and passed for good once the
    file was there;
  - a link to a directory passed whatever changed in the directory;
  - a baseline that was never committed gave a green build that compared nothing.

  An `implements` link whose address names a file or a directory that exists, and
  for which the baseline holds no entry, is now reported as a link without a
  recorded baseline. It fails the check **at every level**, with exit `2`, as a
  missing or a changed file does:

  ```text
    error (drift) [unrecorded-implementation]: implements edge "E-IMPL-PAY-001" points at "src/payments/capture.ts", for which no baseline is recorded, so a change to it cannot be seen. Run `rqml link --refresh E-IMPL-PAY-001` to record the baseline.
  ✗ check fail (standard) — …
  ```

  It holds whatever the reason that there is no entry: none was ever recorded, the
  entry was taken out, or the file is not there. A baseline file that is not there
  gives one such finding for each link to code, and no finding on the file itself.
  In `rqml check --json`, in the result of `check()` and in the answer of the MCP
  `rqml_check` tool the link is in the `drift` list, with `status: "unrecorded"`. No
  answer has a new field.

  Unchanged: a link whose file does not exist is `missing-implementation`. A link to
  an address that is no file on the machine (`https:`, `urn:`) is not compared. A
  `verifiedBy` link carries no baseline. A baseline file that is there and cannot be
  read fails with `unreadable-baseline-store`, and no link is then reported as
  unrecorded, since nothing is known of its entry.

  **A project with such links fails its first check on this version**, with no
  change to its code. Each finding names its edge. Record them, in one run, and
  commit the baseline:

  ```bash
  rqml check                                           # lists each unrecorded edge
  rqml link --refresh E-IMPL-PAY-001 E-IMPL-PAY-002    # the edges the check named
  git add .rqml/baseline.json
  ```

  Recording accepts each file as it is now, since there is nothing to compare it
  with: read the files first. Each link shows as one new line in the baseline file.
  The release before this one records them as well, one edge for each run of
  `rqml link --refresh`, so a build that takes the newest release (`npx -y
@rqml/cli check`) can be prepared before this version reaches it.

  A link to a **directory** has no content to record, and cannot pass any more. Its
  finding says so, and that the link has to name a file. Repoint it with
  `rqml link <REQ-ID> <file> --update`. That holds whatever the baseline file holds
  for the edge: after a repoint from a file to a directory the entry of the file
  stays, and the link is still reported as a link to a directory, not as a changed
  file.

  **New:** `rqml link` and the MCP `rqml_link` tool say when they record no baseline

  Where either writes or repoints an `implements` link and records no baseline, the
  link is written as before, the command exits with `0`, and the answer now says
  that none was recorded, why, and whether the check fails on the link as it stands.
  The command prints it on a second line:

  ```text
  ✓ src/payments/refund.ts —implements→ REQ-PAY-002 (E-IMPL-PAY-002, draft)
  ! no baseline recorded for E-IMPL-PAY-002: "src/payments/refund.ts" names a file that is not there. rqml check fails on this link as it stands.
  ```

  With `--json`, and in the answer of the tool, two fields stand beside
  `baselineRecorded: false`: `baselineReason` and `checkFails`. The reason is worded
  for what the address names: a file that is not there, a directory, a file that
  cannot be read, or no file on this machine. For the last, `checkFails` is false:
  the check does not compare such a link. The first line of the command is as it
  was. A link whose baseline was recorded, and a link that carries none (every type
  but `implements`), are answered as before, with no second line and no new field.

  Before, the command printed the same line as for a recorded link, less the words
  "baseline recorded", and the tool answered `baselineRecorded: false` with no
  reason.

  **Changed:** `rqml link --refresh` takes several edges

  ```bash
  rqml link --refresh E-IMPL-PAY-001 E-IMPL-PAY-002 E-IMPL-PAY-003
  ```

  Every argument that is not an option, and not the value of `--spec` or
  `--base-dir`, is an edge, in the order typed; `--refresh` may stand more than
  once. They are refreshed in one operation, for all of them or for none: where one
  cannot be refreshed, the command names each such edge with its reason, records
  nothing, and exits non-zero. An edge given twice counts once. The command prints
  one line for each edge. With `--json`, one edge is reported as before, and several
  as `{ "mode": "refresh", "baselines": [ … ] }`.

  Before, the command refreshed one edge, said nothing of the others, and exited
  with `0`.

  So that no edge is passed over without a word, a refresh reads its arguments as
  they were typed and refuses what it cannot place, with exit `64`: an option it
  does not read (anything but `--spec`, `--base-dir` and `--json`, so also
  `--strictness`, which it took without a word), `--spec` or `--base-dir` given
  twice, and a value for `--json` other than `true` or `false`. A word after
  `--json` is read as an edge.

  Where an edge cannot be refreshed, the reason is worded for what its address
  names. `"src/a.ts" cannot be hashed (missing file or non-filesystem URI)` is now
  one of `"src/a.ts" names a file that is not there`, `… names a directory, and a
directory has no content to record; the link has to name a file`, `… names a file
that cannot be read (…)` and `… names no file on this machine`.

  **Changed in `@rqml/core`:** a fourth state of a linked artifact, and what a link result says

  `ArtifactStatus` has the new value `"unrecorded"`. `detectDrift` reports it where
  it is given a baseline (also an empty one) that holds no entry for a link whose
  file or directory exists, and puts the link in `drifted`. Without a baseline it
  judges whether the files exist and nothing else, as before. Code that handles each
  value of `ArtifactStatus` has one more to handle. A caller that passes `{}` for
  "no baseline" now gets every link to an existing file as `unrecorded`: leave
  `baseline` out for that.

  `check()` gives `detectDrift` the entries of the store wherever the store can be
  read, also where it is not there. `CheckVerdict.drift` then holds links with
  `status: "unrecorded"`, and `failed.drift` is true.

  `BaselineOutcome`, which the link operations of `@rqml/core/link` return, says
  more where a link carries a baseline and none could be recorded (`cause:
"unhashable"`): `artifact` is what the address names (`"missing-file"`,
  `"directory"`, `"unreadable-file"` or `"not-a-file"`), and `checkFails` is whether
  `check()` fails on the link as it stands. It is the judgement of the check itself,
  against the store as the operation left it. `reason` is worded for the case. The
  edges that a refusal of `refreshBaselines` lists carry `artifact` as well. The
  values the results held before are unchanged. The type is narrower in one place:
  `artifact` and `checkFails` are required where `cause` is `"unhashable"`, so code
  that builds such a result itself, as a stand-in in a test does, has to give them.
  Code that reads a result compiles as before.

### Patch Changes

- Updated dependencies [1d629d3]
  - @rqml/core@0.14.0

## 0.12.5

### Patch Changes

- abb21d6: **Fixed:** `rqml check` passed where the baseline file could not be read

  The check read `.rqml/baseline.json` with a reader that took every file it could
  not read for no file at all. With no baseline, a linked file is only looked for,
  not compared, so a changed implementation passed. That happened with:

  - merge conflict markers left in the file, which is what a merge of two branches
    that each added a link leaves behind;
  - an empty file, or text that is not JSON;
  - JSON that is not an object (a list, `null`, a text);
  - a byte order mark before the JSON;
  - a file that the build may not open, a directory in its place, or a file where
    the `.rqml` directory should be.

  `rqml link` already refused every one of these (since 0.12.4), so the command and
  the gate did not agree on what a readable baseline is. They do now: the check reads
  the file with the reader of the link operations. A baseline file that is there and
  cannot be read fails the check **at every level**, with exit `2` and one finding
  that names the file and the reason:

  ```text
    error (drift) [unreadable-baseline-store]: the baseline store /repo/.rqml/baseline.json cannot be read as JSON (…); repair the file first
  ✗ check fail (standard) — …
  ```

  Linked files that are missing are still reported. Nothing is said of the others:
  what they were compared with is not known. The failure does not depend on whether
  any linked file changed, so a project whose baseline file was already broken will
  see its first run on this version fail. Repair the file, most often by resolving
  the merge that left its markers in it. Do not delete it: a baseline file that is
  not there is a project that has recorded no baseline, as before, and passes.

  An entry of the file that is not a text was dropped by the old reader, so the link
  it belongs to passed as one without a baseline. A number, an object, a list, `true`
  or `null` in the place of an entry now makes that link `changed-implementation`, as
  a text in an unknown form already did.

  An edge whose identifier is the name of something every object has (`constructor`,
  `toString`) and that has no entry was compared with that inherited value, and
  `rqml check` ended with an exception. An edge now has an entry only under its own
  identifier.

  The MCP `rqml_check` tool returns the same verdict. Its answer names the links that
  drifted and holds no other finding, so it gains one field, `baselineStore`, that
  carries the finding where the baseline file cannot be read. The field is absent in
  every other answer.

  **Fixed:** `rqml link` in a subdirectory wrote a link that the check could not find

  `rqml check` resolves a link and reads the baseline against the directory of the
  spec file. `rqml link` used the directory it was run in for both. Run in a
  subdirectory `src` of the project:

  - `rqml link ./a.ts REQ-1` wrote the address `./a.ts` and printed "baseline
    recorded". The baseline went into a new `src/.rqml/baseline.json` that no check
    reads, and the check then reported the file as missing.
  - `rqml link --refresh <edge>` was refused, since the address of the edge named no
    file from there.
  - From the parent directory with `--spec p/requirements.rqml`, a link to
    `p/src/a.ts` was written with that address and its baseline beside the wrong
    directory.

  The command now works against the directory of the spec file, wherever it is run
  and whatever `--base-dir` names. A path given to it is read from where you stand
  (the working directory, or `--base-dir`) and written into the spec as the address
  that names the same file from the spec's directory: `./a.ts` typed in `src` is
  written as `src/a.ts`. The baseline goes into the `.rqml/baseline.json` beside the
  spec, and no other file is written. This holds for a new link, for `--update` and
  for `--refresh`.

  Written as given, as before: an identifier, an address with a scheme
  (`file:src/a.ts`, which is resolved against the spec's directory), and an absolute
  path. Run in the directory of the spec file, the command writes what it wrote
  before.

  The new address of `--update` is never an identifier, so a bare file name there
  (`rqml link REQ-1 index.ts --update`) is read as a path from where you stand, like
  any other. In a new link a bare name is an identifier, as before.

  The two directories are taken by the names they have on disk. A spec named through
  a symbolic link to its directory, and a directory typed in other letters on a file
  system that does not tell upper and lower case apart, give the same address and the
  same baseline as the directory's own name.

  One habit has to change. A script that changes into a subdirectory and gives paths
  as they read from the spec's directory (`cd src && rqml link src/a.ts REQ-1`) wrote
  a link without a baseline until now, which the check never compared. The same line
  now names `src/src/a.ts`, and the check reports that file as missing. Give the path
  from where the script stands, or pass `--base-dir` with the spec's directory.

  A `.rqml/baseline.json` in a directory without a spec is a leftover of the earlier
  behaviour. Nothing reads it, and it can be deleted.

  **New:** `addressFrom` in `@rqml/core/link`, and `readBaselineStore` in the main entry

  ```ts
  import { addressFrom } from "@rqml/core/link";

  addressFrom("./a.ts", "/work/p/src", "/work/p"); // "src/a.ts"
  ```

  `addressFrom(endpoint, fromDir, specDir)` writes a path that was typed in one
  directory as the address from another. It reads no file, keeps a `#fragment`, puts
  `./` in front of a bare file name (which would otherwise read as an identifier),
  and returns an identifier, an address with a scheme and an absolute path as given.
  With `{ external: true }` as a fourth argument, a bare file name is read as a path:
  that is for a text known to name a file, as the new address of a repoint does.
  The link operations of the library and the MCP `rqml_link` tool are unchanged: they
  take addresses from the spec's directory, as they did.

  `readBaselineStore(baseDir)` is the reader that the check and the link operations
  share. It tells a store that is not there (`{ ok: true, present: false }`) from one
  that cannot be read (`{ ok: false, error }`). `detectDrift` now takes a baseline
  whose entries may be of any kind, so the `entries` of that result can be passed to
  it as they are. `loadBaseline` is unchanged: it still answers `undefined` for both
  cases and leaves out entries that are not texts, and the check no longer uses it.

  A symbolic link that leads nowhere, in the place of the baseline file, is a file
  that is not there: the check passes as for a project without a baseline, and
  `rqml link` creates the file that the link names.

- Updated dependencies [abb21d6]
  - @rqml/core@0.13.0

## 0.12.4

### Patch Changes

- ce6fe86: **Fixed:** a link could be reported that was not there

  `rqml link`, the MCP `rqml_link` tool and the library's `appendTraceEdge` and
  `updateTraceEdge` found their place in a spec by searching its text. In a valid
  spec that search could land on text that only looked like markup:

  - A CDATA section or a processing instruction after the trace section that held
    `</trace>` took the new edge. The command printed its success line and exited 0,
    and the parsed document had no such link.
  - A copy of an edge in a CDATA section or a processing instruction, standing before
    the edge, was repointed in its place. `rqml link --update` printed "updated,
    baseline recorded", the real edge still named the old file, and `rqml check`
    passed.

  The link edits now go through the element edits that came with 0.11.0. They work
  on the trace section and on the edge that the parsed document has, and a link is
  reported only after the parsed result was read back: one more edge that reads as
  the request asked, or the named edge with its new address, and every other edge as
  it was. An edit that cannot be confirmed is refused with its reason and returns no
  text.

  Spellings that were refused, or handled wrongly, are now handled:

  - an edge whose `id` stands in single quotes, and an edge with a `>` inside an
    attribute value, can be repointed;
  - a trace section written as `<trace/>` gets its first edge;
  - a closing tag written `</trace >` no longer leads to a second trace section;
  - in a spec with CRLF line ends, the new lines get CRLF as well, also inside
    notes of several lines, and the indentation step of the document.

  A kind, a title and an author are written on one line: every run of white space
  in them becomes one space, as an XML reader takes a line break in an attribute.

  A repoint now changes the address and nothing else in the edge. The attributes keep
  their order, and no kind hint is added where the edge had none. A kind or a title
  changes only where the request gives one. `edgeXml` in the result of
  `updateTraceEdge` is the text of the whole edge.

  A spec with two trace sections is refused by a new link; the schema allows one.

  **Fixed:** `rqml link` rewrote a spec file that is not UTF-8

  A spec stored in another encoding was read as UTF-8 and written back, so every
  byte that is not UTF-8 came back as another character, anywhere in the file, under
  a success line. The link operations now refuse such a file and write nothing. A
  refresh, which never writes the spec, still works on it.

  **Fixed:** a `file:` address that the machine cannot read was written

  `rqml link file://src/a.ts REQ-1` (a slip for `file:src/a.ts`) wrote the edge and
  then failed, and every later `rqml check` of that spec failed with an exception.
  The link is now refused with the reason, and nothing is written.

  **Fixed:** `rqml link` replaced a baseline file that it could not read

  Where `.rqml/baseline.json` could not be read as JSON, for example with merge
  conflict markers left in it, a new link wrote a new file that held the new entry
  alone. Every other recorded hash was lost without a word. For a link that carries
  a baseline (an implements link to a file) the operations now refuse, write neither
  file, and say that the baseline file must be repaired first. A link that carries
  none is written as before, and the baseline file is not read for it. A baseline
  file that is not there is no fault: it is created with the first entry. An entry
  in a form that this version does not know is kept.

  **New:** `@rqml/core/link`, a link together with its baseline

  The order of the steps (edit, validate, hash the linked file, write the spec, write
  the baseline) was held twice, in the command and in the MCP server. It is now in
  the library, in an entry of its own, and both call it:

  ```ts
  import {
    recordLink,
    repointLink,
    refreshBaselines,
    removeLink,
  } from "@rqml/core/link";
  ```

  - `recordLink(target, request)` appends the edge and records the baseline of the
    linked file where the edge carries one.
  - `repointLink(target, request)` replaces the external locator and records the
    baseline of the file it names now.
  - `refreshBaselines(target, edgeIds)` re-records the baseline of one edge or of
    several in one call. Several are recorded for all of them or for none: where one
    is not an implements edge with an external locator, or its file cannot be read,
    nothing is recorded and the result names each such edge with its reason. The spec
    file is never written.
  - `removeLink(target, request)` takes the edge out of the spec file and its entry
    out of the baseline file. Until now nothing removed an entry, so an edge written
    later under the same id was compared with the old hash.

  `target` is the path of the spec file and, where it differs from the spec's own
  directory, the directory that code links resolve against. Each operation settles
  all that can be known before it writes anything, then writes the spec, then the
  baseline file. It changes the entries of the edges it was given and no other. None
  throws for a refusal: the result says what was done, for each edge whether a
  baseline was recorded (with the value, or the reason why not), and the validator's
  findings where the edited document would not validate. Where a file is the reason
  for a refusal, `cause` says which (`spec-not-read`, `spec-not-written`,
  `store-not-read`, `store-not-written`). A baseline file that cannot be written
  after the spec was written is part of the result as well: the link stands, no
  baseline was recorded, and the reason is given (`cause: "store-not-written"`).
  Where a repoint names a file that is not there, the baseline recorded for the edge
  before stays, and the result says so.

  The main entry gains `removeTraceEdge`, the edit on the text alone, beside
  `appendTraceEdge` and `updateTraceEdge`. It also takes out the `traceEdge` of a
  2.0.1 document.

  `rqml link` and `rqml_link` keep their arguments, their output and their exit
  codes. A spec file that cannot be read or written, and a baseline file that cannot
  be written, still end the command with a failure and the tool with an error; the
  messages now name the file, and say that the link is written where it is. They do
  not offer the removal or the refresh of several yet.

- Updated dependencies [ce6fe86]
  - @rqml/core@0.12.0

## 0.12.3

### Patch Changes

- Updated dependencies [0144a6a]
  - @rqml/core@0.11.0

## 0.12.2

### Patch Changes

- d8c3e0a: **Packages name their source repository, and releases carry provenance**

  Each package's manifest now names the repository and the directory it is built from.

  From this release on, versions are published by the release workflow under the run's
  own short-lived identity (npm trusted publishing), not with a stored token. The
  registry attaches to each version a provenance statement: the repository, the
  workflow and the commit it was built from. `npm audit signatures` verifies it for
  anyone who installs.

  Nothing changes in what the packages do.

- Updated dependencies [d8c3e0a]
  - @rqml/schema@0.2.3
  - @rqml/core@0.10.2

## 0.12.1

### Patch Changes

- 6a5190c: **Fix:** `rqml approve` could report an approval that had not happened

  The status change found a requirement's opening tag with a pattern over the raw
  text of the spec. Three faults followed:

  - A copy of the tag that stood before the real one, inside an XML comment, a CDATA
    section or a processing instruction, took the change. The command printed
    `deprecated → approved` and exited 0, and the requirement itself stayed `draft`.
  - A valid spec that writes the tag with single quotes, or with a `>` inside an
    attribute value, was refused.
  - Naming an acceptance criterion wrote a `status` attribute that the schema does not
    allow. The command reported success and left a file that no longer validates.

  The status change now finds the element that the parsed document declares, in every
  well-formed spelling of its tag. It reports success only after it has read its
  result back: the parsed result must differ from the parsed input in that one status
  and in nothing else. `rqml approve` and the MCP `rqml_approve` tool write the file
  only if the result validates, as `rqml link` does. The previous status they report
  is the one the parsed document declared.

  Two things that went through before are now refused:

  - **An id that is declared twice.** The earlier version changed the first of the two
    and reported success.
  - **A spec that does not validate.** Repair it first; `rqml approve` then works as
    before. `rqml link` already behaves this way.

  An id that names an element without a lifecycle status, such as an acceptance
  criterion, is refused with the reason. So is a tag that the parser lets through
  although it is not well-formed (a bare quoted string or an attribute without a value
  inside the tag).

  `setStatus` in `@rqml/core` keeps its signature and gives every caller the same
  guarantees. The decision is recorded in ADR-0020 and ADR-0021.

- Updated dependencies [6a5190c]
  - @rqml/core@0.10.1

## 0.12.0

### Minor Changes

- ac801ee: **Behaviour change:** a plain `rqml check` runs at the strictness level the project declares

  `rqml init` writes a `## Strictness:` heading into `AGENTS.md`, and the editor and
  agent plugins gate at that level, but `rqml check` without `--strictness` ran at
  `standard` whatever the heading said. A project that declared `strict` was gated at
  `strict` in the editor and at `standard` in its build, with nothing to show it.

  Without `--strictness`, `rqml check` now uses the nearest `AGENTS.md` that declares a
  level, looking in the spec's directory and then in each parent directory as far as
  the repository boundary. With `--workspace`, each spec gets the level declared for its
  own directory. The MCP `rqml_check` tool does the same when `strictness` is left out.

  - **Your project declares `strict` or `certified`:** a check that passed can now
    fail, on findings that level already asked for. Pass `--strictness standard` to
    keep the earlier verdict.
  - **It declares `standard` or `relaxed`, or nothing:** the verdict is the same as
    before.
  - **You pass `--strictness`:** nothing changes, the output included.

  When the level was declared, the verdict line names the file, as in
  `check fail (strict, declared in AGENTS.md)`, and the JSON report and the
  `rqml_check` result carry its path in `strictnessDeclaredIn`.

  **New in `@rqml/core`:** one function gives the gate's verdict. `check`, from the new
  entry point `@rqml/core/check`, takes a project directory or a document's text, and a
  strictness level. The CLI and the MCP server both call it, in place of a copy each of
  the rules for what fails at which level. `declaredStrictness` and `resolveStrictness`
  read the declared level, and `STRICTNESS_LEVELS`, `isStrictnessLevel` and
  `strictnessInText` go with them.

  `rqml_check` now refuses a `strictness` that is not one of the four levels. It used to
  treat an unknown one like `standard`.

### Patch Changes

- Updated dependencies [ac801ee]
  - @rqml/core@0.10.0

## 0.11.0

### Minor Changes

- b73dcbb: Fragment scope: tell "the evidence changed" from "the file around it changed"

  A drift baseline hashes the whole file a locator points at, so a routine version
  bump in `packages/cli/package.json` failed the build on an edge whose declared
  evidence was `#bin`. Four consecutive releases reddened the gate on the same
  three edges, and no re-pin in a full working session caught an unintended
  change — a gate whose red is usually noise teaches its readers to re-pin without
  reading.

  `rqml link` now records the content of a locator's `#fragment` alongside the
  file hash, and `check` reports a file that changed around unchanged evidence as
  `context-changed-implementation`: advisory at every level except `certified`,
  where the whole file is the evidence an auditor reads. The JSON report and
  `rqml_check` gain a `contextChanged` list beside `drift`.

  The whole-file hash is still the detector — fragment scope can only _downgrade_
  an alarm it already raised, never suppress one. Only `.json` fragments are
  interpreted (a member name, `#bin`, or an RFC 6901 pointer, `#/scripts/build`);
  TypeScript, JavaScript and XSD fragments keep whole-file evidence exactly as
  before, and any uncertainty — an unresolvable fragment, a file that stops being
  valid JSON, a member declared twice — is reported as drift. A locator with no
  fragment is never narrowed, so a requirement linked to a whole manifest keeps
  every dependency channel in scope by construction.

  Existing baselines need no migration: a bare sha256 still means whole-file
  scope, and an edge gains fragment scope the next time it is linked or refreshed.
  Refresh only once every gate — CI, editor hooks, global installs — is on this
  version: an older `@rqml/core` treats a fragment-scoped entry as drift rather
  than trusting it, which is the safe direction but turns the gate red until it
  is upgraded.

  `ArtifactStatus` widens by one member, `context-changed`; consumers that switch
  on it exhaustively will want a case for it.

- 89f84c2: `skeleton` covers every authorable element, and says where each one goes

  "Never invent element shapes" is the rule agent guidance gives, and with four
  skeleton kinds it forbade most of the tagset without offering an alternative.
  The elements left uncovered were the ones agent-authored specs stopped using —
  their content reappearing as prose in `<notes>`, where `check`, `matrix` and
  `impact` cannot see it.

  Sixteen kinds join `req`, `edge`, `testCase` and `stateMachine`: `goal`,
  `qgoal`, `obstacle`, `goalLink`, `scenario`, `misuseCase`, `edgeCase`, `term`,
  `actor`, `stakeholder`, `constraint`, `policy`, `decision`, `risk`, `entity`
  and `rule` — every authorable element of the goals, scenarios, catalogs and
  domain sections. Generation is pull-based, so a kind nobody asks for costs
  nothing.

  Each kind now declares the section its snippet is valid in, because with twenty
  kinds "where does this go?" stops being obvious from the element name. New
  `skeletonSection(kind)` in core returns the parent chain (`catalogs/glossary`,
  `domain/businessRules`, …). `rqml skeleton --list` enumerates every kind grouped
  by destination, and an unknown kind prints the same list instead of an
  unreadable twenty-way usage line. `rqml_skeleton` returns `section` beside
  `snippet`.

  CLI standard output is unchanged — the snippet alone, so redirecting into a file
  stays safe. The destination goes to standard error as a hint, and `--json`
  carries it as a field.

  Existing kinds, ids and output are untouched; this is additive.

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

- Updated dependencies [8d7a49a]
- Updated dependencies [b73dcbb]
- Updated dependencies [89f84c2]
  - @rqml/schema@0.2.2
  - @rqml/core@0.9.0

## 0.10.0

### Minor Changes

- fdf72c9: Lint now checks that ADR references still resolve.

  Referential integrity covers trace edges, but an ADR's citations are prose:
  rename or retire a requirement and every record arguing about it silently
  becomes a lie — the rationale survives, its subject does not.

  `rqml lint` (and `rqml status`) now report an Architecture Decision Record whose
  `Decision ID` or `Related requirements` header field names an identifier the
  spec does not declare. The finding carries the record, the line, and the
  remedies.

  The rule is deliberately narrow, because an audit of a seven-repo corpus found
  two real dangling references against twenty-eight correct citations. It does
  not inspect:

  - **Superseded or rejected records** — their references to retired ids are
    accurate history, and "fixing" them would falsify the record.
  - **Body prose** — it carries historical citations and cross-repo mentions.
  - **Examples** — `from="REQ-A" to="GOAL-B"` is syntax, not a reference.
  - **Qualified ids** — `REQ-HOOK-PREIMPL (rqml-claude, rqml-codex)`, the
    established convention for "this one lives elsewhere".

  New in `@rqml/core`: `lintAdrReferences`, `citationsInField`, `isRetiredRecord`,
  and a `LintOptions.adrDir`. The rule runs only when a caller supplies that
  directory, so in-memory consumers (an inlined document, the MCP server) are
  unaffected.

### Patch Changes

- Updated dependencies [fdf72c9]
  - @rqml/core@0.8.0

## 0.9.2

### Patch Changes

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

- 3bcf6a9: Fix `--spec` being silently ignored by `validate`, `check`, `status`, `lint`,
  and `overview`.

  Those commands take the spec path positionally and read it only from there, so
  `--spec` was dropped and the command fell back to discovery. `rqml validate
--spec broken.rqml` reported `✓ requirements.rqml is valid` and exited 0 —
  success for a document it never opened.

  `--spec` is now resolved centrally, so it works for every command. Passing both
  a positional path and a _different_ `--spec` is an error rather than one
  silently taking precedence.

- Updated dependencies [4c1f0fa]
- Updated dependencies [fa145af]
  - @rqml/schema@0.2.1

## 0.9.1

### Patch Changes

- 4d889e4: `--help` and unrecognized flags can never rewrite a spec.

  `rqml migrate --help` silently migrated the discovered spec in place instead of
  printing help: `-h`/`--help` was only recognized in the command position, so the
  flag fell through to a command that takes no required positional, which then
  discovered a spec and wrote it.

  - `-h`/`--help` anywhere in a command's arguments is now intercepted before
    dispatch — prints usage, exits 0, touches no file. This applies to every
    command, not just `migrate` (`rqml check --help` and friends previously ran
    the command).
  - `rqml migrate` now rejects unrecognized flags with a usage error rather than
    ignoring them, so a mistyped option cannot fall through to a write.

  Bare `rqml migrate` still discovers and migrates — typing the command is
  explicit intent; the guards only cover input the CLI does not understand.

## 0.9.0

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

### Patch Changes

- Updated dependencies [d2f9678]
  - @rqml/schema@0.2.0
  - @rqml/core@0.7.0

## 0.8.0

### Minor Changes

- f208eca: `rqml init` now merges a managed RQML block into an existing `AGENTS.md` instead
  of skipping the file. The block is delimited by `<!-- BEGIN RQML -->` /
  `<!-- END RQML -->` markers: `init` creates the file from it when absent, appends
  it when the file exists without one, and refreshes it in place on re-runs. Text
  outside the markers is never touched, the merge is idempotent, and a strictness
  level the project already declares is preserved across a refresh. This lets a
  repository that already has an `AGENTS.md` (common with Codex) adopt RQML without
  losing its existing guidance (REQ-CLI-INIT-MERGE, ADR-0016).

## 0.7.1

### Patch Changes

- 596c119: Docs: sync the published `@rqml/cli` and `@rqml/mcp` package READMEs with the
  shipped surface. The CLI README now lists the `rqml lint` command, the
  `--workspace`/`--all` and `--ignore` flags, and the nearest-wins spec resolution;
  the MCP README lists the `rqml_discover` tool and the `file` input. (The READMEs
  are what npm displays; they had drifted behind the 0.6.0/0.7.0 features.)

## 0.7.0

### Minor Changes

- b00a27f: Add a `rqml lint` command that runs `@rqml/core`'s semantic lint over the resolved
  spec and reports the findings, with severities scaled by `--strictness`. It exits
  non-zero when any finding is an error — so `rqml lint --strictness strict` is a
  usable document-quality gate — and zero otherwise. Linting was previously reachable
  only via `rqml status`/`rqml check`.

## 0.6.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [1ce372d]
  - @rqml/core@0.6.0
  - @rqml/schema@0.1.4

## 0.5.0

### Minor Changes

- 5292f71: Add the rest of the interactive-RQML capabilities (2–5).

  - **Spec overview (cap 5):** `@rqml/core` `projectOutline` scopes the document outline by section or id; `rqml overview` (CLI) and `rqml_overview` (MCP) render the whole spec or a subset as markdown + JSON.
  - **Status transition / approve (cap 4):** `@rqml/core` `setStatus` performs a textual, comment-preserving status edit; `rqml approve` (CLI) and `rqml_approve` (MCP) transition a requirement's lifecycle status as an explicit-intent write.
  - **Approval gate (cap 3):** `@rqml/core` `approvalGate` flags implementation linked to non-approved requirements; `rqml gate` (CLI, exit 2 when blocked) and `rqml_gate` (MCP) expose it so editor/agent/CI hooks can block — no language model in the verdict path.
  - **MCP data-plane boundary (cap 2):** the server advertises only the `tools` capability and depends on no optional MCP client feature, keeping every capability reachable on tools-only hosts at CLI parity.
  - The bundled `AGENTS.md` template and the website tooling docs document the new commands and tools.

### Patch Changes

- Updated dependencies [5292f71]
  - @rqml/core@0.5.0
  - @rqml/schema@0.1.3

## 0.4.1

### Patch Changes

- 2f765a3: Republish the CLI so `rqml init` scaffolds the matrix-aware `AGENTS.md`. The CLI bundles the template from `@rqml/schema` (`tsup` `noExternal`), so it needs a rebuild to pick up the 0.1.2 template that documents `rqml matrix`.
- Updated dependencies [33ac705]
  - @rqml/schema@0.1.2

## 0.4.0

### Minor Changes

- 2c75dfd: Add the traceability matrix as a first-class read surface.

  - **@rqml/core**: `buildMatrix(doc, filter?)` derives a per-requirement matrix — status, upstream goals, implementing code, verifying tests, verification/implementation status, and coverage warnings — from the trace graph and coverage report, with `matrixToMarkdown()` and an optional `status`/`type`/`warning` filter. Derived once in the engine so every surface renders one source.
  - **@rqml/cli**: new `rqml matrix` command (markdown or `--json`, with `--status`/`--type`/`--warning` filters).
  - **@rqml/mcp**: new `rqml_matrix` tool returning the matrix as structured data plus a markdown table — at parity with the CLI and tools-only (no resources or elicitation).

### Patch Changes

- Updated dependencies [2c75dfd]
  - @rqml/core@0.4.0

## 0.3.0

### Minor Changes

- ee580a4: Trace links are now maintainable, not just creatable: `rqml link --update`
  repoints an existing edge's external locator (refreshing its drift baseline),
  and `rqml link --refresh <edge-id>` re-records the baseline to bless an
  intentional implementation change — no more hand-editing trace XML or
  baseline.json. The MCP `rqml_link` tool gains the same `update` and `refresh`
  modes, and @rqml/core exports the new `updateTraceEdge` primitive.

### Patch Changes

- 78aaf74: `rqml --version` (and the MCP server's declared version) now report the real
  installed package version instead of a hardcoded constant that went stale on
  release: 0.2.0 shipped while `--version` still printed 0.1.0.
- Updated dependencies [ee580a4]
  - @rqml/core@0.3.0

## 0.2.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [b374d8c]
  - @rqml/core@0.2.0
  - @rqml/schema@0.1.1

## 0.1.1

### Patch Changes

- 5d41e7a: Fix path-less `rqml check`/`validate`/`status` mistaking the `.rqml/` directory for
  the spec file, which threw `EISDIR: illegal operation on a directory, read`.
  Auto-detection now considers only regular files, so the `.rqml/` governance
  directory is ignored, and an explicit directory path is rejected with a clear
  message instead of `EISDIR`.

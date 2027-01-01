---
"@rqml/core": minor
"@rqml/cli": minor
"@rqml/mcp": minor
---

**Changed:** `rqml check` fails on a link to code that has no recorded baseline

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

---
"@rqml/core": minor
"@rqml/cli": patch
"@rqml/mcp": patch
---

**Fixed:** `rqml check` passed where the baseline file could not be read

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

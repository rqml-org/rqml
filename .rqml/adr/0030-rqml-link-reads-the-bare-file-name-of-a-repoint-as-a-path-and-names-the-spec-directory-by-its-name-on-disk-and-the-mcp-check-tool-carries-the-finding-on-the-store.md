# ADR-0030: rqml link reads the bare file name of a repoint as a path and names the spec's directory by its name on disk, and the MCP check tool carries the finding on the store

- Status: Accepted
- Date: 2026-12-31
- Classification: derived_from_requirements
- Related requirements: REQ-CORE-CHECK-STORE-READ, REQ-CLI-LINK-SPEC-DIRECTORY, REQ-CORE-CHECK-VERDICT, REQ-LOOP-RELINK
- Related ADRs: ADR-0029 (made exact here in points 2, 3, 4, 6, 9 and 10 of its decision, and changed in point 7), ADR-0027 (the reader of the baseline store, point 10), ADR-0019 (the one check function and what the tool returns of it)
- Affected components: core (`link/index.ts`, `check/verdict.ts`, `check/drift.ts`, `index.ts`), cli (`commands/link.ts`), mcp (`tools.ts`)

## Context

ADR-0029 decided that the check reads the baseline store as the link
operations do, and that `rqml link` works against the directory of the spec
file. The build that followed met places where the record did not decide. It
then passed its tests and a run of planted faults, and an independent read
found two faults in `rqml link` and some smaller things. Each was reproduced
before anything was changed. The check gave the same answer in every state
the read tried, from the library, the command and the tool.

What the build met:

- **The MCP check tool had nowhere to put the finding.** The record says that
  the tool "returns the same result" (point 3). The tool's answer holds the
  verdict, the level, whether the document is valid, the links that drifted
  and the coverage. It holds no findings. With a store that cannot be read
  the answer was a failure with no reason. The requirement asks that the
  check by the tool carries a finding that names the store file and the
  reason.
- **A caller of `detectDrift` could not get the entries.** The record lets
  `detectDrift` take entries of any kind (point 6) and keeps `loadBaseline` as
  it is, which leaves out every entry that is not a text. The reader that
  tells a store that is not there from one that cannot be read was not
  exported. The record's consequences speak of one new exported function;
  with this there are two.
- **A directory typed in other letters than it has.** On a file system that
  does not tell upper and lower case apart, `--base-dir P/SRC` for a
  directory stored as `p/src` gave the address `SRC/a.ts`. It names the file
  on that machine and on no machine that tells the letters apart, which a
  build service usually is.

What the independent read found:

- **A repoint with a bare file name named another file.** In the
  subdirectory `src`, `rqml link REQ-A index.ts --update` wrote the address
  `./index.ts`, which is the file of that name beside the spec, recorded that
  file's hash, and the check passed. The record returns a token of the form of
  an identifier as given (point 9), and the build did that to the letter. In
  a repoint the second argument is never an identifier, and a bare name has
  always worked there.
- **A spec named through a symbolic link to its directory.** The address was
  worked out from the directory's own name, as the record says (point 10).
  The library was handed the spec file as it was named and no directory
  (point 7), so it hashed from the link's place. For a file outside the
  spec's directory the two differ, because `../` leads elsewhere from the
  link: the link was written without a baseline, or with the hash of another
  file of the same name.
- **Two states of the store that the record does not name.** A symbolic link
  that leads nowhere, in the place of the store, passes as a store that is
  not there. A file in the place of the `.rqml` directory fails the check.
- **Two calls outside the declared types threw.** `check` for a document
  with no directory, and `detectDrift` with `null` for the baseline. Both
  worked before.
- **A path could turn into an address.** `../x:y/c.ts` typed in `src` came
  back as `x:y/c.ts`, which reads as an address with the scheme `x`.

## Decision drivers

- An address in a spec names the file that was meant, and the same file on
  every machine that has the repository (REQ-CLI-LINK-SPEC-DIRECTORY).
- The address, the file that is hashed and the baseline store belong to one
  directory.
- The three callers of the check give one verdict and one reason for it
  (REQ-CORE-CHECK-VERDICT, REQ-CORE-CHECK-STORE-READ).
- The check and the link operations read the store by one rule, so that no
  store which a link operation refuses passes the check.
- What worked before this work for a caller who did nothing wrong still
  works.

## Options considered

### A bare file name in a repoint

1. **Leave it; the user writes `./index.ts`.** The command then names another
   file without a word, and the check passes.
2. **Refuse a bare name in a repoint.** It is a working form today in the
   spec's own directory.
3. **The command puts `./` in front before it asks the library.** The rule for
   what counts as a path would then lie in two places, and the command's
   output in the spec's own directory would change.
4. **The caller tells the library's function that the text names a file
   (chosen).** The function then reads a bare name as a path, and returns it
   as given where the two directories are one.

### The directory the library works against

1. **Hand the library the spec file as it was named (ADR-0029, point 7).**
   This is the fault the read found.
2. **Work the address out from the directory as it was named.** Through a
   symbolic link the address would then name directories outside the
   project, and name no file in another checkout.
3. **Hand the library the spec file under its directory's own name.** The
   path of the spec file in the output and in messages would change for
   every project that lies behind a symbolic link.
4. **Hand the library the spec file as named, and its directory by its name
   on disk as the directory that links resolve against (chosen).**

### The name of a directory

1. **Resolve symbolic links only (ADR-0029, point 10).**
2. **Take both directories by the names they have on disk (chosen).** The
   operating system gives a directory's stored name together with the
   resolving of its symbolic links.

### A symbolic link that leads nowhere in the place of the store

1. **A store that cannot be read.** The link operations would then refuse to
   make the file that the link names.
2. **A store that is not there (chosen).** The operating system finds no file
   at the path. This is the reader's rule since ADR-0027, and the link
   operations create the file.

### Where the tool's answer carries the finding

1. **The whole list of findings**, as `rqml check --json` has it. Every answer
   of the tool grows, for one finding.
2. **A text that says why.** A caller would have to read words to tell this
   failure from another.
3. **One field that holds the finding as the library returned it, present
   only where the store cannot be read (chosen).**

## Decision

ADR-0029 stands, with these parts made exact or changed.

**The check and the store**

1. **The tool's answer** (point 3). Where the baseline store cannot be read,
   the answer of `rqml_check` has one more field, `baselineStore`. It holds the
   finding as the check function returned it: `source`, `severity`, `rule`
   (`unreadable-baseline-store`) and `message`. In every other answer the
   field is absent.
2. **The reader in the main entry** (point 6). `readBaselineStore` and the type
   of its result are exported from the main entry of `@rqml/core`, beside
   `loadBaseline`. A caller that judges drift itself passes the `entries` of
   its result to `detectDrift`.
3. **What is not there** (points 2 and 4). The store is not there where the
   operating system finds no file at its path. That includes a symbolic link
   that leads nowhere. Everything else that keeps the file from being opened
   is a store that cannot be read, also a file where the `.rqml` directory
   should be. The rule is the reader's, so the link operations follow it too:
   they create the file that such a link names, and refuse where `.rqml` is a
   file.
4. **Callers outside the declared types** (points 1 and 6). `check` for a
   document that names no directory works against the working directory,
   which is where `detectDrift` resolves by default. `detectDrift` takes
   `null` for no baseline.

**The command and the directory**

5. **A text known to name a file** (point 9). `addressFrom` takes a fourth
   argument by which the caller says that the text names an artifact outside
   the spec and never an element of it. A bare file name is then a path like
   any other. The command says so for the new address of a repoint. In a new
   link a bare name is an identifier, as before.
6. **`./` in front** (point 9). The result gets `./` in front wherever it
   would otherwise not read as a path: a bare name, and a first part with a
   colon in it, which would read as a scheme.
7. **The names of the two directories** (point 10). The command takes the
   directory a path is read from and the directory of the spec file by the
   names they have on disk: with their symbolic links resolved, and in the
   letters they are stored with. Where a directory is not there, its path is
   taken as given.
8. **The directory named to the library** (point 7, changed). The command
   names the spec file as it was given, and the directory of the spec file by
   its name on disk as the directory that links resolve against. The address,
   the file that is hashed and the baseline store then belong to one
   directory. This holds for a new link, a repoint and a refresh.

## Consequences

### Positive

- A repoint names the file that was typed, in every directory.
- A link made through a symbolic link to the project is hashed as the check
  in the project's own directory reads it.
- An address written on a machine that does not tell the letters apart names
  the file on one that does, as far as the directories go.
- A caller of the tool can tell a store that cannot be read from every other
  failure by one field, and has the file and the reason.
- The two calls outside the declared types work as they did.

### Negative

- The tool's answer has a field that is there in one case only.
- The main entry has one more name, and `addressFrom` one more argument.
- Where a project lies behind a symbolic link, a message of `rqml link` about
  the baseline store names the store under the directory's own name, and the
  spec file as it was typed.
- A file in the place of the `.rqml` directory fails the check, where it
  passed before this work. The link operations have refused it since 0.12.4.

### Not part of this

These were seen in the same read and are recorded as matters of their own.
Each is as it was before this work.

- **`rqml check` with a spec named through a symbolic link to its
  directory.** The check resolves an address from the place of the link, so
  an address that starts with `../` leads elsewhere than from the directory
  itself. `rqml check alias/requirements.rqml` then reports a linked file
  outside the project as missing, where the check run in the directory
  passes. A spec file that is itself a symbolic link keeps its store beside
  the link.
- **A path whose first part holds a colon.** The link edit takes the `./`
  away again and writes `x:y/c.ts`, which reads as an address with a scheme
  and is linked without a baseline. The same happens for such a path typed
  in the spec's own directory.
- **The letters of the path itself.** `rqml link ./A.TS REQ-1` for a file
  stored as `a.ts` writes `A.TS`. The baseline is recorded, and the check
  fails on a machine that tells the letters apart.
- The findings on the document and on coverage in the tool's answer. They
  are where they were: in `rqml_validate` and in the coverage lists.

## Supersession

None. ADR-0029 stands as amended above.

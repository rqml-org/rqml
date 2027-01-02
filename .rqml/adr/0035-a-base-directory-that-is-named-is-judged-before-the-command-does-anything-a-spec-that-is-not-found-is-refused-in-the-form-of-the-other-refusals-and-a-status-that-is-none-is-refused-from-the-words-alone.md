# ADR-0035: A base directory that is named is judged before the command does anything, a spec that is not found is refused in the form of the other refusals, and a status that is none is refused from the words alone

- Status: Accepted
- Date: 2027-01-02
- Classification: derived_from_requirements
- Related requirements: REQ-CLI-BASE-DIRECTORY, REQ-CLI-ARGUMENTS-PLACED, REQ-CLI-SPEC-NAMED, REQ-CLI-SAFE-INVOCATION, REQ-CLI-EXIT-CODES, REQ-CORE-SPEC-DISCOVERY
- Related ADRs: ADR-0033 (point 1 kept: the reader reads no file; point 8, the form of a refusal, used here for more refusals; point 11 kept), ADR-0034 (point 8 made exact in point 14 here; point 15 kept: the test of shown invocations opens no file of a project), ADR-0012 (the search for a spec and the run over every spec, both unchanged)
- Affected components: cli (`runtime.ts`, `workspace.ts`, every file under `commands/`), the documentation (`apps/website/docs/tooling/cli.md`, `apps/website/docs/ci/index.md`, the README of the command-line tool)

## Context

REQ-CLI-BASE-DIRECTORY (approved 2027-01-02) asks that a command starts from
the base directory it was given and from no other, and that a name which is
not the name of a directory that can be read is refused. This record says how.

**What happens in `@rqml/cli` 0.14.0.** `rqml check --base-dir nothere`, where
nothing of that name is, prints that the spec of the working directory passes
and exits with `0`. `validate`, `status`, `lint`, `overview`, `matrix`,
`show`, `impact`, `gate`, `migrate` and `link --refresh` do the same. `rqml
approve REQ-A --base-dir nothere` approves in that spec, `rqml link` writes a
link into it, and `rqml link --refresh` records a baseline again. The same
happens where the name is that of a file, of a symbolic link that leads
nowhere, and of a directory that cannot be read: a spec in such a directory on
which the check fails is passed over for the spec of its parent directory.

**Why.** The reader of arguments turns the value of `--base-dir` into a full
path and looks at nothing on disk, as point 1 of ADR-0033 decided. The
commands then hand the path to the search of the library
(`resolveGoverningSpec`). That search takes a path that is not there for a
file that is about to be made, and starts from the directory it would lie in;
a file starts from its own directory; a directory that cannot be read counts
as holding no spec. The first two are right for the question "which spec
governs this file", which the plugins and the MCP server ask of the library.
They are wrong for a directory that an invocation names.

**What refuses today.** A run over every spec refuses a directory that is none
(`workspace root is not a directory: …`, exit `64`), in one line without the
command and without its usage. `rqml init --base-dir nothere` ends with exit
`1` on the words of the runtime (`ENOENT: no such file or directory, open
…`).

**Two neighbours, seen in the work of ADR-0034 and left there.** The refusals
where a spec is not found (`spec file not found: …`, `"…" is a directory, not
an .rqml file`, `conflicting spec paths: …`, `no .rqml document found …`,
`multiple .rqml documents …`) exit with `64` in one line, without the command
and without its usage, unlike every refusal of the reader. And `rqml approve
REQ-A --status bogus` exits with `1`, from the library, as does `rqml link …
--status bogus`. The library has one list of four statuses for every element
and judges the value before it reads the document, so the words alone show
that it is wrong. REQ-CLI-ARGUMENTS-PLACED asks a refusal with the usage
status for "an option given a value it does not take".

**Who names a base directory.** Of the callers that were read (the three
plugins, the skill, the editor extension), one passes `--base-dir`:
`rqml-opencode` runs `rqml gate <path> --base-dir <directory of the spec>`, a
directory that is there. None matches the text of the refusals named above.

## Decision drivers

- REQ-CLI-BASE-DIRECTORY: no command reads, judges or writes a spec other than
  the one that the invocation leads to. A pass for a spec that was not meant
  is the failure this tool exists to prevent.
- One place, which no command can pass over, and a test that holds every
  command to it.
- The reader reads no file (ADR-0033, point 1), and the test of shown
  invocations opens no file of a project (ADR-0034, point 15). An invocation
  in the documentation that names a directory must not be judged by what lies
  on the disk of the machine that runs the test.
- The search of the library stays as it is for its other callers.
- One form for every refusal that exits with `64`.
- An accepted record is not rewritten. What this work makes exact in ADR-0034
  is said here.

## Options considered

### Where the base directory is judged

1. **In the shared reader.** One place, and the earliest. But the reader would
   look at the disk, against point 1 of ADR-0033, and the test of shown
   invocations, which asks the reader, would fail or pass by what lies in the
   directory it runs in.
2. **In the search of the library**: a start that is not there is refused. The
   plugins and the MCP server ask the search which spec governs a file that is
   about to be made, and would be refused. `rqml init`, the reading of a path
   argument by `rqml link`, and a run over every spec do not go through the
   search at all.
3. **Where each command first uses the directory**: where the spec is looked
   for, where a run over every spec starts, in `rqml init`, and where `rqml
   link` reads a path. Four places today, each with its own words, and a fifth
   can be added without it.
4. **One step between the reader and the command (chosen).** One function
   makes the arguments of a run: it asks the reader, then judges the base
   directory. Every command takes its arguments from it.

### What counts as a directory that can be read

1. **List the directory.** It says more than is needed and reads the disk a
   second time for what the search reads again.
2. **Ask the operating system whether the process may list and enter it
   (chosen).** A symbolic link is followed, so a link to a directory is a
   directory.

### The refusals where a spec is not found

1. **Leave them**, each in one line of its own form.
2. **Give them the form of the other refusals (chosen)**: the command, what is
   wrong, then the usage of the command. The exit status stays `64`.

### A status that is none of the four

1. **Leave it with the library**, exit `1`, as point 8 of ADR-0034 can be
   read.
2. **Refuse it from the words alone (chosen)**, as point 7 of ADR-0034 does
   for a level of `--strictness` and for a link type. What stays with the
   library is what only the spec can judge.

## Decision

**Where and when the base directory is judged**

1. **One function makes the arguments of a run.** It asks the shared reader,
   which is unchanged and reads no file, and then judges the base directory
   (points 3 to 7). Every command takes its arguments from this function and
   not from the reader. The refresh of `rqml link`, which has its own reader
   (ADR-0032), passes its arguments through the same judgement.
2. **The order of a run**: a help request first, as before (point 5 of
   ADR-0033); then the words alone, which is the reader and the function of
   the declaration (point 4 of ADR-0034); then the base directory; and only
   then does the command look for a spec, read or write. An invocation with a
   misspelt option and a wrong directory is refused for the option.
3. **Only a directory that is named is judged.** Without `--base-dir` the
   base directory is the working directory, as before, and nothing is asked
   about it.

**What is refused**

4. **Refused, each with exit `64`**, where `--base-dir` names:
   - a name that names nothing;
   - something that is there and is no directory, a file among them;
   - a symbolic link that leads nowhere;
   - a directory that the process may not list or may not enter.

   A symbolic link to a directory is a directory. Where the operating system
   cannot say whether a directory may be read, it counts as one that can.
5. **Whatever else the invocation holds.** A spec path beside `--base-dir`,
   as a plain argument or with `--spec`, does not spare the directory the
   judgement, also where the path is a full one. The same holds for a run over
   every spec and for `rqml init`, which does not make the directory.
6. **The name is read from the working directory**, as before, and a full
   path is taken as it is.
7. **The refusal has the form of point 8 of ADR-0033**: one line that names
   the command and the option with the name as it was typed, and says which of
   the four it is, then the usage of the command. Nothing goes to the output
   stream and no file is written.

   ```text
   $ rqml check --base-dir packages/cor
   rqml: check is given --base-dir "packages/cor", and no directory of that name is there
   usage: rqml check [path] [--strictness <level>] [--json] [--spec <path>] [--base-dir <dir>]
          rqml check --workspace [--ignore <names>] [--strictness <level>] [--json] [--base-dir <dir>]
   ```
8. **The refusal of a run over every spec gives way to this one.** `workspace
   root is not a directory: …` is no longer printed; the run is refused
   earlier, in the common form.

**What stays as it is**

9. **A directory that is there and holds no spec** is not refused. The search
   goes on in its parent directories, as REQ-CORE-SPEC-DISCOVERY has it, and
   `--base-dir` with the name of a subdirectory of a project finds the spec of
   the project.
10. **The library is unchanged.** Its search still takes a path that is not
    there for a file that is about to be made. The MCP server and the plugins
    get what they got.

**The refusals where a spec is not found**

11. **They get the form of point 8 of ADR-0033**: the command first, then the
    usage of the command. The exit status stays `64`. This holds for a spec
    path that names no file, a spec path that names a directory, a plain path
    and `--spec` that name different files, no spec in the base directory or
    its parent directories, and several `.rqml` documents in one directory
    with no `requirements.rqml`. The words `no .rqml document found`, which
    the guide for build services quotes, stay in the text.
12. **The placed arguments carry the declaration of their command**, so that
    what is refused after the reader can name the command and show its usage.
13. **Whether a plain path and `--spec` name different files is judged by the
    text of the two paths**, as before (point 11 of ADR-0033). Two names of
    one file are refused as different, and two files never pass for one. That
    errs to the safe side and is left.

**A status**

14. **A `--status` that is none of the four** (`draft`, `review`, `approved`,
    `deprecated`) is refused from the words alone, for `rqml approve` and for
    `rqml link`, in the function of the declaration (point 4 of ADR-0034),
    with exit `64` and the four listed. The four are read from the list that
    the library exports, so that the command and the library cannot come
    apart. This makes point 8 of ADR-0034 exact: what stays with the command
    and the library, with exit `1`, is a status of the four that the element
    does not take, and an identifier that the spec does not hold.

**How it is held to**

15. **A test runs every command that takes `--base-dir`**, read from the
    table of declarations (point 12 of ADR-0034), through the built program,
    with each of the four kinds of name. Each run exits with `64` and names
    the directory, and no file of the project is changed or created
    (CRIT-CLI-BASE-DIR-EVERY-COMMAND). The commands that write are run as they
    would do their work (CRIT-CLI-BASE-DIR-NO-WRITE). A command that is added
    to the table is run by the same test.
16. **A test reads the source of the commands** and holds that none asks the
    reader itself: each takes its arguments from the function of point 1.
17. **The case of a directory that cannot be read** is left out of a run
    where the machine cannot make one: on Windows, and for a process that may
    read every directory.
18. **The documentation says it**: the row of `--base-dir`, the list of what
    is refused and the exit codes in the reference of the command-line tool,
    the passage of the guide for build services on where the spec is looked
    for, the README, and the help text.

## Consequences

### Positive

- A build step that names the directory of a unit with one letter wrong is
  refused and says which directory. It no longer gets a pass for the spec of
  a parent directory.
- `rqml approve` and `rqml link` no longer write into a spec that the
  invocation did not lead to.
- No command can pass the judgement over, and a command that is added is held
  to it by the tests.
- The reader still reads no file, so the documentation is judged the same on
  every machine.
- Every refusal with exit `64` has one form: the command, what is wrong, then
  the usage.
- `rqml init --base-dir nothere` says what is wrong in the words of the tool
  and not of the runtime.

### Negative

- A script that named a directory which is not there, and so ran on the spec
  of a parent directory, now fails with exit `64`. That run was not the one it
  asked for.
- `rqml init --base-dir <dir>` exits with `64` where the directory is not
  there. It ended with `1` before, so no such run worked.
- A script that matched the text of the refusals where a spec is not found no
  longer finds `spec file not found`, `conflicting spec paths`, `multiple
  .rqml documents` or `workspace root is not a directory`. None of the callers
  that were read matches them.
- `rqml approve REQ-A --status bogus` and `rqml link … --status bogus` exit
  with `64`, where the library refused them with `1`.
- The command asks the operating system about the directory once more than
  before, for each run that names one.
- The directory can be removed between the judgement and its use. Nothing
  guards against that; the command then fails as it finds things.
- The placed arguments hold a reference to the declaration of their command,
  so a test that builds them by hand has to give one.

### Not part of this

Seen in the same work and recorded as matters of their own. Each is as it was
before this work.

- The search of the library passes over a directory that it cannot read,
  wherever it stands among the parent directories, and takes the spec of a
  parent directory further on. This record covers a directory that is named
  with `--base-dir` only. The working directory, the parent directories, the
  MCP server and the plugins are as before.
- A name that is misspelt into the name of another directory that is there is
  not refused, and cannot be.
- The MCP server has an input `baseDir` of its own, the directory that the
  addresses of links are read from. It is not the base directory of this
  record and is not touched.
- The library holds the list of the four statuses twice, once for a status
  change and once for a link.
- A filter of `rqml matrix` or `rqml overview` that names nothing the spec
  holds (`rqml matrix --status bogus`) prints an empty answer and exits with
  `0`.
- A test of `rqml init` can write into the directory of the package where the
  reader is broken (ADR-0034, "Not part of this").

## Supersession

None. ADR-0033 and ADR-0034 stand. Point 8 of ADR-0034 is made exact in point
14 above. The refusal that a run over every spec has of its own is in the
code and in no record; point 8 above replaces it.

# ADR-0036: The name of a base directory is read as the operating system reads it, a name that leads to two directories is refused, and the refusal of a spec path tells its cases apart

- Status: Accepted
- Date: 2027-01-02
- Classification: derived_from_requirements
- Related requirements: REQ-CLI-BASE-DIRECTORY, REQ-CLI-SPEC-NAMED, REQ-CLI-ARGUMENTS-PLACED, REQ-CLI-EXIT-CODES
- Related ADRs: ADR-0035 (point 6 made exact in points 1 and 2 here; point 7 added to in point 3; point 11 added to in point 4; points 15 to 17 made wider in points 6 to 9; three sentences made exact in point 10), ADR-0033 (point 11, which errs to the refusing side, followed in point 2), ADR-0034
- Affected components: cli (`runtime.ts`), its tests (`test/base-directory.test.ts`, `test/runtime.test.ts`), the documentation (`apps/website/docs/tooling/cli.md`), the statement of REQ-CLI-BASE-DIRECTORY and one criterion added to it

## Context

ADR-0035 decided that a base directory that is named is judged before the
command does anything. The build that followed passed its tests. A run of 51
planted faults then showed two that no test noticed: the judgement asks whether
the process may list the directory and whether it may enter it, and the tests
tried only a directory with neither right. Tests for each right were added.

An independent read then went through the build on a copy. It found the
decision kept in what it tried: every command, and every form of a command
that is a run of its own, refused six kinds of name that are no directory to
read from, with exit `64`, nothing on the output stream and no file changed.
Nothing was read before the refusal but the name itself. A word that cannot be
placed, arguments that do not go together and a status that is none came
before the directory, and a help request before all of them. The five
refusals where a spec is not found had the common form for every command.

It also found the following. Each was reproduced before anything was changed.

- **A name with `..` after a part that is not there was not refused.** `rqml
  check --base-dir nothere/..` passed on the spec of the working directory,
  where nothing is called `nothere`. `rqml approve` with that name wrote into
  that spec, and `rqml init` made its files there. The same held for `..`
  after the name of a file and after a symbolic link that leads nowhere. The
  cause: the reader makes a path of the name, and in doing so takes every `..`
  out by the text alone. The judgement looked at that path and not at the
  name.
- **Through a symbolic link the text and the operating system lead to
  different directories.** Where `ext` is a link to a directory in another
  project, the operating system reads `ext/..` as the parent directory of what
  the link leads to. The run started from the directory the link lies in and
  passed on its spec. The spec of the other directory fails.
- **The refusal of a spec path said what is not so.** `no file of that name is
  there` was said of a symbolic link that is there and leads nowhere, and of a
  file in a directory that cannot be entered. The refusal of a base directory
  tells these apart.
- **A refusal of access has two codes.** One system reports it under a second
  code, and the judgement knew one. Not reproduced: no machine at hand makes
  the case.
- **Tests that hold less than ADR-0035 asks.** The kind of name that cannot be
  read was run for the commands and not for their further forms. The test
  that reads the source read the files of the commands only. The comparison of
  the files of a project did not see a new empty directory. The order of a run
  was tried with an unknown option only, and a help request for one command.
  The four statuses were written out in the test and not read from the
  library. Every test made symbolic links, so on a machine that cannot make
  one every test would fail, and point 17 of ADR-0035 excuses only the
  directory that cannot be read.
- **Sentences that say more than holds.** ADR-0035 says under its
  consequences that every refusal with exit `64` has one form. Three do not.
  Its list of reworded refusals is one short. Its point 7 speaks of four
  wordings, and the build has a fifth. Its point 14 says the command and the
  library cannot come apart on the statuses, which holds for `rqml approve`
  and not by itself for `rqml link`. The reference said that an identifier
  the spec does not hold ends in exit `1`; for `rqml show` and `rqml impact`
  it ends in `64`.
- **The statement of REQ-CLI-BASE-DIRECTORY is wider than the program in one
  clause.** It says that "a path given as an argument" is read from the base
  directory. That is so for `rqml link`. The paths given to `rqml gate` are
  not read from any directory: they are compared, as text, with the addresses
  of the links.

The repairs were made, and a second look went through them on a second copy.
It found no name for which a run starts from a directory other than the one
the operating system finds, and no spec file that can be read and is refused.
It found three things more:

- **The refusal for a name that leads two ways was also given where nothing
  leads two ways.** The two directories were compared by their real paths, and
  every failure to get one was taken for a difference. A directory whose full
  path is too long for the system was so refused in words that were not true
  of it.
- **A name typed with a slash after it got less exact words.** A file and a
  symbolic link that leads nowhere were both said to be a name that names
  nothing.
- **The statement of REQ-CLI-BASE-DIRECTORY does not cover the new refusal.**
  It refuses a name that "is not the name of a directory that can be read". A
  name in which `..` follows a symbolic link is such a name, as the operating
  system reads it.

## Decision drivers

- REQ-CLI-BASE-DIRECTORY asks that a command starts "from that directory and
  from no other". Where a name can be read in two ways, neither reading is
  "that directory".
- Where two readings differ, the tool refuses and does not choose (point 11 of
  ADR-0033 does the same for two spec paths).
- A run that named its directory rightly prints what it printed: the paths in
  the text and in the JSON of a run are not changed.
- The library stays as it is (point 10 of ADR-0035).
- A refusal says what is so.
- An approved statement says what the program does.

## Options considered

### How the name is read

1. **By the path the reader makes of it**, as first built. Every `..` is taken
   out by the text, and `nothere/..` is the working directory.
2. **By what the operating system finds, and start from there.** Exact. But
   the run would start from the real directory, and the paths it prints and
   puts into its JSON would change for every name with a symbolic link in it.
   On one common system the directory for temporary files is such a name.
   Callers compare these paths.
3. **By what the operating system finds under the name as it was typed; the
   run starts from the path by the text, as before (chosen).** The two are
   compared, and the run is refused where they are different directories.

### A name in which `..` follows a symbolic link

1. **Take the text.** A shell does so when it changes directory.
2. **Take what the operating system finds.** A program that lists the name
   does so. But the search for a spec goes through the parent directories of
   a symbolic link by the text of its name (ADR-0035, point 9), so the tool
   would then read `ext` one way and `ext/..` the other.
3. **Refuse where the two do not lead to one directory (chosen).** Both
   readings are in daily use, and a run could start from either.

### How the two directories are compared

1. **By their real paths**, as first repaired. A path can be too long for the
   system to give, and two spellings of one directory can differ in their
   letters.
2. **By the identity the operating system gives a directory (chosen).**

### The refusal of a spec path

1. **Leave it.** It says `no file of that name is there` of things that are
   there.
2. **Tell the cases apart as the refusal of a base directory does (chosen).**

### The clause of the requirement on paths

1. **Leave it.** An approved statement then says more than the program does.
2. **Make `rqml gate` read its paths from the base directory.** That changes
   how the library matches a changed path with a link, which is a matter of
   its own.
3. **Say in the clause what holds (chosen).**

## Decision

**How the name is read** (point 6 of ADR-0035 made exact)

1. **The name given with `--base-dir` is judged as it was typed**, the way
   the operating system reads it from the working directory, part by part.
   `nothere/..` names nothing where `nothere` is not there, and is refused as
   a name that names nothing; so is `..` after the name of a file and after a
   symbolic link that leads nowhere. On Windows the system itself takes `..`
   out of a name by its text before it looks, so there such a name is the
   directory before it. That is how that system reads the name, and it is
   left.
2. **A name that leads two ways is refused.** Where the operating system
   finds a directory under the name, and the text of the name, with its `..`
   taken out, leads to another directory or to nothing, the run is refused
   with exit `64` in the common form:

   ```text
   $ rqml check --base-dir ext/..
   rqml: check is given --base-dir "ext/..", in which ".." after a symbolic link leads elsewhere than the text of the name says
   usage: rqml check [path] [--strictness <level>] [--json] [--spec <path>] [--base-dir <dir>]
          rqml check --workspace [--ignore <names>] [--strictness <level>] [--json] [--base-dir <dir>]
   ```

   Only `..` after a symbolic link can make the two differ. The two are one
   directory where the operating system gives them one identity; their real
   paths are not compared. Where the link leads to a directory beside it, the
   two are one directory and the name is taken. A symbolic link to a
   directory, without `..` after it, is a directory as before (point 4 of
   ADR-0035). The run starts from the path by the text, as before, so the
   paths it prints are the ones it printed.

   Where the operating system finds the name and does not take its full path,
   because the path is too long or goes through a directory that cannot be
   entered from where the path starts, the run is refused as well, and the
   refusal gives the error of the system: `whose full path the operating
   system does not take (ENAMETOOLONG)`. The run would start from that path
   and fail on it.
3. **More wordings than the four of point 7 of ADR-0035.** `which cannot be
   reached` is said where a directory on the way to the name cannot be
   entered, so that the operating system cannot say whether the name is
   there. Both codes under which a system reports that access is refused are
   read so. The two wordings of point 2 are added as well. A name typed with a
   slash after it is judged for its wording as it is without the slash, so
   that a file and a symbolic link that leads nowhere are still told apart
   from a name that names nothing.

**A spec path** (point 11 of ADR-0035 added to)

4. **The refusal of a spec path tells its cases apart**: no file of that name
   is there; it is a directory and no `.rqml` file; it is a symbolic link that
   leads nowhere; it cannot be reached. The form and the exit status are
   those of point 11 of ADR-0035.

**The requirement**

5. **The statement of REQ-CLI-BASE-DIRECTORY says what holds**, in two
   clauses, and the requirement gets one criterion more. The changes are made
   when this record is accepted, and not before.
   - Where the statement has "a spec path and a path given as an argument are
     read from there", it is to read "a spec path and a path given to rqml
     link are read from there".
   - Where it has "Where the name given is not the name of a directory that
     can be read, rqml SHALL refuse the invocation", it is to read "Where the
     name given is not the name of a directory that can be read, or leads to
     one directory as the operating system reads it and to another by its
     text, rqml SHALL refuse the invocation".
   - A criterion `CRIT-CLI-BASE-DIR-AS-READ` is added. Given: a project whose
     spec passes rqml check, in which one name names nothing, and a symbolic
     link to a directory in another place whose parent directory holds a spec
     on which rqml check fails, on a system that follows a link before it
     takes the `..` after it. When: rqml check is run with --base-dir and the
     name that names nothing followed by `..`, and with the name of the link
     followed by `..`. Then: each run exits with the usage status, names the
     directory as it was typed, and prints no verdict.

   Nothing else in the statement, and no other criterion, is changed.

**How it is held to** (points 15 to 17 of ADR-0035 made wider)

6. **Each right is tried.** A directory that can be listed and not entered,
   one that can be entered and not listed, and one with neither right are
   each refused. A directory that can be read and not written is taken.
7. **The run of every command with each kind of name includes the forms that
   are a run of their own**: the refresh of a link, a run over every spec for
   each of its three commands, `rqml gate --changed` and `rqml migrate
   --dry-run`. This holds for the directory that cannot be read as for the
   other kinds.
8. **The test that reads the source reads all of it.** In the source of the
   command-line tool the reader is asked in two places: where the arguments of
   a run are made, and where the test of the documentation places the words of
   an invocation. Among the commands, arguments are made by hand in one place,
   the refresh of a link. A further place where the reader is asked fails the
   test, and so does a further place among the commands that names the
   declaration its arguments are for, which arguments made by hand have to
   do. Whoever adds one has to pass its arguments through the judgement.
9. **What else the tests hold.** The comparison of the files of a project
   sees a directory, an empty one too. A help request comes first for every
   command and for the refresh. Arguments that do not go together, an unknown
   level of `--strictness` and a status that is none come before the
   directory. The statuses that `rqml approve` and `rqml link` take are read
   from the list of the library, and each is run through both. The cases that
   need a symbolic link are left out where the machine cannot make one, as the
   directory that cannot be read is (point 17 of ADR-0035). The cases of
   point 1 are left out on Windows.

**Sentences of ADR-0035 made exact**

10. - **"Every refusal with exit `64` has one form"** holds for what the
      reader refuses, for the base directory and for a spec that is not
      found. Three refusals with exit `64` have another form and are left: an
      identifier that `rqml show` or `rqml impact` does not find (one line,
      without the command and its usage), a word after `--version`, and a
      command that is none (followed by the whole help).
    - **The refusals that are reworded** include `"…" is a directory, not an
      .rqml file`, which the list under its consequences leaves out.
    - **"Cannot come apart"** (point 14) holds for `rqml approve` by the list
      it reads. For `rqml link` the library judges by a second list of its
      own. The test of point 9 holds that every status of the first list is
      taken by `rqml link`. A status that the second list alone gains is not
      seen by it.

## Consequences

### Positive

- A name that is no directory is refused whatever follows it. `..` no longer
  turns a name that names nothing into the working directory.
- A run never starts from one of two directories that a name leads to.
- A refusal of a base directory says what is so of the name, also where a
  slash is typed after it and where its full path is too long.
- A refusal of a spec path says what the path is.
- The statement of the requirement says what the program does, and the new
  refusal has a criterion.
- A command, or a form of one, that is added and reads its arguments itself
  is noticed by a test.
- The tests run on a machine that cannot make symbolic links.

### Negative

- A name in which `..` follows a symbolic link that leads to another place is
  refused, also where the person meant one of the two readings. The full path
  of the directory says the same without the doubt.
- The operating system is asked twice more about a directory that is named
  and found.
- On Windows `nothere\..` is taken, as that system reads it, and no name
  leads two ways there.
- Where a file system gives its directories no identity, two that differ
  count as one, and the name is taken by its text as before.
- Two things are tried by no test, since no machine of the build service
  makes the case: the second code for refused access, and two directories
  that lie on different devices. Of 66 planted faults the tests notice all
  but those two.

### Not part of this

Seen in the same work and recorded as matters of their own. Each is as it was
before this work.

- **A run over every spec passes over a subdirectory that it cannot read.**
  Where a subdirectory with a spec on which the check fails cannot be read,
  `rqml check --workspace` passes and counts one spec fewer. The cause is the
  one named in ADR-0035 for the parent directories: the search of the library
  takes a directory it cannot read for an empty one. The statement of
  REQ-CLI-BASE-DIRECTORY says that such a run "covers the specs in that
  directory and in its subdirectories"; its refusal speaks of the directory
  that is named only.
- **A symbolic link that leads out of the project.** `--base-dir link` looks
  for the spec in the parent directories of the name of the link. A run
  inside the directory it leads to looks in the parent directories of that
  directory. Point 9 of ADR-0035 and its criterion speak of a subdirectory of
  the project and of a link to it, where the two are the same.
- **A spec path is read by its text.** `nothere/../requirements.rqml` is
  taken, and so is a spec path in which `..` follows a symbolic link.
- A spec file that is there and cannot be read ends a run in the words of the
  runtime, with exit `1`.
- **Where the operating system says a directory may be listed and the listing
  fails**, as for a directory that a system guards apart from its
  permissions, the search passes over it as before. Point 4 of ADR-0035 chose
  to ask the system.
- An identifier the spec does not hold ends in exit `64` for `rqml show` and
  `rqml impact` and in exit `1` for `rqml approve` and `rqml link`.
- The paths given to `rqml gate` are compared with the addresses of links by
  their text, so that `a.ts` matches a link to `src/a.ts`.
- `rqml init` ends in the words of the runtime, with exit `1`, for a
  directory that cannot be written and for a spec path whose directory is not
  there.
- The tests run the built program, and a test run on a developer's machine
  can run a build that is older than the source. The build service builds
  first.
- A working directory that has been removed ends a run in the words of the
  runtime.
- A name that holds a line break breaks the one line of a refusal.

## Supersession

None. ADR-0035 stands. Its point 6 is made exact in points 1 and 2 above, its
point 7 is added to in point 3, its point 11 in point 4, and its points 15 to
17 are made wider in points 6 to 9. Three sentences of it are made exact in
point 10.

# ADR-0034: An empty word is refused, a command says which of its arguments do not go together, the refresh refuses what the other commands refuse, and a command runs from the table of declarations

- Status: Accepted
- Date: 2027-01-01
- Classification: derived_from_requirements
- Related requirements: REQ-CLI-ARGUMENTS-PLACED, REQ-CLI-SPEC-NAMED, REQ-CLI-SAFE-INVOCATION, REQ-CLI-REFRESH-SEVERAL, REQ-CLI-EXIT-CODES
- Related ADRs: ADR-0033 (made exact here in points 5, 7, 8, 9, 10, 12 and 14 of its decision, added to in points 6 and 7, and made wider in point 13), ADR-0032 (added to in points 10 and 11 of its decision: the refresh honours `--` and refuses more)
- Affected components: cli (`runtime.ts`, `arguments.ts`, `index.ts`, every file under `commands/`), the documentation (`apps/website/docs/tooling/cli.md`, `apps/website/docs/ci/index.md`, the README of the command-line tool)

## Context

ADR-0033 decided that each command declares the arguments it takes, and that
the reader the commands share refuses what it cannot place. The build that
followed met places where the record did not decide. It then passed its tests
and a run of 85 planted faults, of which the tests noticed 84, and an
independent read went through it on a copy. The read found the reader right in
what the record asks. In no run it tried was a named spec passed over, a
mistyped option taken, or anything written or printed by a run that was
refused. The declarations are the table of point 9 word for word. Every form in
which the released plugins, the build service and the repository's own scripts
run the tool is placed as before.

It also found one option that was still passed over, one repeated option whose
last value still won, a kind of argument that was taken and then acted on as if
it was not there, a table of declarations that no part of the program read, a
test of the documentation that left out lines it should read, and sentences in
the documentation that were not true. Each was reproduced before anything was
changed.

What the build met:

- **Where a form that does not go together is refused** (point 7). The record
  lists the forms and does not say who refuses them. The first build refused
  them in each command, after the reader.
- **An option set to false.** `--workspace=false` is given and is off (point
  2). Whether it counts as given for the forms of point 7 is not said.
- **A help request that stands as the value of an option**, as in `rqml link
  REQ-A src/a.ts --title -h`. Point 5 says a help request comes first.
- **The level of `--strictness`** has to be one of the four (point 10). The
  record does not say in which form a wrong one is refused.
- **The refresh.** Point 12 keeps its reading as ADR-0032 has it, and
  REQ-CLI-ARGUMENTS-PLACED holds for it as for every command.

What the read found:

- `rqml skeleton --list --json` printed the list as text and said nothing of
  `--json`.
- `rqml link --refresh E-1 --json --json=false` reported in plain text: the
  last of the two decided, without a word.
- **An empty word was taken and then acted on as if the argument was not
  there.** `rqml gate --changed ""` and `rqml gate --changed ,` judged every
  requirement. `rqml overview --id=` and `rqml matrix --status=` printed
  everything, unfiltered. `--base-dir ""` was the working directory. `rqml
  link REQ-A src/a.ts --confidence " "` wrote `confidence="0"` into the spec,
  and `--confidence 0x1` wrote `1`.
- The refusal of a repeat under two names named the wrong options: `rqml check
  --all --all` said it was given `--all` and `--workspace`.
- The table of declarations was read by the tests alone. The entry point chose
  the command from a list of its own, and the test that held the two together
  read the source of the entry point with a pattern that a command with a
  hyphen in its name would have slipped through.
- The test of shown invocations (point 13) read the lines of a code block that
  begin with `rqml`, as the record says. Thirteen invocations in the
  documentation begin otherwise: steps of a workflow (`run: npx --yes
  @rqml/cli@0.10.0 check --strictness strict`), entries of a list, and the
  head of a shell loop. The test asked the shared reader alone, so a shown form
  of point 7, and a shown refresh that names no edge, would have passed. It did
  not read the help text, which CRIT-CLI-ARGS-SHOWN-FORMS names beside the
  documentation. `rqml lint` was shown in no code block.
- Four older usage errors did not have the form of point 8: a level of
  `--strictness` that is none, a link type that is none, a `--confidence` that
  is no number, and `rqml skeleton` without a kind, whose usage line was out of
  date.
- The one planted fault that the tests had not noticed: a refresh looked for
  after a `--` as well. The test that should have caught it asked for a word
  that the usage text also holds.
- Six sentences of the documentation were not true of the build. They are
  corrected with it and need no decision.

After the repairs a second run planted 128 faults, one at a time, in the
reader, the refresh, the declarations and the table of commands. The tests
noticed every one of them, the fault of the first run among them.

## Decision drivers

- REQ-CLI-ARGUMENTS-PLACED: rqml acts on every argument as the usage of the
  command describes, or refuses the invocation. An argument that is taken and
  then acted on as if it was absent is not acted on.
- A script gives an empty word where a variable is not set. That is the most
  likely way such a word reaches the tool, and the run that follows must not
  look like the one that was meant.
- What is refused is refused in one place and in one form, before the command
  reads or writes.
- What a test reads should be what the program runs.
- An accepted record is not rewritten. What this work adds to ADR-0032 and
  ADR-0033 is said here.

## Options considered

### An empty word

1. **Leave it.** It is taken as a value, and each command then treats it as it
   treats no value.
2. **Refuse it in the commands where it was seen to matter** (`gate`,
   `overview`, `matrix`). A rule for each command, and the next option that is
   added is without it.
3. **The reader refuses it for every command (chosen)**: as a plain argument,
   as the value of an option, and as a list that names nothing.

### Who refuses a form that does not go together

1. **Each command, after the reader.** This was the first build. The test of
   shown invocations asks the reader and cannot see such a form, and each
   command words its own refusal.
2. **Rules as data in the declaration**: pairs of options that shut each other
   out. "A plain path beside `--workspace`" and "`--ignore` without
   `--workspace`" are no such pairs, so most of the forms would need a rule of
   their own kind.
3. **A function in the declaration, which the reader asks once every word is
   placed (chosen).**

### A value that the words alone show to be wrong

1. **Leave the four older usage errors as they are**, each in its own form,
   three of them raised after the spec was looked for.
2. **Refuse in the form of the reader where the words alone decide, and leave
   to the command what only the spec can decide (chosen).**

### The refresh

1. **Leave it as ADR-0032 has it.** The last of a repeated `--json` wins, which
   the requirement does not allow, and `--` is refused although the
   documentation says that it ends the options.
2. **Fold it into the shared reader.** Set aside in ADR-0033.
3. **Its own reader refuses what the shared one refuses, and honours `--`
   (chosen).**

### How the entry point finds a command

1. **A list in the entry point, and a table for the tests.** This was the first
   build. A command can be added to the one and not to the other.
2. **One table of name, function and declaration, and the entry point runs
   from it (chosen).**

### Which shown lines the test reads

1. **Lines that begin with `rqml`**, as point 13 is written.
2. **Every line of a code block that runs the tool, and a failure where a block
   of commands runs it in a place the test does not read (chosen).**

## Decision

**What the reader refuses, besides point 6 of ADR-0033**

1. **An empty word**: as a plain argument, also after a `--`, and as the value
   of an option, written `--name=` or `--name ""`.
2. **A list that names nothing.** A command declares which of its options hold
   a list: `--changed` (`gate`), `--section` and `--id` (`overview`),
   `--status`, `--type` and `--warning` (`matrix`), `--ignore` (`validate`,
   `status`, `check`) and `--tags` (`link`). A value of such an option that
   holds only commas and blanks is refused. A value with one name among the
   commas is taken as it is.
3. **A repeat is named as it was typed**, in the order typed: `--all` twice is
   "given --all more than once", and `--workspace --all` is "given --workspace
   and --all, which are one option".

**Forms that do not go together**

4. **The declaration of a command may hold a function** that says what is wrong
   where its arguments, each of them placed, do not go together. The reader
   asks it last, and refuses in the form of point 8 of ADR-0033. Every form of
   point 7 is judged there.
5. **Added to the forms of point 7**: `rqml skeleton --list` with `--json`,
   since the list is printed as text; `rqml link --update` with a `--type`
   other than `implements` and `verifiedBy`, which was refused before in
   another form; and a word after `rqml --version` or `rqml -v`.
6. **An option set to false is not on**, for these forms as for the command.
   `rqml link REQ-A src/a.ts --update=false --notes why` writes a new link with
   its note. `--workspace=false --ignore examples` is refused, since `--ignore`
   goes with a workspace run only.

**Values**

7. **A value that the words alone show to be wrong** is refused by the reader,
   in the form of point 8: a level of `--strictness` that is none of the four;
   a `--type` of `rqml link` that is no trace type; a `--confidence` that is
   not a number from 0 to 1 written as a decimal (`0`, `1`, `0.5`, `.25`,
   `1.0`); and `rqml skeleton` without a kind or with one that is none, where
   the kinds are listed after the usage.
8. **A value that only the spec can judge** stays with the command and the
   library: a `--status` that the element does not take, an identifier that
   the spec does not hold. These end with exit `1` as before, and write
   nothing.

**The refresh** (added to points 10 and 11 of ADR-0032)

9. **`--` ends the options of a refresh**, and every word after it is an edge.
   Before, `--` was refused as an option that the refresh does not read.
10. **The refresh refuses**, besides what point 11 of ADR-0032 lists: `--json`
    given more than once; `--spec` or `--base-dir` without its value or with
    an empty one; an empty `--refresh=`; an empty word; a word that begins with
    one dash; and a refresh that names no edge. Each refusal begins with `link`
    and shows the usage of `rqml link`. The build of ADR-0032 took `--json`
    twice, and a test held that it did; that test now holds the refusal.
11. **A refresh is looked for before a `--` only** (point 12 of ADR-0033).
    `rqml link -- --refresh` is a new link whose first plain argument is
    `--refresh`, and it is refused for the second one, which is missing.

**The table of commands**

12. **One table pairs the name of each command with the function that runs it
    and with its declaration.** The entry point runs a command from the table
    and from nowhere else. Only a name that is the table's own is a command:
    `rqml constructor` is an unknown command. The tests that hold every
    command to its declaration read the same table.

**A help request**

13. **`-h` or `--help` before a `--` is a help request wherever it stands**,
    also where it stands as the value of an option. A title that is `-h` is
    written `--title=-h`.

**How it is held to** (point 13 of ADR-0033 made wider)

14. **The test of shown invocations reads every line of a code block that runs
    the tool**: after a prompt, after the dash of a list, after the key of a
    step of a workflow (`run:`, `script:`), and in the head of a shell loop;
    under the names `rqml`, `npx rqml` and `npx @rqml/cli`, with or without
    `-y` or `--yes` and a version. It reads the pages of the website beside
    its documentation. What follows a shell operator on the line is no part of
    the invocation. A line with a mark of omission is left out, as point 13
    says, and so is a line that goes on in the next.
15. **The test fails** where a code block of a shell or of a workflow runs the
    tool in a place that the test does not read, and where the word after the
    name of the tool is no command. It asks the whole judgement that the
    command makes of the words alone: the reader, the function of point 4, and
    for a refresh the reader of the refresh. It runs nothing and opens no file
    of a project, so it does not judge what a command refuses after it has
    read the spec.
16. **The documentation shows every command at least once**, and more than 90
    invocations in all. The test holds both, so that a change to how the files
    are read cannot leave it with nothing to judge. `rqml lint` was added to
    the examples.
17. **A test holds the help text to the declarations**: it lists every
    command, each with as many plain arguments as the command declares, and
    its list of options names every option that a command takes and no other.

## Consequences

### Positive

- A script whose variable is empty gets a refusal that names the option. It
  no longer gets a run over everything that looks like the run it asked for.
- No command takes `--json` and then answers in text without a word.
- A blank or a hexadecimal number can no longer be written into the spec as
  the confidence of a link.
- A shown invocation is judged as its command judges it, and none of the
  thirteen lines that were left out is unread.
- A command cannot be reached without a declaration of what it takes.
- The refusals have one form: the command, what is wrong, then the usage.

### Negative

- `rqml link` cannot be given an empty title, note or author (`--title ""`).
  No use of one was found in the documentation or in the callers that were
  read.
- A script that matched the text of the older usage errors no longer finds
  "unknown link type", "--confidence must be a number" or "--update maintains
  implements/verifiedBy edges only". The words `unknown strictness "…"` and
  `unknown kind "…"` are still in the new text.
- `rqml link REQ-A src/a.ts --confidence 5` exits with `64`, where the library
  refused it with `1`. `--confidence 1e0`, which was taken as 1, is refused.
- `rqml link --refresh E-1 --json --json` is refused, where it ran.
- `rqml skeleton --list --json` is refused, where it printed text. The list of
  kinds as JSON is not offered.
- `rqml --version` with a further word is refused, where the word was passed
  over.
- The declaration of a command holds a function beside its lists of names, so
  what a command takes is no longer data alone.
- The test of shown invocations knows the ways in which the documentation
  shows an invocation today. A new way, in a block of a shell or of a
  workflow, fails the test until the test is taught it. That is wanted, and it
  is upkeep.

### Not part of this

Seen in the same work and recorded as matters of their own. Each is as it was
before this work.

- `--base-dir` that names a directory that is not there is not refused outside
  a workspace run. `rqml check --base-dir pkgg`, with a letter too many, looks
  for the spec in the parent directories of a directory that does not exist,
  finds the spec of the working directory and passes. `rqml approve` and `rqml
  link` write to that spec. This needs a requirement of its own.
- A spec that is not found, and a plain path and `--spec` that name different
  files, are usage errors without the usage of the command after them.
- Whether a plain path and `--spec` name different files is judged by the text
  of the two paths, so two names of one file are refused as different.
- `rqml approve` with a status that the element does not take ends with exit
  `1`, from the library, and not with a usage error.
- A test of `rqml init` runs the command inside the test process with
  `--base-dir`. With a planted fault in the reader it wrote a spec and an
  `AGENTS.md` into the directory of the package. Seen in the runs of planted
  faults, where the files were moved out again.
- The spec path of a command is read from the base directory. The
  documentation now says so; whether it should be is not asked here.

## Supersession

None. ADR-0033 and ADR-0032 stand, as made exact and added to above.

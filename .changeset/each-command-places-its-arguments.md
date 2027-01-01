---
"@rqml/cli": minor
---

**Changed:** every command places each argument it is given, or refuses the run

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

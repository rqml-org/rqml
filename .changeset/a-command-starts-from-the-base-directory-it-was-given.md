---
"@rqml/cli": minor
---

**Changed:** a command starts from the base directory it was given, or is refused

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

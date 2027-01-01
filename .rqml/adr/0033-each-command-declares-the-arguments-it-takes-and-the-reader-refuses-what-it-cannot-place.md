# ADR-0033: Each command declares the arguments it takes, and the reader refuses what it cannot place

- Status: Accepted
- Date: 2027-01-01
- Classification: derived_from_requirements
- Related requirements: REQ-CLI-SPEC-NAMED, REQ-CLI-ARGUMENTS-PLACED, REQ-CLI-SAFE-INVOCATION, REQ-CLI-EXIT-CODES, REQ-CLI-JSON, REQ-CLI-REFRESH-SEVERAL
- Related ADRs: ADR-0032 (the refresh of `rqml link` reads its arguments as typed; kept as it is, point 12), ADR-0012 (the workspace run and its root)
- Affected components: cli (`runtime.ts`, every file in `commands/`, `workspace.ts`, `index.ts`), the documentation

## Context

Every command of `rqml` reads its arguments through one reader, `parseArgs`. The
reader knows nothing of the command it reads for:

- a word that begins with `--` is an option, whatever its name;
- the word after an option is its value, unless that word begins with a dash;
- an option given twice keeps its last value;
- a word that begins with one dash is a plain argument.

Each command then picks out the options it knows and the plain arguments it
wants, and leaves the rest. Nothing reports what was left. Tried on the
released build (cli 0.13.0), in a directory that holds a `requirements.rqml`
that passes and a second file `other.rqml`:

| Invocation | What happens |
| --- | --- |
| `rqml check --json other.rqml` | checks `requirements.rqml`, in plain text, and passes; the same for `validate`, `status`, `lint`, `overview` |
| `rqml check --workspace .` | no workspace run: one spec is checked (the CI guide warns of it) |
| `rqml check --strictnes certified` | runs at the declared level and passes, where `--strictness certified` fails |
| `rqml check --strictness certified --strictness relaxed` | runs at relaxed |
| `rqml check requirements.rqml other.rqml` | checks the first, says nothing of the second |
| `rqml migrate other.rqml` | rewrites `requirements.rqml`, leaves `other.rqml` |
| `rqml migrate --dry-run other.rqml` | rewrites `requirements.rqml` for good |
| `rqml matrix other.rqml` | reports on `requirements.rqml` |
| `rqml approve REQ-A --staus review` | approves REQ-A; so does `--status` with no value |
| `rqml approve REQ-A REQ-B` | approves the first, exits with 0 |
| `rqml link REQ-A src/a.ts --typ verifiedBy` | writes an implements link and records its baseline |
| `rqml link REQ-A src/b.ts --update extra` | adds a second link instead of repointing the first |

`migrate` and `matrix` show `[path]` in their usage and throw the plain argument
away before they look for the spec. `migrate` is the one command that refuses an
option it does not know, as REQ-CLI-SAFE-INVOCATION asks of every command that
modifies files; `approve`, `link` and `init` do not.

The refresh of `rqml link` got a reader of its own in 0.13.0 (ADR-0032), after
the shared reader had dropped an edge.

How the tool is called today was read from the plugins and integrations of the
organisation. Every caller puts the path before the options or gives none. Two
pass `--strictness` to commands that do not read it: `rqml validate <spec>
--strictness <level>` and `rqml status … --strictness <level> --json`.

## Decision drivers

- A command works on the file it was given, and on no other (REQ-CLI-SPEC-NAMED).
- No argument is passed over without a word (REQ-CLI-ARGUMENTS-PLACED). A
  refusal comes before anything is written or reported.
- An invocation that the help text or the documentation shows keeps working
  (CRIT-CLI-ARGS-SHOWN-FORMS), and so do the invocations of the released
  plugins.
- The rule is one, and it is held in one place: a command that is added later
  cannot forget it.
- Whether an option takes a value is a property of the option, and not of the
  word that happens to follow it.

## Options considered

### Where the rule is held

1. **Each command checks its own leftovers**, as `migrate` does with its list
   of known options. Fourteen copies of the rule, and the fault that a word
   after `--json` becomes its value stays in the reader.
2. **A library for command-line arguments from the registry.** It would do the
   reading. It is a new dependency of the command-line tool for a small
   reader, and the rules of this record (what a refusal says, which forms stay
   for the plugins) would still be written here.
3. **One declaration per command, read by the shared reader (chosen).** A
   command says which options it takes, which of them take a value, and how
   many plain arguments it takes. The reader places every word against the
   declaration, or refuses.

### The word after an option that takes no value

1. **Take it where it reads `true` or `false`.** The refresh met exactly this:
   `true` and `false` are words a path or an identifier may be.
2. **Never take it (chosen).** Such an option is set by standing there. Its
   value can be written with `=`.

### An option the command does not read, and that a released plugin passes

1. **Every command takes every common option** (`--json`, `--strictness`,
   `--base-dir`, `--spec`). Nothing breaks. `rqml show REQ-A --strictness
   strict` then passes an option over without a word, which is what the
   requirement rules out.
2. **Refuse it everywhere.** Two released plugins would get a usage error from
   `validate` and `status` on the day they run the new version.
3. **Each command takes what it reads, and `validate` and `status` also take
   `--strictness` (chosen).** The usage of the two says that the option has no
   effect there.

### A path that begins with a dash

1. **No way to name one.** It would be refused as an unknown option.
2. **`--` ends the options (chosen)**, as most command-line tools have it.
   Every word after it is a plain argument. A caller that passes a path it did
   not write itself can put `--` before it.

### The refresh of `rqml link`

1. **Fold it into the shared reader.** Its form is its own: the option may
   stand several times, with or without a value, and the order of its values
   and of the plain words is the order of the result. The shared reader would
   grow a kind of option that one command uses.
2. **Leave it as ADR-0032 has it (chosen).**

## Decision

**How arguments are read**

1. **One declaration for each command.** A command declares its options, says
   of each whether it takes a value, and says how many plain arguments it
   takes. The shared reader reads the arguments against the declaration before
   the command does anything else. It reads no file.
2. **An option that takes no value** (`--json`, `--workspace`, `--all`,
   `--dry-run`, `--update`, `--list`) never takes the word after it. It is
   written `--name`, `--name=true` or `--name=false`.
3. **An option that takes a value** is written `--name value` or
   `--name=value`. A value that begins with a dash is written with `=`.
4. **`--` ends the options.** Every word after it is a plain argument.
5. **A help request comes first**, as today (REQ-CLI-SAFE-INVOCATION): `-h` or
   `--help` before a `--` prints the help and exits with 0, whatever else the
   arguments hold.

**What is refused**

6. **The reader refuses**, each time as a usage error with exit `64`:
   - an option that the command does not take;
   - an option that takes a value and has none: no word follows it, or the
     word after it begins with a dash;
   - an option that takes no value and is given one other than `true` or
     `false`;
   - an option given more than once. `--workspace` and `--all` are one option;
   - more plain arguments than the command takes, or fewer than it needs;
   - a word that begins with a dash and is no option of the command, a lone
     `-` among them.
7. **Forms that do not go together are refused** where one part would
   otherwise be passed over:
   - `--workspace` with a spec path or with `--spec`;
   - `--ignore` without `--workspace`;
   - `rqml gate` with `--changed` and with plain paths;
   - `rqml skeleton --list` with a kind or with `--id`;
   - `rqml link --update` with `--notes`, `--confidence`, `--tags`, `--status`
     or `--by`, which a repoint does not read.
8. **The refusal** goes to the error stream: one line that names the command
   and the argument and says what is wrong with it, then the usage of the
   command. Nothing goes to the output stream, no file is written, and no
   result is reported.

**What each command takes**

9. **The options and plain arguments of each command:**

   | Command | Plain arguments | Options |
   | --- | --- | --- |
   | `validate`, `status` | `[path]` | `--json`, `--spec`, `--base-dir`, `--workspace`/`--all`, `--ignore`, `--strictness` (no effect, point 10) |
   | `check` | `[path]` | `--json`, `--spec`, `--base-dir`, `--workspace`/`--all`, `--ignore`, `--strictness` |
   | `lint` | `[path]` | `--json`, `--spec`, `--base-dir`, `--strictness` |
   | `overview` | `[path]` | `--json`, `--spec`, `--base-dir`, `--section`, `--id` |
   | `matrix` | `[path]` | `--json`, `--spec`, `--base-dir`, `--status`, `--type`, `--warning` |
   | `migrate` | `[path]` | `--json`, `--spec`, `--base-dir`, `--dry-run` |
   | `init` | `[path]` | `--base-dir` |
   | `show`, `impact` | `<id>` | `--json`, `--spec`, `--base-dir` |
   | `approve` | `<id>` | `--json`, `--spec`, `--base-dir`, `--status` |
   | `gate` | `[paths...]` | `--json`, `--spec`, `--base-dir`, `--changed` |
   | `skeleton` | `<kind>`, or none with `--list` | `--json`, `--id`, `--list` |
   | `link` | `<from> <to>` | `--json`, `--spec`, `--base-dir`, `--type`, `--id`, `--kind`, `--title`, `--notes`, `--confidence`, `--tags`, `--status`, `--by`, `--update` |
   | `link --refresh` | as ADR-0032 has it | as ADR-0032 has it |

   `migrate` took `--strictness` without reading it. It no longer does.
10. **`--strictness` on `validate` and `status`** is taken and has no effect,
    because released plugins pass it. Its value still has to be one of the four
    levels. The usage of the two commands says so.
11. **The plain path of `migrate` and of `matrix` is the spec file**, as it is
    for `validate`. A plain path and `--spec` that name different files are
    refused, as today.
12. **The refresh of `rqml link` keeps its own reading** (ADR-0032, points 10
    to 12). It is chosen by a look at the arguments as typed, for a word
    `--refresh` or `--refresh=…`, before the shared reader.

**How it is held to**

13. **A test reads the invocations that are shown**: every line in a code
    block of the documentation, of the READMEs and of the template for
    `AGENTS.md` that begins with `rqml`, and asks the reader whether it places
    it. What follows a `#` on the line is a comment, and a line with a mark of
    omission (`…` or `...`) is left out. None may be refused
    (CRIT-CLI-ARGS-SHOWN-FORMS). A second test holds that the usage of each
    command names the options of its declaration, all of them and no other.
14. **A test runs every command** with an option that no command takes and
    with a word that begins with one dash, and holds that each exits with `64`
    and that no file of the project is changed or created
    (CRIT-CLI-ARGS-EVERY-COMMAND). A command that is added without a
    declaration fails it.

## Consequences

### Positive

- A command reports on the file it was given. `--json` before a path, and the
  plain path of `migrate` and `matrix`, are read as written.
- A mistyped option is a usage error and no longer a run without it: a check
  at a weaker level, an approval nobody asked for, and a link of another type
  are each refused.
- REQ-CLI-SAFE-INVOCATION is met by every command that writes, where it was met
  by `migrate` alone.
- `rqml check --workspace .` is refused with a message. Before, it checked one
  spec and looked like a workspace run that passed.
- The options of each command stand in one place, and the help text and the
  documentation are held to them by a test.

### Negative

- Invocations that ran by accident are refused: an option a command never
  read, an option given twice, a plain argument too many, and `--json true`
  written as two words, where `true` is now a plain argument.
- `rqml migrate --strictness <level>` is refused. No caller that was read
  passes it.
- `rqml approve` with several identifiers is refused, where it approved the
  first. Taking several is a matter of its own.
- `validate` and `status` take an option that does nothing, for as long as the
  plugins pass it.
- Two readers of arguments remain: the shared one, and that of the refresh.

### Not part of this

- What the MCP tools do with an input they do not know. Their input is
  structured, and no word of it is read as the value of another.
- `rqml approve` for several requirements in one run.
- A guess at the option that was meant ("did you mean `--strictness`?").
- `rqml init <directory>`: the plain argument is the spec file to create, and a
  directory there is reported as a file that exists.
- The plugins: none has to change. They may put `--` before a path they pass
  on.

## Supersession

None. ADR-0032 stands.

#!/usr/bin/env node
import { createRequire } from "node:module";
import { commandNamed } from "./arguments.js";
import { EXIT, UsageError } from "./runtime.js";

// The version lives in package.json (changesets bumps it there); resolving it
// at runtime keeps `rqml --version` truthful. From dist/index.js and from
// src/index.ts alike, ../package.json is this package's manifest.
const VERSION = (createRequire(import.meta.url)("../package.json") as { version: string })
  .version;

const HELP = `rqml — RQML reference CLI (v${VERSION})

Usage:
  rqml <command> [spec.rqml] [options]

Commands:
  init [path]        Scaffold a starter spec and merge the RQML block into AGENTS.md
  validate [path]    Document validation: XML well-formedness, XSD, referential integrity
  status [path]      Show spec, coverage, and lint summary
  lint [path]        Semantic lint findings; severity scales with --strictness (exit 1 on error)
  check [path]       Deterministic gate: document validation + trace coverage + drift
  link <id> <uri>    Record a trace edge (any type) and its drift baseline
                     (--update repoints an existing edge; --refresh <edge-id> ...
                     re-records only the baseline of each edge named)
  show <id>          Extract one artifact with its trace neighborhood
  overview [path]    Readable spec projection (whole, or --section/--id scoped)
  impact <id>        What is affected, transitively, if this artifact changes
  matrix [path]      Traceability matrix: status, goals, code, tests, warnings
  approve <id>       Transition a requirement's status (--status, default approved)
  gate [paths...]    Block implementation of non-approved requirements (exit 2)
  skeleton <kind>    Print a schema-valid snippet (--list names every kind)
  migrate [path]     Rewrite a 2.0.1/2.1.0 spec to the current schema version
                     (compact trace edges, RFC-0003; --dry-run to preview)

Arguments:
  An option that takes a value is written --name <value> or --name=<value>; an
  option that takes none never takes the word after it. -- ends the options, so
  a path that begins with a dash can be named after it. An argument a command
  cannot place is refused (exit 64), an empty one among them: nothing is then
  written or reported.

Options:
  --json                 Emit machine-readable JSON (reporting commands)
  --section, --id        Scope overview (comma-separated section titles or element ids)
  --status, --type, --warning  Filter matrix rows; for approve, --status sets the target (default approved)
  --dry-run              migrate: report what would change and write nothing
  --list                 skeleton: name every kind and where its snippet belongs
  --changed <paths>      Scope gate to changed paths (or pass paths as positionals)
  --strictness <level>   relaxed | standard | strict | certified. Without it, check
                         runs at the level declared in AGENTS.md, else standard;
                         lint defaults to standard
  --base-dir <dir>       Where spec discovery starts / the --workspace root, and where a spec path and a path given to link are read from (code links resolve against the spec's own directory).
                         A name that is no directory that can be read is refused
  --spec <path>          Explicit spec file, for every command that reads one
  --workspace, --all     validate/status/check: run across every spec in the repo (one exit code);
                         takes no spec path: the directory is named with --base-dir
  --ignore <names>       Comma-separated directory names to skip during --workspace discovery
  --type <type>          Link type: implements | verifiedBy (default: implements)
  --id <id>              Explicit edge id (link) or skeleton root id
  --kind <kind>          Locator kind hint for link (default: code/test by type)
  --title <title>        Locator title hint for link
  --notes, --confidence, --tags, --by, --status  Of a new link: why, how sure (0 to 1), labels, who, its status
  --update               Replace the external locator of an existing edge (link)
  --refresh <edge-id> ...  Re-record the drift baseline of each edge named, all or none (link)
  -h, --help             Show this help
  -v, --version          Show version

Exit codes: 0 ok · 1 validation failure · 2 check (drift/coverage) failure · 64 usage
`;

/** `-h`/`--help` anywhere in a command's arguments is a help request. */
const HELP_FLAGS = new Set(["-h", "--help"]);

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;

  // A help request is never an action (REQ-CLI-SAFE-INVOCATION). Handled here,
  // before dispatch, so it holds for every command: previously only the command
  // position was checked, so `rqml migrate --help` fell through to the command,
  // which — having no required positional — discovered a spec and rewrote it.
  // Words after `--` are plain arguments, so a path of that name is no request.
  const end = rest.indexOf("--");
  const options = end === -1 ? rest : rest.slice(0, end);
  if (cmd !== undefined && options.some((a) => HELP_FLAGS.has(a))) {
    process.stdout.write(HELP);
    return EXIT.OK;
  }

  // Every command is run from the table, which pairs it with the declaration
  // of what it takes (ADR-0033, point 9).
  const command = commandNamed(cmd);
  if (command !== undefined) return command.run(rest);

  switch (cmd) {
    case "-v":
    case "--version":
      // No word of an invocation is passed over (REQ-CLI-ARGUMENTS-PLACED).
      if (rest.length > 0) {
        throw new UsageError(`${cmd} takes no argument, and is given "${rest[0]}"`);
      }
      process.stdout.write(`${VERSION}\n`);
      return EXIT.OK;
    case undefined:
    case "-h":
    case "--help":
      process.stdout.write(HELP);
      return EXIT.OK;
    default:
      process.stderr.write(`rqml: unknown command "${cmd}"\n\n${HELP}`);
      return EXIT.USAGE;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    const isUsage = err instanceof UsageError;
    process.stderr.write(`rqml: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = isUsage ? EXIT.USAGE : EXIT.VALIDATION;
  });

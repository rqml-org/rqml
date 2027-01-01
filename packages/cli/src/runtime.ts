import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  STRICTNESS_LEVELS,
  type StrictnessLevel,
  isStrictnessLevel,
  resolveGoverningSpec,
} from "@rqml/core";

/**
 * The ADR directory that belongs to a spec: `.rqml/adr/` beside it, per the
 * canonical layout (REQ-ADR-CONVENTION). Derived rather than configured so a
 * project that follows the convention needs no setup, and so every command
 * agrees on where the records live.
 */
export function adrDirFor(specPath: string): string {
  return join(dirname(resolve(specPath)), ".rqml", "adr");
}

/**
 * Documented, stable process exit codes (REQ-CLI-EXIT-CODES). Loosely follows
 * sysexits.h: usage errors are 64.
 */
export const EXIT = {
  OK: 0,
  /** The document is not well-formed, schema-invalid, or fails integrity. */
  VALIDATION: 1,
  /** The check gate failed on blocking drift or coverage. */
  CHECK: 2,
  /** The command was invoked incorrectly. */
  USAGE: 64,
} as const;

export type Strictness = StrictnessLevel;

export interface Args {
  positionals: string[];
  json: boolean;
  /**
   * The level given with `--strictness`, else `standard`. `check` tells the two
   * apart by the flag, since it reads the declared level when none was given.
   */
  strictness: Strictness;
  baseDir: string;
  /**
   * Every option that was given, under its name: the text of an option that
   * takes a value, and `true` or `false` for one that takes none.
   */
  flags: Map<string, string | boolean>;
}

export class UsageError extends Error {}

/**
 * What a command takes (REQ-CLI-ARGUMENTS-PLACED, ADR-0033 point 1). Each
 * command declares it once, and `parseArgs` places every word of an invocation
 * against it, or refuses. The reader itself knows no command.
 */
export interface CommandArguments {
  /** The name of the command, as it is typed. */
  command: string;
  /** The usage of the command, which a refusal shows. */
  usage: string;
  /** Options that take a value: `--name value` or `--name=value`. */
  values?: readonly string[];
  /** Those of `values` whose value is a list of names, separated by commas. */
  lists?: readonly string[];
  /** Options that take none: `--name`, `--name=true` or `--name=false`. */
  switches?: readonly string[];
  /**
   * The plain arguments, by the names the usage gives them: `<id>` is needed,
   * `[path]` may be left out, and `[paths...]` stands for any number.
   */
  plain?: readonly string[];
  /**
   * What is wrong where arguments that are each placed do not go together, or
   * nothing (ADR-0033, point 7). The reader asks once every word is placed, so
   * such a form is refused where the others are: before the command reads or
   * writes, and by the test that places the invocations the documentation
   * shows.
   */
  together?: (args: Args) => string | undefined;
}

/** A second name of an option. Both names are one option. */
const ALIASES: ReadonlyMap<string, string> = new Map([["all", "workspace"]]);

/**
 * A refusal of an invocation: one line that names the command and says what is
 * wrong with which argument, then the usage of the command (ADR-0033, point
 * 8). It is thrown before the command reads or writes anything, and the entry
 * point turns it into the usage exit status.
 */
export function refusal(takes: CommandArguments, what: string): UsageError {
  return new UsageError(`${takes.command} ${what}\n${takes.usage}`);
}

/**
 * Read the arguments of a command against what the command takes.
 *
 * Whether an option takes a value is a property of the option, never of the
 * word that happens to follow it. The reader it replaces gave the word after
 * any option to that option, kept options it did not know and the last value
 * of an option given twice, so `rqml check --json other.rqml` checked the spec
 * of the working directory, and a mistyped `--strictness` ran the check at the
 * declared level (REQ-CLI-SPEC-NAMED, REQ-CLI-ARGUMENTS-PLACED).
 *
 * - An option that takes no value never takes the next word.
 * - An option that takes a value takes the next word, or the text after `=`.
 *   A value that begins with a dash is written with `=`.
 * - `--` ends the options: every word after it is a plain argument.
 * - Everything that cannot be placed is refused: an option the command does
 *   not take, a value that is missing or that the option does not take, an
 *   option given more than once, a plain argument too many or too few, and a
 *   word that begins with a dash and is no option.
 * - An empty word names nothing, so it is refused as well: as a plain
 *   argument, as the value of an option, and as a list that holds only
 *   commas. A script that gives an empty variable for a path would otherwise
 *   run as if the argument was not there (ADR-0034).
 *
 * The reader opens no file.
 */
export function parseArgs(rest: readonly string[], takes: CommandArguments): Args {
  const values = new Set(takes.values ?? []);
  const lists = new Set(takes.lists ?? []);
  const switches = new Set(takes.switches ?? []);
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  /** The name each option was typed under, for the wording of a repeat. */
  const typedAs = new Map<string, string>();
  let optionsEnded = false;

  /** An option that takes a value gets it, unless the value names nothing. */
  const give = (name: string, typed: string, value: string): void => {
    if (value === "") {
      throw refusal(takes, `is given --${typed} with an empty value`);
    }
    if (lists.has(name) && value.split(/[\s,]+/).every((part) => part === "")) {
      throw refusal(
        takes,
        `is given --${typed} with a value that names nothing: "${value}"`,
      );
    }
    flags.set(name, value);
  };

  for (let i = 0; i < rest.length; i++) {
    const word = rest[i] as string;
    if (word === "") {
      throw refusal(takes, "is given an empty argument");
    }
    if (optionsEnded || !word.startsWith("-")) {
      positionals.push(word);
      continue;
    }
    if (word === "--") {
      optionsEnded = true;
      continue;
    }
    if (!word.startsWith("--")) {
      throw refusal(
        takes,
        `does not take "${word}", which begins with a dash and is no option of the command`,
      );
    }
    const eq = word.indexOf("=");
    const typed = eq === -1 ? word.slice(2) : word.slice(2, eq);
    const given = eq === -1 ? undefined : word.slice(eq + 1);
    const name = ALIASES.get(typed) ?? typed;
    const isSwitch = switches.has(name);
    if (!isSwitch && !values.has(name)) {
      throw refusal(takes, `does not take the option --${typed}`);
    }
    const before = typedAs.get(name);
    if (before !== undefined) {
      throw refusal(
        takes,
        before === typed
          ? `is given --${typed} more than once`
          : `is given --${before} and --${typed}, which are one option`,
      );
    }
    typedAs.set(name, typed);
    if (isSwitch) {
      if (given !== undefined && given !== "true" && given !== "false") {
        throw refusal(
          takes,
          `is given --${typed}="${given}", and --${typed} takes no value`,
        );
      }
      flags.set(name, given !== "false");
      continue;
    }
    if (given !== undefined) {
      give(name, typed, given);
      continue;
    }
    const next = rest[i + 1];
    if (next === undefined) {
      throw refusal(takes, `is given --${typed} without its value`);
    }
    if (next.startsWith("-")) {
      throw refusal(
        takes,
        `is given --${typed} without its value: the word after it is "${next}". A value that begins with a dash is written --${typed}=${next}`,
      );
    }
    give(name, typed, next);
    i++;
  }

  const plain = takes.plain ?? [];
  const open = plain.some((name) => name.includes("..."));
  if (!open && positionals.length > plain.length) {
    throw refusal(takes, `does not take the argument "${positionals[plain.length]}"`);
  }
  const needed = plain.filter((name) => name.startsWith("<"));
  if (positionals.length < needed.length) {
    throw refusal(takes, `needs ${needed.slice(positionals.length).join(" ")}`);
  }

  const strictness = String(flags.get("strictness") ?? "standard");
  if (!isStrictnessLevel(strictness)) {
    throw refusal(
      takes,
      `is given an unknown strictness "${strictness}" (${STRICTNESS_LEVELS.join("|")})`,
    );
  }
  const args: Args = {
    positionals,
    json: flags.get("json") === true,
    strictness,
    baseDir: resolve(String(flags.get("base-dir") ?? process.cwd())),
    flags,
  };
  const wrong = takes.together?.(args);
  if (wrong !== undefined) throw refusal(takes, wrong);
  return args;
}

/** True where an option that takes no value was given and not set to false. */
export function flagOn(args: Args, name: string): boolean {
  return args.flags.get(name) === true;
}

/** A flag's string value, or `undefined` when absent or value-less. */
export function flagString(args: Args, name: string): string | undefined {
  const value = args.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

/**
 * Args for spec resolution in commands whose positionals are not the spec
 * path: an explicit `--spec <path>` wins, else the base-dir spec is discovered.
 */
export function specArgs(args: Args): Args {
  const override = flagString(args, "spec");
  return { ...args, positionals: override !== undefined ? [override] : [] };
}

/**
 * Resolve the spec governing the base directory: an explicit positional path
 * or `--spec`, otherwise the nearest spec walking up from `baseDir` to the
 * repository boundary (REQ-CORE-SPEC-DISCOVERY, via `@rqml/core`). A directory
 * holding several `*.rqml` and no `requirements.rqml` is reported as ambiguous
 * rather than guessed. The `.rqml/` governance folder is never the spec.
 *
 * `--spec` is honoured here, not only by the commands whose positional is an
 * artifact id (REQ-CLI-SAFE-INVOCATION). It used to be read solely via
 * `specArgs`, so `rqml validate --spec other.rqml` silently validated the
 * *discovered* spec and reported success for a file it never opened — a
 * validator's worst failure mode, and indistinguishable from a real pass.
 * A flag that names the document a command operates on must either take
 * effect or be refused; it must never be dropped.
 */
export function resolveSpecPath(args: Args): string {
  const viaFlag = flagString(args, "spec");
  const positional = args.positionals[0];
  if (viaFlag !== undefined && positional !== undefined) {
    // `specArgs` funnels --spec into the positional, so equal values are the
    // normal path for link/show/impact and are not a conflict.
    if (resolve(args.baseDir, viaFlag) !== resolve(args.baseDir, positional)) {
      throw new UsageError(
        `conflicting spec paths: "${positional}" and --spec "${viaFlag}"; pass one`,
      );
    }
  }
  const explicit = positional ?? viaFlag;
  if (explicit !== undefined) {
    const p = resolve(args.baseDir, explicit);
    if (!existsSync(p)) throw new UsageError(`spec file not found: ${explicit}`);
    if (statSync(p).isDirectory()) {
      throw new UsageError(`"${explicit}" is a directory, not an .rqml file`);
    }
    return p;
  }
  const found = resolveGoverningSpec(args.baseDir);
  if (found.kind === "resolved") return found.specPath;
  if (found.kind === "ambiguous") {
    throw new UsageError(
      `multiple .rqml documents in ${found.dir} and no requirements.rqml ` +
        `(${found.candidates.join(", ")}); rename one to requirements.rqml or pass a path`,
    );
  }
  throw new UsageError(
    "no .rqml document found in this directory or its parents; pass a path",
  );
}

/**
 * What is wrong with the arguments of a command that can run over every spec
 * (`--workspace`, or `--all`, which is the same option), or nothing. A
 * workspace run finds its specs itself, so it is refused together with a spec
 * path or `--spec`, and `--ignore` is refused without it: each would otherwise
 * be passed over without a word (ADR-0033, point 7). Before, `rqml check
 * --workspace .` made `.` the value of the option, ran no workspace check, and
 * looked like one that passed.
 */
export function workspaceTogether(args: Args): string | undefined {
  if (!flagOn(args, "workspace")) {
    return args.flags.has("ignore")
      ? "is given --ignore, which goes with --workspace only"
      : undefined;
  }
  const path = args.positionals[0];
  if (path !== undefined) {
    return `does not take the path "${path}" with --workspace, which runs over every spec under the base directory; name that directory with --base-dir`;
  }
  if (args.flags.has("spec")) {
    return "does not take --spec with --workspace, which runs over every spec under the base directory";
  }
  return undefined;
}

export function readSpec(args: Args): { path: string; xml: string } {
  const path = resolveSpecPath(args);
  return { path, xml: readFileSync(path, "utf8") };
}

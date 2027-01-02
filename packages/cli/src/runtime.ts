import {
  constants,
  type BigIntStats,
  type Stats,
  accessSync,
  lstatSync,
  readFileSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  STATUS_VALUES,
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
  /**
   * What the command takes that these arguments were placed for. What is
   * refused after the reader can so name the command and show its usage
   * (ADR-0035, point 12).
   */
  takes: CommandArguments;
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
    takes,
  };
  const wrong = takes.together?.(args);
  if (wrong !== undefined) throw refusal(takes, wrong);
  return args;
}

/**
 * The arguments of a run (REQ-CLI-BASE-DIRECTORY; ADR-0035, points 1 and 2):
 * each word placed by the reader, which reads no file, and then the base
 * directory judged. Every command takes its arguments from here and not from
 * the reader, so that none looks for a spec, reads or writes before the
 * directory it was given is known to be one.
 */
export function argumentsFor(rest: readonly string[], takes: CommandArguments): Args {
  return baseDirectoryJudged(parseArgs(rest, takes));
}

/**
 * The arguments as they were given, or a refusal where `--base-dir` names
 * something that is no directory that can be read (ADR-0035, points 3 to 7).
 *
 * The search for a spec takes a path that is not there for a file that is
 * about to be made, and starts from the directory it would lie in. That is
 * right for the question which spec governs a new file, and wrong for a
 * directory that an invocation names: `rqml check --base-dir nothere` passed
 * on the spec of the working directory, and `rqml approve` and `rqml link`
 * wrote into it.
 *
 * Only a directory that is named is judged. Without `--base-dir` the base
 * directory is the working directory, and nothing is asked about it.
 *
 * The name is judged as it was typed, the way the operating system reads it,
 * and not by the path the reader made of it: that path has every `..` taken
 * out by the text alone, so `nothere/..` became the working directory and
 * passed. A name in which `..` follows a symbolic link is read in two ways,
 * by the link and by the text, and is refused where the two do not lead to
 * one directory (ADR-0036, points 1 and 2).
 */
export function baseDirectoryJudged(args: Args): Args {
  const named = flagString(args, "base-dir");
  if (named === undefined) return args;
  const wrong = noDirectoryToReadFrom(named) ?? elsewhereByText(named, args.baseDir);
  if (wrong !== undefined) {
    throw refusal(args.takes, `is given --base-dir "${named}", ${wrong}`);
  }
  return args;
}

/** What is wrong with a name as a directory to read from, or nothing. */
function noDirectoryToReadFrom(path: string): string | undefined {
  let stats: Stats;
  try {
    // A symbolic link is followed: a link to a directory is a directory.
    stats = statSync(path);
  } catch (err) {
    return notFound(path, err, "directory");
  }
  if (!stats.isDirectory()) return "which is not a directory";
  try {
    // To look for a spec the process has to list the directory and to enter
    // it. Where the operating system cannot say, the directory counts as one
    // that can be read.
    accessSync(path, constants.R_OK | constants.X_OK);
  } catch {
    return "a directory that cannot be read";
  }
  return undefined;
}

/**
 * What is wrong where a name that the operating system finds, and the path
 * that the text of the name gives, are not one directory; or nothing. The
 * run starts from the path by the text, so the two have to be the same.
 *
 * The two are the same where the system gives them one identity. Their real
 * paths are not compared: a path can be too long for the system to give, and
 * two spellings of one directory can differ in their letters.
 */
function elsewhereByText(named: string, byText: string): string | undefined {
  let text: BigIntStats;
  try {
    text = statSync(byText, { bigint: true });
  } catch (err) {
    const code = codeOf(err);
    // By its text the name leads to nothing, and the system found a directory.
    if (code === "ENOENT" || code === "ENOTDIR") return ELSEWHERE;
    // The name is one the system takes and its full path is not: too long,
    // or through a directory that cannot be entered from where the path starts.
    return `whose full path the operating system does not take (${code ?? "no code given"})`;
  }
  const found = statSync(named, { bigint: true });
  return found.dev === text.dev && found.ino === text.ino ? undefined : ELSEWHERE;
}

const ELSEWHERE =
  'in which ".." after a symbolic link leads elsewhere than the text of the name says';

/**
 * What is wrong with a name that the operating system does not find.
 *
 * A name typed with a slash after it is asked about without the slash, which
 * makes the system follow a link and look for a directory: so a file and a
 * link that leads nowhere are still told apart from a name that names nothing.
 */
function notFound(path: string, err: unknown, what: "directory" | "file"): string {
  const code = codeOf(err);
  // The name may be there: a directory on the way to it may not be entered.
  if (code === "EACCES" || code === "EPERM") return "which cannot be reached";
  const bare = path.replace(/(?:[\\/]+\.?)+$/, "");
  const name = bare === "" ? path : bare;
  if (name !== path && isThere(name)) return "which is not a directory";
  return isLink(name)
    ? "a link that leads nowhere"
    : `and no ${what} of that name is there`;
}

/** True where the operating system finds something under the path. */
function isThere(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** True where the path itself is a symbolic link, wherever it leads. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The code of an error of the file system, where it has one. */
function codeOf(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/**
 * What is wrong with a `--status`, or nothing (ADR-0035, point 14). The
 * library has one list of statuses for every element and judges the value
 * before it reads the document, so the words alone show a value that is none
 * of them. A status of the list that the element does not take is left to the
 * library, which alone can say.
 */
export function statusNamed(args: Args): string | undefined {
  const status = flagString(args, "status");
  return status !== undefined && !(STATUS_VALUES as readonly string[]).includes(status)
    ? `is given --status "${status}", which is no status (${STATUS_VALUES.join("|")})`
    : undefined;
}

/**
 * What is wrong with a path as a spec file to read, or nothing. The cases are
 * told apart as those of the base directory are (ADR-0036, point 4).
 */
function noSpecFileToRead(path: string): string | undefined {
  let stats: Stats;
  try {
    stats = statSync(path);
  } catch (err) {
    return notFound(path, err, "file");
  }
  return stats.isDirectory() ? "which is a directory and no .rqml file" : undefined;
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
 *
 * Where no spec is found the invocation is refused in the form of every other
 * refusal: the command, what is wrong, then the usage of the command
 * (ADR-0035, point 11).
 */
export function resolveSpecPath(args: Args): string {
  const viaFlag = flagString(args, "spec");
  const positional = args.positionals[0];
  if (viaFlag !== undefined && positional !== undefined) {
    // `specArgs` funnels --spec into the positional, so equal values are the
    // normal path for link/show/impact and are not a conflict. The two are
    // compared by their text: two names of one file are refused as different,
    // and two files never pass for one (ADR-0035, point 13).
    if (resolve(args.baseDir, viaFlag) !== resolve(args.baseDir, positional)) {
      throw refusal(
        args.takes,
        `is given two spec paths, "${positional}" and --spec "${viaFlag}"`,
      );
    }
  }
  const explicit = positional ?? viaFlag;
  if (explicit !== undefined) {
    const p = resolve(args.baseDir, explicit);
    const wrong = noSpecFileToRead(p);
    if (wrong !== undefined) {
      throw refusal(args.takes, `is given the spec path "${explicit}", ${wrong}`);
    }
    return p;
  }
  const found = resolveGoverningSpec(args.baseDir);
  if (found.kind === "resolved") return found.specPath;
  if (found.kind === "ambiguous") {
    throw refusal(
      args.takes,
      `finds no spec: several .rqml documents in ${found.dir} and no requirements.rqml (${found.candidates.join(", ")}); rename one to requirements.rqml or name one`,
    );
  }
  throw refusal(
    args.takes,
    `finds no spec: no .rqml document found in ${args.baseDir} or its parent directories`,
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

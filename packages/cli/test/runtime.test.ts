import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CommandArguments,
  EXIT,
  UsageError,
  flagOn,
  flagString,
  parseArgs,
  refusal,
  resolveSpecPath,
  specArgs,
  workspaceTogether,
} from "../src/runtime.js";

/** A command of the tests: what a reporting command with two arguments takes. */
const TAKES: CommandArguments = {
  command: "demo",
  usage: "usage: rqml demo [first] [second] [--json] [--strictness <level>]",
  values: ["strictness", "type", "id", "spec"],
  switches: ["json"],
  plain: ["[first]", "[second]"],
};

/** What the tests below read against: two switches, value options, an open list. */
const OPEN: CommandArguments = {
  command: "gather",
  usage:
    "usage: rqml gather <id> [paths...] [--json] [--workspace] [--spec <path>] [--base-dir <dir>]",
  values: ["spec", "ignore", "title", "base-dir"],
  lists: ["ignore"],
  switches: ["json", "workspace"],
  plain: ["<id>", "[paths...]"],
};

/** The first line of the refusal that reading the words ends with. */
function refusedWith(words: string[], takes: CommandArguments = TAKES): string {
  try {
    parseArgs(words, takes);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    // The usage of the command follows the line that says what is wrong.
    expect(error.message.split("\n").slice(1).join("\n")).toBe(takes.usage);
    return error.message.split("\n")[0] as string;
  }
  throw new Error(`not refused: ${words.join(" ")}`);
}

describe("parseArgs places every word or refuses (REQ-CLI-ARGUMENTS-PLACED, ADR-0033)", () => {
  it("an option that takes no value never takes the word after it (REQ-CLI-SPEC-NAMED)", () => {
    const a = parseArgs(["--json", "other.rqml"], TAKES);
    expect(a.json).toBe(true);
    expect(a.positionals).toEqual(["other.rqml"]);
    expect(a.flags.get("json")).toBe(true);
  });

  it("reads an option without a value as --name, --name=true or --name=false", () => {
    expect(flagOn(parseArgs(["--json"], TAKES), "json")).toBe(true);
    expect(flagOn(parseArgs(["--json=true"], TAKES), "json")).toBe(true);
    const off = parseArgs(["--json=false"], TAKES);
    expect(flagOn(off, "json")).toBe(false);
    expect(off.json).toBe(false);
    // It was given, and it is off.
    expect(off.flags.get("json")).toBe(false);
    expect(flagOn(parseArgs([], TAKES), "json")).toBe(false);
    expect(refusedWith(["--json=yes"])).toBe(
      'demo is given --json="yes", and --json takes no value',
    );
    expect(refusedWith(["--json="])).toBe(
      'demo is given --json="", and --json takes no value',
    );
  });

  it("reads an option with a value as --name value or --name=value", () => {
    expect(flagString(parseArgs(["--type", "a"], TAKES), "type")).toBe("a");
    expect(flagString(parseArgs(["--type=a"], TAKES), "type")).toBe("a");
    expect(flagString(parseArgs(["--type=a=b"], TAKES), "type")).toBe("a=b");
    // A value that begins with a dash is written with =.
    expect(flagString(parseArgs(["--type=-a"], TAKES), "type")).toBe("-a");
    expect(flagString(parseArgs(["--type=--json"], TAKES), "type")).toBe("--json");
    // The value is taken whole, and the word after it is placed on its own.
    const a = parseArgs(["--type", "a", "b"], TAKES);
    expect(a.positionals).toEqual(["b"]);
  });

  it("refuses an option that takes a value and has none", () => {
    expect(refusedWith(["--type"])).toBe("demo is given --type without its value");
    expect(refusedWith(["one", "--type"])).toBe("demo is given --type without its value");
    expect(refusedWith(["--type", "--json"])).toBe(
      'demo is given --type without its value: the word after it is "--json". A value that begins with a dash is written --type=--json',
    );
    expect(refusedWith(["--type", "-x"])).toContain("--type=-x");
    expect(refusedWith(["--type", "--"])).toContain(
      "demo is given --type without its value",
    );
  });

  it("refuses an empty word: a plain argument, a value, and a list that names nothing (ADR-0034)", () => {
    // A script that gives an empty variable would run as if nothing was given.
    expect(refusedWith([""])).toBe("demo is given an empty argument");
    expect(refusedWith(["a", ""])).toBe("demo is given an empty argument");
    expect(refusedWith(["--", ""])).toBe("demo is given an empty argument");
    expect(refusedWith(["--type="])).toBe("demo is given --type with an empty value");
    expect(refusedWith(["--type", ""])).toBe("demo is given --type with an empty value");
    expect(refusedWith(["--strictness="])).toBe(
      "demo is given --strictness with an empty value",
    );
    // A list of commas and blanks names nothing; one name among them is a list.
    expect(refusedWith(["x", "--ignore", ","], OPEN)).toBe(
      'gather is given --ignore with a value that names nothing: ","',
    );
    expect(refusedWith(["x", "--ignore= , ,"], OPEN)).toBe(
      'gather is given --ignore with a value that names nothing: " , ,"',
    );
    expect(flagString(parseArgs(["x", "--ignore", ",a,"], OPEN), "ignore")).toBe(",a,");
    // An option that holds one value takes commas as they are.
    expect(flagString(parseArgs(["x", "--title", ","], OPEN), "title")).toBe(",");
    expect(flagString(parseArgs(["x", "--title", " "], OPEN), "title")).toBe(" ");
  });

  it("refuses an option the command does not take, whatever its form", () => {
    expect(refusedWith(["--strictnes", "strict"])).toBe(
      "demo does not take the option --strictnes",
    );
    expect(refusedWith(["--bogus"])).toBe("demo does not take the option --bogus");
    expect(refusedWith(["--bogus=1"])).toBe("demo does not take the option --bogus");
    expect(refusedWith(["--workspace"])).toBe(
      "demo does not take the option --workspace",
    );
    expect(refusedWith(["--all"])).toBe("demo does not take the option --all");
    expect(refusedWith(["--JSON"])).toBe("demo does not take the option --JSON");
    expect(refusedWith(["--=1"])).toBe("demo does not take the option --");
    expect(refusedWith(["---json"])).toBe("demo does not take the option ---json");
  });

  it("refuses an option given more than once, in either form and under either name", () => {
    expect(refusedWith(["--type", "a", "--type", "b"])).toBe(
      "demo is given --type more than once",
    );
    expect(refusedWith(["--type=a", "--type", "a"])).toBe(
      "demo is given --type more than once",
    );
    expect(refusedWith(["--json", "--json"])).toBe("demo is given --json more than once");
    expect(refusedWith(["--json=false", "--json"])).toBe(
      "demo is given --json more than once",
    );
    // The refusal names the options as they were typed, in the order typed.
    expect(refusedWith(["x", "--workspace", "--all"], OPEN)).toBe(
      "gather is given --workspace and --all, which are one option",
    );
    expect(refusedWith(["x", "--all", "--workspace"], OPEN)).toBe(
      "gather is given --all and --workspace, which are one option",
    );
    expect(refusedWith(["x", "--all=false", "--workspace"], OPEN)).toBe(
      "gather is given --all and --workspace, which are one option",
    );
    expect(refusedWith(["x", "--all", "--all"], OPEN)).toBe(
      "gather is given --all more than once",
    );
    expect(refusedWith(["x", "--workspace", "--workspace=true"], OPEN)).toBe(
      "gather is given --workspace more than once",
    );
    expect(flagOn(parseArgs(["x", "--all"], OPEN), "workspace")).toBe(true);
    expect(flagOn(parseArgs(["x", "--workspace"], OPEN), "workspace")).toBe(true);
  });

  it("refuses a word that begins with one dash, a lone dash among them", () => {
    expect(refusedWith(["-n"])).toBe(
      'demo does not take "-n", which begins with a dash and is no option of the command',
    );
    expect(refusedWith(["-"])).toContain('demo does not take "-"');
    expect(refusedWith(["-json"])).toContain('demo does not take "-json"');
    expect(refusedWith(["one", "-x", "two"])).toContain('"-x"');
  });

  it("ends the options at --, and places every word after it as a plain argument", () => {
    const a = parseArgs(["--json", "--", "--type", "-x"], TAKES);
    expect(a.positionals).toEqual(["--type", "-x"]);
    expect(a.json).toBe(true);
    expect(a.flags.has("type")).toBe(false);
    // A second -- is a plain argument like any other.
    expect(parseArgs(["x", "--", "--", "-"], OPEN).positionals).toEqual(["x", "--", "-"]);
    // The words after it are counted like the ones before it.
    expect(refusedWith(["--", "a", "b", "c"])).toBe(
      'demo does not take the argument "c"',
    );
    expect(parseArgs(["--"], TAKES).positionals).toEqual([]);
  });

  it("refuses a plain argument beyond those the command takes, by the first of them", () => {
    expect(refusedWith(["a", "b", "c", "d"])).toBe('demo does not take the argument "c"');
    expect(refusedWith(["a", "--json", "b", "c"])).toBe(
      'demo does not take the argument "c"',
    );
    expect(parseArgs(["a", "b"], TAKES).positionals).toEqual(["a", "b"]);
    const none: CommandArguments = { command: "none", usage: "usage: rqml none" };
    expect(refusedWith(["a"], none)).toBe('none does not take the argument "a"');
    expect(refusedWith(["--json"], none)).toBe("none does not take the option --json");
    expect(parseArgs([], none).positionals).toEqual([]);
  });

  it("refuses where a plain argument that the command needs is missing, by its name", () => {
    expect(refusedWith([], OPEN)).toBe("gather needs <id>");
    expect(refusedWith(["--json"], OPEN)).toBe("gather needs <id>");
    const two: CommandArguments = {
      command: "join",
      usage: "usage: rqml join <from> <to>",
      plain: ["<from>", "<to>"],
    };
    expect(refusedWith([], two)).toBe("join needs <from> <to>");
    expect(refusedWith(["a"], two)).toBe("join needs <to>");
    expect(parseArgs(["a", "b"], two).positionals).toEqual(["a", "b"]);
    expect(refusedWith(["a", "b", "c"], two)).toBe('join does not take the argument "c"');
  });

  it("takes any number of plain arguments where the usage shows a list", () => {
    const a = parseArgs(["x", "a", "b", "c", "d", "e"], OPEN);
    expect(a.positionals).toEqual(["x", "a", "b", "c", "d", "e"]);
    expect(parseArgs(["x"], OPEN).positionals).toEqual(["x"]);
  });

  it("judges the level of --strictness after the words are placed, and refuses as for any other argument", () => {
    expect(refusedWith(["--strictness", "bogus"])).toBe(
      'demo is given an unknown strictness "bogus" (relaxed|standard|strict|certified)',
    );
    expect(refusedWith(["--strictness", "Strict"])).toContain(
      'unknown strictness "Strict"',
    );
    // A command that does not take the option runs at the standard level.
    expect(parseArgs(["x"], OPEN).strictness).toBe("standard");
    expect(refusedWith(["x", "--strictness", "strict"], OPEN)).toBe(
      "gather does not take the option --strictness",
    );
  });

  it("reads --base-dir against the working directory, and opens no file", () => {
    expect(parseArgs(["x"], OPEN).baseDir).toBe(process.cwd());
    expect(parseArgs(["x", "--base-dir", "no/such/dir"], OPEN).baseDir).toBe(
      join(process.cwd(), "no/such/dir"),
    );
    expect(parseArgs(["x", "--base-dir=/no/such/dir"], OPEN).baseDir).toBe(
      "/no/such/dir",
    );
    expect(refusedWith(["x", "--base-dir="], OPEN)).toBe(
      "gather is given --base-dir with an empty value",
    );
    const a = parseArgs(["x", "--spec", "no/such/file.rqml"], OPEN);
    expect(flagString(a, "spec")).toBe("no/such/file.rqml");
  });

  it("asks the command whether the placed arguments go together, last of all (ADR-0033, point 7)", () => {
    const seen: string[][] = [];
    const takes: CommandArguments = {
      ...OPEN,
      together: (args) => {
        seen.push(args.positionals);
        return args.json && args.positionals.length > 1
          ? "cannot answer in JSON for a list"
          : undefined;
      },
    };
    expect(parseArgs(["x", "a"], takes).positionals).toEqual(["x", "a"]);
    expect(refusedWith(["x", "a", "--json"], takes)).toBe(
      "gather cannot answer in JSON for a list",
    );
    // A word that cannot be placed is refused first: the command is not asked.
    expect(refusedWith(["x", "--bogus", "--json", "a"], takes)).toBe(
      "gather does not take the option --bogus",
    );
    expect(refusedWith(["--json"], takes)).toBe("gather needs <id>");
    expect(seen).toEqual([
      ["x", "a"],
      ["x", "a"],
    ]);
  });

  it("a refusal is a usage error that names the command and shows its usage", () => {
    const error = refusal(TAKES, "is wrong");
    expect(error).toBeInstanceOf(UsageError);
    expect(error.message).toBe(`demo is wrong\n${TAKES.usage}`);
  });
});

describe("workspaceTogether (ADR-0033, point 7)", () => {
  const takes: CommandArguments = {
    ...OPEN,
    plain: ["[path]"],
    together: workspaceTogether,
  };
  /** Whether the words ask for a run over every spec. */
  const read = (...words: string[]) => flagOn(parseArgs(words, takes), "workspace");

  it("lets a workspace run through with --workspace or --all, and a run on one spec without", () => {
    expect(read("--workspace")).toBe(true);
    expect(read("--all")).toBe(true);
    expect(read("--workspace", "--ignore", "examples")).toBe(true);
    expect(read()).toBe(false);
    expect(read("spec.rqml")).toBe(false);
    expect(read("--spec", "spec.rqml")).toBe(false);
    expect(read("--workspace=false")).toBe(false);
    expect(read("--workspace=false", "spec.rqml")).toBe(false);
  });

  it("refuses a spec path or --spec beside --workspace", () => {
    expect(refusedWith(["--workspace", "."], takes)).toBe(
      'gather does not take the path "." with --workspace, which runs over every spec under the base directory; name that directory with --base-dir',
    );
    expect(refusedWith(["other.rqml", "--all"], takes)).toContain(
      'the path "other.rqml"',
    );
    expect(refusedWith(["--workspace", "--spec", "a.rqml"], takes)).toBe(
      "gather does not take --spec with --workspace, which runs over every spec under the base directory",
    );
  });

  it("refuses --ignore without --workspace", () => {
    expect(refusedWith(["--ignore", "examples"], takes)).toBe(
      "gather is given --ignore, which goes with --workspace only",
    );
    expect(refusedWith(["--ignore=x", "spec.rqml"], takes)).toContain("--ignore");
    expect(refusedWith(["--workspace=false", "--ignore", "x"], takes)).toContain(
      "--ignore",
    );
  });
});

describe("parseArgs", () => {
  it("defaults strictness to standard and json to false", () => {
    const a = parseArgs(["spec.rqml"], TAKES);
    expect(a.positionals).toEqual(["spec.rqml"]);
    expect(a.strictness).toBe("standard");
    expect(a.json).toBe(false);
  });

  it("reads --json and --strictness in both forms", () => {
    expect(parseArgs(["--json"], TAKES).json).toBe(true);
    expect(parseArgs(["--strictness", "strict"], TAKES).strictness).toBe("strict");
    expect(parseArgs(["--strictness=certified"], TAKES).strictness).toBe("certified");
  });

  it("rejects an unknown strictness level", () => {
    expect(() => parseArgs(["--strictness", "bogus"], TAKES)).toThrow(UsageError);
  });

  it("documents stable exit codes", () => {
    expect(EXIT).toEqual({ OK: 0, VALIDATION: 1, CHECK: 2, USAGE: 64 });
  });

  it("exposes command-specific flags", () => {
    const a = parseArgs(["REQ-1", "src/a.ts", "--type", "verifiedBy", "--id=E-X"], TAKES);
    expect(a.positionals).toEqual(["REQ-1", "src/a.ts"]);
    expect(flagString(a, "type")).toBe("verifiedBy");
    expect(flagString(a, "id")).toBe("E-X");
    expect(flagString(a, "missing")).toBeUndefined();
  });

  it("specArgs prefers --spec over positionals", () => {
    const a = parseArgs(["REQ-1", "--spec", "other.rqml"], TAKES);
    expect(specArgs(a).positionals).toEqual(["other.rqml"]);
    expect(specArgs(parseArgs(["REQ-1"], TAKES)).positionals).toEqual([]);
  });
});

describe("resolveSpecPath", () => {
  let dir: string;
  const args = (baseDir: string, positionals: string[] = []) => ({
    positionals,
    json: false,
    strictness: "standard" as const,
    baseDir,
    flags: new Map<string, string | boolean>(),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("ignores a `.rqml` directory and auto-detects the .rqml file (EISDIR regression)", () => {
    // A `.rqml/` governance directory sorts first and ends with ".rqml" — it must
    // not be mistaken for the spec, which previously caused `EISDIR ... read`.
    mkdirSync(join(dir, ".rqml"));
    writeFileSync(join(dir, "project.rqml"), "<rqml/>");
    expect(resolveSpecPath(args(dir))).toBe(join(dir, "project.rqml"));
  });

  it("prefers requirements.rqml when present", () => {
    writeFileSync(join(dir, "other.rqml"), "<rqml/>");
    writeFileSync(join(dir, "requirements.rqml"), "<rqml/>");
    expect(resolveSpecPath(args(dir))).toBe(join(dir, "requirements.rqml"));
  });

  it("rejects an explicit directory path with a clear message (not EISDIR)", () => {
    mkdirSync(join(dir, ".rqml"));
    expect(() => resolveSpecPath(args(dir, [".rqml"]))).toThrow(UsageError);
  });

  it("errors when no .rqml file exists", () => {
    mkdirSync(join(dir, ".rqml")); // a dir, but no actual spec file
    expect(() => resolveSpecPath(args(dir))).toThrow(UsageError);
  });

  it("walks up to the governing spec in a parent directory (nearest-wins)", () => {
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, "requirements.rqml"), "<rqml/>");
    mkdirSync(join(dir, "packages", "api"), { recursive: true });
    expect(resolveSpecPath(args(join(dir, "packages", "api")))).toBe(
      join(dir, "requirements.rqml"),
    );
  });

  it("reports an ambiguous directory rather than guessing a spec", () => {
    writeFileSync(join(dir, "a.rqml"), "<rqml/>");
    writeFileSync(join(dir, "b.rqml"), "<rqml/>");
    expect(() => resolveSpecPath(args(dir))).toThrow(UsageError);
  });
});

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CommandArguments,
  EXIT,
  UsageError,
  argumentsFor,
  baseDirectoryJudged,
  flagOn,
  flagString,
  parseArgs,
  refusal,
  resolveSpecPath,
  specArgs,
  statusNamed,
  workspaceTogether,
} from "../src/runtime.js";

/** Not every machine lets a process make a symbolic link. */
const CAN_LINK = ((): boolean => {
  const at = mkdtempSync(join(tmpdir(), "rqml-cli-link-"));
  try {
    symlinkSync("nowhere", join(at, "link"));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
})();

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
    takes: TAKES,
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
    expect(() => resolveSpecPath(args(dir, [".rqml"]))).toThrow(
      `${TAKES.command} is given the spec path ".rqml", which is a directory and no .rqml file\n${TAKES.usage}`,
    );
  });

  it("errors when no .rqml file exists", () => {
    mkdirSync(join(dir, ".git")); // the search ends here
    mkdirSync(join(dir, ".rqml")); // a dir, but no actual spec file
    expect(() => resolveSpecPath(args(dir))).toThrow(UsageError);
    // The words that the guide for build services quotes stay in the text.
    expect(() => resolveSpecPath(args(dir))).toThrow(
      `${TAKES.command} finds no spec: no .rqml document found in ${dir} or its parent directories\n${TAKES.usage}`,
    );
  });

  it("refuses a spec path that names no file, in the form of the other refusals (ADR-0035, point 11)", () => {
    expect(() => resolveSpecPath(args(dir, ["nope.rqml"]))).toThrow(
      `${TAKES.command} is given the spec path "nope.rqml", and no file of that name is there\n${TAKES.usage}`,
    );
  });

  it.skipIf(!CAN_LINK)(
    "says of a spec path that is a symbolic link that leads nowhere that it is one (ADR-0036, point 4)",
    () => {
      symlinkSync("nowhere.rqml", join(dir, "gone.rqml"));
      expect(() => resolveSpecPath(args(dir, ["gone.rqml"]))).toThrow(
        `${TAKES.command} is given the spec path "gone.rqml", a link that leads nowhere\n${TAKES.usage}`,
      );
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "says of a spec path in a directory that cannot be entered that it cannot be reached (ADR-0036, point 4)",
    () => {
      mkdirSync(join(dir, "shut"));
      writeFileSync(join(dir, "shut", "requirements.rqml"), "<rqml/>");
      chmodSync(join(dir, "shut"), 0o000);
      try {
        expect(() => resolveSpecPath(args(dir, ["shut/requirements.rqml"]))).toThrow(
          `${TAKES.command} is given the spec path "shut/requirements.rqml", which cannot be reached\n${TAKES.usage}`,
        );
      } finally {
        chmodSync(join(dir, "shut"), 0o755);
      }
    },
  );

  it("refuses a plain path and --spec that name different files, and takes two names that read the same", () => {
    writeFileSync(join(dir, "a.rqml"), "<rqml/>");
    writeFileSync(join(dir, "b.rqml"), "<rqml/>");
    const both = (spec: string) => ({
      ...args(dir, ["a.rqml"]),
      flags: new Map<string, string | boolean>([["spec", spec]]),
    });
    expect(() => resolveSpecPath(both("b.rqml"))).toThrow(
      `${TAKES.command} is given two spec paths, "a.rqml" and --spec "b.rqml"\n${TAKES.usage}`,
    );
    expect(resolveSpecPath(both("./a.rqml"))).toBe(join(dir, "a.rqml"));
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
    expect(() => resolveSpecPath(args(dir))).toThrow(
      `${TAKES.command} finds no spec: several .rqml documents in ${dir} and no requirements.rqml (a.rqml, b.rqml); rename one to requirements.rqml or name one\n${TAKES.usage}`,
    );
  });
});

describe("the base directory of a run (REQ-CLI-BASE-DIRECTORY, ADR-0035, ADR-0036)", () => {
  /** A command of these tests: it takes a base directory and one option more. */
  const BASED: CommandArguments = {
    command: "based",
    usage: "usage: rqml based [--json] [--base-dir <dir>]",
    values: ["base-dir"],
    switches: ["json"],
  };
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rqml-cli-base-"));
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "afile.txt"), "x\n");
    if (CAN_LINK) {
      symlinkSync("sub", join(dir, "to-sub"));
      symlinkSync("nowhere", join(dir, "to-nowhere"));
    }
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const refused = (name: string, what: string): string =>
    `${BASED.command} is given --base-dir "${name}", ${what}\n${BASED.usage}`;

  it("takes a directory that is there", () => {
    expect(argumentsFor(["--base-dir", join(dir, "sub")], BASED).baseDir).toBe(
      join(dir, "sub"),
    );
  });

  it.skipIf(!CAN_LINK)("takes a symbolic link to a directory", () => {
    expect(argumentsFor(["--base-dir", join(dir, "to-sub")], BASED).baseDir).toBe(
      join(dir, "to-sub"),
    );
  });

  it("refuses a name that names nothing, with the name as it was typed", () => {
    const name = join(dir, "nothere");
    expect(() => argumentsFor(["--base-dir", name], BASED)).toThrow(UsageError);
    expect(() => argumentsFor(["--base-dir", name], BASED)).toThrow(
      refused(name, "and no directory of that name is there"),
    );
    const further = join(dir, "nothere", "deeper", "still");
    expect(() => argumentsFor([`--base-dir=${further}`], BASED)).toThrow(
      refused(further, "and no directory of that name is there"),
    );
  });

  it("refuses a file, and a name that goes through a file", () => {
    const file = join(dir, "afile.txt");
    expect(() => argumentsFor(["--base-dir", file], BASED)).toThrow(
      refused(file, "which is not a directory"),
    );
    const through = join(file, "sub");
    expect(() => argumentsFor(["--base-dir", through], BASED)).toThrow(
      refused(through, "and no directory of that name is there"),
    );
  });

  it.skipIf(!CAN_LINK)("refuses a symbolic link that leads nowhere", () => {
    const link = join(dir, "to-nowhere");
    expect(() => argumentsFor(["--base-dir", link], BASED)).toThrow(
      refused(link, "a link that leads nowhere"),
    );
  });

  // Windows takes ".." out of a name by its text before it looks.
  it.skipIf(process.platform === "win32")(
    'judges the name as it was typed: ".." after a name that names nothing makes no directory of it (ADR-0036, point 1)',
    () => {
      // The reader makes the directory of the project of each of these.
      for (const name of [
        `${dir}/nothere/..`,
        `${dir}/afile.txt/..`,
        `${dir}/nothere/../sub`,
      ]) {
        expect(() => argumentsFor(["--base-dir", name], BASED), name).toThrow(
          refused(name, "and no directory of that name is there"),
        );
      }
      // ".." that leads where the text of the name says is taken.
      expect(argumentsFor(["--base-dir", `${dir}/sub/..`], BASED).baseDir).toBe(dir);
      expect(argumentsFor(["--base-dir", `${dir}/sub/../sub`], BASED).baseDir).toBe(
        join(dir, "sub"),
      );
    },
  );

  it.skipIf(!CAN_LINK || process.platform === "win32")(
    'refuses a name in which ".." follows a symbolic link that leads elsewhere (ADR-0036, point 2)',
    () => {
      mkdirSync(join(dir, "far", "inner"), { recursive: true });
      symlinkSync(join("far", "inner"), join(dir, "to-far"));
      const two =
        'in which ".." after a symbolic link leads elsewhere than the text of the name says';
      // By the link the first leads to `far` and by its text to the project;
      // the second is `far/inner` by the link and names nothing by its text.
      for (const name of [`${dir}/to-far/..`, `${dir}/to-far/../inner`]) {
        expect(() => argumentsFor(["--base-dir", name], BASED), name).toThrow(
          refused(name, two),
        );
      }
      // The link itself is a directory, and so is a name through a link to a
      // directory beside it: by the link and by the text it is one directory.
      expect(argumentsFor(["--base-dir", `${dir}/to-far`], BASED).baseDir).toBe(
        join(dir, "to-far"),
      );
      expect(argumentsFor(["--base-dir", `${dir}/to-sub/..`], BASED).baseDir).toBe(dir);
      expect(() => argumentsFor(["--base-dir", `${dir}/to-nowhere/..`], BASED)).toThrow(
        refused(`${dir}/to-nowhere/..`, "and no directory of that name is there"),
      );
    },
  );

  // A process that may read every directory cannot make one it may not read.
  const canMakeUnreadable = process.platform !== "win32" && process.getuid?.() !== 0;
  it.skipIf(!canMakeUnreadable)(
    "refuses a directory that cannot be read, and one that cannot be reached",
    () => {
      const closed = join(dir, "closed");
      mkdirSync(join(closed, "inner"), { recursive: true });
      chmodSync(closed, 0o000);
      try {
        expect(() => argumentsFor(["--base-dir", closed], BASED)).toThrow(
          refused(closed, "a directory that cannot be read"),
        );
        const inner = join(closed, "inner");
        expect(() => argumentsFor(["--base-dir", inner], BASED)).toThrow(
          refused(inner, "which cannot be reached"),
        );
      } finally {
        chmodSync(closed, 0o755);
      }
    },
  );

  it.skipIf(!canMakeUnreadable)(
    "asks for both rights: to list the directory and to enter it",
    () => {
      const half = join(dir, "half");
      mkdirSync(half);
      try {
        // Listed and not entered, entered and not listed, and neither: the
        // search for a spec needs both, and passes over a directory it
        // cannot list.
        for (const mode of [0o400, 0o100, 0o300, 0o200]) {
          chmodSync(half, mode);
          expect(
            () => argumentsFor(["--base-dir", half], BASED),
            mode.toString(8),
          ).toThrow(refused(half, "a directory that cannot be read"));
        }
        // A directory that can be read and not written is one to read from.
        chmodSync(half, 0o500);
        expect(argumentsFor(["--base-dir", half], BASED).baseDir).toBe(half);
      } finally {
        chmodSync(half, 0o755);
      }
    },
  );

  it("tells a file and a dead link apart from a name that names nothing, also where a slash is typed after the name", () => {
    expect(() => argumentsFor(["--base-dir", `${dir}/afile.txt/`], BASED)).toThrow(
      refused(`${dir}/afile.txt/`, "which is not a directory"),
    );
    expect(() => argumentsFor(["--base-dir", `${dir}/nothere/`], BASED)).toThrow(
      refused(`${dir}/nothere/`, "and no directory of that name is there"),
    );
    if (CAN_LINK) {
      for (const name of [`${dir}/to-nowhere/`, `${dir}/to-nowhere/.`]) {
        expect(() => argumentsFor(["--base-dir", name], BASED), name).toThrow(
          refused(name, "a link that leads nowhere"),
        );
      }
    }
    // A directory typed with a slash after it is the directory.
    expect(argumentsFor(["--base-dir", `${dir}/sub/`], BASED).baseDir).toBe(
      join(dir, "sub"),
    );
  });

  it("refuses a name whose path by the text is not the directory that was found", () => {
    // The name is a directory that is there. The path the run would start
    // from is made by hand here, to be another one, and one that is not there.
    const args = parseArgs(["--base-dir", join(dir, "sub")], BASED);
    mkdirSync(join(dir, "other"));
    for (const byText of [
      join(dir, "other"),
      join(dir, "nothere"),
      join(dir, "afile.txt", "x"),
    ]) {
      expect(() => baseDirectoryJudged({ ...args, baseDir: byText }), byText).toThrow(
        refused(
          join(dir, "sub"),
          'in which ".." after a symbolic link leads elsewhere than the text of the name says',
        ),
      );
    }
  });

  it.skipIf(!canMakeUnreadable)(
    "says which error it is where the operating system does not take the full path of a name it found",
    () => {
      const closed = join(dir, "closed");
      mkdirSync(join(closed, "inner"), { recursive: true });
      chmodSync(closed, 0o000);
      try {
        const args = parseArgs(["--base-dir", join(dir, "sub")], BASED);
        expect(() =>
          baseDirectoryJudged({ ...args, baseDir: join(closed, "inner") }),
        ).toThrow(
          refused(
            join(dir, "sub"),
            "whose full path the operating system does not take (EACCES)",
          ),
        );
      } finally {
        chmodSync(closed, 0o755);
      }
    },
  );

  it("judges only a directory that is named: the working directory is not asked about", () => {
    const args = parseArgs([], BASED);
    expect(baseDirectoryJudged({ ...args, baseDir: join(dir, "nothere") })).toMatchObject(
      { baseDir: join(dir, "nothere") },
    );
  });

  it("refuses for the words alone first: a wrong option beside a wrong directory is refused for the option", () => {
    expect(() =>
      argumentsFor(["--nope", "--base-dir", join(dir, "nothere")], BASED),
    ).toThrow(`${BASED.command} does not take the option --nope`);
  });

  it("the reader itself reads no file: it places a directory that is not there (ADR-0033, point 1)", () => {
    expect(parseArgs(["--base-dir", join(dir, "nothere")], BASED).baseDir).toBe(
      join(dir, "nothere"),
    );
  });

  it("the placed arguments carry the declaration of their command (ADR-0035, point 12)", () => {
    expect(parseArgs([], BASED).takes).toBe(BASED);
  });
});

describe("a status that is none (ADR-0035, point 14)", () => {
  const STATUS_TAKES: CommandArguments = {
    command: "approve",
    usage: "usage: rqml approve <id> [--status <status>]",
    values: ["status", "base-dir"],
    plain: ["<id>"],
    together: statusNamed,
  };

  it("takes each of the four, and no status at all", () => {
    for (const status of ["draft", "review", "approved", "deprecated"]) {
      expect(
        flagString(parseArgs(["REQ-1", "--status", status], STATUS_TAKES), "status"),
      ).toBe(status);
    }
    expect(parseArgs(["REQ-1"], STATUS_TAKES).flags.has("status")).toBe(false);
  });

  it("refuses any other from the words alone, with the four listed", () => {
    for (const status of ["bogus", "Approved", "implemented", "approved "]) {
      expect(() => parseArgs(["REQ-1", `--status=${status}`], STATUS_TAKES)).toThrow(
        `approve is given --status "${status}", which is no status (draft|review|approved|deprecated)\n${STATUS_TAKES.usage}`,
      );
    }
  });
});

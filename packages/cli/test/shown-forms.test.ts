import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMAND_ARGUMENTS, placeArguments } from "../src/arguments.js";
import { UsageError } from "../src/runtime.js";

/**
 * CRIT-CLI-ARGS-SHOWN-FORMS, and ADR-0033, point 13. The reader of arguments
 * refuses what it cannot place, so an invocation that the documentation or the
 * help text shows has to be one that it places. This test reads every
 * invocation in a code block of the documentation, of the READMEs and of the
 * template for AGENTS.md, and the forms of the help text, and asks the command
 * itself: the reader of its arguments, with the forms that the command refuses
 * because they do not go together. Nothing is run and no file of a project is
 * opened (ADR-0034 says what that leaves out).
 */

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** The files whose code blocks show invocations. */
function shownIn(): string[] {
  const files = [
    join(ROOT, "README.md"),
    join(ROOT, "packages/schema/templates/AGENTS.md"),
  ];
  for (const name of readdirSync(join(ROOT, "packages"))) {
    const readme = join(ROOT, "packages", name, "README.md");
    try {
      if (statSync(readme).isFile()) files.push(readme);
    } catch {
      // A package without a README shows nothing.
    }
  }
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.mdx?$/.test(entry.name)) files.push(path);
    }
  };
  walk(join(ROOT, "apps/website/docs"));
  walk(join(ROOT, "apps/website/src/pages"));
  return files;
}

/** The name the tool is run by: `rqml`, or through npx with or without a version. */
const TOOL = String.raw`(?:npx\s+(?:(?:-y|--yes)\s+)?(?:@rqml\/cli(?:@[^\s]+)?|rqml)|rqml)`;

/**
 * An invocation where a line of a code block begins with one: after a prompt,
 * a list dash, the key of a step of a workflow (`run:`, `script:`), or the
 * head of a shell loop.
 */
const INVOCATION = new RegExp(
  String.raw`^(?:-\s+)?(?:\$\s+)?(?:(?:run|script):\s+)?(?:for\s+\w+\s+in\s+\$\()?${TOOL}\s+(.*)$`,
);

/** The tool followed by the name of a command, anywhere in a line. */
const MENTION = new RegExp(
  String.raw`(?:^|[\s(;&|])${TOOL}\s+(?:${Object.keys(COMMAND_ARGUMENTS).join("|")})(?:\s|$)`,
);

/** The languages of a code block whose lines are commands: a shell, or a workflow. */
const COMMAND_BLOCKS = new Set(["bash", "sh", "shell", "zsh", "console", "yaml", "yml"]);

/** The words of a line as a shell would hand them over, for the plain cases. */
function words(line: string): string[] {
  const out: string[] = [];
  for (const match of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    out.push(match[1] ?? match[2] ?? (match[3] as string));
  }
  return out;
}

interface Shown {
  where: string;
  line: string;
  words: string[];
}

interface Read {
  /** Every invocation of a command that a code block shows. */
  invocations: Shown[];
  /** Lines that run the tool and that this test cannot judge, with the reason. */
  unread: string[];
}

/** Read the invocations out of the lines of one file. */
function read(lines: readonly string[], where: string): Read {
  const invocations: Shown[] = [];
  const unread: string[] = [];
  let fenced = false;
  let language = "";
  lines.forEach((raw, index) => {
    const text = raw.trim();
    if (text.startsWith("```")) {
      fenced = !fenced;
      language = fenced ? (text.slice(3).trim().split(/\s/)[0] ?? "") : "";
      return;
    }
    if (!fenced || text.startsWith("#")) return;
    const at = `${where}:${index + 1}`;
    // What follows a # is a comment.
    const uncommented = text.replace(/\s+#.*$/, "");
    const match = INVOCATION.exec(uncommented);
    if (match === null) {
      // In a block of commands, a line that runs the tool from somewhere this
      // test does not look must not go by unjudged. A line of output, or a
      // sentence in quotes, may name a command without running it.
      const unquoted = uncommented.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "");
      if (COMMAND_BLOCKS.has(language) && MENTION.test(unquoted)) {
        unread.push(`${at}: ${text}\n    runs the tool where this test does not look`);
      }
      return;
    }
    // What follows a shell operator is another command or a file.
    // A redirection stands after a blank: the > of `<from>` is none.
    const line = (match[1] as string).replace(
      /(?:\s+(?:\|\|?|&&|\d?>>?)|\s*[;)]).*$/,
      "",
    );
    const [command, ...rest] = words(line);
    // A form with a placeholder for the command shows no invocation, and the
    // help and the version are no commands.
    if (command === undefined || /^[<[]/.test(command) || /^-/.test(command)) return;
    if (!Object.hasOwn(COMMAND_ARGUMENTS, command)) {
      unread.push(`${at}: ${text}\n    "${command}" is no command of rqml`);
      return;
    }
    // A mark of omission stands for arguments that are not shown, so the line
    // is left out (ADR-0033, point 13). So is one that goes on in the next.
    if (/…|\.\.\.|\\$/.test(line)) return;
    invocations.push({ where: at, line: `rqml ${line}`, words: [command, ...rest] });
  });
  return { invocations, unread };
}

/** The invocations of every file that shows any. */
function shown(): Read {
  const all: Read = { invocations: [], unread: [] };
  for (const file of shownIn()) {
    const one = read(readFileSync(file, "utf8").split("\n"), relative(ROOT, file));
    all.invocations.push(...one.invocations);
    all.unread.push(...one.unread);
  }
  return all;
}

/** The invocations that the reader of their command refuses, with its first line. */
function refused(invocations: readonly Shown[]): string[] {
  const out: string[] = [];
  for (const one of invocations) {
    try {
      placeArguments(one.words);
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      out.push(`${one.where}: ${one.line}\n    ${error.message.split("\n")[0]}`);
    }
  }
  return out;
}

describe("the invocations that the documentation shows (CRIT-CLI-ARGS-SHOWN-FORMS)", () => {
  const { invocations, unread } = shown();

  it("finds them: the documentation shows every command", () => {
    // A floor, so that a change to how the files are read cannot leave this
    // test with nothing to judge.
    expect(invocations.length).toBeGreaterThan(90);
    const commands = new Set(invocations.map((one) => one.words[0]));
    expect([...commands].sort()).toEqual(Object.keys(COMMAND_ARGUMENTS).sort());
    // The workflows of the CI guide run the tool through npx, with a version.
    expect(invocations.some((one) => one.where.startsWith("apps/website/docs/ci/"))).toBe(
      true,
    );
    expect(
      invocations.filter((one) => one.words.includes("--workspace")).length,
    ).toBeGreaterThan(3);
  });

  it("reads every line of a code block that runs the tool", () => {
    expect(unread).toEqual([]);
  });

  it("are placed by their command, every one", () => {
    expect(refused(invocations)).toEqual([]);
  });

  it("reads the forms in which a code block runs the tool, and tells what it cannot judge", () => {
    const block = (language: string, ...lines: string[]) =>
      read([`\`\`\`${language}`, ...lines, "```"], "x.md");
    const got = block(
      "yaml",
      "      - run: npx --yes @rqml/cli@0.10.0 check --strictness strict",
      "        run: npx rqml check --workspace --json | tee rqml.json",
      "      - script: npx -y @rqml/cli check   # at the declared level",
      "$ rqml validate spec.rqml && echo ok",
      "for spec in $(rqml check --workspace --json 2>/dev/null | jq -r '.units[].path'); do",
      '  rqml migrate --spec "$spec"',
      "rqml <command> [spec.rqml] [options]",
      "rqml --help",
      "# rqml chek is a comment",
      "echo 'rqml check cannot detect changed code'",
    );
    expect(got.unread).toEqual([]);
    expect(got.invocations.map((one) => one.words)).toEqual([
      ["check", "--strictness", "strict"],
      ["check", "--workspace", "--json"],
      ["check"],
      ["validate", "spec.rqml"],
      ["check", "--workspace", "--json"],
      ["migrate", "--spec", "$spec"],
    ]);
    // A misspelt command, and an invocation in a place where this test does
    // not look, are each named, and neither goes by. A line with a mark of
    // omission is left out, and so is a placeholder of three dots in brackets.
    const odd = block(
      "bash",
      "rqml chek --json",
      "rqml link REQ-PAY-001 ...",
      "rqml link REQ-PAY-001 src/a.ts --typ …",
      "if rqml check --json; then echo ok; fi",
    );
    expect(odd.invocations).toEqual([]);
    expect(odd.unread.map((line) => line.split("\n    ")[1])).toEqual([
      '"chek" is no command of rqml',
      "runs the tool where this test does not look",
    ]);
    // A block of output may name a command in a sentence.
    const output = block(
      "text",
      "! no baseline recorded: rqml check fails on this link.",
    );
    expect(output).toEqual({ invocations: [], unread: [] });
    // Outside a code block nothing is read.
    expect(read(["rqml check --strictnes strict"], "x.md").invocations).toEqual([]);
  });

  it("would notice a line that its command refuses", () => {
    const refusedLine = (line: string): string[] =>
      refused(read(["```bash", line, "```"], "x.md").invocations);
    expect(refusedLine("rqml check --strictness strict")).toEqual([]);
    expect(refusedLine("rqml check --strictnes strict")).toEqual([
      "x.md:2: rqml check --strictnes strict\n    check does not take the option --strictnes",
    ]);
    // The forms that a command refuses because they do not go together.
    expect(refusedLine("rqml check --workspace .")).toHaveLength(1);
    expect(refusedLine("npx @rqml/cli status --ignore examples")).toHaveLength(1);
    expect(refusedLine("rqml gate --changed src/a.ts src/b.ts")).toHaveLength(1);
    expect(refusedLine("rqml skeleton --list --json")).toHaveLength(1);
    expect(refusedLine("rqml link REQ-A src/a.ts --update --notes why")).toHaveLength(1);
    expect(refusedLine("rqml link REQ-A src/a.ts --type implments")).toHaveLength(1);
    // The refresh of a link has a reader of its own.
    expect(refusedLine("rqml link --refresh E-1 E-2 --json")).toEqual([]);
    expect(refusedLine("rqml link --refresh")).toHaveLength(1);
    expect(refusedLine("rqml link --refresh E-1 --strictness strict")).toHaveLength(1);
    expect(() => placeArguments(["bogus"])).toThrow(/no command of rqml/);
    expect(() => placeArguments([])).toThrow(/no command of rqml/);
    expect(() => placeArguments(["constructor"])).toThrow(/no command of rqml/);
  });
});

describe("the help text (CRIT-CLI-ARGS-SHOWN-FORMS)", () => {
  // The entry point runs on import, so its help text is read from its source.
  const source = readFileSync(join(ROOT, "packages/cli/src/index.ts"), "utf8");
  const help = source.slice(
    source.indexOf("const HELP = `"),
    source.indexOf("const HELP_FLAGS"),
  );
  const section = (from: string, to: string): string[] =>
    help.slice(help.indexOf(from) + from.length, help.indexOf(to)).split("\n");

  /** The forms of the list of commands: the command and the plain arguments shown for it. */
  const forms = section("Commands:", "Arguments:").flatMap((line) => {
    const match = /^ {2}([a-z]+)((?: [<[][^ ]+)*) {2,}\S/.exec(line);
    if (match === null) return [];
    const plain = (match[2] as string).split(" ").filter((word) => word !== "");
    return [{ command: match[1] as string, plain }];
  });

  /** The options that the list of options names, in its first column. */
  const named = new Set(
    section("Options:", "Exit codes:").flatMap((line) => {
      const column = /^ {2}(-[^ ].*?)(?: {2,}|$)/.exec(line)?.[1] ?? "";
      return [...column.matchAll(/--([a-z][a-z-]*)/g)].map((match) => match[1] as string);
    }),
  );

  it("is found in the source of the entry point", () => {
    expect(help).toContain("Commands:");
    expect(help).toContain("Options:");
    expect(forms.length).toBeGreaterThanOrEqual(14);
    expect(named.size).toBeGreaterThan(20);
  });

  it("lists every command, each with the plain arguments that its reader places", () => {
    expect(forms.map((form) => form.command).sort()).toEqual(
      Object.keys(COMMAND_ARGUMENTS).sort(),
    );
    for (const { command, plain } of forms) {
      // `<id>` and `[path]` stand for a word each.
      const stood = plain.map((name) => name.replace(/[<>[\].]/g, ""));
      const what = `${command} ${plain.join(" ")}`;
      expect(() => placeArguments([command, ...stood]), what).not.toThrow();
      // As many of them as the command declares, a list where it declares one.
      const declared = COMMAND_ARGUMENTS[command]?.plain ?? [];
      expect(plain.length, what).toBe(declared.length);
      expect(
        plain.map((name) => name.includes("...")),
        what,
      ).toEqual(declared.map((name) => name.includes("...")));
    }
  });

  it("names every option that a command takes, and no option that none takes", () => {
    const declared = new Set<string>(["refresh", "help", "version", "all"]);
    for (const takes of Object.values(COMMAND_ARGUMENTS)) {
      for (const name of [...(takes.values ?? []), ...(takes.switches ?? [])]) {
        declared.add(name);
      }
    }
    expect([...named].sort()).toEqual([...declared].sort());
  });
});

describe("the usage of each command (ADR-0033, point 13)", () => {
  it("names the options of its declaration, all of them and no other", () => {
    for (const [command, takes] of Object.entries(COMMAND_ARGUMENTS)) {
      const named = new Set(
        [...takes.usage.matchAll(/--([a-z][a-z-]*)/g)].map((match) => match[1] as string),
      );
      const declared = new Set([...(takes.values ?? []), ...(takes.switches ?? [])]);
      // The refresh is a form of `rqml link` with a reader of its own
      // (ADR-0032); its option is in the usage and in no declaration.
      if (command === "link") declared.add("refresh");
      expect([...named].sort(), command).toEqual([...declared].sort());
      expect(takes.command).toBe(command);
      expect(takes.usage.startsWith(`usage: rqml ${command}`), command).toBe(true);
      // Every plain argument of the declaration is shown by its name. The
      // brackets may differ: the kind of a skeleton is needed in one form of
      // the command and not taken in the other.
      for (const plain of takes.plain ?? []) {
        const name = plain.replace(/[<>[\].]/g, "");
        expect(takes.usage, `${command} ${plain}`).toMatch(
          new RegExp(`[<\\[]${name}(?:\\.\\.\\.)?[>\\]]`),
        );
      }
    }
  });

  it("declares no option both with and without a value, and a list only among the options with a value", () => {
    for (const [command, takes] of Object.entries(COMMAND_ARGUMENTS)) {
      const both = (takes.values ?? []).filter((name) =>
        (takes.switches ?? []).includes(name),
      );
      expect(both, command).toEqual([]);
      const stray = (takes.lists ?? []).filter(
        (name) => !(takes.values ?? []).includes(name),
      );
      expect(stray, command).toEqual([]);
    }
  });
});

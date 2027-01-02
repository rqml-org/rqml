import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { COMMANDS, COMMAND_ARGUMENTS } from "../src/arguments.js";
import { EXIT } from "../src/runtime.js";

/**
 * REQ-CLI-SPEC-NAMED and REQ-CLI-ARGUMENTS-PLACED, through the real program:
 * the faults were in how an invocation is read, and what has to hold is what
 * the program then prints, exits with, and leaves on disk.
 */

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const INDEX = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/**
 * The spec of the project. It passes the check at the standard level and fails
 * at certified, its first requirement is a draft, and it is of an earlier
 * schema version, so a migration that reaches it is seen.
 */
const MAIN = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="MAIN-1" status="draft">
  <meta><title>main</title><system>s</system></meta>
  <goals><goal id="G1" title="g"><statement>s</statement></goal></goals>
  <requirements>
    <req id="REQ-FIRST" type="FR" title="first" status="draft"><statement>It SHALL work.</statement></req>
    <req id="REQ-SECOND" type="FR" title="second" status="approved"><statement>It SHALL work too.</statement></req>
  </requirements>
  <trace>
    <edge id="E-SAT" type="satisfies">
      <from><locator><local id="REQ-SECOND"/></locator></from>
      <to><locator><local id="G1"/></locator></to>
    </edge>
  </trace>
</rqml>
`;

/**
 * A second spec file in the same directory. It is valid, and the check fails
 * on it: its link names a file that is not there.
 */
const OTHER = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.1.0" version="2.1.0" docId="OTHER-1" status="draft">
  <meta><title>other</title><system>s</system></meta>
  <requirements>
    <req id="REQ-ELSEWHERE" type="FR" title="elsewhere" status="approved"><statement>It SHALL work.</statement></req>
  </requirements>
  <trace>
    <edge id="E-IMPL-ELSEWHERE" type="implements">
      <from><locator><external uri="file:src/gone.ts"/></locator></from>
      <to><locator><local id="REQ-ELSEWHERE"/></locator></to>
    </edge>
  </trace>
</rqml>
`;

const made: string[] = [];

/** A fresh project: the two spec files and two source files. */
function project(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rqml-arguments-")));
  made.push(dir);
  writeFileSync(join(dir, "requirements.rqml"), MAIN);
  writeFileSync(join(dir, "other.rqml"), OTHER);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src/b.ts"), "export const b = 2;\n");
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Ran {
  out: string;
  err: string;
  status: number;
}

/** Run the program in the project. The name of the directory is taken out of what it prints. */
function run(dir: string, args: readonly string[]): Ran {
  const ran = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8" });
  const plain = (text: string): string => text.split(dir).join("<dir>");
  return { out: plain(ran.stdout), err: plain(ran.stderr), status: ran.status ?? -1 };
}

/** Every file under the directory with its bytes, by its path from there. */
function files(dir: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else found[relative(dir, path)] = readFileSync(path).toString("hex");
    }
  };
  walk(dir);
  return found;
}

/**
 * The run is refused: the usage status, the argument named on the error
 * stream with the usage of the command after it, nothing on the output stream,
 * and no file of the project changed or created.
 */
function expectRefused(dir: string, args: readonly string[], ...named: string[]): Ran {
  const before = files(dir);
  const ran = run(dir, args);
  const what = `rqml ${args.join(" ")}`;
  expect(ran.status, what).toBe(EXIT.USAGE);
  expect(ran.out, what).toBe("");
  for (const name of named) expect(ran.err, what).toContain(name);
  expect(ran.err.startsWith(`rqml: ${args[0]} `), `${what}: ${ran.err}`).toBe(true);
  expect(ran.err, what).toContain(`usage: rqml ${args[0]}`);
  expect(files(dir), what).toEqual(before);
  return ran;
}

/** The commands whose plain argument is the spec file they work on. */
const TAKE_A_SPEC_PATH = Object.entries(COMMAND_ARGUMENTS)
  .filter(([, takes]) => takes.plain?.[0] === "[path]" && takes.values?.includes("spec"))
  .map(([command]) => command);

describe("a command works on the spec file it was given (REQ-CLI-SPEC-NAMED)", () => {
  it("the project is as the criteria ask: the check passes on its spec and fails on the second file", () => {
    const dir = project();
    expect(run(dir, ["check"]).status).toBe(EXIT.OK);
    expect(run(dir, ["check", "other.rqml"]).status).toBe(EXIT.CHECK);
  });

  it("`check --json <second file>` answers in JSON about the second file, as with the option after the path (CRIT-CLI-SPEC-NAMED-AFTER-OPTION)", () => {
    const dir = project();
    const first = run(dir, ["check", "--json", "other.rqml"]);
    const report = JSON.parse(first.out) as { path: string; verdict: string };
    expect(report.path).toBe("<dir>/other.rqml");
    expect(report.verdict).toBe("fail");
    expect(first.status).toBe(EXIT.CHECK);
    // The regression: the path was made the value of --json, and the command
    // printed, in plain text, that requirements.rqml passes.
    expect(first).toEqual(run(dir, ["check", "other.rqml", "--json"]));
  });

  it("these are the commands whose usage shows a spec path", () => {
    expect(TAKE_A_SPEC_PATH.sort()).toEqual(
      ["check", "lint", "matrix", "migrate", "overview", "status", "validate"].sort(),
    );
  });

  for (const command of TAKE_A_SPEC_PATH) {
    const switches = COMMAND_ARGUMENTS[command]?.switches ?? [];
    for (const before of [undefined, ...switches]) {
      const option = before === undefined ? [] : [`--${before}`];
      const shown = ["rqml", command, ...option, "other.rqml"].join(" ");

      it(`\`${shown}\` reports on the second file or is refused, and never touches requirements.rqml (CRIT-CLI-SPEC-NAMED-EVERY-COMMAND)`, () => {
        // Each run in a project of its own: migrate writes the file it is given.
        const dir = project();
        if (before === "workspace") {
          // A workspace run finds its specs itself, so a path beside it is
          // refused. It was made the value of the option, and the command
          // then ran on requirements.rqml alone.
          expectRefused(
            dir,
            [command, ...option, "other.rqml"],
            "other.rqml",
            "--workspace",
          );
          return;
        }
        const ran = run(dir, [command, ...option, "other.rqml"]);
        expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toBe(MAIN);

        const withSpec = project();
        const named = run(withSpec, [command, ...option, "--spec", "other.rqml"]);
        expect(ran).toEqual(named);
        expect(files(dir)).toEqual(files(withSpec));

        // And it is not what the command says of requirements.rqml.
        const unnamed = run(project(), [command, ...option]);
        expect(ran.out).not.toBe(unnamed.out);
        expect(ran.out + ran.err).not.toContain("requirements.rqml");
        expect(ran.out + ran.err).not.toContain("REQ-FIRST");
      });
    }
  }

  it("`migrate <second file>` rewrites the second file and leaves requirements.rqml as it is (CRIT-CLI-SPEC-NAMED-MIGRATE)", () => {
    const dir = project();
    const ran = run(dir, ["migrate", "other.rqml"]);
    expect(ran.status).toBe(EXIT.OK);
    expect(ran.out).toContain("other.rqml");
    const after = files(dir);
    // The regression: requirements.rqml was rewritten and the file named left.
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toBe(MAIN);
    expect(readFileSync(join(dir, "other.rqml"), "utf8")).toContain('version="2.2.0"');
    expect(Object.keys(after).sort()).toEqual(
      ["other.rqml", "requirements.rqml", "src/a.ts", "src/b.ts"].sort(),
    );
  });

  it("`migrate --dry-run <second file>` writes no file and reports on the second file (CRIT-CLI-SPEC-NAMED-MIGRATE)", () => {
    const dir = project();
    const before = files(dir);
    const ran = run(dir, ["migrate", "--dry-run", "other.rqml"]);
    expect(ran.status).toBe(EXIT.OK);
    expect(ran.out).toContain("other.rqml");
    expect(ran.out).not.toContain("requirements.rqml");
    // The regression: the path became the value of --dry-run, which switched
    // the dry run off, and requirements.rqml was rewritten for good.
    expect(files(dir)).toEqual(before);
    expect(ran).toEqual(run(dir, ["migrate", "other.rqml", "--dry-run"]));
  });

  it("a plain path and --spec that name different files are refused, for migrate and matrix too (ADR-0033, point 11)", () => {
    const dir = project();
    const before = files(dir);
    for (const command of ["migrate", "matrix", "check"]) {
      const ran = run(dir, [command, "other.rqml", "--spec", "requirements.rqml"]);
      expect(ran.status, command).toBe(EXIT.USAGE);
      expect(ran.err, command).toContain(
        `rqml: ${command} is given two spec paths, "other.rqml" and --spec "requirements.rqml"`,
      );
      expect(ran.err, command).toContain(`usage: rqml ${command}`);
      expect(ran.out, command).toBe("");
    }
    expect(files(dir)).toEqual(before);
    // The same file named in both ways is no conflict.
    expect(run(dir, ["matrix", "other.rqml", "--spec", "other.rqml"]).status).toBe(
      EXIT.OK,
    );
  });

  it("-- ends the options, so the word after it is the path", () => {
    const dir = project();
    const ran = run(dir, ["check", "--json", "--", "other.rqml"]);
    expect(ran).toEqual(run(dir, ["check", "other.rqml", "--json"]));
    // After --, a word is a path even where it looks like a help request.
    const before = files(dir);
    const help = run(dir, ["migrate", "--", "--help"]);
    expect(help.status).toBe(EXIT.USAGE);
    expect(help.err).toContain(
      'rqml: migrate is given the spec path "--help", and no file of that name is there',
    );
    expect(files(dir)).toEqual(before);
  });
});

describe("a command refuses an argument it cannot place (REQ-CLI-ARGUMENTS-PLACED)", () => {
  it("the project is as the criteria ask: the check passes at standard and fails at certified", () => {
    const dir = project();
    expect(run(dir, ["check"]).status).toBe(EXIT.OK);
    expect(run(dir, ["check", "--strictness", "certified"]).status).toBe(EXIT.CHECK);
    expect(run(dir, ["check", "--strictness", "relaxed"]).status).toBe(EXIT.OK);
  });

  it("a mistyped --strictness is refused, and so is --strictness given twice (CRIT-CLI-ARGS-UNKNOWN-OPTION)", () => {
    const dir = project();
    // The regression: the check ran at the declared level and passed.
    const mistyped = expectRefused(
      dir,
      ["check", "--strictnes", "certified"],
      "--strictnes",
    );
    expect(mistyped.err).not.toContain("check pass");
    // The regression: the last value won, and the check passed at relaxed.
    const twice = expectRefused(
      dir,
      ["check", "--strictness", "certified", "--strictness", "relaxed"],
      "--strictness",
      "more than once",
    );
    expect(twice.err).not.toContain("check pass");
  });

  it("approve and link write nothing where an argument cannot be placed (CRIT-CLI-ARGS-NO-WRITE)", () => {
    const dir = project();
    // Each of these used to approve REQ-FIRST and exit with 0.
    expectRefused(dir, ["approve", "REQ-FIRST", "--staus", "review"], "--staus");
    expectRefused(
      dir,
      ["approve", "REQ-FIRST", "--status"],
      "--status",
      "without its value",
    );
    expectRefused(dir, ["approve", "REQ-FIRST", "REQ-SECOND"], '"REQ-SECOND"');
    // This used to write an implements link and record its baseline.
    expectRefused(dir, ["link", "REQ-FIRST", "src/a.ts", "--typ", "verifiedBy"], "--typ");
    // The third argument used to be passed over.
    expectRefused(dir, ["link", "REQ-FIRST", "src/a.ts", "src/b.ts"], '"src/b.ts"');
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toBe(MAIN);
    expect(Object.keys(files(dir))).not.toContain(".rqml/baseline.json");
  });

  it("the same two commands still do what they are asked where every argument is placed", () => {
    const dir = project();
    expect(run(dir, ["approve", "REQ-FIRST", "--status", "review"]).status).toBe(EXIT.OK);
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toContain(
      '<req id="REQ-FIRST" type="FR" title="first" status="review">',
    );
    const linked = run(dir, [
      "link",
      "REQ-SECOND",
      "src/a.ts",
      "--type",
      "verifiedBy",
      "--json",
    ]);
    expect(linked.status).toBe(EXIT.OK);
    expect(JSON.parse(linked.out).type).toBe("verifiedBy");
  });

  it("a second path is refused (CRIT-CLI-ARGS-EXTRA)", () => {
    const dir = project();
    // The regression: the first file was checked and nothing said of the second.
    const ran = expectRefused(
      dir,
      ["check", "requirements.rqml", "other.rqml"],
      '"other.rqml"',
    );
    expect(ran.err).not.toContain("check pass");
  });

  it("one plain argument too many is refused by every command that takes a fixed number", () => {
    const dir = project();
    // Each of these used to be passed over without a word.
    expectRefused(dir, ["show", "REQ-FIRST", "other.rqml"], '"other.rqml"');
    expectRefused(dir, ["impact", "REQ-FIRST", "other.rqml"], '"other.rqml"');
    expectRefused(dir, ["skeleton", "req", "goal"], '"goal"');
    expectRefused(dir, ["init", "one.rqml", "two.rqml"], '"two.rqml"');
    for (const command of TAKE_A_SPEC_PATH) {
      expectRefused(
        dir,
        [command, "other.rqml", "requirements.rqml"],
        '"requirements.rqml"',
      );
    }
  });

  describe("every command (CRIT-CLI-ARGS-EVERY-COMMAND)", () => {
    /** The commands that the entry point runs: it runs them from this table. */
    const dispatched = Object.keys(COMMANDS);

    it("the entry point runs a command from the table of declarations, and from nowhere else", () => {
      expect(dispatched.length).toBeGreaterThanOrEqual(14);
      const source = readFileSync(INDEX, "utf8");
      expect(source).toContain("const command = commandNamed(cmd);");
      // What it still chooses by itself are the words that begin with a dash.
      const chosen = [...source.matchAll(/^\s+case "([^"]+)":$/gm)].map(
        (match) => match[1],
      );
      expect(chosen.sort()).toEqual(["--help", "--version", "-h", "-v"]);
      expect(source).not.toMatch(/from "\.\/commands\//);
      // A name that every object has is no command.
      for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
        const ran = run(project(), [name]);
        expect(ran.status, name).toBe(EXIT.USAGE);
        expect(ran.err, name).toContain(`unknown command "${name}"`);
      }
    });

    it("each name of the table runs the function of that name, with the declaration of that name", () => {
      for (const [name, command] of Object.entries(COMMANDS)) {
        expect(command.run.name, name).toBe(
          `run${name[0]?.toUpperCase()}${name.slice(1)}`,
        );
        expect(command.takes.command, name).toBe(name);
        expect(COMMAND_ARGUMENTS[name], name).toBe(command.takes);
      }
    });

    /** Plain arguments that fit the command, so that nothing else is wrong with the run. */
    const FITTING: Record<string, string[]> = {
      show: ["REQ-FIRST"],
      impact: ["REQ-FIRST"],
      approve: ["REQ-FIRST"],
      link: ["REQ-FIRST", "src/a.ts"],
      skeleton: ["req"],
      gate: ["src/a.ts"],
    };
    const forms = [
      ...dispatched.map((command) => [command, ...(FITTING[command] ?? [])]),
      // The refresh reads its arguments itself (ADR-0032).
      ["link", "--refresh", "E-SAT"],
    ];

    for (const form of forms) {
      const shown = `rqml ${form.join(" ")}`;

      it(`\`${shown}\` refuses an option that no command takes`, () => {
        const dir = project();
        expectRefused(
          dir,
          [...form, "--no-command-takes-this"],
          "--no-command-takes-this",
        );
        const [command, ...rest] = form as [string, ...string[]];
        expectRefused(
          dir,
          [command, "--no-command-takes-this", ...rest],
          "--no-command-takes-this",
        );
        expectRefused(
          dir,
          [...form, "--no-command-takes-this=1"],
          "--no-command-takes-this",
        );
      });

      it(`\`${shown}\` refuses a word that begins with one dash`, () => {
        const dir = project();
        expectRefused(dir, [...form, "-x"], '"-x"');
        expectRefused(dir, [...form, "-"], '"-"');
      });
    }

    it("the fitting arguments alone are not refused", () => {
      const dir = project();
      for (const form of forms) {
        if (form[0] === "init" || form[1] === "--refresh") continue;
        expect(run(dir, form).status, form.join(" ")).not.toBe(EXIT.USAGE);
      }
      // The gate takes any number of paths.
      const gate = run(dir, ["gate", "src/a.ts", "src/b.ts", "src/c.ts", "--json"]);
      expect(gate.status, gate.err).toBe(EXIT.OK);
    });
  });

  it("an option that takes a value is refused without one, and takes one that begins with a dash after =", () => {
    const dir = project();
    expectRefused(dir, ["check", "--spec"], "--spec", "without its value");
    expectRefused(
      dir,
      ["check", "--base-dir", "--json"],
      "--base-dir",
      "without its value",
    );
    // The regression: the title was dropped without a word.
    expectRefused(
      dir,
      ["link", "REQ-FIRST", "src/a.ts", "--title", "-draft-"],
      "--title",
      "--title=-draft-",
    );
    expect(run(dir, ["link", "REQ-FIRST", "src/a.ts", "--title=-draft-"]).status).toBe(
      EXIT.OK,
    );
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toContain(
      'title="-draft-"',
    );
  });

  it("an option that takes no value is refused with one, save true and false", () => {
    const dir = project();
    expectRefused(dir, ["check", "--json=maybe"], "--json", "takes no value");
    expectRefused(dir, ["migrate", "--dry-run=no"], "--dry-run", "takes no value");
    expectRefused(dir, ["check", "--all=yes"], "--all", "takes no value");
    expect(() => JSON.parse(run(dir, ["check", "--json=true"]).out)).not.toThrow();
    expect(run(dir, ["check", "--json=false"]).out).toContain("✓ check pass");
    expect(run(dir, ["migrate", "--dry-run=true"]).status).toBe(EXIT.OK);
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toBe(MAIN);
    // And --workspace=false is no workspace run, so a path goes with it.
    expect(run(dir, ["check", "--workspace=false", "other.rqml"])).toEqual(
      run(dir, ["check", "other.rqml"]),
    );
    // --dry-run=false is no dry run: the spec of the project is migrated.
    expect(run(dir, ["migrate", "--dry-run=false"]).status).toBe(EXIT.OK);
    expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toContain(
      'version="2.2.0"',
    );
  });

  it("an option given twice is refused, and --all is --workspace", () => {
    const dir = project();
    expectRefused(
      dir,
      ["approve", "REQ-FIRST", "--status", "review", "--status", "approved"],
      "--status",
      "more than once",
    );
    expectRefused(dir, ["check", "--json", "--json"], "--json", "more than once");
    expectRefused(
      dir,
      ["check", "--workspace", "--all"],
      "--all",
      "--workspace",
      "one option",
    );
    expect(run(dir, ["check", "--all"])).toEqual(run(dir, ["check", "--workspace"]));
  });

  it("too few plain arguments are refused by the name of the one that is missing", () => {
    const dir = project();
    expectRefused(dir, ["show"], "<id>");
    expectRefused(dir, ["impact", "--json"], "<id>");
    expectRefused(dir, ["approve", "--status", "review"], "<id>");
    expectRefused(dir, ["link", "REQ-FIRST"], "<to>");
    expectRefused(dir, ["link"], "<from> <to>");
  });

  it("forms that do not go together are refused (ADR-0033, point 7)", () => {
    const dir = project();
    for (const command of ["check", "validate", "status"]) {
      expectRefused(
        dir,
        [command, "--workspace", "other.rqml"],
        '"other.rqml"',
        "--workspace",
      );
      expectRefused(dir, [command, ".", "--all"], '"."', "--workspace");
      expectRefused(
        dir,
        [command, "--workspace", "--spec", "other.rqml"],
        "--spec",
        "--workspace",
      );
      expectRefused(dir, [command, "--ignore", "examples"], "--ignore", "--workspace");
    }
    expectRefused(
      dir,
      ["gate", "--changed", "src/a.ts", "src/b.ts"],
      "--changed",
      '"src/b.ts"',
    );
    expectRefused(dir, ["skeleton", "--list", "req"], "--list", '"req"');
    expectRefused(dir, ["skeleton", "--list", "--id", "REQ-X"], "--list", "--id");
    // Without a kind, and with one that is none, the refusal is in the form of
    // the others and the kinds follow the usage.
    for (const [words, what] of [
      [["skeleton"], "skeleton needs <kind>"],
      [["skeleton", "--json"], "skeleton needs <kind>"],
      [["skeleton", "nope"], 'skeleton is given an unknown kind "nope"'],
    ] as const) {
      expectRefused(dir, [...words], what);
      expect(run(dir, [...words]).err).toContain("stateMachine");
    }
    // The regression: --json beside --list was passed over, and the list came as text.
    expectRefused(dir, ["skeleton", "--list", "--json"], "--list", "--json");
    expectRefused(dir, ["skeleton", "--json=true", "--list=true"], "--list", "--json");
    expect(run(dir, ["skeleton", "--list", "--json=false"]).out).toContain(
      "Snippet kinds",
    );
    expect(run(dir, ["skeleton", "req", "--list=false"]).out).toContain("<req ");
    expectRefused(
      dir,
      ["link", "REQ-FIRST", "src/a.ts", "--update", "--type", "satisfies"],
      "--type satisfies",
      "--update",
    );
    // An option set to false is not on: the link is written as a new one.
    const written = run(dir, [
      "link",
      "REQ-FIRST",
      "src/a.ts",
      "--update=false",
      "--notes",
      "why",
    ]);
    expect(written.status, written.err).toBe(EXIT.OK);
    for (const option of ["notes", "confidence", "tags", "status", "by"]) {
      expectRefused(
        dir,
        ["link", "REQ-FIRST", "src/a.ts", "--update", `--${option}`, "1"],
        `--${option}`,
        "--update",
      );
    }
  });

  it("--strictness is taken by validate and status and changes nothing there, and migrate no longer takes it (ADR-0033, points 9 and 10)", () => {
    const dir = project();
    for (const command of ["validate", "status"]) {
      const plain = run(dir, [command]);
      expect(plain.status, command).toBe(EXIT.OK);
      expect(run(dir, [command, "--strictness", "certified"]), command).toEqual(plain);
      expectRefused(
        dir,
        [command, "--strictness", "bogus"],
        'unknown strictness "bogus"',
      );
    }
    expectRefused(dir, ["migrate", "--strictness", "strict"], "--strictness");
  });

  it("a help request comes before the refusal, and stops at --", () => {
    const dir = project();
    const before = files(dir);
    const ran = run(dir, ["migrate", "--no-command-takes-this", "-h"]);
    expect(ran.status).toBe(EXIT.OK);
    expect(ran.out).toContain("Usage:");
    expect(files(dir)).toEqual(before);
  });

  it("the refresh of a link refuses a value that is missing and a one-dash word (ADR-0033, point 12)", () => {
    const dir = project();
    expect(run(dir, ["link", "REQ-SECOND", "src/a.ts", "--id", "E-IMPL-A"]).status).toBe(
      EXIT.OK,
    );
    // The regression: --spec without a value was passed over, and -x was
    // taken for the name of an edge.
    expectRefused(
      dir,
      ["link", "--refresh", "E-IMPL-A", "--spec"],
      "--spec",
      "without its value",
    );
    expectRefused(
      dir,
      ["link", "--refresh", "E-IMPL-A", "--base-dir", "--json"],
      "--base-dir",
    );
    expectRefused(dir, ["link", "--refresh", "E-IMPL-A", "-x"], '"-x"');
    const ran = run(dir, [
      "link",
      "--refresh",
      "E-IMPL-A",
      "--spec",
      "requirements.rqml",
    ]);
    expect(ran.status).toBe(EXIT.OK);
    expect(ran.out).toContain("baseline refreshed for E-IMPL-A");
    expect(run(dir, ["link", "--refresh=E-IMPL-A", "--json=true"]).status).toBe(EXIT.OK);
    // The refresh works on the spec it is given too (REQ-CLI-SPEC-NAMED): the
    // second file holds no such edge, so nothing is refreshed.
    for (const spec of [["--spec", "other.rqml"], ["--spec=other.rqml"]]) {
      const elsewhere = run(dir, ["link", "--refresh", "E-IMPL-A", ...spec]);
      expect(elsewhere.status, spec.join(" ")).toBe(EXIT.VALIDATION);
      expect(elsewhere.err, spec.join(" ")).toContain('no implements edge "E-IMPL-A"');
    }
    // A word --refresh after -- is a plain argument, and no refresh.
    expectRefused(dir, ["link", "--", "--refresh"], "link needs <to>");
    // The regression: the last of a repeated --json won without a word.
    expectRefused(
      dir,
      ["link", "--refresh", "E-IMPL-A", "--json", "--json=false"],
      "--json",
      "more than once",
    );
    expectRefused(
      dir,
      ["link", "--refresh", "E-IMPL-A", "--spec="],
      "--spec",
      "empty value",
    );
    expectRefused(dir, ["link", "--refresh=", "E-IMPL-A"], "--refresh", "empty value");
    expectRefused(dir, ["link", "--refresh", "E-IMPL-A", ""], "empty argument");
    expectRefused(dir, ["link", "--refresh"], "names no edge");
    expectRefused(dir, ["link", "--refresh", "--json"], "names no edge");
    // -- ends the options of a refresh as it does elsewhere: the words after
    // it are edges, also one that begins with a dash.
    const after = run(dir, ["link", "--refresh", "--json", "--", "E-IMPL-A"]);
    expect(after.status, after.err).toBe(EXIT.OK);
    expect(JSON.parse(after.out).edgeId).toBe("E-IMPL-A");
    const dashed = run(dir, ["link", "--refresh", "E-IMPL-A", "--", "-x"]);
    expect(dashed.status).toBe(EXIT.VALIDATION);
    expect(dashed.err).toContain("-x");
  });

  it("an empty word is refused: a plain argument, a value, and a list that names nothing (ADR-0034)", () => {
    const dir = project();
    // The regressions: each of these ran as if the argument was not there.
    // `gate --changed ""` judged the whole spec, the filters of overview and
    // matrix printed everything, and --base-dir= was the working directory.
    expectRefused(dir, ["gate", "--changed", ""], "--changed", "empty value");
    expectRefused(dir, ["gate", "--changed", ","], "--changed", "names nothing");
    expectRefused(dir, ["gate", ""], "empty argument");
    expectRefused(dir, ["overview", "--id="], "--id", "empty value");
    expectRefused(dir, ["overview", "--id", ","], "--id", "names nothing");
    expectRefused(dir, ["overview", "--section", " , "], "--section", "names nothing");
    for (const filter of ["status", "type", "warning"]) {
      expectRefused(dir, ["matrix", `--${filter}=`], `--${filter}`, "empty value");
      expectRefused(dir, ["matrix", `--${filter}`, ",,"], `--${filter}`, "names nothing");
    }
    for (const command of ["check", "validate", "status"]) {
      expectRefused(
        dir,
        [command, "--workspace", "--ignore="],
        "--ignore",
        "empty value",
      );
      expectRefused(
        dir,
        [command, "--workspace", "--ignore", ","],
        "--ignore",
        "names nothing",
      );
    }
    expectRefused(dir, ["check", "--base-dir="], "--base-dir", "empty value");
    expectRefused(dir, ["check", "--base-dir", ""], "--base-dir", "empty value");
    expectRefused(dir, ["check", "--spec="], "--spec", "empty value");
    expectRefused(dir, ["check", ""], "empty argument");
    expectRefused(dir, ["approve", "REQ-FIRST", "--status="], "--status", "empty value");
    expectRefused(dir, ["approve", ""], "empty argument");
    expectRefused(dir, ["link", "REQ-FIRST", "src/a.ts", "--tags", ", ,"], "--tags");
    // One name among the commas is a list.
    expect(run(dir, ["matrix", "--status", ",approved,"]).status).toBe(EXIT.OK);
    expect(run(dir, ["gate", "--changed", "src/a.ts,"]).status).toBe(EXIT.OK);
  });

  it("a value that the words alone show to be wrong is refused before the spec is looked for (ADR-0034)", () => {
    const dir = project();
    // The regressions: a blank confidence was written as 0, and "0x1" as 1.
    for (const confidence of [" ", "0x1", "1e0", "high", "5", "1.5", "-1"]) {
      expectRefused(
        dir,
        ["link", "REQ-FIRST", "src/a.ts", `--confidence=${confidence}`],
        "--confidence",
        `"${confidence}"`,
      );
    }
    expectRefused(
      dir,
      ["link", "REQ-FIRST", "src/a.ts", "--type", "bogus"],
      '--type "bogus"',
    );
    // Also where no spec is to be found: the words are judged first.
    rmSync(join(dir, "requirements.rqml"));
    rmSync(join(dir, "other.rqml"));
    expectRefused(
      dir,
      ["link", "REQ-FIRST", "src/a.ts", "--type", "bogus"],
      '--type "bogus"',
    );
    expectRefused(dir, ["check", "--strictness", "bogus"], 'unknown strictness "bogus"');
  });

  it("a confidence from 0 to 1 is written as it was given", () => {
    const dir = project();
    for (const [confidence, id] of [
      ["0", "E-A"],
      ["1", "E-B"],
      ["0.5", "E-C"],
      [".25", "E-D"],
      ["1.0", "E-E"],
    ]) {
      const ran = run(dir, [
        "link",
        "REQ-FIRST",
        "src/a.ts",
        "--confidence",
        confidence as string,
        "--id",
        id as string,
      ]);
      expect(ran.status, `${confidence}: ${ran.err}`).toBe(EXIT.OK);
    }
    const spec = readFileSync(join(dir, "requirements.rqml"), "utf8");
    for (const written of [
      'confidence="0"',
      'confidence="1"',
      'confidence="0.5"',
      'confidence="0.25"',
    ]) {
      expect(spec).toContain(written);
    }
  });

  it("no word after --version is passed over, and a help request is never refused", () => {
    const dir = project();
    const version = run(dir, ["--version"]);
    expect(version.status).toBe(EXIT.OK);
    expect(version.out).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect(run(dir, ["-v"])).toEqual(version);
    for (const words of [
      ["--version", "--bogus"],
      ["-v", "extra", "words"],
    ]) {
      const ran = run(dir, words);
      expect(ran.status, words.join(" ")).toBe(EXIT.USAGE);
      expect(ran.out, words.join(" ")).toBe("");
      expect(ran.err, words.join(" ")).toContain(`"${words[1]}"`);
    }
    for (const words of [
      ["--help"],
      ["-h", "extra"],
      ["--version", "--help"],
      ["check", "--bogus", "--help"],
    ]) {
      const ran = run(dir, words);
      expect(ran.status, words.join(" ")).toBe(EXIT.OK);
      expect(ran.out, words.join(" ")).toContain("Usage:");
    }
  });

  it("the forms in which released integrations run the tool are all placed", () => {
    const dir = project();
    const spec = join(dir, "requirements.rqml");
    const forms = [
      ["status", "--workspace", "--strictness", "standard", "--json"],
      ["status", "--workspace"],
      ["status"],
      ["status", spec, "--strictness", "standard", "--json"],
      ["validate", spec],
      ["validate", spec, "--strictness", "standard"],
      ["validate", spec, "--json"],
      ["check", "--workspace", "--strictness", "standard"],
      ["check", "--strictness", "standard"],
      ["check", spec, "--strictness", "standard"],
      ["check", spec, "--strictness", "standard", "--json"],
      ["check", spec, "--json", "--strictness", "strict"],
      ["check", "--workspace", "--json", "--base-dir", dir],
      ["check", "--json", "--base-dir", dir],
      ["check", "--json"],
      ["gate", "src/a.ts"],
      ["gate", "src/a.ts", "--base-dir", dir],
      ["link", "REQ-SECOND", "src/a.ts", "--json", "--base-dir", dir],
      ["init", dir],
    ];
    for (const form of forms) {
      const ran = run(dir, form);
      const shown = `rqml ${form.join(" ")}: ${ran.err}`;
      // The spec of the project is valid and passes the check at every level
      // that these forms name but strict, so each run ends in 0 or, for the
      // check at strict, in 2. None is a usage error or a failure to run.
      expect([EXIT.OK, EXIT.CHECK], shown).toContain(ran.status);
      expect(ran.status === EXIT.CHECK, shown).toBe(form.includes("strict"));
      if (form.includes("--json")) expect(() => JSON.parse(ran.out), shown).not.toThrow();
      else expect(ran.out, shown).not.toBe("");
    }
  });
});

import { spawnSync } from "node:child_process";
import {
  type Dirent,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { STATUS_VALUES } from "@rqml/core";
import { afterEach, describe, expect, it } from "vitest";
import { COMMAND_ARGUMENTS } from "../src/arguments.js";
import { EXIT } from "../src/runtime.js";

/**
 * REQ-CLI-BASE-DIRECTORY, through the real program: a command starts from the
 * base directory it was given, or refuses. What has to hold is what the
 * program prints, exits with, and leaves on disk (ADR-0035, ADR-0036).
 */

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const SOURCE_DIR = fileURLToPath(new URL("../src/", import.meta.url));
const COMMANDS_DIR = join(SOURCE_DIR, "commands");

/** The spec of a project: it passes the check, and its first requirement is a draft. */
const spec = (
  docId: string,
  version = "2.2.0",
): string => `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/${version}" version="${version}" docId="${docId}" status="draft">
  <meta><title>${docId}</title><system>s</system></meta>
  <requirements>
    <req id="REQ-FIRST" type="FR" title="first" status="draft"><statement>It SHALL work.</statement></req>
    <req id="REQ-SECOND" type="FR" title="second" status="approved"><statement>It SHALL work too.</statement></req>
  </requirements>
</rqml>
`;

/** A spec on which the check fails: its link names a file that is not there. */
const FAILING = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="UNIT-1" status="draft">
  <meta><title>unit</title><system>s</system></meta>
  <requirements>
    <req id="REQ-UNIT" type="FR" title="unit" status="approved"><statement>It SHALL work.</statement></req>
  </requirements>
  <trace>
    <edge id="E-IMPL-UNIT" type="implements" from="src/gone.ts" fromKind="code" to="REQ-UNIT"/>
  </trace>
</rqml>
`;

/** A process that may read every directory cannot make one it may not read. */
const CAN_CLOSE_A_DIRECTORY = process.platform !== "win32" && process.getuid?.() !== 0;

/** Not every machine lets a process make a symbolic link. */
const CAN_LINK = ((): boolean => {
  const at = mkdtempSync(join(tmpdir(), "rqml-base-dir-link-"));
  try {
    symlinkSync("nowhere", join(at, "link"));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
})();

const made: string[] = [];
const closed: string[] = [];

interface Ran {
  out: string;
  err: string;
  status: number;
}

/** Run the program in a directory. The name of the project is taken out of what it prints. */
function run(dir: string, args: readonly string[], cwd: string = dir): Ran {
  const ran = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  const plain = (text: string): string => text.split(dir).join("<dir>");
  return { out: plain(ran.stdout), err: plain(ran.stderr), status: ran.status ?? -1 };
}

/**
 * A fresh project: a spec that passes, two source files, and a link to code
 * whose baseline is recorded, written by the program itself. Beside them the
 * names that are no directory to start from: a file, a symbolic link that
 * leads nowhere, and nothing at all under `nothere`. `sub` is a subdirectory
 * that holds no spec, and `to-sub` a symbolic link to it. The links are left
 * out on a machine that cannot make one.
 */
function project(version = "2.2.0"): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rqml-base-dir-")));
  made.push(dir);
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, "requirements.rqml"), spec("MAIN-1", version));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src/b.ts"), "export const b = 2;\n");
  if (version === "2.2.0") {
    const linked = run(dir, ["link", "REQ-SECOND", "src/a.ts", "--id", "E-IMPL-SECOND"]);
    expect(linked.status, linked.err).toBe(EXIT.OK);
    expect(linked.out).toContain("baseline recorded");
  }
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "afile.txt"), "x\n");
  if (CAN_LINK) {
    symlinkSync("sub", join(dir, "to-sub"));
    symlinkSync("nowhere", join(dir, "to-nowhere"));
  }
  return dir;
}

/** A subdirectory with a spec of its own on which the check fails. */
function unit(dir: string, name: string): string {
  const at = join(dir, name);
  mkdirSync(at);
  writeFileSync(join(at, "requirements.rqml"), FAILING);
  return at;
}

/** Take from the process the right to list and to enter a directory, until the test is over. */
function close(path: string): void {
  chmodSync(path, 0o000);
  closed.push(path);
}

afterEach(() => {
  for (const path of closed.splice(0)) chmodSync(path, 0o755);
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Everything in the directory by its path from there: a file with its bytes,
 * a symbolic link with where it leads, a directory as one (an empty one
 * too), and a directory that cannot be listed or a file that cannot be read
 * as such.
 */
function files(dir: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (at: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      found[relative(dir, at)] = "a directory that cannot be listed";
      return;
    }
    for (const entry of entries) {
      const path = join(at, entry.name);
      if (entry.isSymbolicLink())
        found[relative(dir, path)] = `link to ${readlinkSync(path)}`;
      else if (entry.isDirectory()) {
        found[relative(dir, path)] = "a directory";
        walk(path);
      } else found[relative(dir, path)] = bytes(path);
    }
  };
  walk(dir);
  return found;
}

/** The bytes of a file, or that it cannot be read: its directory cannot be entered. */
function bytes(path: string): string {
  try {
    return readFileSync(path).toString("hex");
  } catch {
    return "a file that cannot be read";
  }
}

/**
 * The run is refused for its base directory: the usage status, one line that
 * names the command and the directory as it was typed and says what it is,
 * then the usage of the command; nothing on the output stream, and nothing in
 * the project changed or created.
 */
function expectRefused(
  dir: string,
  args: readonly string[],
  name: string,
  what: string,
): Ran {
  const before = files(dir);
  const ran = run(dir, args);
  const typed = `rqml ${args.join(" ")}`;
  const command = args[0] as string;
  expect(ran.status, `${typed}: ${ran.out}${ran.err}`).toBe(EXIT.USAGE);
  expect(ran.out, typed).toBe("");
  const [line, ...usage] = ran.err.split("\n");
  expect(line, typed).toBe(`rqml: ${command} is given --base-dir "${name}", ${what}`);
  expect(usage.join("\n"), typed).toContain(`usage: rqml ${command}`);
  expect(files(dir), typed).toEqual(before);
  return ran;
}

const NOT_THERE = "and no directory of that name is there";
const UNREADABLE = "a directory that cannot be read";
const TWO_DIRECTORIES =
  'in which ".." after a symbolic link leads elsewhere than the text of the name says';

/** The names that are no directory to start from, each with what the refusal says of it. */
const NO_DIRECTORY: readonly (readonly [string, string])[] = [
  ["nothere", NOT_THERE],
  ["afile.txt", "which is not a directory"],
  ...(CAN_LINK ? [["to-nowhere", "a link that leads nowhere"] as const] : []),
];

/**
 * Every command that takes --base-dir, each with arguments on which it does
 * its work in the project. A command that is added to the table of
 * declarations without an entry here fails the first test below.
 */
const WORKS: Readonly<Record<string, readonly string[]>> = {
  validate: [],
  status: [],
  check: [],
  lint: [],
  overview: [],
  matrix: [],
  migrate: [],
  init: [],
  show: ["REQ-SECOND"],
  impact: ["REQ-SECOND"],
  approve: ["REQ-FIRST"],
  gate: ["src/a.ts"],
  link: ["REQ-SECOND", "src/b.ts"],
};

/** The forms of a command that are a run of their own. */
const FURTHER_FORMS: readonly (readonly string[])[] = [
  ["link", "--refresh", "E-IMPL-SECOND"],
  ["gate", "--changed", "src/a.ts"],
  ["migrate", "--dry-run"],
  ["check", "--workspace"],
  ["validate", "--workspace"],
  ["status", "--workspace"],
  ["check", "--json"],
];

describe("a command starts from the base directory it was given (REQ-CLI-BASE-DIRECTORY)", () => {
  it("every command that takes --base-dir is run by these tests", () => {
    const takeIt = Object.entries(COMMAND_ARGUMENTS)
      .filter(([, takes]) => takes.values?.includes("base-dir"))
      .map(([command]) => command);
    expect(Object.keys(WORKS).sort()).toEqual(takeIt.sort());
    expect(takeIt.length).toBeGreaterThan(10);
  });

  it("the project is as the criteria ask: its spec passes, and every command does its work there", () => {
    const dir = project();
    expect(run(dir, ["check"]).status).toBe(EXIT.OK);
    for (const [command, args] of Object.entries(WORKS)) {
      const ran = run(project(), [command, ...args]);
      expect(ran.status, `${command}: ${ran.out}${ran.err}`).toBe(EXIT.OK);
    }
    for (const form of FURTHER_FORMS) {
      const ran = run(project(), form);
      expect(ran.status, `${form.join(" ")}: ${ran.out}${ran.err}`).toBe(EXIT.OK);
    }
  });

  it("a name that names nothing is refused, alone, with further names after it, and beside a spec path (CRIT-CLI-BASE-DIR-NOT-THERE)", () => {
    const dir = project();
    // The regression: each of these printed that the spec of the working
    // directory passes, and exited with 0.
    const alone = expectRefused(
      dir,
      ["check", "--base-dir", "nothere"],
      "nothere",
      NOT_THERE,
    );
    expect(alone.err).not.toContain("check pass");
    expectRefused(
      dir,
      ["check", "--base-dir", "nothere/deeper/still"],
      "nothere/deeper/still",
      NOT_THERE,
    );
    expectRefused(dir, ["check", "--base-dir=nothere"], "nothere", NOT_THERE);
    // Beside a spec path the directory is named, not the spec file.
    expectRefused(
      dir,
      ["check", "requirements.rqml", "--base-dir", "nothere"],
      "nothere",
      NOT_THERE,
    );
    expectRefused(
      dir,
      ["check", "--spec", join(dir, "requirements.rqml"), "--base-dir", "nothere"],
      "nothere",
      NOT_THERE,
    );
    // A full path is named as it was typed.
    const full = join(dir, "nothere");
    const ran = run(dir, ["check", "--base-dir", full]);
    expect(ran.status).toBe(EXIT.USAGE);
    expect(ran.err).toContain(`check is given --base-dir "<dir>/nothere", ${NOT_THERE}`);
  });

  it("the directory of a unit is checked, and its name with one letter changed is refused (CRIT-CLI-BASE-DIR-UNIT)", () => {
    const dir = project();
    unit(dir, "unit");
    const named = run(dir, ["check", "--base-dir", "unit"]);
    expect(named.status).toBe(EXIT.CHECK);
    expect(named.out).toContain("<dir>/unit/requirements.rqml");
    expect(named.out).toContain("check fail");
    // The regression: the spec of the parent directory was checked, and passed.
    const misspelt = expectRefused(
      dir,
      ["check", "--base-dir", "unif"],
      "unif",
      NOT_THERE,
    );
    expect(misspelt.err).not.toContain("requirements.rqml");
  });

  it("every command refuses a name that names nothing, a file and a link that leads nowhere (CRIT-CLI-BASE-DIR-EVERY-COMMAND)", () => {
    const dir = project();
    for (const [name, what] of NO_DIRECTORY) {
      for (const [command, args] of Object.entries(WORKS)) {
        expectRefused(dir, [command, ...args, "--base-dir", name], name, what);
      }
      for (const form of FURTHER_FORMS) {
        expectRefused(dir, [...form, "--base-dir", name], name, what);
      }
    }
    expect(existsSync(join(dir, "nothere"))).toBe(false);
  });

  it("the commands that write, write nothing (CRIT-CLI-BASE-DIR-NO-WRITE)", () => {
    // Each of these does its work where no base directory is named ...
    const writes: readonly (readonly string[])[] = [
      ["approve", "REQ-FIRST"],
      ["link", "REQ-SECOND", "src/b.ts"],
      ["init"],
    ];
    for (const form of writes) {
      const fresh = project();
      const before = files(fresh);
      expect(run(fresh, form).status, form.join(" ")).toBe(EXIT.OK);
      expect(files(fresh), form.join(" ")).not.toEqual(before);
    }
    const refreshed = project();
    writeFileSync(join(refreshed, "src/a.ts"), "export const a = 2;\n");
    const stale = files(refreshed);
    expect(run(refreshed, ["link", "--refresh", "E-IMPL-SECOND"]).status).toBe(EXIT.OK);
    expect(files(refreshed)).not.toEqual(stale);
    const old = project("2.1.0");
    const unmigrated = files(old);
    expect(run(old, ["migrate"]).status).toBe(EXIT.OK);
    expect(files(old)).not.toEqual(unmigrated);

    // ... and is refused, with the spec file and the baseline store as they
    // were, where the directory named is none. The regression: approve
    // approved in the spec of the working directory, link wrote a link into
    // it, and the refresh recorded a baseline again.
    const dir = project();
    writeFileSync(join(dir, "src/a.ts"), "export const a = 2;\n");
    for (const form of [...writes, ["link", "--refresh", "E-IMPL-SECOND"]]) {
      expectRefused(dir, [...form, "--base-dir", "nothere"], "nothere", NOT_THERE);
    }
    expectRefused(
      project("2.1.0"),
      ["migrate", "--base-dir", "nothere"],
      "nothere",
      NOT_THERE,
    );
    expect(existsSync(join(dir, "nothere"))).toBe(false);
  });

  it.skipIf(!CAN_CLOSE_A_DIRECTORY)(
    "a directory that cannot be read is refused, and the spec of its parent directory is not taken for its own (CRIT-CLI-BASE-DIR-UNREADABLE)",
    () => {
      const dir = project();
      const at = unit(dir, "shut");
      // While it can be read, the check reports on the spec of the unit.
      expect(run(dir, ["check", "--base-dir", "shut"]).status).toBe(EXIT.CHECK);
      close(at);
      // The regression: the check passed, on the spec of the parent directory.
      const ran = expectRefused(
        dir,
        ["check", "--base-dir", "shut"],
        "shut",
        "a directory that cannot be read",
      );
      expect(ran.err).not.toContain("check pass");
      for (const [command, args] of Object.entries(WORKS)) {
        expectRefused(dir, [command, ...args, "--base-dir", "shut"], "shut", UNREADABLE);
      }
      for (const form of FURTHER_FORMS) {
        expectRefused(dir, [...form, "--base-dir", "shut"], "shut", UNREADABLE);
      }
    },
  );

  it.skipIf(!CAN_CLOSE_A_DIRECTORY)(
    "a directory that can be entered and not listed, and one that can be listed and not entered, are refused (CRIT-CLI-BASE-DIR-UNREADABLE)",
    () => {
      const dir = project();
      const at = unit(dir, "half");
      closed.push(at);
      // The regression, where the directory can be entered and not listed:
      // the search found no spec in it, and the check passed on the spec of
      // the parent directory.
      for (const mode of [0o300, 0o100, 0o400]) {
        chmodSync(at, mode);
        const ran = expectRefused(
          dir,
          ["check", "--base-dir", "half"],
          "half",
          "a directory that cannot be read",
        );
        expect(ran.err, mode.toString(8)).not.toContain("check pass");
      }
      // A directory that can be read and not written is read: the check
      // reports on the spec of the unit.
      chmodSync(at, 0o500);
      const ran = run(dir, ["check", "--base-dir", "half"]);
      expect(ran.status).toBe(EXIT.CHECK);
      expect(ran.out).toContain("<dir>/half/requirements.rqml");
    },
  );

  it("a subdirectory that holds no spec, and a symbolic link to it, find the spec of the project as before (CRIT-CLI-BASE-DIR-FOUND-AS-BEFORE)", () => {
    const dir = project();
    const inside = run(dir, ["check"], join(dir, "sub"));
    expect(inside.status).toBe(EXIT.OK);
    expect(inside.out).toContain("<dir>/requirements.rqml");
    expect(run(dir, ["check", "--base-dir", "sub"])).toEqual(inside);
    if (CAN_LINK) expect(run(dir, ["check", "--base-dir", "to-sub"])).toEqual(inside);
    // A full path, and the directory of the project itself, are taken too.
    expect(run(dir, ["check", "--base-dir", join(dir, "sub")])).toEqual(inside);
    expect(run(dir, ["check", "--base-dir", "."]).status).toBe(EXIT.OK);
  });
});

describe("the name is read as the operating system reads it (ADR-0036, points 1 and 2)", () => {
  // Windows takes ".." out of a name by its text before it looks, so there
  // the name below is the name of the project.
  it.skipIf(process.platform === "win32")(
    'a name that names nothing is not made a directory by ".." after it',
    () => {
      const dir = project();
      // The regression: the reader took ".." out by the text, the name became
      // the working directory, and the check passed on its spec.
      const ran = expectRefused(
        dir,
        ["check", "--base-dir", "nothere/.."],
        "nothere/..",
        NOT_THERE,
      );
      expect(ran.err).not.toContain("check pass");
      expectRefused(
        dir,
        ["check", "--base-dir", "afile.txt/.."],
        "afile.txt/..",
        NOT_THERE,
      );
      expectRefused(
        dir,
        ["check", "--base-dir", "nothere/../sub"],
        "nothere/../sub",
        NOT_THERE,
      );
      // The regression: approve approved in the spec of the working
      // directory, and init made its files there.
      expectRefused(
        dir,
        ["approve", "REQ-FIRST", "--base-dir", "nothere/.."],
        "nothere/..",
        NOT_THERE,
      );
      expectRefused(dir, ["init", "--base-dir", "nothere/.."], "nothere/..", NOT_THERE);
      expectRefused(
        dir,
        ["link", "--refresh", "E-IMPL-SECOND", "--base-dir", "nothere/.."],
        "nothere/..",
        NOT_THERE,
      );
    },
  );

  it("a name typed with a slash after it is told apart as it is without the slash", () => {
    const dir = project();
    expectRefused(
      dir,
      ["check", "--base-dir", "afile.txt/"],
      "afile.txt/",
      "which is not a directory",
    );
    expectRefused(dir, ["check", "--base-dir", "nothere/"], "nothere/", NOT_THERE);
    if (CAN_LINK) {
      expectRefused(
        dir,
        ["check", "--base-dir", "to-nowhere/"],
        "to-nowhere/",
        "a link that leads nowhere",
      );
    }
    expect(run(dir, ["check", "--base-dir", "sub/"])).toEqual(
      run(dir, ["check", "--base-dir", "sub"]),
    );
  });

  it('a name with ".." that leads where its text says is taken', () => {
    const dir = project();
    const here = run(dir, ["check"]);
    expect(here.status).toBe(EXIT.OK);
    expect(run(dir, ["check", "--base-dir", "sub/.."])).toEqual(here);
    expect(run(dir, ["check", "--base-dir", "sub/../sub"])).toEqual(here);
    expect(run(dir, ["check", "--base-dir", ".."], join(dir, "sub"))).toEqual(here);
    // A symbolic link to a directory beside it: by the link and by the text
    // the name leads to one directory.
    if (CAN_LINK) expect(run(dir, ["check", "--base-dir", "to-sub/.."])).toEqual(here);
  });

  it.skipIf(!CAN_LINK || process.platform === "win32")(
    'a name in which ".." follows a symbolic link that leads elsewhere is refused',
    () => {
      const dir = project();
      const far = unit(dir, "far");
      mkdirSync(join(far, "inner"));
      symlinkSync(join("far", "inner"), join(dir, "to-far"));
      // By the link the name leads to `far`, whose spec fails; by its text it
      // leads to the project. The regression: the check passed, on the spec
      // of the project.
      const ran = expectRefused(
        dir,
        ["check", "--base-dir", "to-far/.."],
        "to-far/..",
        TWO_DIRECTORIES,
      );
      expect(ran.err).not.toContain("check pass");
      expectRefused(
        dir,
        ["approve", "REQ-FIRST", "--base-dir", "to-far/.."],
        "to-far/..",
        TWO_DIRECTORIES,
      );
      // By the link the name below is `far/inner`; by its text it names nothing.
      expectRefused(
        dir,
        ["check", "--base-dir", "to-far/../inner"],
        "to-far/../inner",
        TWO_DIRECTORIES,
      );
      // The link itself is a directory, and the directory it leads to is one.
      expect(run(dir, ["check", "--base-dir", "to-far"]).status).toBe(EXIT.OK);
      expect(run(dir, ["check", "--base-dir", "far"]).status).toBe(EXIT.CHECK);
    },
  );
});

describe("the order of a run, and what is not judged (ADR-0035, points 2 and 3)", () => {
  it("a help request comes first, and a word that cannot be placed comes before the directory", () => {
    const dir = project();
    const help = run(dir, ["check", "--base-dir", "nothere", "--help"]);
    expect(help.status).toBe(EXIT.OK);
    expect(help.out).toContain("Usage:");
    const word = run(dir, ["check", "--strictnes", "certified", "--base-dir", "nothere"]);
    expect(word.status).toBe(EXIT.USAGE);
    expect(word.err.split("\n")[0]).toBe(
      "rqml: check does not take the option --strictnes",
    );
  });

  it("a help request comes first for every command, and for the refresh of a link", () => {
    const dir = project();
    const forms = [
      ...Object.keys(WORKS).map((command) => [
        command,
        "--base-dir",
        "nothere",
        "--help",
      ]),
      ["link", "--refresh", "E-IMPL-SECOND", "--base-dir", "nothere", "-h"],
    ];
    for (const form of forms) {
      const ran = run(dir, form);
      expect(ran.status, form.join(" ")).toBe(EXIT.OK);
      expect(ran.out, form.join(" ")).toContain("Usage:");
      expect(ran.err, form.join(" ")).toBe("");
    }
  });

  it("arguments that do not go together, and a value that the words show wrong, come before the directory", () => {
    const dir = project();
    const first = (args: readonly string[]): string => {
      const ran = run(dir, args);
      expect(ran.status, args.join(" ")).toBe(EXIT.USAGE);
      return ran.err.split("\n")[0] as string;
    };
    expect(
      first(["check", "--workspace", "requirements.rqml", "--base-dir", "nothere"]),
    ).toContain('does not take the path "requirements.rqml" with --workspace');
    expect(
      first(["gate", "--changed", "src/a.ts", "src/b.ts", "--base-dir", "nothere"]),
    ).toContain('is given --changed and the path "src/b.ts"');
    expect(
      first(["approve", "REQ-FIRST", "--status", "bogus", "--base-dir", "nothere"]),
    ).toContain('is given --status "bogus"');
    expect(first(["check", "--strictness", "bogus", "--base-dir", "nothere"])).toContain(
      'an unknown strictness "bogus"',
    );
  });

  it("a command that takes no base directory is refused for the option, whatever it names", () => {
    const dir = project();
    const ran = run(dir, ["skeleton", "req", "--base-dir", "sub"]);
    expect(ran.status).toBe(EXIT.USAGE);
    expect(ran.err.split("\n")[0]).toBe(
      "rqml: skeleton does not take the option --base-dir",
    );
  });

  it("no command asks the reader itself: each takes its arguments where the base directory is judged (ADR-0035, point 16)", () => {
    const sources = readdirSync(COMMANDS_DIR).filter((name) => name.endsWith(".ts"));
    expect(sources.length).toBeGreaterThan(10);
    for (const name of sources) {
      const source = readFileSync(join(COMMANDS_DIR, name), "utf8");
      expect(source, name).not.toMatch(/\bparseArgs\b/);
      expect(source, name).toMatch(/\bargumentsFor\(rest, [A-Z_]+_ARGUMENTS\)/);
    }
    // The refresh of rqml link reads its arguments itself, and passes them
    // through the same judgement.
    const link = readFileSync(join(COMMANDS_DIR, "link.ts"), "utf8");
    expect(link).toMatch(/runRefresh\(baseDirectoryJudged\(request\.args\)/);
  });

  it("the reader is asked in two places of the source, and arguments are made by hand in one", () => {
    const sources = readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts"))
      .map((name) => name.split("\\").join("/"));
    const holding = (pattern: RegExp): string[] =>
      sources
        .filter((name) => pattern.test(readFileSync(join(SOURCE_DIR, name), "utf8")))
        .sort();
    // Where the arguments of a run are made, and where the test of the
    // documentation places the words of an invocation without a disk.
    expect(holding(/\bparseArgs\(/)).toEqual(["arguments.ts", "runtime.ts"]);
    // The refresh of a link is the one form that reads its arguments itself.
    // A second one has to pass them through the judgement as it does.
    // Such a place names the declaration the arguments are for, as a
    // property of its own or by a variable of that name. Among the commands
    // there is one.
    const byHand = /(?:^|[{,])\s*takes\s*(?=[:,}])/gm;
    const commands = holding(byHand).filter((name) => name.startsWith("commands/"));
    expect(commands).toEqual(["commands/link.ts"]);
    const link = readFileSync(join(SOURCE_DIR, "commands/link.ts"), "utf8");
    expect(link.match(byHand)).toHaveLength(1);
  });
});

describe("a spec that is not found is refused in the form of the other refusals (ADR-0035, point 11)", () => {
  /** The first line of the refusal; the usage of the command has to follow it. */
  function refusedAs(dir: string, args: readonly string[], cwd: string = dir): string {
    const ran = run(dir, args, cwd);
    const typed = `rqml ${args.join(" ")}`;
    expect(ran.status, typed).toBe(EXIT.USAGE);
    expect(ran.out, typed).toBe("");
    expect(ran.err, typed).toContain(`\nusage: rqml ${args[0]}`);
    return ran.err.split("\n")[0] as string;
  }

  it("a spec path that names no file, and one that names a directory", () => {
    const dir = project();
    expect(refusedAs(dir, ["check", "nope.rqml"])).toBe(
      'rqml: check is given the spec path "nope.rqml", and no file of that name is there',
    );
    expect(refusedAs(dir, ["approve", "REQ-FIRST", "--spec", "nope.rqml"])).toBe(
      'rqml: approve is given the spec path "nope.rqml", and no file of that name is there',
    );
    expect(refusedAs(dir, ["validate", "src"])).toBe(
      'rqml: validate is given the spec path "src", which is a directory and no .rqml file',
    );
  });

  it.skipIf(!CAN_LINK)(
    "a spec path that is a symbolic link that leads nowhere is said to be one (ADR-0036, point 4)",
    () => {
      const dir = project();
      expect(refusedAs(dir, ["check", "to-nowhere"])).toBe(
        'rqml: check is given the spec path "to-nowhere", a link that leads nowhere',
      );
    },
  );

  it.skipIf(!CAN_CLOSE_A_DIRECTORY)(
    "a spec path in a directory that cannot be entered is said to be out of reach (ADR-0036, point 4)",
    () => {
      const dir = project();
      const at = unit(dir, "shut");
      // While the directory can be entered, the check reports on the file.
      expect(run(dir, ["check", "shut/requirements.rqml"]).status).toBe(EXIT.CHECK);
      close(at);
      expect(refusedAs(dir, ["check", "shut/requirements.rqml"])).toBe(
        'rqml: check is given the spec path "shut/requirements.rqml", which cannot be reached',
      );
    },
  );

  it("a plain path and --spec that name different files", () => {
    const dir = project();
    writeFileSync(join(dir, "other.rqml"), spec("OTHER-1"));
    expect(refusedAs(dir, ["check", "other.rqml", "--spec", "requirements.rqml"])).toBe(
      'rqml: check is given two spec paths, "other.rqml" and --spec "requirements.rqml"',
    );
  });

  it("no spec in the base directory or its parent directories, and several in one directory", () => {
    const dir = project();
    const bare = join(dir, "bare");
    mkdirSync(join(bare, ".git"), { recursive: true });
    // The words that the guide for build services quotes are still there.
    expect(refusedAs(dir, ["check"], bare)).toBe(
      "rqml: check finds no spec: no .rqml document found in <dir>/bare or its parent directories",
    );
    expect(refusedAs(dir, ["show", "REQ-FIRST", "--base-dir", "bare"])).toBe(
      "rqml: show finds no spec: no .rqml document found in <dir>/bare or its parent directories",
    );
    writeFileSync(join(bare, "a.rqml"), spec("A-1"));
    writeFileSync(join(bare, "b.rqml"), spec("B-1"));
    expect(refusedAs(dir, ["status"], bare)).toBe(
      "rqml: status finds no spec: several .rqml documents in <dir>/bare and no requirements.rqml (a.rqml, b.rqml); rename one to requirements.rqml or name one",
    );
  });
});

describe("a status that is none is refused from the words alone (ADR-0035, point 14)", () => {
  it("approve and link refuse it with the usage status and write nothing", () => {
    const dir = project();
    const before = files(dir);
    // The regression: each ended with exit 1, from the library.
    for (const form of [
      ["approve", "REQ-FIRST", "--status", "bogus"],
      ["link", "REQ-SECOND", "src/b.ts", "--status", "bogus"],
    ]) {
      const ran = run(dir, form);
      expect(ran.status, form.join(" ")).toBe(EXIT.USAGE);
      expect(ran.out).toBe("");
      expect(ran.err.split("\n")[0]).toBe(
        `rqml: ${form[0]} is given --status "bogus", which is no status (draft|review|approved|deprecated)`,
      );
      expect(ran.err).toContain(`usage: rqml ${form[0]}`);
    }
    expect(files(dir)).toEqual(before);
  });

  it("each status of the library's list is taken by both, so that the lists cannot come apart unseen", () => {
    expect(STATUS_VALUES.length).toBeGreaterThan(3);
    for (const status of STATUS_VALUES) {
      const dir = project();
      expect(run(dir, ["approve", "REQ-SECOND", "--status", status]).status, status).toBe(
        EXIT.OK,
      );
      const linked = run(dir, ["link", "REQ-SECOND", "src/b.ts", "--status", status]);
      expect(linked.status, status).toBe(EXIT.OK);
      expect(readFileSync(join(dir, "requirements.rqml"), "utf8")).toContain(
        `to="REQ-SECOND" status="${status}"`,
      );
    }
  });

  it("what only the spec can judge stays with the library: an identifier that the spec does not hold", () => {
    const dir = project();
    const ran = run(dir, ["approve", "REQ-NOPE", "--status", "review"]);
    expect(ran.status).toBe(EXIT.VALIDATION);
    expect(ran.err).toContain('artifact "REQ-NOPE" is not declared');
  });
});

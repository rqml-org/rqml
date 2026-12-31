import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordLink, refreshBaselines, repointLink } from "@rqml/core/link";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * `rqml link` run in another directory than the one the spec file is in
 * (REQ-CLI-LINK-SPEC-DIRECTORY, ADR-0029). The command resolved a link and kept
 * its baseline against the directory it was run in, where `rqml check` reads
 * both against the directory of the spec file: a link made in a subdirectory
 * got an address that names no file, and a baseline store that no check reads.
 *
 * These run the built command, each in the working directory it is about.
 */

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));

const SPEC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="LINKDIR-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-A" type="FR" title="a" status="approved"><statement>s</statement></req>
    <req id="REQ-B" type="FR" title="b" status="approved"><statement>s</statement></req>
  </requirements>
</rqml>
`;

interface Run {
  status: number;
  out: string;
}

function run(cwd: string, ...args: string[]): Run {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, out };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

const sha256 = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

describe("rqml link in another directory than the spec's (REQ-CLI-LINK-SPEC-DIRECTORY)", () => {
  /** The parent directory of the project, and the repository boundary. */
  let root: string;
  /** The directory of the spec file. */
  let p: string;
  let src: string;
  let spec: string;
  let store: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "rqml-link-dir-")));
    mkdirSync(join(root, ".git"));
    p = join(root, "p");
    src = join(p, "src");
    spec = join(p, "requirements.rqml");
    store = join(p, ".rqml", "baseline.json");
    mkdirSync(join(src, "deep"), { recursive: true });
    mkdirSync(join(p, "test"));
    mkdirSync(join(root, "shared"));
    writeFileSync(spec, SPEC);
    writeFileSync(join(src, "a.ts"), "export const a = 1;\n");
    writeFileSync(join(src, "b.ts"), "export const b = 1;\n");
    writeFileSync(join(src, "deep", "d.ts"), "export const d = 1;\n");
    writeFileSync(join(p, "top.ts"), "export const top = 1;\n");
    writeFileSync(join(p, "test", "a.test.ts"), "// a test\n");
    writeFileSync(join(root, "shared", "x.ts"), "export const x = 1;\n");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const specText = () => readFileSync(spec, "utf8");
  const entries = () => JSON.parse(readFileSync(store, "utf8")) as Record<string, string>;
  /** Every baseline store under the parent directory, as paths from it. */
  const stores = () =>
    ["", "p", "p/src", "p/src/deep", "p/test", "shared"]
      .map((dir) => join(dir, ".rqml", "baseline.json"))
      .filter((path) => existsSync(join(root, path)));

  /** The link is the one the check reads: it passes, and fails once the file changes. */
  const checkedAgainst = (file: string, edgeId: string) => {
    expect(run(p, "check").status).toBe(0);
    expect(run(src, "check").status).toBe(0);
    writeFileSync(file, `${readFileSync(file, "utf8")}// changed\n`);
    const after = run(p, "check");
    expect(after.status).toBe(2);
    expect(after.out).toContain("changed-implementation");
    expect(after.out).toContain(`"${edgeId}"`);
  };

  it("writes the address from the spec's directory, and the baseline beside the spec (CRIT-LINK-DIR-SUBDIRECTORY)", () => {
    const link = run(src, "link", "./a.ts", "REQ-A");
    expect(link).toEqual({
      status: 0,
      out: "✓ src/a.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    });
    expect(specText()).toContain('from="src/a.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "a.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(join(src, "a.ts"), "E-IMPL-A");
  });

  it("does so from a subdirectory of a subdirectory, and for a file in another one", () => {
    const deep = join(src, "deep");
    expect(run(deep, "link", "d.ts#d", "REQ-A").out).toContain("src/deep/d.ts#d");
    expect(run(deep, "link", "REQ-B", "../b.ts").out).toContain("src/b.ts");
    expect(
      run(deep, "link", "REQ-B", "../../test/a.test.ts", "--type", "verifiedBy").out,
    ).toBe("✓ REQ-B —verifiedBy→ test/a.test.ts (E-VER-B, draft)\n");
    expect(specText()).toContain('from="src/deep/d.ts#d"');
    expect(specText()).toContain('from="src/b.ts"');
    expect(specText()).toContain('to="test/a.test.ts"');
    expect(Object.keys(entries())).toEqual(["E-IMPL-A", "E-IMPL-B"]);
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    expect(run(p, "check").status).toBe(0);
  });

  it("does so from the parent directory with --spec (CRIT-LINK-DIR-PARENT)", () => {
    const link = run(
      root,
      "link",
      "p/src/a.ts",
      "REQ-A",
      "--spec",
      "p/requirements.rqml",
    );
    expect(link).toEqual({
      status: 0,
      out: "✓ src/a.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    });
    expect(specText()).toContain('from="src/a.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "a.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(join(src, "a.ts"), "E-IMPL-A");
  });

  it("reads a path from the directory that --base-dir names", () => {
    const link = run(root, "link", "./a.ts", "REQ-A", "--base-dir", "p/src", "--json");
    expect(link.status).toBe(0);
    expect(JSON.parse(link.out)).toMatchObject({
      spec,
      from: "src/a.ts",
      to: "REQ-A",
      baselineRecorded: true,
    });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(join(src, "a.ts"), "E-IMPL-A");
  });

  it("links a file that lies outside the spec's directory by its path from there", () => {
    const link = run(
      root,
      "link",
      "shared/x.ts",
      "REQ-A",
      "--spec",
      "p/requirements.rqml",
    );
    expect(link.out).toBe(
      "✓ ../shared/x.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    );
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(root, "shared", "x.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(join(root, "shared", "x.ts"), "E-IMPL-A");
  });

  it("keeps a file beside the spec a path, so that its name is not read as an identifier", () => {
    const link = run(src, "link", "../top.ts", "REQ-A");
    expect(link.status).toBe(0);
    expect(link.out).toContain("baseline recorded");
    expect(specText()).toContain('from="./top.ts"');
    checkedAgainst(join(p, "top.ts"), "E-IMPL-A");
  });

  it("repoints an edge at a path typed in a subdirectory (CRIT-LINK-DIR-REPOINT)", () => {
    expect(run(p, "link", "src/a.ts", "REQ-A").status).toBe(0);
    for (const order of [
      ["REQ-A", "./b.ts"],
      ["./deep/d.ts", "REQ-A"],
    ]) {
      const file = order.find((part) => part.startsWith("./")) as string;
      const address = join("src", file).split("\\").join("/");
      const update = run(src, "link", ...order, "--update");
      expect(update).toEqual({
        status: 0,
        out: `✓ REQ-A ← ${address} (E-IMPL-A, implements, updated, baseline recorded)\n`,
      });
      expect(specText()).toContain(`from="${address}"`);
      expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, file)) });
      expect(stores()).toEqual(["p/.rqml/baseline.json"]);
      expect(run(p, "check").status).toBe(0);
    }
  });

  it("reads the bare file name of a repoint from where it was typed, like any other path (CRIT-LINK-DIR-REPOINT)", () => {
    // A file of the same name lies beside the spec: the one in the working
    // directory is meant, and the baseline is its hash and not the other's.
    writeFileSync(join(src, "index.ts"), "// the index of src\n");
    writeFileSync(join(p, "index.ts"), "// the index beside the spec\n");
    expect(run(p, "link", "src/a.ts", "REQ-A").status).toBe(0);

    expect(run(src, "link", "REQ-A", "index.ts", "--update")).toEqual({
      status: 0,
      out: "✓ REQ-A ← src/index.ts (E-IMPL-A, implements, updated, baseline recorded)\n",
    });
    expect(specText()).toContain('from="src/index.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "index.ts")) });

    // A file that is in the working directory alone gets its baseline too.
    expect(run(src, "link", "REQ-A", "b.ts", "--update").out).toBe(
      "✓ REQ-A ← src/b.ts (E-IMPL-A, implements, updated, baseline recorded)\n",
    );
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "b.ts")) });

    // From the parent directory the name is read there.
    writeFileSync(join(root, "index.ts"), "// the index of the parent directory\n");
    const fromParent = run(
      root,
      "link",
      "REQ-A",
      "index.ts",
      "--update",
      "--spec",
      "p/requirements.rqml",
      "--json",
    );
    expect(JSON.parse(fromParent.out)).toMatchObject({
      uri: "../index.ts",
      baselineRecorded: true,
    });
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(root, "index.ts")) });

    // In the spec's own directory it is written as it always was.
    expect(run(p, "link", "REQ-A", "index.ts", "--update")).toEqual({
      status: 0,
      out: "✓ REQ-A ← index.ts (E-IMPL-A, implements, updated, baseline recorded)\n",
    });
    expect(specText()).toContain('from="./index.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(p, "index.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    expect(run(p, "check").status).toBe(0);
  });

  it("refreshes the baseline beside the spec from a subdirectory (CRIT-LINK-DIR-REFRESH)", () => {
    expect(run(p, "link", "src/a.ts", "REQ-A").status).toBe(0);
    const before = specText();
    writeFileSync(join(src, "a.ts"), "export const a = 2;\n");
    expect(run(p, "check").status).toBe(2);
    expect(run(join(src, "deep"), "link", "--refresh", "E-IMPL-A")).toEqual({
      status: 0,
      out: "✓ baseline refreshed for E-IMPL-A (src/a.ts)\n",
    });
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "a.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    expect(specText()).toBe(before);
    expect(run(p, "check").status).toBe(0);
  });

  it("writes an address with a scheme as given, and resolves it against the spec's directory (CRIT-LINK-DIR-SCHEME)", () => {
    const link = run(src, "link", "file:src/a.ts", "REQ-A");
    expect(link.status).toBe(0);
    expect(link.out).toContain("baseline recorded");
    expect(specText()).toContain('from="file:src/a.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "a.ts")) });
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(join(src, "a.ts"), "E-IMPL-A");
  });

  it("still takes a bare name for an identifier, in any directory", () => {
    const before = specText();
    for (const cwd of [p, src]) {
      const link = run(cwd, "link", "a.ts", "REQ-A");
      expect(link.status).toBe(1);
      expect(link.out).toContain('"a.ts" is not a declared artifact id');
    }
    expect(specText()).toBe(before);
    expect(stores()).toEqual([]);
  });

  it("writes an absolute path as given", () => {
    const absolute = join(src, "a.ts");
    expect(run(src, "link", absolute, "REQ-A").status).toBe(0);
    expect(specText()).toContain(`from="${absolute}"`);
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    checkedAgainst(absolute, "E-IMPL-A");
  });

  it("takes two spellings of the spec's directory for one, where a symbolic link makes them", () => {
    symlinkSync(p, join(root, "alias"));
    const link = run(
      src,
      "link",
      "./a.ts",
      "REQ-A",
      "--spec",
      "../../alias/requirements.rqml",
    );
    expect(link.status).toBe(0);
    expect(specText()).toContain('from="src/a.ts"');
    expect(entries()).toEqual({ "E-IMPL-A": sha256(join(src, "a.ts")) });
    checkedAgainst(join(src, "a.ts"), "E-IMPL-A");
  });

  it("hashes the file that the address names, where the spec is named through a symbolic link and the file lies outside its directory", () => {
    // root/deep/p is the project, root/alias a symbolic link to it. "../" leads
    // to root/deep from the project and to root from the link, where another
    // file of the same name lies.
    const deep = join(root, "deep");
    mkdirSync(deep);
    cpSync(p, join(deep, "p"), { recursive: true });
    mkdirSync(join(deep, "shared"));
    writeFileSync(
      join(deep, "shared", "x.ts"),
      "export const x = 'beside the project';\n",
    );
    symlinkSync(join("deep", "p"), join(root, "alias"));
    const project = join(deep, "p");
    const storeOf = () =>
      JSON.parse(readFileSync(join(project, ".rqml", "baseline.json"), "utf8"));
    const meant = join(deep, "shared", "x.ts");

    const link = run(
      join(deep, "shared"),
      "link",
      "./x.ts",
      "REQ-A",
      "--spec",
      "../../alias/requirements.rqml",
    );
    expect(link.out).toBe(
      "✓ ../shared/x.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    );
    expect(storeOf()).toEqual({ "E-IMPL-A": sha256(meant) });
    expect(run(project, "check").status).toBe(0);

    // A repoint and a refresh through the link keep to the same directory.
    writeFileSync(meant, "export const x = 'changed';\n");
    expect(run(project, "check").status).toBe(2);
    expect(
      run(root, "link", "--refresh", "E-IMPL-A", "--spec", "alias/requirements.rqml")
        .status,
    ).toBe(0);
    expect(storeOf()).toEqual({ "E-IMPL-A": sha256(meant) });
    const repoint = run(
      root,
      "link",
      "REQ-A",
      "../../shared/x.ts",
      "--update",
      "--base-dir",
      "alias/src",
      "--json",
    );
    expect(JSON.parse(repoint.out)).toMatchObject({
      uri: "../shared/x.ts",
      baselineRecorded: true,
    });
    expect(storeOf()).toEqual({ "E-IMPL-A": sha256(meant) });
    expect(run(project, "check").status).toBe(0);
    expect(existsSync(join(root, ".rqml"))).toBe(false);
    expect(existsSync(join(deep, ".rqml"))).toBe(false);
  });

  it("takes a directory by the name it has on disk, where the file system does not tell upper and lower case apart", (context) => {
    // On such a machine a directory can be typed in other letters than it has.
    // An address worked out from the letters as typed names the file here and
    // on no machine that tells them apart, such as the one that runs the build.
    if (!existsSync(join(root, "P", "SRC", "a.ts"))) context.skip();
    const typedBase = run(root, "link", "./a.ts", "REQ-A", "--base-dir", "P/SRC");
    expect(typedBase.out).toBe(
      "✓ src/a.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    );
    const typedSpec = run(
      src,
      "link",
      "./b.ts",
      "REQ-B",
      "--spec",
      join(root, "P", "requirements.rqml"),
    );
    expect(typedSpec.out).toBe(
      "✓ src/b.ts —implements→ REQ-B (E-IMPL-B, draft, baseline recorded)\n",
    );
    expect(specText()).toContain('from="src/a.ts"');
    expect(specText()).toContain('from="src/b.ts"');
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
    expect(run(p, "check").status).toBe(0);
  });

  it("writes what the library writes for the same texts, where it is run in the spec's directory (CRIT-LINK-DIR-SAME)", () => {
    // A second copy of the project, linked by the library with no directory
    // named: the command in the spec's directory passes on what was typed.
    const twin = join(root, "twin");
    cpSync(p, twin, { recursive: true });
    const typed: [string, string, string][] = [
      ["./src/a.ts", "REQ-A", "implements"],
      ["src/b.ts#b", "REQ-B", "implements"],
      ["REQ-A", "src/../test/a.test.ts", "verifiedBy"],
      ["./top.ts", "REQ-B", "implements"],
      ["../shared/x.ts", "REQ-A", "implements"],
    ];
    typed.forEach(([from, to, type], i) => {
      const edgeId = `E-${i}`;
      expect(run(p, "link", from, to, "--type", type, "--id", edgeId).status).toBe(0);
      const viaLibrary = recordLink(
        { specPath: join(twin, "requirements.rqml") },
        { from, to, type: type as "implements", edgeId },
      );
      expect(viaLibrary.ok).toBe(true);
    });
    expect(specText()).toBe(readFileSync(join(twin, "requirements.rqml"), "utf8"));
    expect(readFileSync(store, "utf8")).toBe(
      readFileSync(join(twin, ".rqml", "baseline.json"), "utf8"),
    );
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);

    // And the same from elsewhere, with --base-dir naming the spec's directory.
    const third = join(root, "third");
    cpSync(twin, third, { recursive: true });
    rmSync(join(third, ".rqml"), { recursive: true });
    writeFileSync(join(third, "requirements.rqml"), SPEC);
    typed.forEach(([from, to, type], i) => {
      const link = run(
        root,
        "link",
        from,
        to,
        "--type",
        type,
        "--id",
        `E-${i}`,
        "--base-dir",
        third,
      );
      expect(link.status).toBe(0);
    });
    expect(readFileSync(join(third, "requirements.rqml"), "utf8")).toBe(specText());
    expect(readFileSync(join(third, ".rqml", "baseline.json"), "utf8")).toBe(
      readFileSync(store, "utf8"),
    );

    // A repoint and a refresh as well, with a bare file name among the texts.
    const twinTarget = { specPath: join(twin, "requirements.rqml") };
    for (const uri of ["top.ts", "./src/deep/d.ts", "src/b.ts#b"]) {
      const repoint = run(p, "link", "REQ-A", uri, "--update", "--id", "E-0");
      expect(repoint.out).toBe(
        `✓ REQ-A ← ${uri} (E-0, implements, updated, baseline recorded)\n`,
      );
      const viaLibrary = repointLink(twinTarget, {
        artifactId: "REQ-A",
        uri,
        type: "implements",
        edgeId: "E-0",
      });
      expect(viaLibrary.ok).toBe(true);
    }
    for (const dir of [p, twin]) {
      writeFileSync(join(dir, "src", "b.ts"), "export const b = 2;\n");
    }
    expect(run(p, "link", "--refresh", "E-0").status).toBe(0);
    expect(refreshBaselines(twinTarget, ["E-0"]).ok).toBe(true);

    expect(specText()).toBe(readFileSync(join(twin, "requirements.rqml"), "utf8"));
    expect(readFileSync(store, "utf8")).toBe(
      readFileSync(join(twin, ".rqml", "baseline.json"), "utf8"),
    );
    expect(specText()).toContain('from="src/b.ts#b"');
    expect(stores()).toEqual(["p/.rqml/baseline.json"]);
  });
});

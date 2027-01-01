import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { runLink } from "../src/commands/link.js";
import { EXIT, UsageError } from "../src/runtime.js";

/**
 * `rqml link` where it records no baseline (REQ-LOOP-LINK-UNRECORDED), and
 * `rqml link --refresh` with several edges (REQ-CLI-REFRESH-SEVERAL). The
 * reasons and the judgement of the check are the library's; what is held here
 * is what the command prints, its exit code, and that it passes no argument
 * over.
 */

const SPEC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="UNRECORDED-1" status="draft">
  <meta><title>t</title><system>s</system></meta>
  <requirements>
    <req id="REQ-A" type="FR" title="a" status="approved"><statement>s</statement></req>
    <req id="REQ-B" type="FR" title="b" status="approved"><statement>s</statement></req>
    <req id="REQ-C" type="FR" title="c" status="approved"><statement>s</statement></req>
  </requirements>
</rqml>
`;

let dir: string;
let spec: string;
let store: string;
let out: string[];
let err: string[];
let restore: () => void;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-cli-unrecorded-"));
  mkdirSync(join(dir, ".git"));
  spec = join(dir, "requirements.rqml");
  store = join(dir, ".rqml", "baseline.json");
  writeFileSync(spec, SPEC);
  mkdirSync(join(dir, "src", "lib"), { recursive: true });
  mkdirSync(join(dir, "test"));
  for (const name of ["a", "b", "c"]) {
    writeFileSync(join(dir, "src", `${name}.ts`), `export const ${name} = 1;\n`);
  }
  writeFileSync(join(dir, "test", "a.test.ts"), "// a test\n");

  out = [];
  err = [];
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  restore = () => {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  };
});
afterEach(() => {
  restore();
  rmSync(dir, { recursive: true, force: true });
});

/** Runs the command, and gives its exit code with what it printed in this run. */
async function link(...args: string[]): Promise<{ code: number; out: string }> {
  out.length = 0;
  const code = await runLink([...args, "--base-dir", dir]);
  return { code, out: out.join("") };
}
const json = async (...args: string[]) => {
  const run = await link(...args, "--json");
  return { code: run.code, report: JSON.parse(run.out) as Record<string, unknown> };
};
async function check(): Promise<{ code: number; out: string; drift: string[] }> {
  out.length = 0;
  const code = await runCheck(["--base-dir", dir]);
  const human = out.join("");
  out.length = 0;
  await runCheck(["--base-dir", dir, "--json"]);
  const report = JSON.parse(out.join("")) as {
    drift: { edgeId: string; status: string }[];
  };
  return { code, out: human, drift: report.drift.map((d) => `${d.edgeId}: ${d.status}`) };
}
const specText = () => readFileSync(spec, "utf8");
const storeText = () => readFileSync(store, "utf8");
const FAILS = "rqml check fails on this link as it stands.";
const PASSES = "rqml check passes this link without comparing it.";

describe("rqml link says when it records no baseline (REQ-LOOP-LINK-UNRECORDED)", () => {
  it("for a file that is not there (CRIT-LINK-UNRECORDED-FILE)", async () => {
    const run = await link("src/later.ts", "REQ-A");
    expect(run).toEqual({
      code: EXIT.OK,
      out: `✓ src/later.ts —implements→ REQ-A (E-IMPL-A, draft)\n! no baseline recorded for E-IMPL-A: "src/later.ts" names a file that is not there. ${FAILS}\n`,
    });
    expect(err.join("")).toBe("");
    expect(specText()).toContain('id="E-IMPL-A"');
    expect(existsSync(store)).toBe(false);
    expect((await check()).drift).toEqual(["E-IMPL-A: missing"]);

    const again = await json("src/later.ts", "REQ-B");
    expect(again.code).toBe(EXIT.OK);
    expect(again.report).toEqual({
      spec,
      mode: "append",
      edgeId: "E-IMPL-B",
      type: "implements",
      from: "src/later.ts",
      to: "REQ-B",
      status: "draft",
      createdBy: "rqml",
      baselineRecorded: false,
      baselineReason: '"src/later.ts" names a file that is not there',
      checkFails: true,
    });
  });

  it("for a directory (CRIT-LINK-UNRECORDED-DIRECTORY)", async () => {
    const reason =
      '"src/lib" names a directory, and a directory has no content to record; the link has to name a file';
    const run = await link("src/lib", "REQ-A");
    expect(run).toEqual({
      code: EXIT.OK,
      out: `✓ src/lib —implements→ REQ-A (E-IMPL-A, draft)\n! no baseline recorded for E-IMPL-A: ${reason}. ${FAILS}\n`,
    });
    expect(specText()).toContain('id="E-IMPL-A"');
    expect(existsSync(store)).toBe(false);
    const checked = await check();
    expect(checked.code).toBe(EXIT.CHECK);
    expect(checked.drift).toEqual(["E-IMPL-A: unrecorded"]);

    const again = await json("src/lib", "REQ-B");
    expect(again.report).toMatchObject({
      edgeId: "E-IMPL-B",
      baselineRecorded: false,
      baselineReason: reason,
      checkFails: true,
    });
  });

  it("for an address that names no file on the machine (CRIT-LINK-UNRECORDED-ADDRESS)", async () => {
    const reason = '"https://example.com/a.ts" names no file on this machine';
    const run = await link("https://example.com/a.ts", "REQ-A");
    expect(run).toEqual({
      code: EXIT.OK,
      out: `✓ https://example.com/a.ts —implements→ REQ-A (E-IMPL-A, draft)\n! no baseline recorded for E-IMPL-A: ${reason}. ${PASSES}\n`,
    });
    expect(specText()).toContain('id="E-IMPL-A"');
    // The check does pass it, as the line says.
    const checked = await check();
    expect(checked.code).toBe(EXIT.OK);
    expect(checked.drift).toEqual([]);

    const again = await json("https://example.com/b.ts", "REQ-B");
    expect(again.report).toMatchObject({
      edgeId: "E-IMPL-B",
      baselineRecorded: false,
      baselineReason: '"https://example.com/b.ts" names no file on this machine',
      checkFails: false,
    });
  });

  it("for the new address of a repoint (CRIT-LINK-UNRECORDED-REPOINT)", async () => {
    expect((await link("src/a.ts", "REQ-A")).code).toBe(EXIT.OK);
    expect((await link("src/b.ts", "REQ-B")).code).toBe(EXIT.OK);
    const before = storeText();
    const reason =
      '"src/later.ts" names a file that is not there; the baseline recorded for this edge before stays';
    const run = await link("REQ-A", "src/later.ts", "--update");
    expect(run).toEqual({
      code: EXIT.OK,
      out: `✓ REQ-A ← src/later.ts (E-IMPL-A, implements, updated)\n! no baseline recorded for E-IMPL-A: ${reason}. ${FAILS}\n`,
    });
    expect(specText()).toContain('from="src/later.ts"');
    expect(storeText()).toBe(before);

    const again = await json("REQ-B", "src/lib", "--update");
    expect(again.code).toBe(EXIT.OK);
    expect(again.report).toEqual({
      spec,
      mode: "update",
      edgeId: "E-IMPL-B",
      type: "implements",
      artifactId: "REQ-B",
      uri: "src/lib",
      previousUri: "src/b.ts",
      baselineRecorded: false,
      baselineReason:
        '"src/lib" names a directory, and a directory has no content to record; the link has to name a file; the baseline recorded for this edge before stays',
      checkFails: true,
    });
    // The entry that stays is no record of the directory, so the check reports
    // a link to a directory, and not a changed file (ADR-0032).
    const checked = await check();
    expect(checked.drift).toEqual(["E-IMPL-A: missing", "E-IMPL-B: unrecorded"]);
    expect(checked.out).toContain(
      'implements edge "E-IMPL-B" points at "src/lib", which is a directory.',
    );
  });

  it("and answers a recorded link, and one that carries no baseline, as before (CRIT-LINK-RECORDED-AS-BEFORE)", async () => {
    expect(await link("src/a.ts", "REQ-A")).toEqual({
      code: EXIT.OK,
      out: "✓ src/a.ts —implements→ REQ-A (E-IMPL-A, draft, baseline recorded)\n",
    });
    // A verifiedBy link carries no baseline: no second line, also where its
    // file is not there.
    expect(await link("REQ-A", "test/a.test.ts", "--type", "verifiedBy")).toEqual({
      code: EXIT.OK,
      out: "✓ REQ-A —verifiedBy→ test/a.test.ts (E-VER-A, draft)\n",
    });
    expect(await link("REQ-B", "test/none.test.ts", "--type", "verifiedBy")).toEqual({
      code: EXIT.OK,
      out: "✓ REQ-B —verifiedBy→ test/none.test.ts (E-VER-B, draft)\n",
    });
    expect(await link("src/b.ts", "REQ-A", "--update")).toEqual({
      code: EXIT.OK,
      out: "✓ REQ-A ← src/b.ts (E-IMPL-A, implements, updated, baseline recorded)\n",
    });

    const recorded = await json("src/c.ts", "REQ-C");
    expect(Object.keys(recorded.report)).toEqual([
      "spec",
      "mode",
      "edgeId",
      "type",
      "from",
      "to",
      "status",
      "createdBy",
      "baselineRecorded",
    ]);
    expect(recorded.report.baselineRecorded).toBe(true);
    const verified = await json("REQ-C", "test/a.test.ts", "--type", "verifiedBy");
    expect(Object.keys(verified.report)).toEqual(Object.keys(recorded.report));
    expect(verified.report.baselineRecorded).toBe(false);
    const repointed = await json("REQ-C", "src/a.ts", "--update");
    expect(Object.keys(repointed.report)).toEqual([
      "spec",
      "mode",
      "edgeId",
      "type",
      "artifactId",
      "uri",
      "previousUri",
      "baselineRecorded",
    ]);
    expect(err.join("")).toBe("");
  });

  it("a link written before its file fails the check once the file is there, until its baseline is recorded (CRIT-UNRECORDED-NEVER)", async () => {
    expect((await link("src/later.ts", "REQ-A")).out).toContain(FAILS);
    writeFileSync(join(dir, "src", "later.ts"), "export const later = 1;\n");
    const failing = await check();
    expect(failing.code).toBe(EXIT.CHECK);
    expect(failing.drift).toEqual(["E-IMPL-A: unrecorded"]);
    expect(failing.out).toContain(
      '  error (drift) [unrecorded-implementation]: implements edge "E-IMPL-A" points at "src/later.ts", for which no baseline is recorded, so a change to it cannot be seen. Run `rqml link --refresh E-IMPL-A` to record the baseline.\n',
    );
    // The command the finding names settles it.
    expect(await link("--refresh", "E-IMPL-A")).toEqual({
      code: EXIT.OK,
      out: "✓ baseline refreshed for E-IMPL-A (src/later.ts)\n",
    });
    expect(await check()).toMatchObject({ code: EXIT.OK, drift: [] });
  });
});

describe("rqml link --refresh takes several edges (REQ-CLI-REFRESH-SEVERAL)", () => {
  /**
   * Three implements links. The first two have no entry in the baseline
   * store, and the file of the third was changed after its baseline was
   * recorded.
   */
  beforeEach(async () => {
    for (const [file, req] of [
      ["a", "REQ-A"],
      ["b", "REQ-B"],
      ["c", "REQ-C"],
    ] as const) {
      expect((await link(`src/${file}.ts`, req)).code).toBe(EXIT.OK);
    }
    const entries = JSON.parse(storeText()) as Record<string, string>;
    writeFileSync(
      store,
      `${JSON.stringify({ "E-IMPL-C": entries["E-IMPL-C"] }, null, 2)}\n`,
    );
    writeFileSync(join(dir, "src", "c.ts"), "export const c = 2;\n");
    expect((await check()).drift).toEqual([
      "E-IMPL-A: unrecorded",
      "E-IMPL-B: unrecorded",
      "E-IMPL-C: changed",
    ]);
  });
  const entryOfThird = () => storeText().match(/^ {2}"E-IMPL-C": "[0-9a-f]{64}"/m)?.[0];

  it("records the baselines of all the edges named in one run (CRIT-CLI-REFRESH-SEVERAL)", async () => {
    const before = specText();
    const third = entryOfThird();
    expect(third).toBeDefined();
    expect(await link("--refresh", "E-IMPL-A", "E-IMPL-B")).toEqual({
      code: EXIT.OK,
      out: "✓ baseline refreshed for E-IMPL-A (src/a.ts)\n✓ baseline refreshed for E-IMPL-B (src/b.ts)\n",
    });
    expect(err.join("")).toBe("");
    expect(Object.keys(JSON.parse(storeText()))).toEqual([
      "E-IMPL-A",
      "E-IMPL-B",
      "E-IMPL-C",
    ]);
    expect(entryOfThird()).toBe(third);
    expect(specText()).toBe(before);
    // The third link is reported as changed, and nothing else is reported.
    const checked = await check();
    expect(checked.code).toBe(EXIT.CHECK);
    expect(checked.drift).toEqual(["E-IMPL-C: changed"]);
    expect(checked.out.split("\n").filter((line) => line.includes("(drift)"))).toEqual([
      '  error (drift) [changed-implementation]: implements edge "E-IMPL-C" points at "src/c.ts", which has changed since approval.',
    ]);
  });

  it("records none where one of them cannot be refreshed, and names that edge with its reason (CRIT-CLI-REFRESH-NONE)", async () => {
    expect((await link("src/gone.ts", "REQ-A", "--id", "E-IMPL-GONE")).code).toBe(
      EXIT.OK,
    );
    const before = storeText();
    const text = specText();
    const refused: [string[], string][] = [
      [
        ["E-IMPL-A", "E-IMPL-GONE"],
        '✗ refresh failed: 1 of the 2 edges cannot be refreshed, so none is: E-IMPL-GONE ("src/gone.ts" names a file that is not there)\n',
      ],
      [
        ["E-IMPL-A", "E-NOPE"],
        "✗ refresh failed: 1 of the 2 edges cannot be refreshed, so none is: E-NOPE (no trace edge with this id exists)\n",
      ],
      // The edge that cannot be refreshed may come first, or between others.
      [
        ["E-NOPE", "E-IMPL-A", "E-IMPL-GONE", "E-IMPL-B"],
        '✗ refresh failed: 2 of the 4 edges cannot be refreshed, so none is: E-NOPE (no trace edge with this id exists); E-IMPL-GONE ("src/gone.ts" names a file that is not there)\n',
      ],
    ];
    for (const [edges, message] of refused) {
      err.length = 0;
      const run = await link("--refresh", ...edges);
      expect(run.code, edges.join(" ")).toBe(EXIT.VALIDATION);
      expect(run.out).toBe("");
      expect(err.join("")).toBe(message);
      expect(storeText()).toBe(before);
      expect(specText()).toBe(text);
    }
  });

  it("answers one edge as it always did", async () => {
    expect(await link("--refresh", "E-IMPL-A")).toEqual({
      code: EXIT.OK,
      out: "✓ baseline refreshed for E-IMPL-A (src/a.ts)\n",
    });
    const one = await json("--refresh", "E-IMPL-B");
    expect(one.code).toBe(EXIT.OK);
    expect(one.report).toEqual({
      spec,
      mode: "refresh",
      edgeId: "E-IMPL-B",
      uri: "src/b.ts",
      hash: (JSON.parse(storeText()) as Record<string, string>)["E-IMPL-B"],
      scope: "file",
    });
    err.length = 0;
    expect((await link("--refresh", "E-NOPE")).code).toBe(EXIT.VALIDATION);
    expect(err.join("")).toBe(
      '✗ refresh failed: no implements edge "E-NOPE" with an external locator exists (only implements edges carry baselines)\n',
    );
  });

  it("reports several edges as the list of what was recorded", async () => {
    const several = await json("--refresh", "E-IMPL-B", "E-IMPL-A");
    const entries = JSON.parse(storeText()) as Record<string, string>;
    expect(several.code).toBe(EXIT.OK);
    expect(several.report).toEqual({
      spec,
      mode: "refresh",
      baselines: [
        { edgeId: "E-IMPL-B", uri: "src/b.ts", hash: entries["E-IMPL-B"], scope: "file" },
        { edgeId: "E-IMPL-A", uri: "src/a.ts", hash: entries["E-IMPL-A"], scope: "file" },
      ],
    });
  });

  it("counts an edge that is named twice once", async () => {
    expect(await link("--refresh", "E-IMPL-A", "E-IMPL-A")).toEqual({
      code: EXIT.OK,
      out: "✓ baseline refreshed for E-IMPL-A (src/a.ts)\n",
    });
    const twice = await json("--refresh", "E-IMPL-B", "E-IMPL-B");
    expect(twice.report).toMatchObject({ mode: "refresh", edgeId: "E-IMPL-B" });
    expect(twice.report).not.toHaveProperty("baselines");
  });

  it("passes no argument over: an edge may stand before the option, after --json, after a second --refresh, or be written with =", async () => {
    const forms: string[][] = [
      ["E-IMPL-A", "E-IMPL-B", "--refresh"],
      ["E-IMPL-A", "--refresh", "E-IMPL-B"],
      ["--refresh=E-IMPL-A", "E-IMPL-B"],
      ["--refresh", "E-IMPL-A", "--spec", "requirements.rqml", "E-IMPL-B"],
      ["--refresh", "E-IMPL-A", "--spec=requirements.rqml", "E-IMPL-B"],
      // The option may stand more than once. The reader of arguments that the
      // commands share keeps one value of an option, so the first edge was
      // left as it was, with exit 0 (ADR-0032).
      ["--refresh", "E-IMPL-A", "--refresh", "E-IMPL-B"],
      ["--refresh=E-IMPL-A", "--refresh=E-IMPL-B"],
      ["--refresh", "--refresh", "E-IMPL-A", "E-IMPL-B"],
    ];
    const partial = storeText();
    for (const form of forms) {
      writeFileSync(store, partial);
      const run = await link(...form);
      expect(run.code, form.join(" ")).toBe(EXIT.OK);
      expect(Object.keys(JSON.parse(storeText())), form.join(" ")).toEqual([
        "E-IMPL-A",
        "E-IMPL-B",
        "E-IMPL-C",
      ]);
    }
    // A word after --json is an edge, and the report is still JSON.
    writeFileSync(store, partial);
    const run = await link("--refresh", "E-IMPL-A", "--json", "E-IMPL-B");
    expect(run.code).toBe(EXIT.OK);
    expect(
      (JSON.parse(run.out) as { baselines: { edgeId: string }[] }).baselines.map(
        (one) => one.edgeId,
      ),
    ).toEqual(["E-IMPL-A", "E-IMPL-B"]);
    writeFileSync(store, partial);
    const plain = await link("--refresh", "E-IMPL-A", "--json=false", "E-IMPL-B");
    expect(plain.out).toBe(
      "✓ baseline refreshed for E-IMPL-A (src/a.ts)\n✓ baseline refreshed for E-IMPL-B (src/b.ts)\n",
    );
    // --json before the edges, each word after it an edge.
    writeFileSync(store, partial);
    const first = await link("--refresh", "--json", "E-IMPL-A", "E-IMPL-B");
    expect(first.code).toBe(EXIT.OK);
    expect(
      (JSON.parse(first.out) as { baselines: { edgeId: string }[] }).baselines.map(
        (one) => one.edgeId,
      ),
    ).toEqual(["E-IMPL-A", "E-IMPL-B"]);
    expect(Object.keys(JSON.parse(storeText()))).toEqual([
      "E-IMPL-A",
      "E-IMPL-B",
      "E-IMPL-C",
    ]);
    // --json twice is refused, as an option given more than once is by every
    // command (REQ-CLI-ARGUMENTS-PLACED, ADR-0034): the last of the two won
    // without a word. Nothing is recorded.
    writeFileSync(store, partial);
    await expect(
      link("--refresh", "--json", "E-IMPL-A", "--json", "E-IMPL-B"),
    ).rejects.toThrow(/link is given --json more than once/);
    await expect(
      link("--refresh", "E-IMPL-A", "E-IMPL-B", "--json", "--json=false"),
    ).rejects.toThrow(UsageError);
    expect(storeText()).toBe(partial);
  });

  it("reads the edges in the order they were typed", async () => {
    const run = await link("E-IMPL-B", "--refresh", "E-IMPL-A");
    expect(run).toEqual({
      code: EXIT.OK,
      out: "✓ baseline refreshed for E-IMPL-B (src/b.ts)\n✓ baseline refreshed for E-IMPL-A (src/a.ts)\n",
    });
  });

  it("takes a word after --json for an edge also where it reads true or false", async () => {
    // `true` and `false` are identifiers an edge may have. Read as the value
    // of --json, the edge would be left as it is without a word.
    const before = storeText();
    for (const word of ["true", "false"]) {
      err.length = 0;
      const run = await link("--refresh", "E-IMPL-A", "--json", word);
      expect(run.code, word).toBe(EXIT.VALIDATION);
      expect(err.join(""), word).toBe(
        `✗ refresh failed: 1 of the 2 edges cannot be refreshed, so none is: ${word} (no trace edge with this id exists)\n`,
      );
      expect(storeText()).toBe(before);
    }
  });

  it("refuses an option it does not read, since the word after it would be taken for its value", async () => {
    const before = storeText();
    for (const form of [
      ["--refresh", "E-IMPL-A", "--force", "E-IMPL-B"],
      ["--refresh", "E-IMPL-A", "--update"],
      ["--refresh", "E-IMPL-A", "--type", "implements"],
      ["--refresh", "E-IMPL-A", "--id", "E-IMPL-B"],
    ]) {
      await expect(link(...form), form.join(" ")).rejects.toThrow(UsageError);
      await expect(link(...form)).rejects.toThrow(
        new RegExp(`--refresh does not take the option ${form[2]}`),
      );
      expect(storeText()).toBe(before);
    }
    // --strictness is read by the check and by no refresh.
    await expect(
      link("--refresh", "E-IMPL-A", "--strictness", "strict", "E-IMPL-B"),
    ).rejects.toThrow(/--refresh does not take the option --strictness/);
    // No edge named at all is a matter of usage as well.
    await expect(link("--refresh")).rejects.toThrow(UsageError);
    await expect(link("--refresh", "--json")).rejects.toThrow(UsageError);
    expect(storeText()).toBe(before);
  });

  it("refuses --spec or --base-dir given twice, and a value for --json that is neither true nor false", async () => {
    const before = storeText();
    const refused: [string[], RegExp][] = [
      [
        ["--refresh", "E-IMPL-A", "--spec", "requirements.rqml", "--spec", "other.rqml"],
        /link is given --spec more than once/,
      ],
      [
        ["--refresh", "E-IMPL-A", "--spec=a.rqml", "--spec=b.rqml"],
        /link is given --spec more than once/,
      ],
      // The helper of these tests gives --base-dir itself, so this is the second.
      [
        ["--refresh", "E-IMPL-A", "--base-dir", dir],
        /link is given --base-dir more than once/,
      ],
      [["--refresh", "E-IMPL-A", "--json=E-IMPL-B"], /--json takes no value/],
    ];
    for (const [form, message] of refused) {
      await expect(link(...form), form.join(" ")).rejects.toThrow(UsageError);
      await expect(link(...form), form.join(" ")).rejects.toThrow(message);
      expect(storeText()).toBe(before);
    }
  });
});

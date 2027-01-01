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
import {
  computeBaseline,
  detectDrift,
  loadBaseline,
  readBaselineStore,
} from "../src/check/drift.js";
import { type CheckVerdict, check } from "../src/check/verdict.js";
import { parse } from "../src/index.js";
import { recordLink } from "../src/link/index.js";
import {
  LEVELS,
  STORE_PROJECTS,
  STORE_RULE,
  type StoreProject,
  specText,
  storePath,
  storeProjects,
} from "./fixtures/check-projects.js";

/**
 * The check and the baseline store (REQ-CORE-CHECK-STORE-READ, ADR-0029). The
 * check read the store with a reader that took every store it could not read
 * for no store at all, so a store with merge conflict markers in it passed
 * every changed file.
 */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-check-store-"));
  mkdirSync(join(dir, ".git"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sample = (name: string): StoreProject => {
  const found = STORE_PROJECTS.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no store project "${name}"`);
  return found;
};
const at = (strictness: (typeof LEVELS)[number]): CheckVerdict =>
  check({ xml: specText(dir), baseDir: dir, strictness });
const storeFindings = (result: CheckVerdict) =>
  result.diagnostics.filter((d) => d.rule === STORE_RULE);
const drifted = (result: CheckVerdict) =>
  result.drift.map((d) => `${d.edgeId}: ${d.status}`);

describe("the check and the baseline store (REQ-CORE-CHECK-STORE-READ)", () => {
  for (const project of storeProjects()) {
    const levels = project.failsAt.length > 0 ? project.failsAt.join(", ") : "no level";
    it(`${project.name}: fails at ${levels}`, () => {
      project.write(dir);
      const results = LEVELS.map(at);
      expect(
        results.filter((r) => r.verdict === "fail").map((r) => r.strictness),
      ).toEqual(project.failsAt);
      for (const result of results) {
        expect(drifted(result)).toEqual(project.drift);
        expect(result.failed.validation).toBe(false);
        expect(result.failed.coverage).toBe(false);
        expect(result.failed.drift).toBe(result.verdict === "fail");
        expect(storeFindings(result)).toHaveLength(project.storeFinding ? 1 : 0);
      }
    });
  }

  it("has a sample project for a store that its owner may not read on this machine, or says why not", () => {
    const names = storeProjects().map((p) => p.name);
    const denied = "store that its owner may not read, a linked file changed";
    expect(names.includes(denied)).toBe(
      process.getuid?.() !== 0 && process.platform !== "win32",
    );
  });

  it("names the store file and the reason in one finding on drift (CRIT-CHECK-STORE-UNREADABLE)", () => {
    sample("store with merge conflict markers, a linked file changed").write(dir);
    const result = at("standard");
    const [finding, ...more] = storeFindings(result);
    expect(more).toEqual([]);
    expect(finding).toMatchObject({
      source: "drift",
      severity: "error",
      rule: STORE_RULE,
    });
    expect(finding?.message).toContain(storePath(dir));
    expect(finding?.message).toContain("cannot be read as JSON");
    // Nothing is said of a file that exists: what it was is not known.
    expect(result.drift).toEqual([]);
    expect(result.diagnostics.filter((d) => d.source === "drift")).toEqual([finding]);
  });

  it("gives the reason of each state", () => {
    const reasons: [string, RegExp][] = [
      ["store with merge conflict markers", /cannot be read as JSON/],
      ["empty store", /cannot be read as JSON/],
      ["store that holds a JSON list", /does not hold a JSON object/],
      ["store that holds null", /does not hold a JSON object/],
      ["store that holds a text", /does not hold a JSON object/],
      ["store with a byte order mark before the JSON", /cannot be read as JSON/],
      ["a directory in the place of the store", /cannot be read: /],
    ];
    for (const [name, reason] of reasons) {
      const here = mkdtempSync(join(tmpdir(), "rqml-check-store-reason-"));
      try {
        sample(`${name}, a linked file changed`).write(here);
        const result = check({
          xml: specText(here),
          baseDir: here,
          strictness: "relaxed",
        });
        expect(storeFindings(result)[0]?.message, name).toMatch(reason);
      } finally {
        rmSync(here, { recursive: true, force: true });
      }
    }
  });

  it("fails the same where no linked file changed (CRIT-CHECK-STORE-NO-CHANGE)", () => {
    sample("store with merge conflict markers, a linked file changed").write(dir);
    const changed = storeFindings(at("standard"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
    const unchanged = at("standard");
    expect(unchanged.verdict).toBe("fail");
    expect(storeFindings(unchanged)).toEqual(changed);
  });

  it("still reports a linked file that is missing, after the finding on the store (CRIT-CHECK-STORE-MISSING-FILE)", () => {
    sample("store with merge conflict markers, a linked file deleted").write(dir);
    const result = at("standard");
    expect(result.drift).toMatchObject([
      { edgeId: "E-IMPL-B", status: "missing", uri: "src/b.ts" },
    ]);
    expect(
      result.diagnostics.filter((d) => d.source === "drift").map((d) => d.rule),
    ).toEqual([STORE_RULE, "missing-implementation"]);
  });

  it("reads a store that is not there as a store without entries (CRIT-CHECK-STORE-ABSENT)", () => {
    sample("no store, a linked file deleted").write(dir);
    const result = at("standard");
    // The file that is gone is missing; the other has nothing recorded to be
    // compared with, which is what the check says of it.
    expect(drifted(result)).toEqual(["E-IMPL: unrecorded", "E-IMPL-B: missing"]);
    expect(result.diagnostics.some((d) => /baseline store/.test(d.message))).toBe(false);
    expect(storeFindings(result)).toEqual([]);
  });

  it("reports the link of an entry it cannot read as changed, and no other (CRIT-CHECK-STORE-ENTRY)", () => {
    const names = ["a number", "an object", "a list", "a truth value", "null"];
    const unknown = ["a text in no known form", "an empty text"];
    for (const name of [...names, ...unknown]) {
      const here = mkdtempSync(join(tmpdir(), "rqml-check-store-entry-"));
      try {
        sample(`entry that is ${name}, no file changed`).write(here);
        for (const strictness of LEVELS) {
          const result = check({ xml: specText(here), baseDir: here, strictness });
          expect(result.verdict, `${name} at ${strictness}`).toBe("fail");
          expect(result.drift, name).toMatchObject([
            { edgeId: "E-IMPL", status: "changed" },
          ]);
          expect(storeFindings(result), name).toEqual([]);
        }
      } finally {
        rmSync(here, { recursive: true, force: true });
      }
    }
  });

  it.each(["constructor", "toString", "hasOwnProperty", "valueOf", "isPrototypeOf"])(
    "gives an edge named %s an entry only under its own name (CRIT-CHECK-STORE-OWN-ID)",
    (edgeId) => {
      sample("edge named constructor, no entry for it").write(dir);
      const xml = specText(dir).replace('id="constructor"', `id="${edgeId}"`);
      writeFileSync(join(dir, "requirements.rqml"), xml);
      // The store holds the entry of the other edge, and none under this name:
      // the edge is a link without a recorded baseline like any other.
      const others = JSON.parse(readFileSync(storePath(dir), "utf8")) as Record<
        string,
        unknown
      >;
      expect(Object.keys(others)).toEqual(["E-IMPL-B"]);
      for (const strictness of LEVELS) {
        const result = at(strictness);
        expect(result.verdict).toBe("fail");
        expect(drifted(result)).toEqual([`${edgeId}: unrecorded`]);
        expect(
          result.diagnostics.filter((d) => d.source === "drift").map((d) => d.rule),
        ).toEqual(["unrecorded-implementation"]);
      }
      // With no store at all, both are.
      rmSync(storePath(dir));
      expect(drifted(at("certified")).sort()).toEqual(
        ["E-IMPL-B: unrecorded", `${edgeId}: unrecorded`].sort(),
      );
      // With an entry under its name the edge is compared like any other.
      writeFileSync(
        storePath(dir),
        `${JSON.stringify({ ...others, [edgeId]: "0".repeat(64) })}\n`,
      );
      expect(drifted(at("standard"))).toEqual([`${edgeId}: changed`]);
    },
  );

  it("has no store that the link operations refuse and the check passes (CRIT-CHECK-STORE-ONE-READING)", () => {
    for (const project of storeProjects().filter((p) => p.storeFinding)) {
      const here = mkdtempSync(join(tmpdir(), "rqml-check-store-one-"));
      try {
        project.write(here);
        writeFileSync(join(here, "src", "c.ts"), "export const c = 1;\n");
        const before = specText(here);
        const result = check({ xml: before, baseDir: here, strictness: "relaxed" });
        const link = recordLink(
          { specPath: join(here, "requirements.rqml") },
          { from: "src/c.ts", to: "REQ-A", type: "implements" },
        );
        expect(result.verdict, project.name).toBe("fail");
        expect(link, project.name).toMatchObject({ ok: false, cause: "store-not-read" });
        // One reader: the same words, and the same file named.
        const message = storeFindings(result)[0]?.message ?? "";
        expect(message, project.name).toBe(
          (readBaselineStore(here) as { error: string }).error,
        );
        expect(link.ok ? "" : link.error, project.name).toBe(
          `${message}; no link written`,
        );
        expect(specText(here), project.name).toBe(before);
      } finally {
        rmSync(here, { recursive: true, force: true });
      }
    }
  });

  it.runIf(process.platform !== "win32")(
    "takes a symbolic link that leads nowhere for a store that is not there, as the link operations do",
    () => {
      sample(
        "a symbolic link that leads nowhere in the place of the store, a linked file changed",
      ).write(dir);
      expect(readBaselineStore(dir)).toEqual({ ok: true, present: false, entries: {} });
      // No store is there, so neither link has an entry to be compared with.
      const none = at("certified");
      expect(none.verdict).toBe("fail");
      expect(drifted(none)).toEqual(["E-IMPL: unrecorded", "E-IMPL-B: unrecorded"]);
      expect(storeFindings(none)).toEqual([]);
      writeFileSync(join(dir, "src", "c.ts"), "export const c = 1;\n");
      const link = recordLink(
        { specPath: join(dir, "requirements.rqml") },
        { from: "src/c.ts", to: "REQ-A", type: "implements", edgeId: "E-C" },
      );
      // The store is made where the link leads, and the check reads it there.
      expect(link).toMatchObject({ ok: true, baseline: { recorded: true } });
      expect(Object.keys(JSON.parse(readFileSync(storePath(dir), "utf8")))).toEqual([
        "E-C",
      ]);
      expect(existsSync(join(dir, ".rqml", "kept-elsewhere.json"))).toBe(true);
      writeFileSync(join(dir, "src", "c.ts"), "export const c = 2;\n");
      expect(drifted(at("standard"))).toEqual([
        "E-C: changed",
        "E-IMPL: unrecorded",
        "E-IMPL-B: unrecorded",
      ]);
    },
  );

  it("names what is in the way where the store's directory is a file", () => {
    sample("a file in the place of the store's directory, a linked file changed").write(
      dir,
    );
    const [finding] = storeFindings(at("relaxed"));
    expect(finding?.message).toContain(storePath(dir));
    expect(finding?.message).toMatch(/cannot be read: .*ENOTDIR/);
  });

  it("and with a store that can be read the link is recorded and the check does not speak of the store", () => {
    sample("no store, a linked file changed").write(dir);
    writeFileSync(join(dir, "src", "c.ts"), "export const c = 1;\n");
    for (const store of [undefined, "{}\n"]) {
      if (store !== undefined) writeFileSync(storePath(dir), store);
      const edgeId = store === undefined ? "E-C1" : "E-C2";
      const link = recordLink(
        { specPath: join(dir, "requirements.rqml") },
        { from: "src/c.ts", to: "REQ-A", type: "implements", edgeId },
      );
      expect(link).toMatchObject({ ok: true, baseline: { recorded: true } });
      const result = at("standard");
      // The link just recorded is not among the findings. Those that were
      // there before have no entry, in a store that is new or was emptied.
      const found = drifted(result);
      expect(found).not.toContain(`${edgeId}: unrecorded`);
      expect(found).toEqual(
        expect.arrayContaining(["E-IMPL: unrecorded", "E-IMPL-B: unrecorded"]),
      );
      expect(found.every((one) => one.endsWith(": unrecorded"))).toBe(true);
      expect(storeFindings(result)).toEqual([]);
    }
  });
});

describe("where the store is read (ADR-0029, point 1)", () => {
  it("fails for a store that cannot be read also where the project has no implements link", () => {
    sample("store with merge conflict markers, no file changed").write(dir);
    const xml = specText(dir).replace(/\s*<edge id="E-IMPL[^>]*\/>/g, "");
    expect(xml).not.toContain("implements");
    const result = check({ xml, baseDir: dir, strictness: "relaxed" });
    expect(result).toMatchObject({ verdict: "fail", failed: { drift: true }, drift: [] });
    expect(storeFindings(result)).toHaveLength(1);
  });

  it("carries the finding also where the document does not parse", () => {
    sample("store with merge conflict markers, no file changed").write(dir);
    const xml = specText(dir).replace("</trace>", "");
    const result = check({ xml, baseDir: dir, strictness: "relaxed" });
    expect(result.failed).toMatchObject({ validation: true, drift: true });
    expect(storeFindings(result)).toHaveLength(1);
  });

  it("checks a document that names no directory against the working directory, as before", () => {
    sample("store with merge conflict markers, a linked file changed").write(dir);
    const xml = specText(dir);
    // Outside the declared types: the directory is required there.
    const untyped = check as unknown as (input: {
      xml: string;
      strictness: string;
    }) => CheckVerdict;
    expect(untyped({ xml, strictness: "standard" })).toEqual(
      check({ xml, baseDir: process.cwd(), strictness: "standard" }),
    );
  });

  it("gives the same for a directory as for the text of its spec (CRIT-CHECK-VERDICT-DIRECTORY)", () => {
    for (const project of storeProjects()) {
      const here = mkdtempSync(join(tmpdir(), "rqml-check-store-dir-"));
      try {
        mkdirSync(join(here, ".git"));
        project.write(here);
        const { specPath, ...byDirectory } = check({
          dir: here,
          strictness: "strict",
        }) as CheckVerdict & { specPath: string };
        expect(specPath, project.name).toBe(join(here, "requirements.rqml"));
        expect(byDirectory, project.name).toEqual(
          check({ xml: specText(here), baseDir: here, strictness: "strict" }),
        );
      } finally {
        rmSync(here, { recursive: true, force: true });
      }
    }
  });

  it("reads the store of the directory that the links resolve against, and no other", () => {
    sample("store with merge conflict markers, a linked file changed").write(dir);
    const elsewhere = mkdtempSync(join(tmpdir(), "rqml-check-store-else-"));
    try {
      const result = check({
        xml: specText(dir),
        baseDir: elsewhere,
        strictness: "relaxed",
      });
      expect(storeFindings(result)).toEqual([]);
      expect(drifted(result)).toEqual(["E-IMPL: missing", "E-IMPL-B: missing"]);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

describe("a baseline given to detectDrift (ADR-0029, points 5 and 6)", () => {
  /** Two linked files that exist, the first of them changed, and no store. */
  const parsedSpec = () => {
    const parsed = parse(specText(dir));
    if (!parsed.ok) throw new Error("the sample spec does not parse");
    return parsed.document;
  };
  const statuses = (baseline: Readonly<Record<string, unknown>> | undefined) => {
    const options =
      baseline === undefined ? { baseDir: dir } : { baseDir: dir, baseline };
    return detectDrift(parsedSpec(), options).drifted.map(
      (d) => `${d.edgeId}: ${d.status}`,
    );
  };
  beforeEach(() => sample("no store, a linked file changed").write(dir));

  it("takes an entry of any kind, and one that is no known text as a hash that does not match", () => {
    expect(statuses(undefined)).toEqual([]);
    for (const value of [1, 0, false, {}, [], null, "", "x", "f1:a:b"]) {
      expect(statuses({ "E-IMPL": value }), JSON.stringify(value)).toEqual([
        "E-IMPL: changed",
        "E-IMPL-B: unrecorded",
      ]);
    }
  });

  it("reports a link without an entry only where a baseline is given, also an empty one (ADR-0031, point 4)", () => {
    const both = ["E-IMPL: unrecorded", "E-IMPL-B: unrecorded"];
    // Without a baseline the caller asks whether the files exist, and they do.
    expect(statuses(undefined)).toEqual([]);
    expect(detectDrift(parsedSpec(), { baseDir: dir }).diagnostics).toEqual([]);
    // A baseline without entries is one: nothing is recorded for either link.
    expect(statuses({})).toEqual(both);
    expect(statuses(Object.create(null) as Record<string, unknown>)).toEqual(both);
    const right = computeBaseline(parsedSpec(), { baseDir: dir });
    expect(statuses({ "E-IMPL-B": right["E-IMPL-B"] })).toEqual(["E-IMPL: unrecorded"]);
    expect(statuses(right)).toEqual([]);
    // A file that is not there is missing, with a baseline or without one.
    rmSync(join(dir, "src", "b.ts"));
    expect(statuses({})).toEqual(["E-IMPL: unrecorded", "E-IMPL-B: missing"]);
    expect(statuses(undefined)).toEqual(["E-IMPL-B: missing"]);
  });

  it("reads no value as a text that is none: a list that holds the right hash is no entry in a known form", () => {
    const parsed = parse(specText(dir));
    if (!parsed.ok) throw new Error("the sample spec does not parse");
    const right = computeBaseline(parsed.document, { baseDir: dir });
    expect(statuses(right)).toEqual([]);
    expect(statuses({ ...right, "E-IMPL": [right["E-IMPL"]] })).toEqual([
      "E-IMPL: changed",
    ]);
    expect(statuses({ ...right, "E-IMPL-B": { toString: right["E-IMPL-B"] } })).toEqual([
      "E-IMPL-B: changed",
    ]);
  });

  it("takes null for no baseline, as it did", () => {
    // Outside the declared types: untyped callers have given null.
    const none = null as unknown as undefined;
    expect(detectDrift(parsedSpec(), { baseDir: dir, baseline: none }).drifted).toEqual(
      [],
    );
    rmSync(join(dir, "src", "b.ts"));
    expect(
      detectDrift(parsedSpec(), { baseDir: dir, baseline: none }).drifted.map(
        (d) => `${d.edgeId}: ${d.status}`,
      ),
    ).toEqual(["E-IMPL-B: missing"]);
  });

  it("takes no entry from what the baseline inherits, and none where the value is not set", () => {
    const inherited = Object.create({ "E-IMPL": 1, "E-IMPL-B": "x" }) as Record<
      string,
      unknown
    >;
    // Neither is an entry, so neither link is compared: both have none.
    const both = ["E-IMPL: unrecorded", "E-IMPL-B: unrecorded"];
    expect(statuses(inherited)).toEqual(both);
    expect(statuses({ "E-IMPL": undefined })).toEqual(both);
  });

  it("can be read with the store reader of the main entry, which tells a store that cannot be read from one that is not there", async () => {
    const main = await import("../src/index.js");
    expect(main.readBaselineStore).toBe(readBaselineStore);
    expect(main.readBaselineStore(dir)).toEqual({
      ok: true,
      present: false,
      entries: {},
    });
    mkdirSync(join(dir, ".rqml"), { recursive: true });
    writeFileSync(storePath(dir), '{"E-IMPL": 1}\n');
    const store = main.readBaselineStore(dir);
    expect(store).toEqual({ ok: true, present: true, entries: { "E-IMPL": 1 } });
    if (store.ok) {
      expect(statuses(store.entries)).toEqual([
        "E-IMPL: changed",
        "E-IMPL-B: unrecorded",
      ]);
    }
    writeFileSync(storePath(dir), "<<<<<<< ours\n{}\n");
    expect(main.readBaselineStore(dir)).toMatchObject({ ok: false });
  });

  it("leaves the lenient reader as it was, for callers that want the texts alone", () => {
    expect(loadBaseline(dir)).toBeUndefined();
    mkdirSync(join(dir, ".rqml"), { recursive: true });
    writeFileSync(storePath(dir), "<<<<<<< ours\n{}\n");
    expect(loadBaseline(dir)).toBeUndefined();
    writeFileSync(storePath(dir), `${JSON.stringify({ a: "x", b: 1, c: null })}\n`);
    expect(loadBaseline(dir)).toEqual({ a: "x" });
    rmSync(storePath(dir));
    expect(loadBaseline(dir)).toBeUndefined();
  });
});

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeBaseline } from "../src/check/drift.js";
import { check } from "../src/check/verdict.js";
import { appendTraceEdge } from "../src/edit/link.js";
import {
  type BaselineOutcome,
  recordLink,
  refreshBaselines,
  removeLink,
  repointLink,
} from "../src/link/index.js";
import { parse } from "../src/parse/parse.js";
import { validate } from "../src/validate/index.js";

/**
 * One library operation records a link together with its baseline
 * (REQ-CORE-LINK-BASELINE, ADR-0027): the spec file and the baseline store of a
 * project are changed by the same operation, in a fixed order, and the store
 * only in the entries of the edges that were named.
 */

const SPEC = `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/2.2.0" version="2.2.0" docId="D-1" status="draft">
  <meta>
    <title>T</title>
    <system>S</system>
  </meta>
  <requirements>
    <req id="REQ-1" type="FR" title="One" status="approved">
      <statement>The system SHALL one.</statement>
    </req>
    <req id="REQ-2" type="FR" title="Two" status="approved">
      <statement>The system SHALL two.</statement>
    </req>
    <req id="REQ-3" type="FR" title="Three" status="approved">
      <statement>The system SHALL three.</statement>
    </req>
  </requirements>
</rqml>
`;

let dir: string;
let specPath: string;
let storePath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rqml-link-"));
  specPath = join(dir, "requirements.rqml");
  storePath = join(dir, ".rqml", "baseline.json");
  writeFileSync(specPath, SPEC);
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "test"));
  for (const name of ["a", "b", "c", "d"]) {
    writeFileSync(join(dir, "src", `${name}.ts`), `export const ${name} = 1;\n`);
  }
  writeFileSync(join(dir, "test", "a.test.ts"), "// a test\n");
});

afterEach(() => {
  // A test may have taken the right to write away; give it back first.
  for (const path of [join(dir, ".rqml"), storePath, specPath]) {
    if (existsSync(path)) chmodSync(path, statSync(path).isDirectory() ? 0o755 : 0o644);
  }
  rmSync(dir, { recursive: true, force: true });
});

const target = () => ({ specPath });
const specText = () => readFileSync(specPath, "utf8");
const storeText = () => readFileSync(storePath, "utf8");
const store = (): Record<string, unknown> => JSON.parse(storeText());
const change = (name: string) =>
  writeFileSync(join(dir, "src", `${name}.ts`), `export const ${name} = 2;\n`);

function made<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error((result as unknown as { error: string }).error);
  return result as Extract<T, { ok: true }>;
}

function refused<T extends { ok: boolean }>(result: T): Extract<T, { ok: false }> {
  expect(result.ok).toBe(false);
  return result as Extract<T, { ok: false }>;
}

/** Records an implements link from a source file to a requirement. */
function link(name: string, requirement: string, edgeId: string): BaselineOutcome {
  return made(
    recordLink(target(), {
      from: `src/${name}.ts`,
      to: requirement,
      type: "implements",
      edgeId,
    }),
  ).baseline;
}

/** The ids of the edges that a check reports as drifted. */
function drifted(): string[] {
  const verdict = check({ xml: specText(), baseDir: dir, strictness: "standard" });
  return verdict.drift.map((finding) => finding.edgeId);
}

/** What a baseline of every link in the spec would be now, computed apart from the entry. */
function expected(edgeId: string): string | undefined {
  const parsed = parse(specText());
  if (!parsed.ok) throw new Error(parsed.error.message);
  return computeBaseline(parsed.document, { baseDir: dir })[edgeId];
}

describe("recording a link says whether a baseline was recorded (CRIT-LINK-BASELINE-REPORTED)", () => {
  it("for a file that exists, a file that does not, and a link that carries none", () => {
    const first = made(
      recordLink(target(), { from: "src/a.ts", to: "REQ-1", type: "implements" }),
    );
    const second = made(
      recordLink(target(), { from: "src/none.ts", to: "REQ-2", type: "implements" }),
    );
    const third = made(
      recordLink(target(), {
        from: "REQ-3",
        to: "test/a.test.ts",
        type: "verifiedBy",
      }),
    );

    // Each edge is written.
    const parsed = parse(specText());
    expect(parsed.ok && parsed.document.trace.map((edge) => edge.id)).toEqual([
      first.edgeId,
      second.edgeId,
      third.edgeId,
    ]);
    expect(validate(specText()).valid).toBe(true);

    expect(first.baseline).toEqual({
      edgeId: first.edgeId,
      recorded: true,
      uri: "src/a.ts",
      hash: expected(first.edgeId),
      scope: "file",
    });
    expect(second.baseline).toEqual({
      edgeId: second.edgeId,
      recorded: false,
      cause: "unhashable",
      reason: '"src/none.ts" names a file that is not there',
      artifact: "missing-file",
      checkFails: true,
    });
    expect(third.baseline).toMatchObject({
      edgeId: third.edgeId,
      recorded: false,
      cause: "no-baseline",
    });
    expect(third.baseline.recorded === false && third.baseline.reason).toMatch(
      /only an implements edge with an external locator carries a baseline/,
    );

    // The store holds the entry of the first alone.
    expect(store()).toEqual({ [first.edgeId]: expected(first.edgeId) });
  });

  it("writes no store for a link that carries no baseline", () => {
    made(recordLink(target(), { from: "REQ-1", to: "REQ-2", type: "dependsOn" }));
    made(
      recordLink(target(), { from: "REQ-3", to: "test/a.test.ts", type: "verifiedBy" }),
    );
    expect(existsSync(storePath)).toBe(false);
  });

  it("says that a baseline is scoped where the locator names a part of the file", () => {
    writeFileSync(join(dir, "package.json"), '{ "name": "p", "bin": { "p": "p.js" } }\n');
    const result = made(
      recordLink(target(), {
        from: "./package.json#bin",
        to: "REQ-1",
        type: "implements",
      }),
    );
    expect(result.baseline).toMatchObject({ recorded: true, scope: "fragment" });
    expect(store()[result.edgeId]).toBe(expected(result.edgeId));
  });

  it("resolves links against another directory where one is given, and keeps the store there", () => {
    const sub = join(dir, "spec");
    mkdirSync(sub);
    const moved = join(sub, "requirements.rqml");
    writeFileSync(moved, SPEC);
    const result = made(
      recordLink(
        { specPath: moved, baseDir: dir },
        { from: "src/a.ts", to: "REQ-1", type: "implements" },
      ),
    );
    expect(result.specPath).toBe(moved);
    expect(result.baseline.recorded).toBe(true);
    expect(Object.keys(store())).toEqual([result.edgeId]);
    expect(existsSync(join(sub, ".rqml"))).toBe(false);
    // Without it the same link resolves against the directory of the spec.
    const beside = made(
      recordLink(
        { specPath: moved },
        { from: "src/a.ts", to: "REQ-2", type: "implements" },
      ),
    );
    expect(beside.baseline.recorded).toBe(false);
  });
});

describe("an operation changes no entry but those of the edges it was given (CRIT-LINK-BASELINE-ONLY-NAMED)", () => {
  it("through a new link, a repoint and a refresh", () => {
    link("a", "REQ-1", "E-ONE");
    link("b", "REQ-2", "E-TWO");
    const first = store()["E-ONE"];
    change("a");
    expect(drifted()).toEqual(["E-ONE"]);

    link("c", "REQ-3", "E-THREE");
    expect(store()["E-ONE"]).toBe(first);
    expect(drifted()).toEqual(["E-ONE"]);

    const repoint = made(
      repointLink(target(), {
        artifactId: "REQ-2",
        edgeId: "E-TWO",
        uri: "src/d.ts",
        type: "implements",
      }),
    );
    expect(repoint).toMatchObject({ edgeId: "E-TWO", previousUri: "src/b.ts" });
    expect(repoint.baseline).toMatchObject({ recorded: true, uri: "src/d.ts" });
    expect(store()["E-TWO"]).toBe(expected("E-TWO"));
    expect(store()["E-ONE"]).toBe(first);
    expect(drifted()).toEqual(["E-ONE"]);

    writeFileSync(join(dir, "src", "d.ts"), "export const d = 3;\n");
    expect(drifted()).toEqual(["E-ONE", "E-TWO"]);
    const refresh = made(refreshBaselines(target(), "E-TWO"));
    expect(refresh.baselines).toEqual([
      {
        edgeId: "E-TWO",
        recorded: true,
        uri: "src/d.ts",
        hash: expected("E-TWO"),
        scope: "file",
      },
    ]);
    expect(store()["E-ONE"]).toBe(first);
    expect(drifted()).toEqual(["E-ONE"]);
    expect(Object.keys(store())).toEqual(["E-ONE", "E-THREE", "E-TWO"]);
  });

  it("keeps an entry in a form it does not know as it was read", () => {
    mkdirSync(join(dir, ".rqml"));
    writeFileSync(
      storePath,
      '{"Z-LATER": {"v": 2, "hash": "abc"}, "E-OTHER": "f9:later:form", "A-NUMBER": 7}',
    );
    link("a", "REQ-1", "E-ONE");
    expect(store()).toEqual({
      "A-NUMBER": 7,
      "E-ONE": expected("E-ONE"),
      "E-OTHER": "f9:later:form",
      "Z-LATER": { v: 2, hash: "abc" },
    });
    // Written with its keys in order.
    expect(Object.keys(store())).toEqual(["A-NUMBER", "E-ONE", "E-OTHER", "Z-LATER"]);
  });

  it("leaves the entry of a repointed edge where the new artifact cannot be hashed", () => {
    link("b", "REQ-2", "E-TWO");
    const before = storeText();
    const repoint = made(
      repointLink(target(), {
        artifactId: "REQ-2",
        edgeId: "E-TWO",
        uri: "src/later.ts",
        type: "implements",
      }),
    );
    expect(repoint.baseline).toMatchObject({ edgeId: "E-TWO", recorded: false });
    expect(specText()).toContain('from="src/later.ts"');
    expect(storeText()).toBe(before);
    // The file that comes later is compared with what was last accepted.
    writeFileSync(join(dir, "src", "later.ts"), "export const later = 1;\n");
    expect(drifted()).toEqual(["E-TWO"]);
  });
});

describe("the spec is written only where the result validates (CRIT-LINK-BASELINE-INVALID)", () => {
  // A requirement without the type that the schema asks for: the edits take
  // the document, and the validator does not.
  const INVALID = SPEC.replace('<req id="REQ-3" type="FR"', '<req id="REQ-3"');
  const STORE = '{ "E-OLD":"abc",\n\n  "E-OLDER": "def" }';

  beforeEach(() => {
    writeFileSync(specPath, INVALID);
    mkdirSync(join(dir, ".rqml"));
    writeFileSync(storePath, STORE);
  });

  it("holds the case: the edit itself accepts the request", () => {
    expect(validate(INVALID).valid).toBe(false);
    expect(
      appendTraceEdge(INVALID, { from: "src/a.ts", to: "REQ-1", type: "implements" }).ok,
    ).toBe(true);
  });

  it("a link is not recorded, and the findings are in the result", () => {
    const result = refused(
      recordLink(target(), { from: "src/a.ts", to: "REQ-1", type: "implements" }),
    );
    expect(result.error).toMatch(/would invalidate the document; nothing written/);
    expect(result.diagnostics?.length).toBeGreaterThan(0);
    expect(result.diagnostics).toEqual(
      validate(
        made(
          appendTraceEdge(INVALID, { from: "src/a.ts", to: "REQ-1", type: "implements" }),
        ).xml,
      ).diagnostics,
    );
    expect(specText()).toBe(INVALID);
    expect(storeText()).toBe(STORE);
  });

  it("nor a repoint or a removal", () => {
    const withEdge = INVALID.replace(
      "</rqml>",
      '  <trace>\n    <edge id="E-ONE" type="implements" from="src/a.ts" to="REQ-1"/>\n  </trace>\n</rqml>',
    );
    writeFileSync(specPath, withEdge);
    const repoint = refused(
      repointLink(target(), {
        artifactId: "REQ-1",
        edgeId: "E-ONE",
        uri: "src/b.ts",
        type: "implements",
      }),
    );
    expect(repoint.diagnostics?.length).toBeGreaterThan(0);
    const removal = refused(removeLink(target(), { edgeId: "E-ONE" }));
    expect(removal.error).toMatch(
      /the document does not validate with the link removed; nothing written/,
    );
    expect(removal.diagnostics?.length).toBeGreaterThan(0);
    expect(specText()).toBe(withEdge);
    expect(storeText()).toBe(STORE);
  });
});

describe("a refresh of several edges (CRIT-LINK-REFRESH-SEVERAL, CRIT-LINK-REFRESH-ALL-OR-NONE)", () => {
  let spec: string;
  let third: unknown;

  beforeEach(() => {
    link("a", "REQ-1", "E-ONE");
    link("b", "REQ-2", "E-TWO");
    link("c", "REQ-3", "E-THREE");
    change("a");
    change("b");
    spec = specText();
    third = store()["E-THREE"];
    expect(drifted()).toEqual(["E-ONE", "E-TWO"]);
  });

  it("records both in one call, and touches neither the spec nor the third entry", () => {
    const result = made(refreshBaselines(target(), ["E-ONE", "E-TWO"]));
    expect(result.baselines.map((one) => [one.edgeId, one.recorded])).toEqual([
      ["E-ONE", true],
      ["E-TWO", true],
    ]);
    expect(specText()).toBe(spec);
    expect(store()["E-THREE"]).toBe(third);
    expect(store()).toEqual({
      "E-ONE": expected("E-ONE"),
      "E-THREE": third,
      "E-TWO": expected("E-TWO"),
    });
    expect(drifted()).toEqual([]);
  });

  it("counts an edge that is named twice once", () => {
    const result = made(refreshBaselines(target(), ["E-TWO", "E-ONE", "E-TWO"]));
    expect(result.baselines.map((one) => one.edgeId)).toEqual(["E-TWO", "E-ONE"]);
    expect(drifted()).toEqual([]);
  });

  it("records nothing where the file of one edge is gone, and names that edge", () => {
    unlinkSync(join(dir, "src", "c.ts"));
    const before = storeText();
    const result = refused(refreshBaselines(target(), ["E-ONE", "E-THREE", "E-TWO"]));
    expect(result.edges).toEqual([
      {
        edgeId: "E-THREE",
        cause: "unhashable",
        reason: '"src/c.ts" names a file that is not there',
        artifact: "missing-file",
      },
    ]);
    expect(result.error).toMatch(/1 of the 3 edges cannot be refreshed, so none is/);
    // Named alone, the edge is refused with its reason and nothing around it.
    expect(refused(refreshBaselines(target(), "E-THREE")).error).toBe(
      '"src/c.ts" names a file that is not there',
    );
    expect(result.error).toContain("E-THREE");
    expect(storeText()).toBe(before);
    expect(specText()).toBe(spec);
    // A check lists its findings by edge id.
    expect(drifted()).toEqual(["E-ONE", "E-THREE", "E-TWO"]);
  });

  it("records nothing where one edge is a verifiedBy edge, and names that edge", () => {
    made(
      recordLink(target(), {
        from: "REQ-1",
        to: "test/a.test.ts",
        type: "verifiedBy",
        edgeId: "E-VER",
      }),
    );
    const before = storeText();
    const result = refused(refreshBaselines(target(), ["E-ONE", "E-TWO", "E-VER"]));
    expect(result.edges).toEqual([
      {
        edgeId: "E-VER",
        cause: "no-baseline",
        reason: "only an implements edge with an external locator carries a baseline",
      },
    ]);
    expect(storeText()).toBe(before);
    expect(drifted()).toEqual(["E-ONE", "E-TWO"]);
  });

  it("names every edge that cannot be refreshed, not the first alone", () => {
    unlinkSync(join(dir, "src", "c.ts"));
    const before = storeText();
    const result = refused(refreshBaselines(target(), ["E-NONE", "E-ONE", "E-THREE"]));
    expect(result.edges?.map((edge) => [edge.edgeId, edge.cause])).toEqual([
      ["E-NONE", "no-such-edge"],
      ["E-THREE", "unhashable"],
    ]);
    expect(result.error).toMatch(/2 of the 3 edges cannot be refreshed/);
    expect(storeText()).toBe(before);
  });

  it("refuses one edge that is not there, an empty list, and ids that are no texts", () => {
    const before = storeText();
    expect(refused(refreshBaselines(target(), "E-NONE")).error).toBe(
      'no implements edge "E-NONE" with an external locator exists (only implements edges carry baselines)',
    );
    expect(refused(refreshBaselines(target(), [])).error).toMatch(/no edge is named/);
    expect(refused(refreshBaselines(target(), [7] as unknown as string[])).error).toMatch(
      /named by their ids/,
    );
    expect(refused(refreshBaselines(target(), null as unknown as string)).error).toMatch(
      /named by their ids/,
    );
    expect(storeText()).toBe(before);
  });
});

describe("removing a link takes its entry out of the store (CRIT-LINK-REMOVE)", () => {
  it("and a link without an entry leaves the store as it is", () => {
    link("a", "REQ-1", "E-ONE");
    link("b", "REQ-2", "E-TWO");
    made(
      recordLink(target(), {
        from: "REQ-3",
        to: "test/a.test.ts",
        type: "verifiedBy",
        edgeId: "E-VER",
      }),
    );
    const second = store()["E-TWO"];

    const first = made(removeLink(target(), { edgeId: "E-ONE" }));
    expect(first).toMatchObject({ edgeId: "E-ONE", entry: "removed" });
    expect(first.edgeXml).toContain('id="E-ONE"');
    expect(specText()).not.toContain("E-ONE");
    expect(validate(specText()).valid).toBe(true);
    expect(store()).toEqual({ "E-TWO": second });

    // Written in another layout by hand: a store that is not written keeps it.
    const byHand = `{"E-TWO":   ${JSON.stringify(second)}}`;
    writeFileSync(storePath, byHand);
    const last = made(removeLink(target(), { edgeId: "E-VER" }));
    expect(last).toMatchObject({ edgeId: "E-VER", entry: "none" });
    expect(specText()).not.toContain("E-VER");
    expect(validate(specText()).valid).toBe(true);
    expect(storeText()).toBe(byHand);
    expect(drifted()).toEqual([]);
  });

  it("refuses an id that names something other than a trace edge, and writes nothing", () => {
    link("a", "REQ-1", "E-ONE");
    const spec = specText();
    const before = storeText();
    expect(refused(removeLink(target(), { edgeId: "REQ-1" })).error).toMatch(
      /no trace edge with id "REQ-1"/,
    );
    expect(specText()).toBe(spec);
    expect(storeText()).toBe(before);
  });

  it("an edge written later under the same id is not compared with the old entry", () => {
    link("a", "REQ-1", "E-ONE");
    made(removeLink(target(), { edgeId: "E-ONE" }));
    expect(existsSync(storePath) && store()).toEqual({});
    // Written by hand, as an edit of the spec outside the library would.
    const edit = made(
      appendTraceEdge(specText(), {
        from: "src/b.ts",
        to: "REQ-1",
        type: "implements",
        edgeId: "E-ONE",
      }),
    );
    writeFileSync(specPath, edit.xml);
    // It has no entry, and the check says so: it is not held against the old
    // one, and it is not passed unseen either (REQ-CORE-CHECK-UNRECORDED).
    const verdict = check({ xml: specText(), baseDir: dir, strictness: "standard" });
    expect(verdict.drift).toEqual([
      { edgeId: "E-ONE", requirementId: "REQ-1", uri: "src/b.ts", status: "unrecorded" },
    ]);
  });
});

describe("an edge id is an entry of the store and nothing else", () => {
  // Names that every object answers to. An edge may be called so.
  it.each(["constructor", "toString", "valueOf"])("an edge called %s", (edgeId) => {
    const edge = `<edge id="${edgeId}" type="implements" from="src/a.ts" fromKind="code" to="REQ-1"/>`;
    writeFileSync(
      specPath,
      SPEC.replace("</rqml>", `  <trace>\n    ${edge}\n  </trace>\n</rqml>`),
    );
    expect(validate(specText()).valid).toBe(true);
    link("b", "REQ-2", "E-TWO");
    const before = storeText();

    const refresh = made(refreshBaselines(target(), edgeId));
    expect(refresh.baselines[0]).toMatchObject({ edgeId, recorded: true });
    expect(Object.keys(store()).sort()).toEqual([edgeId, "E-TWO"].sort());
    expect(store()[edgeId]).toBe(
      refresh.baselines[0]?.recorded && refresh.baselines[0].hash,
    );

    expect(made(removeLink(target(), { edgeId })).entry).toBe("removed");
    expect(storeText()).toBe(before);
  });

  it("a removal finds no entry where the store has none under such a name", () => {
    const edge =
      '<edge id="constructor" type="implements" from="src/none.ts" fromKind="code" to="REQ-1"/>';
    writeFileSync(
      specPath,
      SPEC.replace("</rqml>", `  <trace>\n    ${edge}\n  </trace>\n</rqml>`),
    );
    mkdirSync(join(dir, ".rqml"));
    writeFileSync(storePath, '{"E-OTHER":   "abc"}');
    expect(made(removeLink(target(), { edgeId: "constructor" })).entry).toBe("none");
    expect(storeText()).toBe('{"E-OTHER":   "abc"}');
  });
});

describe("the baseline store is read strictly (ADR-0027, point 10)", () => {
  const UNREADABLE = [
    [
      "text that is no JSON",
      '<<<<<<< ours\n{ "E-A": "abc" }\n=======\n{ "E-A": "def" }\n>>>>>>> theirs\n',
    ],
    ["a JSON list", '["abc"]'],
    ["a JSON null", "null"],
    ["a JSON text", '"abc"'],
    ["nothing", ""],
  ] as const;

  it.each(UNREADABLE)(
    "refuses every operation where the store holds %s",
    (_name, text) => {
      link("a", "REQ-1", "E-ONE");
      change("a");
      writeFileSync(storePath, text);
      const spec = specText();

      const results = [
        recordLink(target(), { from: "src/b.ts", to: "REQ-2", type: "implements" }),
        // Also a link to a file that is not there: the edge carries a
        // baseline, and the store is read before the file is hashed.
        recordLink(target(), { from: "src/none.ts", to: "REQ-2", type: "implements" }),
        repointLink(target(), {
          artifactId: "REQ-1",
          edgeId: "E-ONE",
          uri: "src/b.ts",
          type: "implements",
        }),
        refreshBaselines(target(), "E-ONE"),
        removeLink(target(), { edgeId: "E-ONE" }),
      ];
      for (const result of results) {
        const refusal = refused(result);
        expect(refusal.error).toMatch(
          /the baseline store .* (cannot be read|does not hold)/,
        );
        expect(refusal.cause).toBe("store-not-read");
      }
      expect(specText()).toBe(spec);
      expect(storeText()).toBe(text);
    },
  );

  // An edge that carries no baseline has nothing in the store, so the state
  // of the store does not stop it (ADR-0028). The first build refused these,
  // where the build before it had written them.
  it.each(UNREADABLE)(
    "writes and removes a link that carries no baseline where the store holds %s, and leaves the store",
    (_name, text) => {
      mkdirSync(join(dir, ".rqml"));
      writeFileSync(storePath, text);

      const depends = made(
        recordLink(target(), { from: "REQ-1", to: "REQ-2", type: "dependsOn" }),
      );
      expect(depends.baseline).toMatchObject({ recorded: false, cause: "no-baseline" });
      const verified = made(
        recordLink(target(), { from: "REQ-3", to: "test/a.test.ts", type: "verifiedBy" }),
      );
      expect(verified.baseline).toMatchObject({ recorded: false, cause: "no-baseline" });
      const repointed = made(
        repointLink(target(), {
          artifactId: "REQ-3",
          uri: "test/b.test.ts",
          type: "verifiedBy",
        }),
      );
      expect(repointed.baseline).toMatchObject({ recorded: false, cause: "no-baseline" });
      expect(specText()).toContain('id="E-DEP-1-2"');
      expect(specText()).toContain('to="test/b.test.ts"');

      const removed = made(removeLink(target(), { edgeId: depends.edgeId }));
      expect(removed.entry).toBe("none");
      expect(specText()).not.toContain('id="E-DEP-1-2"');
      expect(validate(specText()).valid).toBe(true);
      expect(storeText()).toBe(text);
    },
  );

  it("refuses where the store is there and cannot be opened as a file", () => {
    link("a", "REQ-1", "E-ONE");
    const spec = specText();
    // A directory in the place of the file: it is there, and it is no store.
    rmSync(storePath);
    mkdirSync(storePath);
    const results = [
      recordLink(target(), { from: "src/b.ts", to: "REQ-2", type: "implements" }),
      refreshBaselines(target(), "E-ONE"),
      removeLink(target(), { edgeId: "E-ONE" }),
    ];
    for (const result of results) {
      expect(refused(result).error).toMatch(/the baseline store .* cannot be read/);
    }
    expect(specText()).toBe(spec);
    expect(statSync(storePath).isDirectory()).toBe(true);
  });

  it("takes a store that is not there for an empty one, and creates it", () => {
    expect(existsSync(storePath)).toBe(false);
    link("a", "REQ-1", "E-ONE");
    expect(storeText()).toBe(
      `${JSON.stringify({ "E-ONE": expected("E-ONE") }, null, 2)}\n`,
    );
  });
});

describe("a store that cannot be written after the spec was written (ADR-0027, point 9)", () => {
  // The owner of a file may not write to it once the right is taken away;
  // an administrator may, so the case cannot be made as one.
  const canBeMade = process.getuid?.() !== 0 && process.platform !== "win32";

  it.runIf(canBeMade)("is told in the result of a new link, which stands", () => {
    link("a", "REQ-1", "E-ONE");
    const before = storeText();
    chmodSync(storePath, 0o444);

    const result = made(
      recordLink(target(), {
        from: "src/b.ts",
        to: "REQ-2",
        type: "implements",
        edgeId: "E-TWO",
      }),
    );
    expect(result.baseline).toMatchObject({
      edgeId: "E-TWO",
      recorded: false,
      cause: "store-not-written",
    });
    expect(result.baseline.recorded === false && result.baseline.reason).toMatch(
      /the link is written, and the baseline store cannot be written/,
    );
    expect(specText()).toContain('id="E-TWO"');
    expect(storeText()).toBe(before);

    // A refresh records it later; while the store cannot be written it says so.
    expect(refused(refreshBaselines(target(), "E-TWO")).error).toMatch(
      /the baseline store cannot be written/,
    );
    chmodSync(storePath, 0o644);
    made(refreshBaselines(target(), "E-TWO"));
    expect(store()["E-TWO"]).toBe(expected("E-TWO"));
  });

  it.runIf(canBeMade)("is told in the result of a removal, which stands", () => {
    link("a", "REQ-1", "E-ONE");
    const before = storeText();
    chmodSync(storePath, 0o444);
    const result = made(removeLink(target(), { edgeId: "E-ONE" }));
    expect(result.entry).toBe("kept");
    expect(result.reason).toMatch(
      /the link is removed, and the baseline store cannot be written/,
    );
    expect(specText()).not.toContain("E-ONE");
    expect(storeText()).toBe(before);
  });

  it.runIf(canBeMade)(
    "and a spec that cannot be written leaves the store as it is",
    () => {
      link("a", "REQ-1", "E-ONE");
      const before = storeText();
      const spec = specText();
      chmodSync(specPath, 0o444);
      const results = [
        recordLink(target(), { from: "src/b.ts", to: "REQ-2", type: "implements" }),
        repointLink(target(), {
          artifactId: "REQ-1",
          edgeId: "E-ONE",
          uri: "src/b.ts",
          type: "implements",
        }),
        removeLink(target(), { edgeId: "E-ONE" }),
      ];
      for (const result of results) {
        expect(refused(result).error).toMatch(/the spec file .* cannot be written/);
      }
      expect(specText()).toBe(spec);
      expect(storeText()).toBe(before);
    },
  );
});

describe("no operation throws for a refusal (ADR-0027, point 7)", () => {
  it("where the spec file is not there, or no file is named", () => {
    const missing = { specPath: join(dir, "none.rqml") };
    const request = { from: "src/a.ts", to: "REQ-1", type: "implements" } as const;
    expect(refused(recordLink(missing, request)).error).toMatch(/cannot be read/);
    expect(refused(refreshBaselines(missing, "E-ONE")).error).toMatch(/cannot be read/);
    for (const bad of [undefined, null, {}, { specPath: "" }, { specPath: 7 }]) {
      const none = bad as unknown as { specPath: string };
      expect(refused(recordLink(none, request)).error).toMatch(/no spec file is named/);
      expect(refused(removeLink(none, { edgeId: "E-ONE" })).error).toMatch(
        /no spec file is named/,
      );
    }
  });

  it("where the request is not one, and then nothing is written", () => {
    const results = [
      recordLink(target(), null as never),
      recordLink(target(), { from: "src/a.ts", to: "REQ-NONE", type: "implements" }),
      repointLink(target(), null as never),
      repointLink(target(), {
        artifactId: "REQ-1",
        edgeId: "E-ONE",
        uri: "src/b.ts",
        type: "implements",
      }),
      removeLink(target(), null as never),
      removeLink(target(), { edgeId: "E-NONE" }),
    ];
    for (const result of results) refused(result);
    expect(specText()).toBe(SPEC);
    expect(existsSync(storePath)).toBe(false);
  });

  it("where the spec does not parse", () => {
    writeFileSync(specPath, "<rqml><meta></rqml>");
    refused(recordLink(target(), { from: "src/a.ts", to: "REQ-1", type: "implements" }));
    refused(refreshBaselines(target(), "E-ONE"));
    refused(removeLink(target(), { edgeId: "E-ONE" }));
    expect(specText()).toBe("<rqml><meta></rqml>");
  });
});

describe("repairs after an independent read of the build (ADR-0028)", () => {
  const request = { from: "src/a.ts", to: "REQ-1", type: "implements" } as const;

  // The check turns a file: address into a path with the platform's own
  // function, which throws for an address it does not take. A link with such
  // an address would make every later check of the spec throw.
  it("refuses a link whose address cannot be read as the address of a file, and writes nothing", () => {
    link("a", "REQ-1", "E-ONE");
    const spec = specText();
    const before = storeText();
    const recorded = refused(
      recordLink(target(), { from: "file://%zz/a.ts", to: "REQ-2", type: "implements" }),
    );
    expect(recorded.error).toMatch(
      /"file:\/\/%zz\/a\.ts" cannot be read as the address of a file \(.+\); no link written/,
    );
    const repointed = refused(
      repointLink(target(), {
        artifactId: "REQ-1",
        edgeId: "E-ONE",
        uri: "file://%zz/a.ts",
        type: "implements",
      }),
    );
    expect(repointed.error).toMatch(/cannot be read as the address of a file/);
    expect(specText()).toBe(spec);
    expect(storeText()).toBe(before);
  });

  it("names an edge with such an address in a refresh, and records nothing", () => {
    link("a", "REQ-1", "E-ONE");
    // Written by hand, or by a build before this one.
    writeFileSync(
      specPath,
      specText().replace(
        "</trace>",
        '  <edge id="E-HAND" type="implements" from="file://%zz/a.ts" to="REQ-2"/>\n  </trace>',
      ),
    );
    change("a");
    const before = storeText();
    const one = refused(refreshBaselines(target(), "E-HAND"));
    expect(one.edges).toEqual([
      {
        edgeId: "E-HAND",
        cause: "unhashable",
        reason: expect.stringMatching(/cannot be read as the address of a file/),
      },
    ]);
    const several = refused(refreshBaselines(target(), ["E-ONE", "E-HAND"]));
    expect(several.edges?.map((edge) => edge.edgeId)).toEqual(["E-HAND"]);
    expect(storeText()).toBe(before);
    // The check itself throws for a spec that holds such an address, as it did
    // before this change. That is the check's own matter and is not held here.
  });

  // The validator itself throws for some documents: here, one that uses an
  // entity it declares.
  it("refuses, and does not throw, where the validator cannot take the document", () => {
    const declared = SPEC.replace(
      "<rqml",
      '<!DOCTYPE rqml [<!ENTITY who "me">]>\n<rqml',
    ).replace("<title>T</title>", "<title>&who;</title>");
    writeFileSync(specPath, declared);
    expect(() => validate(declared)).toThrow();
    const recorded = refused(recordLink(target(), request));
    expect(recorded.error).toMatch(
      /the document cannot be validated \(.+\); nothing written/,
    );
    expect(recorded.diagnostics).toBeUndefined();
    expect(specText()).toBe(declared);
    expect(existsSync(storePath)).toBe(false);
  });

  it("refuses a directory that is not named by a text", () => {
    for (const baseDir of [7, {}, ["src"], true]) {
      const odd = { specPath, baseDir } as unknown as { specPath: string };
      expect(refused(recordLink(odd, request)).error).toMatch(
        /the directory that links resolve against is named by its path/,
      );
      expect(refused(refreshBaselines(odd, "E-ONE")).error).toMatch(/named by its path/);
    }
    // No directory given is the directory of the spec.
    const none = { specPath, baseDir: null } as unknown as { specPath: string };
    expect(made(recordLink(none, request)).baseline.recorded).toBe(true);
    expect(specText()).not.toBe(SPEC);
  });

  describe("a spec file that is not UTF-8", () => {
    // "Café" in ISO-8859-1: the byte E9 is no UTF-8. Read as UTF-8 and written
    // again it would be three other bytes, in a title that no edit named.
    const latin1 = () =>
      Buffer.from(
        SPEC.replace('encoding="UTF-8"', 'encoding="ISO-8859-1"')
          .replace("<title>T</title>", "<title>Caf\u00e9</title>")
          .replace(
            "</rqml>",
            '  <trace>\n    <edge id="E-ONE" type="implements" from="src/a.ts" to="REQ-1"/>\n  </trace>\n</rqml>',
          ),
        "latin1",
      );

    it("is not written by any operation that would write it", () => {
      const bytes = latin1();
      expect(bytes.includes(Buffer.from([0x66, 0xe9, 0x3c]))).toBe(true);
      writeFileSync(specPath, bytes);
      const results = [
        recordLink(target(), { from: "src/b.ts", to: "REQ-2", type: "implements" }),
        repointLink(target(), {
          artifactId: "REQ-1",
          edgeId: "E-ONE",
          uri: "src/b.ts",
          type: "implements",
        }),
        removeLink(target(), { edgeId: "E-ONE" }),
      ];
      for (const result of results) {
        expect(refused(result).error).toMatch(/is not UTF-8 text.*nothing written/);
      }
      expect(readFileSync(specPath).equals(bytes)).toBe(true);
      expect(existsSync(storePath)).toBe(false);
    });

    it("is still read by a refresh, which writes the store alone", () => {
      const bytes = latin1();
      writeFileSync(specPath, bytes);
      const result = made(refreshBaselines(target(), "E-ONE"));
      expect(result.baselines).toMatchObject([{ edgeId: "E-ONE", recorded: true }]);
      expect(readFileSync(specPath).equals(bytes)).toBe(true);
    });

    it("while a byte order mark at the start of a UTF-8 file stays where it is", () => {
      const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SPEC)]);
      writeFileSync(specPath, bytes);
      made(recordLink(target(), request));
      const after = readFileSync(specPath);
      expect(after.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
      expect(after.subarray(3, 3 + 20).toString()).toBe(SPEC.slice(0, 20));
      expect(after.includes(Buffer.from([0xef, 0xbb, 0xbf]), 3)).toBe(false);
    });
  });

  it("says in a refusal which file could not be read", () => {
    const missing = { specPath: join(dir, "none.rqml") };
    for (const result of [
      recordLink(missing, request),
      repointLink(missing, {
        artifactId: "REQ-1",
        uri: "src/b.ts",
        type: "implements",
      }),
      refreshBaselines(missing, "E-ONE"),
      removeLink(missing, { edgeId: "E-ONE" }),
    ]) {
      expect(refused(result).cause).toBe("spec-not-read");
    }
    // A refusal for the request or for the document names no file.
    expect(
      refused(recordLink(target(), { ...request, to: "REQ-NONE" })).cause,
    ).toBeUndefined();
  });

  const canBeMade = process.getuid?.() !== 0 && process.platform !== "win32";

  it.runIf(canBeMade)("and which file could not be written", () => {
    link("a", "REQ-1", "E-ONE");
    chmodSync(specPath, 0o444);
    expect(
      refused(recordLink(target(), { from: "src/b.ts", to: "REQ-2", type: "implements" }))
        .cause,
    ).toBe("spec-not-written");
    expect(refused(removeLink(target(), { edgeId: "E-ONE" })).cause).toBe(
      "spec-not-written",
    );
    chmodSync(specPath, 0o644);
    chmodSync(storePath, 0o444);
    change("a");
    expect(refused(refreshBaselines(target(), "E-ONE")).cause).toBe("store-not-written");
  });

  // The choice of the build that ADR-0027 does not state: the entry of a
  // repointed edge stays where the new file cannot be hashed, and the result
  // says so.
  it("says that the earlier baseline stays where a repoint names a file that is not there", () => {
    link("a", "REQ-1", "E-ONE");
    const before = storeText();
    const result = made(
      repointLink(target(), {
        artifactId: "REQ-1",
        edgeId: "E-ONE",
        uri: "src/later.ts",
        type: "implements",
      }),
    );
    expect(result.baseline).toEqual({
      edgeId: "E-ONE",
      recorded: false,
      cause: "unhashable",
      reason:
        '"src/later.ts" names a file that is not there; the baseline recorded for this edge before stays',
      artifact: "missing-file",
      checkFails: true,
    });
    expect(storeText()).toBe(before);
    // A new link to a file that is not there has no earlier baseline to speak of.
    const fresh = made(
      recordLink(target(), { from: "src/none.ts", to: "REQ-2", type: "implements" }),
    );
    expect(fresh.baseline).toMatchObject({
      reason: '"src/none.ts" names a file that is not there',
    });
    // Once the file is there the check holds it against what was accepted last.
    writeFileSync(join(dir, "src", "later.ts"), "export const later = 1;\n");
    expect(drifted()).toContain("E-ONE");
  });
});

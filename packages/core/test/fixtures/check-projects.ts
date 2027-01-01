import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeBaseline, parse, saveBaseline } from "../../src/index.js";

/**
 * Sample projects for the check, shared by the tests of the check function, the
 * `rqml check` command, and the MCP `rqml_check` tool, so all three are held to
 * the same cases (REQ-CORE-CHECK-VERDICT, REQ-CORE-CHECK-LEVELS).
 */

export const LEVELS = ["relaxed", "standard", "strict", "certified"] as const;
export type Level = (typeof LEVELS)[number];

export interface CheckProject {
  name: string;
  /** The levels at which the check must fail; the others must pass. */
  failsAt: readonly Level[];
  /** Write the project into an empty directory. Its spec is requirements.rqml. */
  write(dir: string): void;
}

const EVERY_LEVEL = LEVELS;
const COVERAGE_LEVELS = ["strict", "certified"] as const;

interface SpecParts {
  version?: string;
  status?: string;
  goals?: string;
  title?: string;
  trace?: string;
}

const SATISFIES = '<edge id="E-SAT" type="satisfies" from="REQ-A" to="G1"/>';
const VERIFIED =
  '<edge id="E-VER" type="verifiedBy" from="REQ-A" to="test/a.test.ts" toKind="test"/>';
const IMPLEMENTS =
  '<edge id="E-IMPL" type="implements" from="src/a.ts" fromKind="code" to="REQ-A"/>';
const IMPLEMENTS_BIN =
  '<edge id="E-BIN" type="implements" from="./package.json#bin" fromKind="config" to="REQ-A"/>';

/** A spec that is complete at every level unless a part is replaced. */
function spec(parts: SpecParts = {}): string {
  const version = parts.version ?? "2.2.0";
  return `<?xml version="1.0" encoding="UTF-8"?>
<rqml xmlns="https://rqml.org/schema/${version}" version="${version}" docId="CHECK-1" status="draft">
  <meta>${parts.title ?? "<title>t</title>"}<system>s</system></meta>
  <goals><goal id="G1" title="g"><statement>s</statement></goal>${parts.goals ?? ""}</goals>
  <requirements>
    <req id="REQ-A" type="FR" title="r" status="${parts.status ?? "approved"}"><statement>s</statement></req>
  </requirements>
  <trace>
    ${parts.trace ?? [SATISFIES, VERIFIED, IMPLEMENTS].join("\n    ")}
  </trace>
</rqml>
`;
}

const MANIFEST = { name: "demo", version: "1.0.0", bin: { demo: "dist/cli.js" } };

/** Write the spec and its linked files, then record the drift baseline. */
function project(dir: string, xml: string, options: { baseline?: boolean } = {}): void {
  writeFileSync(join(dir, "requirements.rqml"), xml);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(MANIFEST, null, 2)}\n`);
  if (options.baseline === false) return;
  const parsed = parse(xml);
  if (parsed.ok) saveBaseline(dir, computeBaseline(parsed.document, { baseDir: dir }));
}

/** One case per finding the check can fail on, and per level it fails at. */
export const CHECK_PROJECTS: readonly CheckProject[] = [
  { name: "complete", failsAt: [], write: (dir) => project(dir, spec()) },
  // A link to a file that exists, with nothing recorded to compare it with,
  // fails at every level (REQ-CORE-CHECK-UNRECORDED). It passed before.
  {
    name: "complete, no baseline recorded",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec(), { baseline: false }),
  },
  {
    name: "not well-formed",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec().replace("</trace>", "")),
  },
  {
    name: "schema-invalid",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec({ title: "" })),
  },
  {
    name: "unknown schema version",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec({ version: "9.9.9" })),
  },
  {
    name: "dangling reference",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec().replace('to="G1"', 'to="G-GONE"')),
  },
  {
    name: "linked file changed",
    failsAt: EVERY_LEVEL,
    write: (dir) => {
      project(dir, spec());
      writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n");
    },
  },
  {
    name: "linked file missing",
    failsAt: EVERY_LEVEL,
    write: (dir) => project(dir, spec().replace('from="src/a.ts"', 'from="src/gone.ts"')),
  },
  {
    name: "linked file changed around an unchanged fragment",
    failsAt: ["certified"],
    write: (dir) => {
      project(dir, spec({ trace: [SATISFIES, VERIFIED, IMPLEMENTS_BIN].join("\n    ") }));
      writeFileSync(
        join(dir, "package.json"),
        `${JSON.stringify({ ...MANIFEST, version: "1.0.1" }, null, 2)}\n`,
      );
    },
  },
  {
    name: "goal without a requirement",
    failsAt: COVERAGE_LEVELS,
    write: (dir) =>
      project(
        dir,
        spec({ goals: '<goal id="G2" title="g"><statement>s</statement></goal>' }),
      ),
  },
  {
    name: "requirement without verification",
    failsAt: COVERAGE_LEVELS,
    write: (dir) => project(dir, spec({ trace: [SATISFIES, IMPLEMENTS].join("\n    ") })),
  },
  {
    name: "requirement that satisfies nothing",
    failsAt: COVERAGE_LEVELS,
    write: (dir) =>
      project(
        dir,
        spec({ trace: [VERIFIED, IMPLEMENTS].join("\n    ") }).replace(
          /<goals>.*<\/goals>/,
          "",
        ),
      ),
  },
  {
    name: "approved requirement without implementation",
    failsAt: COVERAGE_LEVELS,
    write: (dir) => project(dir, spec({ trace: [SATISFIES, VERIFIED].join("\n    ") })),
  },
  {
    name: "draft requirement without implementation",
    failsAt: [],
    write: (dir) =>
      project(
        dir,
        spec({ status: "draft", trace: [SATISFIES, VERIFIED].join("\n    ") }),
      ),
  },
  {
    name: "implementation of a requirement that is not approved",
    failsAt: COVERAGE_LEVELS,
    write: (dir) => project(dir, spec({ status: "review" })),
  },
];

/**
 * Sample projects for the check and the baseline store
 * (REQ-CORE-CHECK-STORE-READ, REQ-CORE-CHECK-UNRECORDED), shared like the ones
 * above. Each has two implements links, E-IMPL to src/a.ts and E-IMPL-B to
 * src/b.ts, with their baseline entries recorded before the store is put into
 * its state, unless its name says otherwise.
 *
 * They are a list of their own, because the reason in the finding holds the
 * words of the runtime's JSON reader and has no place in a snapshot.
 */
export interface StoreProject extends CheckProject {
  /** Whether the check carries the finding on a store that cannot be read. */
  storeFinding: boolean;
  /** The drifted links the check reports, as "edge id: status". */
  drift: readonly string[];
  /** Needs a file that its owner may not read, which root always may. */
  needsPermissions?: true;
  /** Needs a symbolic link, which not every account on Windows may make. */
  needsSymlinks?: true;
}

/** The rule of the finding on a baseline store that cannot be read. */
export const STORE_RULE = "unreadable-baseline-store";

export const storePath = (dir: string): string => join(dir, ".rqml", "baseline.json");

const IMPLEMENTS_B =
  '<edge id="E-IMPL-B" type="implements" from="src/b.ts" fromKind="code" to="REQ-A"/>';
const twoLinks = (first = IMPLEMENTS): string =>
  spec({ trace: [SATISFIES, VERIFIED, first, IMPLEMENTS_B].join("\n    ") });

/** Write a project with two linked files and the baseline of both. */
function storeProject(dir: string, xml: string = twoLinks()): void {
  writeFileSync(join(dir, "requirements.rqml"), xml);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src", "b.ts"), "export const b = 1;\n");
  const parsed = parse(xml);
  if (parsed.ok) saveBaseline(dir, computeBaseline(parsed.document, { baseDir: dir }));
}

const changeA = (dir: string): void =>
  writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n");

/** The store as a merge leaves it where both sides added an entry. */
const withConflict = (dir: string): void => {
  const text = readFileSync(storePath(dir), "utf8");
  writeFileSync(storePath(dir), `<<<<<<< ours\n${text}=======\n{}\n>>>>>>> theirs\n`);
};

const removeEntry = (dir: string, edgeId: string): void => {
  const { [edgeId]: _gone, ...rest } = JSON.parse(
    readFileSync(storePath(dir), "utf8"),
  ) as Record<string, unknown>;
  writeFileSync(storePath(dir), `${JSON.stringify(rest, null, 2)}\n`);
};

const setEntry = (dir: string, edgeId: string, value: unknown): void => {
  const entries = JSON.parse(readFileSync(storePath(dir), "utf8")) as Record<
    string,
    unknown
  >;
  writeFileSync(storePath(dir), `${JSON.stringify({ ...entries, [edgeId]: value })}\n`);
};

/** A store that cannot be read, in a project whose first linked file changed. */
const unreadable = (
  name: string,
  put: (dir: string) => void,
  needsPermissions?: true,
): StoreProject => ({
  name: `${name}, a linked file changed`,
  failsAt: EVERY_LEVEL,
  storeFinding: true,
  drift: [],
  ...(needsPermissions ? { needsPermissions } : {}),
  write: (dir) => {
    storeProject(dir);
    changeA(dir);
    put(dir);
  },
});

/** An entry that is not in a form this version reads, with no file changed. */
const unreadEntry = (name: string, value: unknown): StoreProject => ({
  name: `entry that is ${name}, no file changed`,
  failsAt: EVERY_LEVEL,
  storeFinding: false,
  drift: ["E-IMPL: changed"],
  write: (dir) => {
    storeProject(dir);
    setEntry(dir, "E-IMPL", value);
  },
});

const NAMED_CONSTRUCTOR = IMPLEMENTS.replace('id="E-IMPL"', 'id="constructor"');
/** The first link, naming the directory of the sources and no file in it. */
const TO_DIRECTORY = IMPLEMENTS.replace('from="src/a.ts"', 'from="./src"');
/** The first link, naming an address that is no file on the machine. */
const TO_WEB = IMPLEMENTS.replace('from="src/a.ts"', 'from="https://example.com/a.ts"');
const BOTH_UNRECORDED = ["E-IMPL: unrecorded", "E-IMPL-B: unrecorded"] as const;

export const STORE_PROJECTS: readonly StoreProject[] = [
  unreadable("store with merge conflict markers", withConflict),
  unreadable("empty store", (dir) => writeFileSync(storePath(dir), "")),
  unreadable("store that holds a JSON list", (dir) =>
    writeFileSync(storePath(dir), "[]\n"),
  ),
  unreadable("store that holds null", (dir) => writeFileSync(storePath(dir), "null\n")),
  unreadable("store that holds a text", (dir) => writeFileSync(storePath(dir), '"x"\n')),
  unreadable("store with a byte order mark before the JSON", (dir) =>
    writeFileSync(storePath(dir), `\ufeff${readFileSync(storePath(dir), "utf8")}`),
  ),
  unreadable("a directory in the place of the store", (dir) => {
    rmSync(storePath(dir));
    mkdirSync(storePath(dir));
  }),
  unreadable(
    "store that its owner may not read",
    (dir) => chmodSync(storePath(dir), 0o000),
    true,
  ),
  // Something else than a directory where the store's directory should be: no
  // store is there, and none can be kept there either. The link operations
  // refuse it, so the check does not pass it (CRIT-CHECK-STORE-ONE-READING).
  unreadable("a file in the place of the store's directory", (dir) => {
    rmSync(join(dir, ".rqml"), { recursive: true });
    writeFileSync(join(dir, ".rqml"), "not a directory\n");
  }),
  // The operating system finds no file at the path, so this is a store that
  // is not there: a link operation creates the file that the link names. No
  // entry can be read for either link, and no finding speaks of the store.
  {
    name: "a symbolic link that leads nowhere in the place of the store, a linked file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: BOTH_UNRECORDED,
    needsSymlinks: true,
    write: (dir) => {
      storeProject(dir);
      changeA(dir);
      rmSync(storePath(dir));
      symlinkSync("kept-elsewhere.json", storePath(dir));
    },
  },
  {
    name: "store with merge conflict markers, no file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: true,
    drift: [],
    write: (dir) => {
      storeProject(dir);
      withConflict(dir);
    },
  },
  {
    name: "store with merge conflict markers, a linked file deleted",
    failsAt: EVERY_LEVEL,
    storeFinding: true,
    drift: ["E-IMPL-B: missing"],
    write: (dir) => {
      storeProject(dir);
      withConflict(dir);
      rmSync(join(dir, "src", "b.ts"));
    },
  },
  {
    name: "no store, a linked file deleted",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["E-IMPL: unrecorded", "E-IMPL-B: missing"],
    write: (dir) => {
      storeProject(dir);
      rmSync(storePath(dir));
      rmSync(join(dir, "src", "b.ts"));
    },
  },
  {
    name: "no store, a linked file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: BOTH_UNRECORDED,
    write: (dir) => {
      storeProject(dir);
      rmSync(storePath(dir));
      changeA(dir);
    },
  },
  // A link to code without a recorded baseline (REQ-CORE-CHECK-UNRECORDED).
  {
    name: "entry of the first edge taken out, no file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["E-IMPL: unrecorded"],
    write: (dir) => {
      storeProject(dir);
      removeEntry(dir, "E-IMPL");
    },
  },
  {
    name: "no store, no file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: BOTH_UNRECORDED,
    write: (dir) => {
      storeProject(dir);
      rmSync(storePath(dir));
    },
  },
  {
    name: "store without entries, no file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: BOTH_UNRECORDED,
    write: (dir) => {
      storeProject(dir);
      writeFileSync(storePath(dir), "{}\n");
    },
  },
  {
    name: "a link to a directory that exists",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["E-IMPL: unrecorded"],
    write: (dir) => storeProject(dir, twoLinks(TO_DIRECTORY)),
  },
  {
    // The entry is the record of a file the edge named before. A directory
    // has no content it could be the record of (ADR-0032).
    name: "a link to a directory that exists, with an entry under its edge",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["E-IMPL: unrecorded"],
    write: (dir) => {
      // Both entries are recorded, and then the first link is repointed.
      storeProject(dir);
      writeFileSync(join(dir, "requirements.rqml"), twoLinks(TO_DIRECTORY));
    },
  },
  {
    name: "a link without an entry, its file deleted",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["E-IMPL: missing"],
    write: (dir) => {
      storeProject(dir);
      removeEntry(dir, "E-IMPL");
      rmSync(join(dir, "src", "a.ts"));
    },
  },
  {
    name: "no store, a link to an https address and a verifiedBy link to a test that exists",
    failsAt: [],
    storeFinding: false,
    drift: [],
    write: (dir) => {
      const xml = spec({ trace: [SATISFIES, VERIFIED, TO_WEB].join("\n    ") });
      writeFileSync(join(dir, "requirements.rqml"), xml);
      mkdirSync(join(dir, "test"));
      writeFileSync(join(dir, "test", "a.test.ts"), "// a test\n");
    },
  },
  unreadEntry("a number", 1),
  unreadEntry("an object", { hash: "x" }),
  unreadEntry("a list", []),
  unreadEntry("a truth value", true),
  unreadEntry("null", null),
  unreadEntry("a text in no known form", "v9:abc"),
  unreadEntry("an empty text", ""),
  // The store holds the entry of the other edge and none under this name.
  {
    name: "edge named constructor, no entry for it",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["constructor: unrecorded"],
    write: (dir) => {
      storeProject(dir, twoLinks(NAMED_CONSTRUCTOR));
      removeEntry(dir, "constructor");
    },
  },
  {
    name: "edge named constructor, its file changed",
    failsAt: EVERY_LEVEL,
    storeFinding: false,
    drift: ["constructor: changed"],
    write: (dir) => {
      storeProject(dir, twoLinks(NAMED_CONSTRUCTOR));
      changeA(dir);
    },
  },
];

/** Whether a file can be made that its owner may not read. */
export const CAN_DENY_READ = process.getuid?.() !== 0 && process.platform !== "win32";

/** The store projects that this machine can set up. */
export const storeProjects = (): readonly StoreProject[] =>
  STORE_PROJECTS.filter(
    (p) =>
      (p.needsPermissions !== true || CAN_DENY_READ) &&
      (p.needsSymlinks !== true || process.platform !== "win32"),
  );

/** The spec documents kept as files: core's own fixture and the published examples. */
export function fixtureDocuments(): { name: string; write(dir: string): void }[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const examples = join(here, "..", "..", "..", "schema", "examples");
  return [here, examples].flatMap((from) =>
    readdirSync(from)
      .filter((name) => name.endsWith(".rqml"))
      .sort()
      .map((name) => ({
        name,
        write: (dir: string) =>
          copyFileSync(join(from, name), join(dir, "requirements.rqml")),
      })),
  );
}

/** The text of the spec a project was written with. */
export function specText(dir: string): string {
  return readFileSync(join(dir, "requirements.rqml"), "utf8");
}

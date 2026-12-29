import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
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
  {
    name: "complete, no baseline recorded",
    failsAt: [],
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

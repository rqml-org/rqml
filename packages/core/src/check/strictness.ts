/**
 * The gate's strictness levels, and the level a project declares for itself in
 * the `## Strictness:` heading of its AGENTS.md (REQ-CORE-DECLARED-STRICTNESS,
 * ADR-0019). Reads files only, so it stays in the WASM-free `.` entry.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { vcsBoundary } from "../discover/discover.js";

/** The four strictness levels, from the least to the most demanding. */
export const STRICTNESS_LEVELS = ["relaxed", "standard", "strict", "certified"] as const;

/**
 * A level the check runs at. Not the lint's `Strictness`, which scales the
 * severity of lint findings and has three steps of its own.
 */
export type StrictnessLevel = (typeof STRICTNESS_LEVELS)[number];

export function isStrictnessLevel(value: unknown): value is StrictnessLevel {
  return (STRICTNESS_LEVELS as readonly unknown[]).includes(value);
}

/** A declared level and the absolute path of the AGENTS.md that declares it. */
export interface DeclaredStrictness {
  level: StrictnessLevel;
  path: string;
}

/** The heading `rqml init` writes and preserves (REQ-CLI-INIT-MERGE). */
const DECLARATION =
  /^#{1,3}\s*Strictness:\s*`?(relaxed|standard|strict|certified)`?\s*$/m;

/** The level the text of an AGENTS.md declares, or `undefined` when it declares none. */
export function strictnessInText(text: string): StrictnessLevel | undefined {
  return text.match(DECLARATION)?.[1] as StrictnessLevel | undefined;
}

/**
 * The strictness level declared for `dir`: that of the nearest AGENTS.md that
 * declares one, looking in `dir` and then in each parent directory up to the
 * repository boundary. An AGENTS.md without a recognised declaration is passed
 * over. Returns `undefined` when none declares a level.
 */
export function declaredStrictness(dir: string): DeclaredStrictness | undefined {
  let current = resolve(dir);
  const boundary = vcsBoundary(current);
  while (true) {
    const path = join(current, "AGENTS.md");
    const level = strictnessInText(readText(path));
    if (level !== undefined) return { level, path };
    if (current === boundary) return undefined;
    current = dirname(current);
  }
}

/** The file's text, or nothing when it is absent or cannot be read. */
function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** The level to check at, with the declaring file when that is where it came from. */
export interface ResolvedStrictness {
  level: StrictnessLevel;
  declaredIn?: string;
}

/**
 * The level a check of the spec in `dir` runs at: the one given, else the one
 * declared for that directory, else `standard` (REQ-CHECK-DECLARED-LEVEL).
 */
export function resolveStrictness(
  dir: string,
  given?: StrictnessLevel,
): ResolvedStrictness {
  if (given !== undefined) return { level: given };
  const declared = declaredStrictness(dir);
  if (declared === undefined) return { level: "standard" };
  return { level: declared.level, declaredIn: declared.path };
}

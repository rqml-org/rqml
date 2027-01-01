/**
 * The gate's verdict, in one place (REQ-CORE-CHECK-VERDICT, ADR-0019). The CLI,
 * the MCP server, and any other caller take the verdict from {@link check}, so
 * none of them holds rules of its own about what fails at which level.
 *
 * Published as `@rqml/core/check` and not from the `.` entry, because checking
 * validates and so loads the libxml2 WASM runtime (ADR-0013).
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { checkIntegrity } from "../analyze/integrity.js";
import { resolveGoverningSpec } from "../discover/discover.js";
import type { Diagnostic } from "../model/diagnostic.js";
import { parse } from "../parse/parse.js";
import { validate } from "../validate/index.js";
import { type CoverageReport, computeCoverage } from "./coverage.js";
import {
  type DriftFinding,
  type DriftOptions,
  detectDrift,
  readBaselineStore,
} from "./drift.js";
import {
  STRICTNESS_LEVELS,
  type StrictnessLevel,
  isStrictnessLevel,
} from "./strictness.js";

/**
 * What fails the check at each level, beyond an invalid document and drift,
 * which fail it at every level (REQ-CORE-CHECK-LEVELS).
 */
const FAILS_ON: Record<StrictnessLevel, { coverage: boolean; contextChange: boolean }> = {
  relaxed: { coverage: false, contextChange: false },
  standard: { coverage: false, contextChange: false },
  strict: { coverage: true, contextChange: false },
  // A file that changed around an unchanged fragment is not implementation
  // drift, but at certified the evidence is the whole file an auditor would
  // read, not just the span the locator names (REQ-CORE-DRIFT-SCOPE).
  certified: { coverage: true, contextChange: true },
};

/** A spec document's text, and the directory its links and baseline resolve against. */
export interface CheckDocumentInput {
  xml: string;
  baseDir: string;
  strictness: StrictnessLevel;
}

/** A project directory; its governing spec is found by discovery. */
export interface CheckDirectoryInput {
  dir: string;
  strictness: StrictnessLevel;
}

export type CheckCoverage = Pick<
  CoverageReport,
  | "uncoveredGoals"
  | "unverifiedRequirements"
  | "unimplementedRequirements"
  | "unimplementedApprovedRequirements"
  | "prematureImplementations"
  | "orphanRequirements"
>;

export interface CheckVerdict {
  verdict: "pass" | "fail";
  strictness: StrictnessLevel;
  /** The spec that was checked, when it was found from a directory. */
  specPath?: string;
  /** Schema version the document was validated against. */
  schemaVersion: string;
  /**
   * What made the check fail; all false exactly when the verdict is `pass`.
   *
   * Drift has failed also where the baseline store of the project is there and
   * cannot be read. `drift` may then be empty, and a finding with the rule
   * `unreadable-baseline-store` names the file and the reason
   * (REQ-CORE-CHECK-STORE-READ).
   */
  failed: { validation: boolean; drift: boolean; coverage: boolean };
  /**
   * Linked artifacts that are missing, have changed, or have no recorded
   * baseline (REQ-CORE-CHECK-UNRECORDED). The `status` of each says which.
   */
  drift: DriftFinding[];
  /** Linked files that changed around an unchanged fragment. */
  contextChanged: DriftFinding[];
  /**
   * Coverage at every level, whether or not it fails the check there; `null`
   * when the document could not be parsed.
   */
  coverage: CheckCoverage | null;
  /** Findings to report; coverage findings are among them only when they fail the check. */
  diagnostics: Diagnostic[];
}

/** There is no single spec to check. This is not a pass. */
export interface NoVerdict {
  verdict: "none";
  reason: "no-spec" | "ambiguous-spec";
  /** The directory that was given, or the one that holds the competing specs. */
  dir: string;
  /** The competing `*.rqml` files; empty when there is no spec. */
  candidates: string[];
}

/**
 * Check a project at a strictness level. Deterministic, and with no language
 * model involved: the same document and files give the same result
 * (REQ-ENFORCE-DETERMINISM).
 *
 * The level is required. To run at the level the project declares, pass the
 * result of `resolveStrictness` from `@rqml/core`.
 *
 * @throws when the level is not one of the four, when `dir` is not a directory,
 *   or when the spec cannot be read.
 */
export function check(input: CheckDocumentInput): CheckVerdict;
export function check(input: CheckDirectoryInput): CheckVerdict | NoVerdict;
export function check(
  input: CheckDocumentInput | CheckDirectoryInput,
): CheckVerdict | NoVerdict {
  // Checked at run time as well: an unknown level from untyped code would
  // otherwise have to be read as some level, and so as some verdict.
  if (!isStrictnessLevel(input.strictness)) {
    throw new RangeError(
      `unknown strictness "${String(input.strictness)}" (${STRICTNESS_LEVELS.join("|")})`,
    );
  }
  if ("xml" in input) {
    // Untyped callers have left the directory out and were checked against the
    // working directory, which is where `detectDrift` resolves by default.
    const baseDir = typeof input.baseDir === "string" ? input.baseDir : process.cwd();
    return checkDocument(input.xml, baseDir, input.strictness);
  }

  const dir = resolve(input.dir);
  // Discovery reads a path that does not exist as a file still to be created,
  // and would answer for the directory around it.
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`not a directory: ${dir}`);
  }
  const found = resolveGoverningSpec(dir);
  if (found.kind === "none") {
    return { verdict: "none", reason: "no-spec", dir, candidates: [] };
  }
  if (found.kind === "ambiguous") {
    const { candidates } = found;
    return { verdict: "none", reason: "ambiguous-spec", dir: found.dir, candidates };
  }
  const xml = readFileSync(found.specPath, "utf8");
  const result = checkDocument(xml, found.dir, input.strictness);
  return { ...result, specPath: found.specPath };
}

function checkDocument(
  xml: string,
  baseDir: string,
  strictness: StrictnessLevel,
): CheckVerdict {
  const failsOn = FAILS_ON[strictness];

  const validation = validate(xml);
  const integrity = validation.valid ? checkIntegrity(xml) : [];

  const parsed = parse(xml);
  const coverage = parsed.ok ? computeCoverage(parsed.document) : undefined;
  // The store is read by the reader of the link operations, so the gate and
  // the command that records a baseline cannot disagree on what can be read
  // (REQ-CORE-CHECK-STORE-READ, ADR-0029). A store that is not there is a
  // store without entries, and it is given as the baseline like any other:
  // every link to a file that exists is then a link without a recorded
  // baseline (REQ-CORE-CHECK-UNRECORDED, ADR-0031). One that is there and
  // cannot be read fails the check on its own finding: drift is then judged
  // without a baseline, which still finds a linked file that is missing, and
  // says nothing of a file that exists, since nothing is known of its entry.
  const store = readBaselineStore(baseDir);
  const driftOptions: DriftOptions = { baseDir };
  if (store.ok) driftOptions.baseline = store.entries;
  const storeFindings: Diagnostic[] = store.ok
    ? []
    : [
        {
          source: "drift",
          severity: "error",
          rule: "unreadable-baseline-store",
          message: store.error,
        },
      ];
  const drift = parsed.ok ? detectDrift(parsed.document, driftOptions) : undefined;

  const failed = {
    validation: !validation.valid || integrity.length > 0,
    drift:
      !store.ok ||
      (drift?.drifted.length ?? 0) > 0 ||
      (failsOn.contextChange && (drift?.contextChanged.length ?? 0) > 0),
    coverage: failsOn.coverage && coverage !== undefined && hasCoverageGap(coverage),
  };

  return {
    verdict: failed.validation || failed.drift || failed.coverage ? "fail" : "pass",
    strictness,
    schemaVersion: validation.schemaVersion,
    failed,
    drift: drift?.drifted ?? [],
    contextChanged: drift?.contextChanged ?? [],
    coverage: coverage
      ? {
          uncoveredGoals: coverage.uncoveredGoals,
          unverifiedRequirements: coverage.unverifiedRequirements,
          unimplementedRequirements: coverage.unimplementedRequirements,
          unimplementedApprovedRequirements: coverage.unimplementedApprovedRequirements,
          prematureImplementations: coverage.prematureImplementations,
          orphanRequirements: coverage.orphanRequirements,
        }
      : null,
    diagnostics: [
      ...validation.diagnostics,
      ...integrity,
      ...storeFindings,
      ...(drift?.diagnostics ?? []),
      ...(failed.coverage ? (coverage?.diagnostics ?? []) : []),
    ],
  };
}

/**
 * The five coverage gaps that count. A requirement that is not approved and has
 * no implementation is reported but is not a gap: only approved requirements
 * drive implementation (REQ-CORE-STATUS-AWARE).
 */
function hasCoverageGap(coverage: CoverageReport): boolean {
  return (
    coverage.uncoveredGoals.length > 0 ||
    coverage.unverifiedRequirements.length > 0 ||
    coverage.orphanRequirements.length > 0 ||
    coverage.unimplementedApprovedRequirements.length > 0 ||
    coverage.prematureImplementations.length > 0
  );
}

/**
 * @rqml/core: the canonical TypeScript/JavaScript engine for RQML.
 *
 * This entry is WASM-free. XSD validation lives behind the separate
 * `@rqml/core/validate` entry, and the gate's verdict, which includes it, behind
 * `@rqml/core/check`, so the libxml2 WASM runtime is only loaded by consumers
 * that actually validate.
 */

export * from "./model/types.js";
export type {
  Diagnostic,
  DiagnosticSeverity,
  DiagnosticSource,
  ValidationResult,
} from "./model/diagnostic.js";

export { parse, type ParseResult } from "./parse/parse.js";
export { serialize } from "./parse/serialize.js";

export { lint, type LintOptions, type Strictness } from "./lint/index.js";
export {
  citationsInField,
  isRetiredRecord,
  lintAdrReferences,
  type AdrReferenceOptions,
} from "./lint/adr.js";
export {
  declaredIdIndex,
  requirementIndex,
  resolveTrace,
  type ResolvedEdge,
  type ResolvedEndpoint,
  type TraceResolution,
} from "./trace/index.js";
export {
  impactOf,
  type ImpactedArtifact,
  type ImpactGroup,
  type ImpactReport,
  type ImpactStep,
} from "./trace/impact.js";
export { checkIntegrity } from "./analyze/integrity.js";
export {
  appendTraceEdge,
  removeTraceEdge,
  TRACE_TYPES,
  updateTraceEdge,
  type LinkRequest,
  type LinkResult,
  type RemoveTraceEdgeRequest,
  type RemoveTraceEdgeResult,
  type UpdateLinkRequest,
  type UpdateLinkResult,
} from "./edit/link.js";
export {
  MIGRATE_TARGET,
  migrateDocument,
  type MigrateResult,
} from "./edit/migrate.js";
export {
  formatConfidence,
  formatEndpointRef,
  parseEndpointRef,
  type EndpointParseResult,
} from "./trace/endpoint.js";

export {
  buildOutline,
  type DocumentOutline,
  type OutlineField,
  type OutlineNode,
  type OutlineRef,
} from "./export/outline.js";
export {
  outlineToMarkdown,
  toMarkdown,
  type MarkdownOptions,
} from "./export/markdown.js";
export { projectOutline, type ProjectionFilter } from "./export/project.js";
export {
  setStatus,
  STATUS_VALUES,
  type SetStatusRequest,
  type SetStatusResult,
  type StatusValue,
} from "./edit/status.js";
export {
  addElement,
  elementText,
  removeElement,
  replaceElement,
  type AddElementRequest,
  type ElementEditResult,
  type ElementPlace,
  type RemoveElementRequest,
  type ReplaceElementRequest,
} from "./edit/element.js";
export {
  addPackage,
  addRequirement,
  reviseRequirement,
  type AddPackageRequest,
  type AddRequirementRequest,
  type RequirementData,
  type ReviseRequirementRequest,
} from "./edit/requirement.js";
export {
  approvalGate,
  type GateFinding,
  type GateOptions,
  type GateVerdict,
} from "./analyze/gate.js";
export {
  extractArtifact,
  sliceToMarkdown,
  type ArtifactSlice,
  type SliceEdge,
} from "./export/extract.js";
export {
  SKELETON_KINDS,
  skeleton,
  skeletonSection,
  type SkeletonKind,
  type SkeletonOptions,
} from "./export/skeleton.js";
export {
  buildMatrix,
  matrixToMarkdown,
  type ImplementationStatus,
  type MatrixFilter,
  type MatrixRef,
  type MatrixReport,
  type MatrixRow,
  type MatrixSummary,
  type MatrixWarning,
  type VerificationStatus,
} from "./analyze/matrix.js";

export {
  BASELINE_PATH,
  canonicalJson,
  computeBaseline,
  computeCoverage,
  decodeBaselineEntry,
  detectDrift,
  encodeBaselineEntry,
  fragmentHashAt,
  fragmentMediaType,
  fragmentOf,
  hasDuplicateKeys,
  implementsLinks,
  loadBaseline,
  parseFragmentPointer,
  readBaselineStore,
  resolveJsonFragment,
  saveBaseline,
  type ArtifactCoverage,
  type ArtifactStatus,
  type BaselineEntry,
  type BaselineStore,
  type CoverageReport,
  type DriftBaseline,
  type DriftFinding,
  type DriftOptions,
  type DriftReport,
  type FragmentHash,
  type FragmentResolution,
  type ImplementsLink,
  type PrematureImplementation,
} from "./check/index.js";
export {
  declaredStrictness,
  isStrictnessLevel,
  resolveStrictness,
  STRICTNESS_LEVELS,
  strictnessInText,
  type DeclaredStrictness,
  type ResolvedStrictness,
  type StrictnessLevel,
} from "./check/strictness.js";

export {
  discoverSpecs,
  PREFERRED_SPEC_NAME,
  resolveGoverningSpec,
  type AmbiguousDir,
  type DiscoveredSpec,
  type DiscoverOptions,
  type DiscoveryReport,
  type ResolveOptions,
  type SpecResolution,
} from "./discover/discover.js";

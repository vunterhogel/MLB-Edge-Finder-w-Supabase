import { type ProbabilityEstimate, type Result } from "./types.js";
import { fail, isProbability, isToken, ok, timestampMs, validateEstimate } from "./validate.js";

export type SourceKind = "raw-implied" | "selected-book-no-vig" | "cross-book-consensus"
  | "raw-model" | "calibrated-model" | "manual" | "stress-test";
export type ValidationStatus = "validated" | "provisional" | "unvalidated";
export type DataQuality = "usable" | "degraded" | "unusable";

export interface ReferenceBook {
  readonly sportsbookId: string;
  /** Oldest contributing observation from this book. */
  readonly observedAt: string;
  readonly quoteIds?: readonly string[];
}
export interface ProbabilitySource {
  readonly sourceId: string;
  readonly selectionId: string;
  readonly kind: SourceKind;
  readonly estimate: ProbabilityEstimate;
  readonly generatedAt: string;
  readonly validationStatus: ValidationStatus;
  readonly quality: DataQuality;
  readonly dataQualityFlags: readonly string[];
  readonly referenceBooks?: readonly ReferenceBook[];
  readonly devigMethod?: string;
  readonly modelVersion?: string;
  readonly calibrationVersion?: string;
  readonly effectiveModelWeight?: number;
  /** Held-out promotion evidence, scoped by caller to this sport, market and conditioning. */
  readonly validationEvidenceId?: string;
  /** Price provenance for a selected-book estimate or raw implied baseline. */
  readonly selectedQuoteId?: string;
}

export function isMarketKind(kind: SourceKind): boolean {
  return kind === "cross-book-consensus" || kind === "selected-book-no-vig";
}

export function validateProbabilitySource(source: ProbabilitySource): Result<ProbabilitySource> {
  if (!source || !isToken(source.sourceId) || !isToken(source.selectionId) ||
      !["raw-implied", "selected-book-no-vig", "cross-book-consensus", "raw-model", "calibrated-model", "manual", "stress-test"].includes(source.kind) ||
      !["validated", "provisional", "unvalidated"].includes(source.validationStatus) ||
      !["usable", "degraded", "unusable"].includes(source.quality) ||
      !Array.isArray(source.dataQualityFlags) || !source.dataQualityFlags.every(isToken) ||
      ![source.modelVersion, source.calibrationVersion, source.validationEvidenceId, source.devigMethod,
        source.selectedQuoteId].every(value => value === undefined || isToken(value)) ||
      (source.effectiveModelWeight !== undefined && !isProbability(source.effectiveModelWeight))) {
    return fail("invalid-source", "Source identity, validation, quality and optional provenance must be valid.");
  }
  const generatedAt = timestampMs(source.generatedAt);
  if (generatedAt === null) return fail("invalid-time", "Source generation requires an ISO UTC timestamp.");
  const estimate = validateEstimate(source.estimate);
  if (estimate.status !== "ok") return estimate;
  const books = new Set<string>();
  if (source.referenceBooks !== undefined && !Array.isArray(source.referenceBooks)) {
    return fail("invalid-source", "Reference books must be an array.");
  }
  for (const reference of source.referenceBooks ?? []) {
    if (!reference || !isToken(reference.sportsbookId) || books.has(reference.sportsbookId) ||
        (reference.quoteIds !== undefined && (!Array.isArray(reference.quoteIds) || !reference.quoteIds.every(isToken)))) {
      return fail("invalid-source", "Reference books must be unique and have valid identifiers.");
    }
    const observedAt = timestampMs(reference.observedAt);
    if (observedAt === null || observedAt > generatedAt) {
      return fail("invalid-time", "Reference observations must be valid and precede or equal source generation.");
    }
    books.add(reference.sportsbookId);
  }

  if (isMarketKind(source.kind) &&
      (source.estimate.conditioning !== "given-decisive-outcome" || !isToken(source.devigMethod) ||
       (source.kind === "selected-book-no-vig" && (books.size !== 1 || !isToken(source.selectedQuoteId))) ||
       (source.kind === "cross-book-consensus" && books.size === 0))) {
    return fail("invalid-source", "Market estimates require decisive semantics and method and book provenance.");
  }
  if (source.kind === "raw-implied" &&
      (source.estimate.conditioning !== "given-decisive-outcome" || !isToken(source.selectedQuoteId))) {
    return fail("invalid-source", "A raw implied baseline requires decisive semantics and its quote ID.");
  }
  if ((source.kind === "raw-model" || source.kind === "calibrated-model") && !isToken(source.modelVersion)) {
    return fail("invalid-source", "A model source requires a model version.");
  }
  if (source.kind === "calibrated-model" && (!isToken(source.calibrationVersion) ||
      (source.validationStatus === "validated" && !isToken(source.validationEvidenceId)))) {
    return fail("invalid-source", "A calibrated model requires a calibration version and evidence when marked validated.");
  }
  return ok(source);
}

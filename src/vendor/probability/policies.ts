import { breakEven } from "./odds.js";
import { identifyQuote, validateSelection } from "./identity.js";
import { isMarketKind, validateProbabilitySource, type ProbabilitySource, type SourceKind } from "./provenance.js";
import type { Diagnostic, MarketQuote, Result, SelectionIdentity, Sport } from "./types.js";
import { fail, isToken, ok, timestampMs } from "./validate.js";

const candidateKinds = ["calibrated-model", "cross-book-consensus", "selected-book-no-vig"] as const;
type AutomaticKind = typeof candidateKinds[number];
export type ProbabilityMode = "auto" | "market-only" | "manual" | "odds-only" | "stress-test";

export interface ProbabilityPolicy {
  readonly policyId: string;
  readonly version: string;
  readonly maxMarketAgeMs: number;
  readonly maxModelAgeMs: number;
  readonly minimumConsensusBooks: number;
  readonly automaticOrder: Readonly<Record<Sport, readonly AutomaticKind[]>>;
}

export const DEFAULT_POLICY: ProbabilityPolicy = Object.freeze({
  policyId: "edge-finder-source-selection",
  version: "1.0.0",
  maxMarketAgeMs: 30 * 60 * 1000,
  maxModelAgeMs: 60 * 60 * 1000,
  minimumConsensusBooks: 2,
  automaticOrder: Object.freeze({
    NBA: Object.freeze(["calibrated-model", "cross-book-consensus", "selected-book-no-vig"] as const),
    NFL: Object.freeze(["calibrated-model", "selected-book-no-vig"] as const),
    NHL: Object.freeze(["calibrated-model", "selected-book-no-vig"] as const),
    MLB: Object.freeze(["calibrated-model", "selected-book-no-vig"] as const),
  }),
});
export interface PolicyContext {
  readonly asOf: string;
  readonly mode: ProbabilityMode;
  readonly selectedQuote?: MarketQuote;
  readonly overrideSourceId?: string;
}
export interface SourceSelection {
  readonly policyId: string;
  readonly policyVersion: string;
  readonly asOf: string;
  readonly mode: ProbabilityMode;
  readonly source: ProbabilitySource;
  readonly reason: "policy-priority" | "explicit-override";
}

function modeOrder(policy: ProbabilityPolicy, sport: Sport, mode: ProbabilityMode): readonly SourceKind[] {
  switch (mode) {
    case "auto": return policy.automaticOrder[sport];
    case "market-only": return sport === "NBA" ? ["cross-book-consensus", "selected-book-no-vig"]
      : ["selected-book-no-vig", "cross-book-consensus"];
    case "manual": return ["manual"];
    case "odds-only": return ["raw-implied"];
    case "stress-test": return ["stress-test"];
  }
}

function validatePolicy(policy: ProbabilityPolicy): boolean {
  return !!policy && isToken(policy.policyId) && isToken(policy.version) &&
    [policy.maxMarketAgeMs, policy.maxModelAgeMs].every(age => Number.isSafeInteger(age) && age >= 0) &&
    Number.isSafeInteger(policy.minimumConsensusBooks) && policy.minimumConsensusBooks >= 2 &&
    (["NBA", "NFL", "NHL", "MLB"] as const).every(sport => {
      const order = policy.automaticOrder?.[sport];
      return Array.isArray(order) && order.every(kind => candidateKinds.includes(kind)) &&
        new Set(order).size === order.length;
    });
}

function assess(
  source: ProbabilitySource, selection: SelectionIdentity, context: PolicyContext, asOf: number, policy: ProbabilityPolicy,
): readonly Diagnostic[] {
  const verified = validateProbabilitySource(source);
  if (verified.status !== "ok") return verified.diagnostics;
  if (source.selectionId !== selection.selectionId) return [{ code: "selection-mismatch", message: "Source belongs to another selection." }];
  const generatedAt = timestampMs(source.generatedAt)!;
  if (generatedAt > asOf) return [{ code: "future-source", message: "Source was generated after evaluation time." }];
  if (source.quality !== "usable") return [{ code: "low-quality", message: "Policy requires usable source quality." }];
  if (source.estimate.outcomes.win === null) return [{ code: "missing-input", message: "Source has no win probability." }];

  const market = isMarketKind(source.kind);
  const limit = market || source.kind === "raw-implied" ? policy.maxMarketAgeMs : policy.maxModelAgeMs;
  if (asOf - generatedAt > limit ||
      (source.referenceBooks ?? []).some(book => asOf - timestampMs(book.observedAt)! > policy.maxMarketAgeMs)) {
    return [{ code: "stale-source", message: "Source generation or a reference observation exceeds its age limit." }];
  }
  if (market && source.validationStatus === "unvalidated") {
    return [{ code: "policy-ineligible", message: "Market sources must be provisional or validated." }];
  }
  if (source.kind === "calibrated-model" && source.validationStatus !== "validated") {
    return [{ code: "policy-ineligible", message: "Calibrated model requires validated incremental evidence." }];
  }
  const quote = context.selectedQuote;
  if (source.kind === "cross-book-consensus") {
    if (source.referenceBooks!.length < policy.minimumConsensusBooks) {
      return [{ code: "insufficient-books", message: "Consensus has too few distinct reference books." }];
    }
    if (!quote?.sportsbookId) return [{ code: "missing-input", message: "Selected sportsbook is required to verify consensus exclusion." }];
    if (source.referenceBooks!.some(book => book.sportsbookId === quote.sportsbookId)) {
      return [{ code: "selected-book-in-consensus", message: "Consensus includes the selected sportsbook." }];
    }
  }
  if (source.kind === "selected-book-no-vig" || source.kind === "raw-implied") {
    if (!quote || source.selectedQuoteId !== quote.quoteId ||
        (source.kind === "selected-book-no-vig" && (quote.status !== "observed" ||
          source.referenceBooks![0]?.sportsbookId !== quote.sportsbookId ||
          timestampMs(source.referenceBooks![0].observedAt) !== timestampMs(quote.observedAt)))) {
      return [{ code: "invalid-source", message: "Source price provenance does not match the selected observation." }];
    }
    const observedAt = timestampMs(quote.observedAt)!;
    if (observedAt > generatedAt) {
      return [{ code: "invalid-time", message: "The selected quote was observed after source generation." }];
    }
    if (quote.status === "stale" || asOf - observedAt > policy.maxMarketAgeMs) {
      return [{ code: "stale-source", message: "The selected price observation is stale." }];
    }
    if (source.kind === "raw-implied") {
      if (quote.status === "unavailable") {
        return [{ code: "missing-input", message: "Raw implied baseline requires an available price." }];
      }
      const implied = breakEven(quote.odds);
      if (implied.status !== "ok" || source.estimate.kind !== "conditional" ||
          Math.abs(source.estimate.outcomes.win - implied.value.value) > 4 * Number.EPSILON * implied.value.value ||
          Math.abs(source.estimate.outcomes.loss - (1 - implied.value.value)) > 4 * Number.EPSILON * (1 - implied.value.value)) {
        return [{ code: "invalid-source", message: "Raw implied probabilities must match the selected quote." }];
      }
    }
  }
  return [];
}

export function selectProbabilitySource(
  selection: SelectionIdentity,
  sources: readonly ProbabilitySource[],
  context: PolicyContext,
  policy: ProbabilityPolicy = DEFAULT_POLICY,
): Result<SourceSelection> {
  const identity = validateSelection(selection);
  if (identity.status !== "ok") return identity;
  if (!validatePolicy(policy)) return fail("invalid-policy", "Invalid policy version, source order or credibility limits.");
  const asOf = timestampMs(context?.asOf);
  if (asOf === null) return fail("invalid-time", "Evaluation requires an explicit ISO UTC timestamp.");
  if (!["auto", "market-only", "manual", "odds-only", "stress-test"].includes(context.mode)) {
    return fail("invalid-policy", "Unknown source selection mode.");
  }
  if (context.selectedQuote !== undefined) {
    const quote = identifyQuote(context.selectedQuote);
    if (quote.status !== "ok") return quote;
    if (quote.value.quoteId !== context.selectedQuote.quoteId || quote.value.selectionId !== selection.selectionId) {
      return fail("selection-mismatch", "Selected quote does not match its canonical identity or selection.");
    }
    if (timestampMs(quote.value.observedAt)! > asOf) return fail("invalid-time", "Selected quote is after evaluation time.");
  }
  if (context.overrideSourceId !== undefined && !isToken(context.overrideSourceId)) {
    return fail("invalid-override", "Override source ID must be nonempty.");
  }
  if (!Array.isArray(sources) || sources.some(source => !source || !isToken(source.sourceId))) {
    return fail("invalid-source", "Source candidates must have source IDs.");
  }
  if (new Set(sources.map(source => source.sourceId)).size !== sources.length) {
    return fail("duplicate-source", "Candidate source IDs must be unique.");
  }

  const order = modeOrder(policy, selection.sport, context.mode);
  const override = context.overrideSourceId;
  const diagnostics: Diagnostic[] = [];
  const eligible = [...sources].sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
    .filter(source => override === undefined || source.sourceId === override)
    .filter(source => {
      const issues = assess(source, selection, context, asOf, policy);
      diagnostics.push(...issues.map(issue => ({ ...issue, sourceId: source.sourceId })));
      if (issues.length) return false;
      const overrideAuto = override !== undefined && context.mode === "auto" &&
        (source.kind === "cross-book-consensus" || source.kind === "selected-book-no-vig" ||
         source.kind === "calibrated-model" || source.kind === "manual");
      if (order.includes(source.kind) || overrideAuto) return true;
      diagnostics.push({ code: "mode-ineligible", sourceId: source.sourceId, message: "Source kind is outside the active mode or ranking." });
      return false;
    });
  // Stable ties retain ascending source ID. Explicit timestamps make ranking reproducible.
  eligible.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) ||
    timestampMs(b.generatedAt)! - timestampMs(a.generatedAt)!);
  const source = eligible[0];
  if (!source) {
    diagnostics.push(override === undefined
      ? { code: "no-eligible-source", message: "No eligible source is available in this mode." }
      : { code: "invalid-override", sourceId: override, message: "The requested override is absent or ineligible." });
    return { status: override === undefined ? "unavailable" : "invalid", diagnostics };
  }
  return ok({ policyId: policy.policyId, policyVersion: policy.version, mode: context.mode,
    asOf: context.asOf, source, reason: override === undefined ? "policy-priority" : "explicit-override" }, diagnostics);
}

export const OUTCOMES = Object.freeze(["win", "loss", "push", "void"] as const);
export type Outcome = typeof OUTCOMES[number];
export type Distribution = Readonly<Record<Outcome, number>>;
export type OutcomeValues = Readonly<Record<Outcome, number | null>>;
export type Conditioning = "unconditional" | "given-participation" | "given-decisive-outcome";

export type ProbabilityEstimate =
  | { readonly kind: "complete"; readonly conditioning: "unconditional"; readonly outcomes: Distribution }
  | { readonly kind: "conditional"; readonly conditioning: Exclude<Conditioning, "unconditional">; readonly outcomes: Distribution }
  | { readonly kind: "partial"; readonly conditioning: Conditioning; readonly outcomes: OutcomeValues };

export type CompleteEstimate = Extract<ProbabilityEstimate, { kind: "complete" }>;
export type Sport = "NBA" | "NFL" | "NHL" | "MLB";
export interface SettlementIdentity {
  readonly settlementRuleId: string;
  readonly ruleVersion: string;
}
export interface SelectionInput extends SettlementIdentity {
  readonly sport: Sport;
  readonly eventId: string;
  readonly marketType: string;
  readonly subjectId: string;
  readonly period: string;
  /** Canonical sporting scope, e.g. including-overtime. */
  readonly statisticScope: string;
  readonly side: string;
  readonly line?: number;
}
export interface SelectionIdentity extends SelectionInput {
  readonly propositionId: string;
  readonly selectionId: string;
}
export type Odds = { readonly format: "american" | "decimal"; readonly value: number };
export type QuoteInput = {
  readonly selectionId: string;
  readonly observedAt: string;
  readonly isLive: boolean;
} & (
  | { readonly status: "observed" | "stale"; readonly sportsbookId: string; readonly odds: Odds }
  | { readonly status: "manual" | "theoretical"; readonly sportsbookId?: string; readonly odds: Odds }
  | { readonly status: "unavailable"; readonly sportsbookId?: string; readonly odds?: never }
);
export type MarketQuote = QuoteInput & { readonly quoteId: string };

export type DiagnosticCode =
  | "invalid-identity" | "invalid-time" | "invalid-odds" | "invalid-market"
  | "invalid-probability" | "invalid-mass" | "invalid-estimate" | "missing-input"
  | "unsupported-settlement" | "settlement-mismatch"
  | "invalid-source" | "selection-mismatch" | "future-source" | "stale-source"
  | "low-quality" | "insufficient-books" | "selected-book-in-consensus"
  | "mode-ineligible" | "policy-ineligible" | "invalid-policy" | "invalid-override"
  | "duplicate-source" | "no-eligible-source"
  | "invalid-joint-input" | "invalid-dependence" | "infeasible-dependence"
  | "unresolved-dependence" | "independence-required" | "scenario-limit" | "numeric-roundoff"
  | "invalid-wager" | "invalid-portfolio" | "invalid-allocation" | "invalid-settlement"
  | "pricing-required" | "rule-unavailable" | "incompatible-wager" | "invalid-risk"
  | "allocation-search-limit" | "combination-limit" | "payoff-limit" | "arithmetic-overflow";
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly field?: string;
  readonly sourceId?: string;
  readonly wagerId?: string;
  readonly scenarioIndex?: number;
}
export type Result<T> =
  | { readonly status: "ok"; readonly value: T; readonly diagnostics: readonly Diagnostic[] }
  | { readonly status: "invalid" | "unavailable"; readonly diagnostics: readonly Diagnostic[] };

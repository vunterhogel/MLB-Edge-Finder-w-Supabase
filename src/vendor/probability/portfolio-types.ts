import type { Odds, Outcome, SettlementIdentity } from "./types.js";

export type TicketPrice =
  | { readonly status: "confirmed"; readonly odds: Odds; readonly sportsbookId: string; readonly observedAt: string; readonly quoteId?: string }
  | { readonly status: "manual" | "theoretical"; readonly odds: Odds }
  | { readonly status: "unavailable" | "incompatible" };

export interface ReducedPrice {
  /** Original leg order, including the distinction between push and void. */
  readonly outcomes: readonly Outcome[];
  readonly price: TicketPrice;
}
export interface ExplicitCashPayout {
  readonly outcomes: readonly Outcome[];
  /** Gross cash returned per unit staked, including stake where applicable. */
  readonly grossMultiplier: number;
}

export type WagerSettlement =
  | (SettlementIdentity & { readonly kind: "ordinary-straight" })
  | (SettlementIdentity & { readonly kind: "multiplicative-parlay";
      readonly legPrices: readonly { readonly selectionId: string; readonly price: TicketPrice }[] })
  | (SettlementIdentity & { readonly kind: "priced-reduction"; readonly reducedPrices: readonly ReducedPrice[] })
  | (SettlementIdentity & { readonly kind: "explicit-cash-table"; readonly entries: readonly ExplicitCashPayout[] })
  | (SettlementIdentity & { readonly kind: "unknown" });

export interface WagerDefinition {
  readonly wagerId: string;
  readonly selectionIds: readonly string[];
  readonly price: TicketPrice;
  readonly settlement: WagerSettlement;
}

export type PayoffBasis = "rule-determined" | "confirmed" | "calculated-from-confirmed" | "manual" | "theoretical" | "explicit-cash-table";
export type SettlementCell = {
  readonly appliedRule: SettlementIdentity;
  readonly remainingSelectionIds: readonly string[];
} & (
  | { readonly status: "settled"; readonly grossMultiplier: number; readonly basis: PayoffBasis }
  | { readonly status: "pricing-required" | "rule-unavailable" | "incompatible"; readonly grossMultiplier: null }
);

export interface PayoffMatrix {
  readonly selectionIds: readonly string[];
  readonly wagers: readonly Pick<WagerDefinition, "wagerId" | "selectionIds">[];
  readonly rows: readonly {
    readonly probability: number;
    readonly outcomes: readonly Outcome[];
    /** Positional cells aligned to wagers. */
    readonly cells: readonly SettlementCell[];
  }[];
}

export interface Allocation {
  readonly wagerId: string;
  readonly stake: number;
}

export interface PortfolioOptions {
  readonly confidence?: number;
  /** Monetary tolerance for per-scenario profit/loss sign. */
  readonly profitTolerance?: number;
  /** Only include scenarios satisfying all supplied conditions. Probabilities are reweighted. */
  readonly conditions?: readonly { readonly selectionId: string; readonly outcomes: readonly Outcome[] }[];
}

export interface PortfolioMetrics {
  readonly deployedStake: number;
  readonly expectedProfit: number;
  readonly expectedRoi: number;
  readonly probabilityOfProfit: number;
  readonly probabilityOfLoss: number;
  readonly probabilityOfBreakEven: number;
  readonly probabilityOfTotalLoss: number;
  readonly medianProfit: number;
  readonly profitStdDev: number;
  readonly worstCaseProfit: number;
  readonly worstCaseLoss: number;
  readonly risk: { readonly confidence: number; readonly valueAtRisk: number; readonly conditionalValueAtRisk: number };
  readonly hitCounts: readonly {
    readonly wins: number; readonly probability: number; readonly expectedProfit: number | null; readonly expectedRoi: number | null;
  }[];
  readonly exposure: readonly { readonly selectionId: string; readonly stake: number; readonly shareOfStake: number; readonly wagerCount: number }[];
  readonly ticketExpectations: readonly { readonly wagerId: string; readonly stake: number; readonly expectedProfit: number; readonly expectedRoi: number }[];
  readonly scenarios: readonly { readonly scenarioIndex: number; readonly probability: number; readonly netProfit: number }[];
  readonly conditioning: { readonly probability: number; readonly conditions: NonNullable<PortfolioOptions["conditions"]> };
  readonly payoffBases: readonly PayoffBasis[];
}

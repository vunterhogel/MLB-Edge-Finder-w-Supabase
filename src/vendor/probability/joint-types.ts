import type { CompleteEstimate, Outcome, SelectionIdentity } from "./types.js";

export interface JointMarginal {
  readonly selection: SelectionIdentity;
  readonly estimate: CompleteEstimate;
}

export interface JointScenario {
  /** Positional outcomes aligned to JointDistribution.selectionIds. */
  readonly outcomes: readonly Outcome[];
  readonly probability: number;
}
export interface JointDistribution {
  readonly selectionIds: readonly string[];
  readonly scenarios: readonly JointScenario[];
}

export interface DependenceProvenance {
  readonly version: string;
  readonly evidenceId?: string;
  readonly validatedAt?: string;
  readonly trainingStart: string;
  readonly trainingEnd: string;
  readonly uniqueGames: number;
  readonly effectiveSampleSize?: number;
  readonly shrinkageFactor?: number;
  readonly validationStatus: "unvalidated" | "provisional" | "validated";
}

export interface DependenceEstimate extends DependenceProvenance {
  readonly relationshipType: string;
  readonly selectionA: string;
  readonly selectionB: string;
  readonly method: "binary-outcomes" | "standardized-residuals" | "conditional-model" | "shared-simulation";
  readonly coefficient: number;
  readonly lowerBound?: number;
  readonly upperBound?: number;
}

export type PairConstraint = "a-win-implies-b-win" | "b-win-implies-a-win" | "mutually-exclusive-wins" | "shared-void";

export type PairModel =
  | { readonly kind: "exact-binary"; readonly relation: Exclude<PairConstraint, "shared-void"> }
  | { readonly kind: "binary-correlation"; readonly estimate: DependenceEstimate }
  | { readonly kind: "binary-sensitivity"; readonly jointWin: number }
  | { readonly kind: "joint-table"; readonly basis: "explicit-scenario"; readonly cells: readonly JointScenario[] }
  | { readonly kind: "joint-table"; readonly basis: "validated-estimate"; readonly provenance: DependenceProvenance; readonly cells: readonly JointScenario[] };

export type EventDependence =
  | { readonly kind: "shared-statistic"; readonly eventId: string }
  | { readonly kind: "pair"; readonly eventId: string; readonly selectionIds: readonly [string, string]; readonly model: PairModel;
      readonly constraints?: readonly PairConstraint[] };

export interface JointOptions {
  readonly asOf: string;
  readonly crossEvent?: "assume-independent";
  readonly eventDependence?: readonly EventDependence[];
  readonly maxScenarios?: number;
}

export interface JointResult extends JointDistribution {
  readonly asOf: string;
  readonly assumptions: readonly { readonly eventIds: readonly string[]; readonly method: string;
    readonly evidenceId?: string; readonly version?: string; readonly provenance?: DependenceProvenance;
    readonly constraints?: readonly PairConstraint[] }[];
}

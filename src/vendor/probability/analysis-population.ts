import type { JointMarginal } from "./joint-types.js";
import type { ProbabilityEstimate, Result, SelectionIdentity } from "./types.js";
import { fail, isProbability, ok, validateEstimate } from "./validate.js";

export type AnalysisPopulation = { readonly kind: "unconditional" } | {
  readonly kind: "all-legs-play";
  /** Use the scenario assumption only when sources supply individual conditional estimates. */
  readonly basis: "common-cohort-estimates" | "assume-individual-conditions-represent-cohort";
};

export interface AllPlayInput {
  readonly selection: SelectionIdentity;
  readonly estimate: ProbabilityEstimate;
  /** Required for a decisive estimate when only the within-decisive split is known. */
  readonly pushGivenAllPlay?: number | null;
  readonly voidGivenAllPlay?: number | null;
}

export type CardPopulationInput =
  | { readonly kind: "unconditional"; readonly marginals: readonly JointMarginal[] }
  | (Extract<AnalysisPopulation, { kind: "all-legs-play" }> & { readonly selections: readonly AllPlayInput[] });

export function resolveCardPopulation(input: CardPopulationInput): Result<{
  readonly population: AnalysisPopulation; readonly marginals: readonly JointMarginal[];
}> {
  if (input?.kind === "unconditional") return ok({ population: { kind: "unconditional" }, marginals: input.marginals });
  if (input?.kind !== "all-legs-play" || !Array.isArray(input.selections) ||
      !["common-cohort-estimates", "assume-individual-conditions-represent-cohort"].includes(input.basis)) {
    return fail("invalid-joint-input", "Choose an explicit supported analysis population.");
  }
  const marginals: JointMarginal[] = [];
  for (const item of input.selections as readonly AllPlayInput[]) {
    if (!item) return fail("invalid-joint-input", "Conditional card input is missing.");
    const { selection, estimate, pushGivenAllPlay: push, voidGivenAllPlay: voidMass } = item;
    const checked = validateEstimate(estimate);
    if (checked.status !== "ok") return checked;
    const scoped = (message: string) => fail("missing-input", message, "unavailable", selection?.selectionId);
    if (estimate.kind === "partial") return scoped("The all-play outcome distribution still contains unknown mass.");
    if (estimate.kind !== "conditional") {
      return fail("invalid-estimate", "All-play mode requires an explicit conditional estimate, even for game lines in the cohort.");
    }
    let outcomes = estimate.outcomes;
    if (estimate.conditioning === "given-decisive-outcome") {
      if ((push != null && !isProbability(push)) || (voidMass != null && !isProbability(voidMass))) {
        return fail("invalid-probability", "Active push and void masses must be in [0, 1].");
      }
      if (push == null || voidMass == null) return scoped("Supply active push and active void mass or an explicit verified zero.");
      if (push + voidMass > 1) return fail("invalid-mass", "Active push and void mass exceed one.");
      const decisive = 1 - (push + voidMass);
      outcomes = { win: decisive * outcomes.win, loss: decisive * outcomes.loss, push, void: voidMass };
    } else if (push !== undefined || voidMass !== undefined) {
      return fail("invalid-estimate", "A full given-participation estimate already specifies active refunds.");
    }
    // Complete relative to the analysis population. The public result keeps the population label.
    marginals.push({ selection, estimate: { kind: "complete", conditioning: "unconditional", outcomes } });
  }
  return ok({ population: { kind: "all-legs-play", basis: input.basis }, marginals });
}

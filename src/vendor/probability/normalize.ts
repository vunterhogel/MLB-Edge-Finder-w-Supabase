import type { CompleteEstimate, Distribution, ProbabilityEstimate, Result, SelectionIdentity, SettlementIdentity } from "./types.js";
import { validateSelection } from "./identity.js";
import { fail, isProbability, ok, validateEstimate } from "./validate.js";

export interface DnpNormalization {
  readonly settlement: SettlementIdentity & { readonly nonParticipation: "refund" };
  readonly participation: number | null;
  /** Only applicable to a given-decisive estimate. Zero requires explicit evidence. */
  readonly pushGivenParticipation?: number | null;
  readonly voidGivenParticipation?: number | null;
}

/** All active outcomes must refer to the same population, selection and grading rules. */
export function normalizeDnpRefund(
  selection: SelectionIdentity,
  estimate: ProbabilityEstimate,
  input: DnpNormalization,
): Result<CompleteEstimate> {
  const identity = validateSelection(selection);
  if (identity.status !== "ok") return identity;
  const validated = validateEstimate(estimate);
  if (validated.status !== "ok") return validated;
  if (estimate.conditioning === "unconditional") {
    return fail("invalid-estimate", "DNP normalization requires a conditional estimate.");
  }
  if (input?.settlement?.nonParticipation !== "refund") {
    return fail("unsupported-settlement", "An explicit DNP-refund rule is required.");
  }
  if (input.settlement.settlementRuleId !== selection.settlementRuleId ||
      input.settlement.ruleVersion !== selection.ruleVersion) {
    return fail("settlement-mismatch", "The DNP assumption must match the selection grading rule and version.");
  }
  const { participation, pushGivenParticipation: push, voidGivenParticipation: voidMass } = input;
  if (participation !== null && !isProbability(participation)) {
    return fail("invalid-probability", "Participation requires a probability or an explicit null.", "invalid", "participation");
  }

  let active: Distribution | undefined;
  if (estimate.conditioning === "given-participation") {
    if (push !== undefined || voidMass !== undefined) {
      return fail("invalid-estimate", "A given-participation estimate owns its push and void values.");
    }
    if (estimate.kind === "conditional") active = estimate.outcomes;
  } else {
    for (const value of [push, voidMass]) {
      if (value !== null && value !== undefined && !isProbability(value)) {
        return fail("invalid-probability", "Active refund probabilities must be from 0 to 1.");
      }
    }
    if (isProbability(push) && isProbability(voidMass)) {
      const refund = push + voidMass;
      if (refund > 1) return fail("invalid-mass", "Push and active void mass exceed one.");
      if (refund === 1) {
        // A decisive conditional is irrelevant on this zero-mass branch.
        active = { win: 0, loss: 0, push, void: voidMass };
      } else if (estimate.kind === "conditional") {
        active = { win: (1 - refund) * estimate.outcomes.win, loss: (1 - refund) * estimate.outcomes.loss,
          push, void: voidMass };
      }
    }
  }
  if (participation === null) {
    return fail("missing-input", "Participation is unknown.", "unavailable", "participation");
  }
  if (participation === 0) {
    return ok({ kind: "complete", conditioning: "unconditional", outcomes: { win: 0, loss: 0, push: 0, void: 1 } });
  }
  if (active === undefined) {
    return fail("missing-input", "The active outcome distribution is unresolved.", "unavailable");
  }
  const result: CompleteEstimate = {
    kind: "complete",
    conditioning: "unconditional",
    outcomes: {
      win: participation * active.win,
      loss: participation * active.loss,
      push: participation * active.push,
      void: 1 - participation + participation * active.void,
    },
  };
  const check = validateEstimate(result);
  return check.status === "ok" ? ok(result) : check;
}

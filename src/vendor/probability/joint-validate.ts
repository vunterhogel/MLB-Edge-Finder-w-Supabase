import type { JointDistribution, JointMarginal } from "./joint-types.js";
import { validateSelection } from "./identity.js";
import { OUTCOMES, type Outcome, type Result } from "./types.js";
import { fail, isProbability, ok, validateEstimate, MASS_TOLERANCE } from "./validate.js";

export function collectMarginals(marginals: readonly JointMarginal[]): Result<Map<string, JointMarginal>> {
  if (!Array.isArray(marginals) || marginals.length === 0) {
    return fail("invalid-joint-input", "At least one selection marginal is required.");
  }
  const byId = new Map<string, JointMarginal>();
  for (const marginal of marginals) {
    const identity = validateSelection(marginal?.selection);
    if (identity.status !== "ok") return identity;
    const check = validateEstimate(marginal.estimate);
    if (check.status !== "ok") return check;
    if (marginal.estimate.kind !== "complete") {
      return fail("missing-input", "Exact joint scenarios require complete unconditional marginals.", "unavailable");
    }
    const id = marginal.selection.selectionId;
    const previous = byId.get(id);
    if (previous && OUTCOMES.some(outcome => previous.estimate.outcomes[outcome] !== marginal.estimate.outcomes[outcome])) {
      return fail("infeasible-dependence", "Repeated selection identity carries conflicting marginals.", "invalid", id);
    }
    byId.set(id, marginal);
  }
  return ok(byId);
}

/** Kahan addition protects validation from error accumulating over many scenarios. */
function accumulator() {
  let total = 0;
  let residual = 0;
  return {
    add(value: number) {
      const adjusted = value - residual;
      const next = total + adjusted;
      residual = (next - total) - adjusted;
      total = next;
    },
    value: () => total,
  };
}

export function validateJointDistribution(distribution: JointDistribution, marginals: readonly JointMarginal[]): Result<JointDistribution> {
  const collected = collectMarginals(marginals);
  if (collected.status !== "ok") return collected;
  const { value: byId } = collected;
  if (!distribution || !Array.isArray(distribution.selectionIds) || !Array.isArray(distribution.scenarios) ||
      distribution.selectionIds.length !== byId.size || new Set(distribution.selectionIds).size !== byId.size ||
      distribution.selectionIds.some(id => !byId.has(id)) || distribution.scenarios.length === 0) {
    return fail("invalid-joint-input", "Scenario columns must identify each unique selection exactly once.");
  }

  const total = accumulator();
  const columns = distribution.selectionIds.map(() => new Map(OUTCOMES.map(outcome => [outcome, accumulator()])));
  const seen = new Set<string>();
  for (const scenario of distribution.scenarios) {
    if (!scenario || !isProbability(scenario.probability) || !Array.isArray(scenario.outcomes) ||
        scenario.outcomes.length !== columns.length) {
      return fail("invalid-joint-input", "Every scenario must have bounded mass and one outcome per column.");
    }
    const outcomes: readonly Outcome[] = scenario.outcomes;
    for (let i = 0; i < columns.length; i++) {
      const counter = columns[i]!.get(outcomes[i]!);
      if (!counter) return fail("invalid-joint-input", "Scenario carries an unknown outcome.");
      counter.add(scenario.probability);
    }
    const key = outcomes.join(",");
    if (seen.has(key)) return fail("invalid-joint-input", "Duplicate scenario rows must be aggregated before validation.");
    seen.add(key);
    total.add(scenario.probability);
  }
  if (Math.abs(total.value() - 1) > MASS_TOLERANCE) {
    return fail("invalid-mass", "Joint scenario mass must sum to one.");
  }
  for (const [i, id] of distribution.selectionIds.entries()) {
    const expected = byId.get(id)!.estimate.outcomes;
    if (OUTCOMES.some(outcome => Math.abs(columns[i]!.get(outcome)!.value() - expected[outcome]) > MASS_TOLERANCE)) {
      return fail("infeasible-dependence", "Joint scenarios must reproduce every supplied marginal.", "invalid", id);
    }
  }
  return ok(distribution);
}

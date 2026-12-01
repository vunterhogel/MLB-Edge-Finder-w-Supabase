import type { JointDistribution, JointMarginal } from "./joint-types.js";
import type { PayoffBasis, WagerDefinition } from "./portfolio-types.js";
import { buildPayoffMatrix } from "./payoff.js";
import { OUTCOMES, type Result } from "./types.js";
import { fail, isToken, MASS_TOLERANCE, ok } from "./validate.js";

export interface TicketExpectationInput {
  readonly wager: WagerDefinition;
  readonly stake: number;
  readonly distribution: JointDistribution;
  readonly marginals: readonly JointMarginal[];
}

/** The caller attests that all ticket distributions describe the same evaluation population. */
export function evaluatePortfolioExpectation(
  tickets: readonly TicketExpectationInput[],
): Result<{
  readonly deployedStake: number;
  readonly expectedProfit: number;
  readonly expectedRoi: number;
  readonly tickets: readonly {
    readonly wagerId: string; readonly expectedProfit: number; readonly payoffBases: readonly PayoffBasis[];
  }[];
}> {
  const seen = new Set<string>();
  const shared = new Map<string, JointMarginal["estimate"]["outcomes"]>();
  const expectations: { wagerId: string; expectedProfit: number; payoffBases: PayoffBasis[] }[] = [];
  let deployedStake = 0;
  let expectedProfit = 0;
  if (!Array.isArray(tickets)) return fail("invalid-allocation", "Provide a list of individually modeled wagers.");
  for (const input of tickets as readonly TicketExpectationInput[]) {
    if (!input) return fail("invalid-allocation", "Every expectation input requires a wager and stake.");
    const { wager, stake, distribution, marginals } = input;
    if (!wager || !isToken(wager.wagerId) || seen.has(wager.wagerId) || !Number.isFinite(stake) || stake < 0) {
      return fail("invalid-allocation", "Wagers must be distinct with finite nonnegative stakes.");
    }
    seen.add(wager.wagerId);
    if (stake === 0) continue;
    const matrix = buildPayoffMatrix(distribution, marginals, [wager]);
    if (matrix.status !== "ok") return matrix;
    if (matrix.value.selectionIds.length !== wager.selectionIds.length) {
      return fail("selection-mismatch", "An individual ticket distribution must cover exactly its legs.", "invalid", wager.wagerId);
    }
    for (const { selection, estimate } of marginals) {
      const previous = shared.get(selection.selectionId);
      if (previous && OUTCOMES.some(outcome => Math.abs(previous[outcome] - estimate.outcomes[outcome]) > MASS_TOLERANCE)) {
        return fail("infeasible-dependence", "Ticket distributions disagree on a shared selection marginal.", "invalid", selection.selectionId);
      }
      shared.set(selection.selectionId, estimate.outcomes);
    }
    if (matrix.diagnostics.length) return { status: "unavailable", diagnostics: matrix.diagnostics };
    const bases = new Set<PayoffBasis>();
    let mass = 0;
    let weightedProfit = 0;
    for (const row of matrix.value.rows) {
      if (row.probability === 0) continue;
      const cell = row.cells[0]!;
      if (cell.status !== "settled") return fail("invalid-portfolio", "Ticket payoff is unresolved.");
      bases.add(cell.basis);
      weightedProfit += (stake * (cell.grossMultiplier - 1)) * row.probability;
      mass += row.probability;
    }
    const profit = weightedProfit / mass;
    expectations.push({ wagerId: wager.wagerId, expectedProfit: profit, payoffBases: [...bases].sort() });
    deployedStake += stake;
    expectedProfit += profit;
  }
  if (deployedStake === 0) return fail("invalid-allocation", "A positive total stake is required.");
  const expectedRoi = expectedProfit / deployedStake;
  if (![deployedStake, expectedProfit, expectedRoi].every(Number.isFinite)) {
    return fail("arithmetic-overflow", "Expected portfolio return exceeds numeric range.");
  }
  return ok({ deployedStake, expectedProfit, expectedRoi, tickets: expectations });
}

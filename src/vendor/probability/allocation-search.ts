import { resolveCardPopulation, type CardPopulationInput } from "./analysis-population.js";
import { buildJointScenarios, DEFAULT_MAX_SCENARIOS } from "./joint.js";
import type { JointOptions } from "./joint-types.js";
import { buildPayoffMatrix, DEFAULT_MAX_PAYOFF_CELLS } from "./payoff.js";
import { evaluatePortfolio } from "./portfolio.js";
import type { Allocation, PayoffMatrix, PortfolioMetrics, PortfolioOptions, WagerDefinition } from "./portfolio-types.js";
import type { Result } from "./types.js";
import { fail, ok } from "./validate.js";

export type AllocationObjective = "expected-profit" | "probability-of-profit" | "minimum-tail-loss";

export interface AllocationSearchOptions {
  readonly objective: AllocationObjective;
  readonly budgetTicks: number;
  readonly stakePerTick: number;
  readonly maxTicksPerTicket?: number;
  readonly minFundedTickets?: number;
  readonly maxCandidates?: number;
  readonly shortlistSize?: number;
  readonly maxProbabilityOfTotalLoss?: number;
  readonly maxConditionalValueAtRisk?: number;
  readonly risk?: Pick<PortfolioOptions, "confidence" | "profitTolerance">;
}

export interface RankedAllocation {
  readonly allocations: readonly Allocation[];
  readonly expectedProfit: number;
  readonly expectedRoi: number;
  readonly probabilityOfProfit: number;
  readonly probabilityOfTotalLoss: number;
  readonly conditionalValueAtRisk: number;
}

export interface AllocationShortlist {
  readonly objective: AllocationObjective;
  readonly population?: import("./analysis-population.js").AnalysisPopulation;
  readonly method: "exhaustive-stake-grid";
  readonly evaluated: number;
  readonly feasible: number;
  readonly ranked: readonly RankedAllocation[];
}

function toEntry(allocations: readonly Allocation[], metrics: PortfolioMetrics): RankedAllocation {
  return { allocations, expectedProfit: metrics.expectedProfit, expectedRoi: metrics.expectedRoi,
    probabilityOfProfit: metrics.probabilityOfProfit, probabilityOfTotalLoss: metrics.probabilityOfTotalLoss,
    conditionalValueAtRisk: metrics.risk.conditionalValueAtRisk };
}

function better(objective: AllocationObjective, a: RankedAllocation, b: RankedAllocation): number {
  const score = objective === "minimum-tail-loss" ? a.conditionalValueAtRisk - b.conditionalValueAtRisk
    : objective === "probability-of-profit" ? b.probabilityOfProfit - a.probabilityOfProfit
    : b.expectedProfit - a.expectedProfit;
  return score || b.expectedProfit - a.expectedProfit || a.conditionalValueAtRisk - b.conditionalValueAtRisk ||
    a.probabilityOfTotalLoss - b.probabilityOfTotalLoss;
}

/** Enumerates the full declared stake grid or returns unavailable without claiming optimality. */
export function searchAllocations(matrix: PayoffMatrix, options: AllocationSearchOptions): Result<AllocationShortlist> {
  if (!matrix || !Array.isArray(matrix.wagers) || !Array.isArray(matrix.rows) || !options) {
    return fail("invalid-portfolio", "Allocation search requires an exact payoff matrix and declared stake grid.");
  }
  const { budgetTicks, stakePerTick, objective } = options;
  const n = matrix.wagers.length;
  const maxTicks = options.maxTicksPerTicket ?? budgetTicks;
  const minFunded = options.minFundedTickets ?? 1;
  const shortlistSize = options.shortlistSize ?? 5;
  const limit = Math.min(options.maxCandidates ?? 5_000, Math.floor(2_000_000 / Math.max(1, matrix.rows.length * n)));
  const totalLossCap = options.maxProbabilityOfTotalLoss;
  const tailCap = options.maxConditionalValueAtRisk;
  if (!["expected-profit", "probability-of-profit", "minimum-tail-loss"].includes(objective) ||
      ![budgetTicks, maxTicks, minFunded, shortlistSize, options.maxCandidates ?? 5_000].every(value => Number.isSafeInteger(value) && value > 0) ||
      !Number.isFinite(stakePerTick) || stakePerTick <= 0 || n < 1 ||
      !Number.isFinite(stakePerTick * budgetTicks) ||
      (totalLossCap !== undefined && (!Number.isFinite(totalLossCap) || totalLossCap < 0 || totalLossCap > 1)) ||
      (tailCap !== undefined && !Number.isFinite(tailCap))) {
    return fail("invalid-allocation", "Use valid positive stake ticks, objective and risk constraints.");
  }
  if (n > 24 || budgetTicks > 500 || limit < 1) {
    return fail("allocation-search-limit", "The exact search grid exceeds the prototype's workload bound.", "unavailable");
  }
  if (minFunded > Math.min(n, budgetTicks) || maxTicks * n < budgetTicks) {
    return ok({ objective, method: "exhaustive-stake-grid", evaluated: 0, feasible: 0, ranked: [] });
  }
  const candidates: number[][] = [];
  const ticks: number[] = [];
  function enumerate(i: number, remaining: number, funded: number): boolean {
    if (funded + Math.min(n - i, remaining) < minFunded) return true;
    if (i === n) {
      if (remaining === 0) candidates.push([...ticks]);
      return candidates.length <= limit;
    }
    const minimum = Math.max(0, remaining - (n - i - 1) * maxTicks);
    for (let size = minimum; size <= Math.min(maxTicks, remaining); size++) {
      ticks[i] = size;
      if (!enumerate(i + 1, remaining - size, funded + Number(size > 0))) return false;
    }
    return true;
  }
  if (!enumerate(0, budgetTicks, 0)) {
    return fail("allocation-search-limit", "The entire stake grid would exceed the search limit. Use fewer tickets or coarser stakes.", "unavailable");
  }
  const ranked: RankedAllocation[] = [];
  let feasible = 0;
  let evaluated = 0;
  for (const candidate of candidates) {
    const allocations = candidate.flatMap((size, i) => size > 0
      ? [{ wagerId: matrix.wagers[i]!.wagerId, stake: size * stakePerTick }] : []);
    const result = evaluatePortfolio(matrix, allocations, options.risk);
    if (result.status !== "ok") return result;
    evaluated++;
    const stats = result.value;
    if ((totalLossCap !== undefined && stats.probabilityOfTotalLoss > totalLossCap) ||
        (tailCap !== undefined && stats.risk.conditionalValueAtRisk > tailCap)) continue;
    feasible++;
    ranked.push(toEntry(allocations, stats));
    ranked.sort((a, b) => better(objective, a, b));
    if (ranked.length > shortlistSize) ranked.pop();
  }
  return ok({ objective, method: "exhaustive-stake-grid", evaluated, feasible, ranked });
}

export function rankCardAllocations(input: CardPopulationInput, wagers: readonly WagerDefinition[],
  jointOptions: JointOptions, searchOptions: AllocationSearchOptions): Result<AllocationShortlist> {
  if (!Array.isArray(wagers) || wagers.length === 0 || wagers.length > 24) {
    return fail("allocation-search-limit", "The exact stake grid needs between 1 and 24 candidate tickets.", "unavailable");
  }
  const resolved = resolveCardPopulation(input);
  if (resolved.status !== "ok") return resolved;
  const { marginals, population } = resolved.value;
  const cap = Math.min(jointOptions.maxScenarios ?? DEFAULT_MAX_SCENARIOS, Math.floor(DEFAULT_MAX_PAYOFF_CELLS / wagers.length));
  const joint = buildJointScenarios(marginals, { ...jointOptions, maxScenarios: cap });
  if (joint.status !== "ok") return joint;
  const matrix = buildPayoffMatrix(joint.value, marginals, wagers);
  if (matrix.status !== "ok") return matrix;
  const ranked = searchAllocations(matrix.value, searchOptions);
  return ranked.status === "ok" ? ok({ ...ranked.value, population }, joint.diagnostics) : ranked;
}

import type { Allocation, PayoffBasis, PayoffMatrix, PortfolioMetrics, PortfolioOptions, SettlementCell } from "./portfolio-types.js";
import { OUTCOMES, type Diagnostic, type Result } from "./types.js";
import { fail, isProbability, isToken, MASS_TOLERANCE, ok } from "./validate.js";

const settlementStatuses = ["settled", "pricing-required", "rule-unavailable", "incompatible"] as const;
const payoffBases = ["rule-determined", "confirmed", "calculated-from-confirmed", "manual", "theoretical", "explicit-cash-table"] as const;

function addCompensated(accumulator: { sum: number; error: number }, value: number): void {
  const adjusted = value - accumulator.error;
  const sum = accumulator.sum + adjusted;
  accumulator.error = (sum - accumulator.sum) - adjusted;
  accumulator.sum = sum;
}

function validateMatrix(matrix: PayoffMatrix): boolean {
  if (!matrix || !Array.isArray(matrix.selectionIds) || matrix.selectionIds.length === 0 ||
      !matrix.selectionIds.every(isToken) || new Set(matrix.selectionIds).size !== matrix.selectionIds.length ||
      !Array.isArray(matrix.wagers) || matrix.wagers.length === 0 ||
      !Array.isArray(matrix.rows) || matrix.rows.length === 0) return false;
  const ids = new Set(matrix.selectionIds);
  const wagerIds = new Set<string>();
  for (const wager of matrix.wagers) {
    if (!wager || !isToken(wager.wagerId) || wagerIds.has(wager.wagerId) ||
        !Array.isArray(wager.selectionIds) || wager.selectionIds.length === 0 ||
        new Set(wager.selectionIds).size !== wager.selectionIds.length ||
        !wager.selectionIds.every((id: string) => ids.has(id))) return false;
    wagerIds.add(wager.wagerId);
  }
  const mass = { sum: 0, error: 0 };
  for (const row of matrix.rows) {
    if (!row || !isProbability(row.probability) || !Array.isArray(row.outcomes) ||
        row.outcomes.length !== ids.size || !Array.isArray(row.cells) || row.cells.length !== wagerIds.size) return false;
    for (const outcome of row.outcomes) if (!OUTCOMES.includes(outcome)) return false;
    for (const cell of row.cells as readonly SettlementCell[]) {
      if (!cell || !settlementStatuses.includes(cell.status)) return false;
      if (cell.status === "settled") {
        if (!Number.isFinite(cell.grossMultiplier) || cell.grossMultiplier < 0 || !payoffBases.includes(cell.basis)) return false;
      } else if (cell.grossMultiplier !== null) return false;
    }
    addCompensated(mass, row.probability);
  }
  return Math.abs(mass.sum - 1) <= MASS_TOLERANCE;
}

function lossTail(
  scenarios: PortfolioMetrics["scenarios"], confidence: number,
): { valueAtRisk: number; conditionalValueAtRisk: number } {
  const cumulative = { sum: 0, error: 0 };
  let valueAtRisk = -scenarios[0]!.netProfit;
  for (let i = scenarios.length - 1; i >= 0; i--) {
    const row = scenarios[i]!;
    addCompensated(cumulative, row.probability);
    if (cumulative.sum >= confidence) {
      valueAtRisk = -row.netProfit;
      break;
    }
  }
  const tail = 1 - confidence;
  let remaining = tail;
  const mean = { sum: 0, error: 0 };
  for (const row of scenarios) {
    const mass = Math.min(remaining, row.probability);
    addCompensated(mean, -row.netProfit * (mass / tail));
    remaining -= mass;
    if (remaining <= 0) break;
  }
  return { valueAtRisk: valueAtRisk || 0, conditionalValueAtRisk: mean.sum || 0 };
}

function median(scenarios: PortfolioMetrics["scenarios"]): number {
  const cumulative = { sum: 0, error: 0 };
  for (const row of scenarios) {
    addCompensated(cumulative, row.probability);
    if (cumulative.sum >= .5) return row.netProfit;
  }
  return scenarios.at(-1)!.netProfit;
}

export function evaluatePortfolio(
  matrix: PayoffMatrix, allocations: readonly Allocation[], options: PortfolioOptions = {},
): Result<PortfolioMetrics> {
  if (!validateMatrix(matrix)) return fail("invalid-portfolio", "Payoff matrix structure, cash multipliers or probability mass is invalid.");
  if (!Array.isArray(allocations)) return fail("invalid-allocation", "Provide a ticket allocation list.");
  const { confidence = .95, profitTolerance = 0, conditions = [] } = options;
  if (!isProbability(confidence) || confidence === 0 || confidence === 1 ||
      !Number.isFinite(profitTolerance) || profitTolerance < 0) {
    return fail("invalid-risk", "Confidence must be strictly between zero and one. Profit tolerance must be finite and nonnegative.");
  }
  const columns = new Map(matrix.selectionIds.map((id, index) => [id, index]));
  if (!Array.isArray(conditions) || new Set(conditions.map(condition => condition?.selectionId)).size !== conditions.length ||
      conditions.some(condition => !condition || !columns.has(condition.selectionId) ||
        !Array.isArray(condition.outcomes) || condition.outcomes.length === 0 ||
        new Set(condition.outcomes).size !== condition.outcomes.length ||
        [...condition.outcomes].some(outcome => !OUTCOMES.includes(outcome)))) {
    return fail("invalid-portfolio", "Conditions must use distinct scenario selections and explicit recognized outcomes.");
  }

  const wagerColumns = new Map(matrix.wagers.map((wager, index) => [wager.wagerId, index]));
  const stakes = new Map<string, number>();
  for (const allocation of allocations) {
    if (!allocation || !wagerColumns.has(allocation.wagerId) || stakes.has(allocation.wagerId) ||
        !Number.isFinite(allocation.stake) || allocation.stake < 0) {
      return fail("invalid-allocation", "Allocations must identify unique known wagers with finite nonnegative stakes.");
    }
    stakes.set(allocation.wagerId, allocation.stake);
  }
  const funded = matrix.wagers.flatMap((wager, index) => {
    const stake = stakes.get(wager.wagerId) ?? 0;
    return stake > 0 ? [{ ...wager, stake, index, expectation: { sum: 0, error: 0 } }] : [];
  });
  const deployedStake = funded.reduce((sum, wager) => sum + wager.stake, 0);
  if (!Number.isFinite(deployedStake) || deployedStake <= 0) {
    return fail("invalid-allocation", "A positive finite total stake is required.");
  }

  const included = matrix.rows.flatMap((row, scenarioIndex) => row.probability > 0 &&
    conditions.every(condition => condition.outcomes.includes(row.outcomes[columns.get(condition.selectionId)!]!))
    ? [{ ...row, scenarioIndex }] : []);
  const mass = { sum: 0, error: 0 };
  for (const row of included) addCompensated(mass, row.probability);
  if (mass.sum === 0) return fail("missing-input", "Conditioning event has zero modeled probability.", "unavailable");
  const diagnostics: Diagnostic[] = [];
  const reported = new Set<string>();
  for (const row of included) {
    for (const wager of funded) {
      const cell = row.cells[wager.index]!;
      if (cell.status === "settled") continue;
      const code = cell.status === "incompatible" ? "incompatible-wager" : cell.status;
      const key = JSON.stringify([wager.wagerId, code]);
      if (reported.has(key)) continue;
      reported.add(key);
      diagnostics.push({ code, wagerId: wager.wagerId, scenarioIndex: row.scenarioIndex,
        message: "Exact portfolio metrics require this funded payoff in a positive-mass scenario." });
    }
  }
  if (diagnostics.length > 0) return { status: "unavailable", diagnostics };

  const exposure = new Map<string, { stake: number; wagerCount: number }>();
  for (const wager of funded) {
    for (const id of wager.selectionIds) {
      const previous = exposure.get(id) ?? { stake: 0, wagerCount: 0 };
      exposure.set(id, { stake: previous.stake + wager.stake, wagerCount: previous.wagerCount + 1 });
    }
  }
  const exposedColumns = [...exposure.keys()].map(id => columns.get(id)!);
  const hits = Array.from({ length: exposedColumns.length + 1 }, () =>
    ({ probability: { sum: 0, error: 0 }, profit: { sum: 0, error: 0 } }));
  const scenarios: PortfolioMetrics["scenarios"][number][] = [];
  const bases = new Set<PayoffBasis>();
  const expected = { sum: 0, error: 0 };
  const profit = { sum: 0, error: 0 };
  const loss = { sum: 0, error: 0 };
  const even = { sum: 0, error: 0 };
  const totalLoss = { sum: 0, error: 0 };

  for (const row of included) {
    const probability = row.probability / mass.sum;
    let allLost = true;
    const net = { sum: 0, error: 0 };
    for (const wager of funded) {
      const cell = row.cells[wager.index]!;
      if (cell.status !== "settled") continue; // Diagnosed in the preceding validation pass.
      bases.add(cell.basis);
      const ticketNet = wager.stake * (cell.grossMultiplier - 1);
      if (!Number.isFinite(ticketNet)) return fail("arithmetic-overflow", "Ticket profit exceeds numeric range.");
      addCompensated(net, ticketNet);
      addCompensated(wager.expectation, ticketNet * probability);
      allLost &&= cell.grossMultiplier === 0;
    }
    const netProfit = allLost ? -deployedStake : net.sum;
    if (!Number.isFinite(netProfit)) return fail("arithmetic-overflow", "Scenario profit exceeds numeric range.");
    scenarios.push({ scenarioIndex: row.scenarioIndex, probability, netProfit });
    addCompensated(expected, netProfit * probability);
    if (netProfit > profitTolerance) addCompensated(profit, probability);
    else if (netProfit < -profitTolerance) addCompensated(loss, probability);
    else addCompensated(even, probability);
    if (allLost) addCompensated(totalLoss, probability);
    const wins = exposedColumns.reduce((count, index) => count + Number(row.outcomes[index] === "win"), 0);
    addCompensated(hits[wins]!.probability, probability);
    addCompensated(hits[wins]!.profit, netProfit * probability);
  }

  // Scale before squaring to avoid overflow for large yet representable stakes.
  const scale = scenarios.reduce((largest, row) => Math.max(largest, Math.abs(row.netProfit)), 0);
  const scaledVariance = { sum: 0, error: 0 };
  if (scale > 0) {
    for (const row of scenarios) {
      const deviation = row.netProfit / scale - expected.sum / scale;
      addCompensated(scaledVariance, row.probability * deviation ** 2);
    }
  }
  const profitStdDev = scale * Math.sqrt(scaledVariance.sum);
  const ascending = [...scenarios].sort((a, b) => a.netProfit - b.netProfit);
  const worstCaseProfit = ascending[0]!.netProfit;
  const risk = lossTail(ascending, confidence);
  const result: PortfolioMetrics = {
    deployedStake,
    expectedProfit: expected.sum,
    expectedRoi: expected.sum / deployedStake,
    probabilityOfProfit: Math.min(1, profit.sum),
    probabilityOfLoss: Math.min(1, loss.sum),
    probabilityOfBreakEven: Math.min(1, even.sum),
    probabilityOfTotalLoss: Math.min(1, totalLoss.sum),
    medianProfit: median(ascending),
    profitStdDev,
    worstCaseProfit,
    worstCaseLoss: Math.max(0, -worstCaseProfit),
    risk: { confidence, ...risk },
    hitCounts: hits.map(({ probability, profit }, wins) => ({
      wins, probability: Math.min(1, probability.sum),
      expectedProfit: probability.sum === 0 ? null : profit.sum / probability.sum,
      expectedRoi: probability.sum === 0 ? null : (profit.sum / probability.sum) / deployedStake,
    })),
    exposure: [...exposure.entries()].map(([selectionId, entry]) =>
      ({ selectionId, ...entry, shareOfStake: entry.stake / deployedStake })),
    ticketExpectations: funded.map(({ wagerId, stake, expectation }) =>
      ({ wagerId, stake, expectedProfit: expectation.sum, expectedRoi: expectation.sum / stake })),
    scenarios,
    conditioning: { probability: conditions.length === 0 ? 1 : Math.min(1, mass.sum), conditions },
    payoffBases: payoffBases.filter(basis => bases.has(basis)),
  };
  const finite = [result.expectedProfit, result.expectedRoi, profitStdDev, risk.valueAtRisk, risk.conditionalValueAtRisk,
    ...result.hitCounts.flatMap(hit => [hit.expectedProfit ?? 0, hit.expectedRoi ?? 0]),
    ...result.ticketExpectations.flatMap(ticket => [ticket.expectedProfit, ticket.expectedRoi])];
  if (finite.some(value => !Number.isFinite(value))) return fail("arithmetic-overflow", "A portfolio metric exceeds numeric range.");
  return ok(result);
}

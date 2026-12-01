import { resolveCardPopulation, type AnalysisPopulation, type CardPopulationInput } from "./analysis-population.js";
import { buildEventFactors, DEFAULT_MAX_SCENARIOS, enumerateFactors, type EventFactor } from "./joint.js";
import type { JointOptions, JointResult } from "./joint-types.js";
import { toDecimalOdds } from "./odds.js";
import { buildPayoffMatrix, DEFAULT_MAX_PAYOFF_CELLS } from "./payoff.js";
import { evaluatePortfolio } from "./portfolio.js";
import type { Allocation, PortfolioMetrics, TicketPrice, WagerDefinition } from "./portfolio-types.js";
import { prepareWager } from "./settlement.js";
import type { Diagnostic, Outcome, Result } from "./types.js";
import { fail, isProbability, ok } from "./validate.js";

interface MonteCarloOptions {
  readonly samples: number;
  readonly seed: number;
}
export interface CardAnalysisOptions extends JointOptions {
  readonly maxPayoffCells?: number;
  readonly maxTicketScenarios?: number;
  readonly confidence?: number;
  readonly profitTolerance?: number;
  /** Exact mode is always attempted first. A limit can trigger this explicit fallback. */
  readonly simulation?: MonteCarloOptions;
}
export interface SamplingInterval {
  readonly estimate: number;
  readonly lower: number;
  readonly upper: number;
}
interface AnalysisMetadata {
  readonly population: AnalysisPopulation;
  readonly assumptions: JointResult["assumptions"];
  readonly fullTicketPriceStatuses: readonly { readonly wagerId: string; readonly status: TicketPrice["status"] }[];
}
export type CardAnalysis = AnalysisMetadata & (
  | { readonly method: "exact"; readonly metrics: PortfolioMetrics }
  | { readonly method: "exact-expectation-simulated-risk";
      readonly deployedStake: number;
      readonly expectedProfit: number;
      readonly expectedRoi: number;
      readonly ticketExpectations: PortfolioMetrics["ticketExpectations"];
      readonly risk: {
        readonly samples: number; readonly seed: number; readonly intervalConfidence: .95; readonly tailConfidence: number;
        readonly probabilityOfProfit: SamplingInterval;
        readonly probabilityOfLoss: SamplingInterval;
        readonly probabilityOfTotalLoss: SamplingInterval;
        readonly medianProfit: number;
        readonly valueAtRisk: { readonly estimate: number; readonly interval: readonly [number, number] | null };
        readonly conditionalValueAtRisk: number;
        readonly profitStdDev: number;
        readonly simulatedMeanStandardError: number;
        readonly returnSamples: readonly number[];
      };
    }
);

type Settler = Extract<ReturnType<typeof prepareWager>, { status: "ok" }>["value"];
interface FundedWager {
  readonly definition: WagerDefinition;
  readonly stake: number;
  readonly settle: Settler;
  readonly indices: readonly number[];
}

function fundedTickets(wagers: readonly WagerDefinition[], allocations: readonly Allocation[],
  selectionIds: readonly string[]): Result<FundedWager[]> {
  if (!Array.isArray(wagers) || !Array.isArray(allocations)) return fail("invalid-allocation", "Supply lists of tickets and stakes.");
  const byId = new Map<string, WagerDefinition>();
  for (const wager of wagers as readonly WagerDefinition[]) {
    if (!wager || byId.has(wager.wagerId)) return fail("invalid-wager", "Ticket IDs must be unique.");
    byId.set(wager.wagerId, wager);
  }
  const columns = new Map(selectionIds.map((id, index) => [id, index]));
  const seen = new Set<string>();
  const result: FundedWager[] = [];
  for (const allocation of allocations as readonly Allocation[]) {
    const definition = allocation && byId.get(allocation.wagerId);
    if (!definition || seen.has(allocation.wagerId) || !Number.isFinite(allocation.stake) || allocation.stake < 0) {
      return fail("invalid-allocation", "Fund valid unique tickets with finite nonnegative stakes.");
    }
    seen.add(allocation.wagerId);
    if (allocation.stake === 0) continue;
    const prepared = prepareWager(definition);
    if (prepared.status !== "ok") return prepared;
    const indices = definition.selectionIds.map(id => columns.get(id));
    if (indices.some(index => index === undefined)) return fail("selection-mismatch", "A funded ticket leg is outside the modeled card.", "invalid", definition.wagerId);
    result.push({ definition, stake: allocation.stake, settle: prepared.value, indices: indices.map(index => index!) });
  }
  return result.length > 0 ? ok(result) : fail("invalid-allocation", "Fund at least one ticket.");
}

/** Marginalize an existing factor. Retains the original event model and conditioning cohort. */
function projectFactors(factors: readonly EventFactor[], ids: readonly string[]): EventFactor[] {
  const selected = new Set(ids);
  return factors.flatMap(factor => {
    const columns = factor.selectionIds.flatMap((id, index) => selected.has(id) ? [index] : []);
    if (columns.length === 0) return [];
    if (columns.length === factor.selectionIds.length) return [factor];
    const rows = new Map<string, { outcomes: Outcome[]; probability: number }>();
    for (const row of factor.rows) {
      const outcomes = columns.map(index => row.outcomes[index]!);
      const key = outcomes.join(",");
      const previous = rows.get(key);
      rows.set(key, { outcomes, probability: (previous?.probability ?? 0) + row.probability });
    }
    return [{ eventId: factor.eventId, selectionIds: columns.map(index => factor.selectionIds[index]!), rows: [...rows.values()] }];
  });
}

function decimal(price: TicketPrice): number | undefined {
  if (!("odds" in price)) return undefined;
  const result = toDecimalOdds(price.odds);
  return result.status === "ok" ? result.value : undefined;
}

function exactTicketGross(ticket: FundedWager, factors: readonly EventFactor[], limit: number): Result<number> {
  const projected = projectFactors(factors, ticket.definition.selectionIds);
  const rule = ticket.definition.settlement;
  const full = decimal(ticket.definition.price);
  const allWinProbability = projected.reduce((probability, factor) => {
    const sum = factor.rows.reduce((mass, row) => row.outcomes.every(outcome => outcome === "win") ? mass + row.probability : mass, 0);
    return probability * sum;
  }, 1);
  const canRefund = projected.some(factor => factor.rows.some(row => row.outcomes.some(outcome => outcome === "push" || outcome === "void")));
  if (full !== undefined && !canRefund && ["ordinary-straight", "multiplicative-parlay", "priced-reduction"].includes(rule.kind)) {
    return ok(full * allWinProbability);
  }
  if (rule.kind === "multiplicative-parlay" && full !== undefined) {
    const prices = new Map(rule.legPrices.map(leg => [leg.selectionId, decimal(leg.price)]));
    if ([...prices.values()].every(price => price !== undefined)) {
      let expected = 1;
      let nonWinningGross = 0;
      // Split winning-all and no-loss with a refund to avoid subtracting large nearly equal products.
      for (const factor of projected) {
        let winsOnly = 0;
        let withRefund = 0;
        for (const row of factor.rows) {
          if (row.outcomes.includes("loss")) continue;
          let multiplier = 1;
          for (const [i, outcome] of row.outcomes.entries()) {
            if (outcome === "win") multiplier *= prices.get(factor.selectionIds[i]!)!;
          }
          if (row.outcomes.every(outcome => outcome === "win")) winsOnly += row.probability * multiplier;
          else withRefund += row.probability * multiplier;
        }
        nonWinningGross = nonWinningGross * (winsOnly + withRefund) + expected * withRefund;
        expected *= winsOnly;
      }
      const gross = full * allWinProbability + nonWinningGross;
      return Number.isFinite(gross) ? ok(gross) : fail("arithmetic-overflow", "Expected ticket return exceeds numeric range.", "unavailable", ticket.definition.wagerId);
    }
  }
  const scenarios = enumerateFactors(projected, limit);
  if (scenarios.status !== "ok") return {
    status: scenarios.status,
    diagnostics: scenarios.diagnostics.map(d => ({ ...d, wagerId: ticket.definition.wagerId })),
  };
  const ids = projected.flatMap(factor => factor.selectionIds);
  const indices = ticket.definition.selectionIds.map(id => ids.indexOf(id));
  let gross = 0;
  for (const row of scenarios.value) {
    const settled = ticket.settle(indices.map(index => row.outcomes[index]!));
    if (settled.status !== "ok") return settled;
    if (settled.value.status !== "settled") return { status: "unavailable", diagnostics: settled.diagnostics };
    gross += row.probability * settled.value.grossMultiplier;
  }
  return Number.isFinite(gross) ? ok(gross) : fail("arithmetic-overflow", "Expected ticket return exceeds numeric range.", "unavailable", ticket.definition.wagerId);
}

function wilson(successes: number, samples: number): SamplingInterval {
  const estimate = successes / samples;
  const z = 1.959963984540054;
  const denominator = 1 + z * z / samples;
  const center = (estimate + z * z / (2 * samples)) / denominator;
  const width = z * Math.sqrt((estimate * (1 - estimate) + z * z / (4 * samples)) / samples) / denominator;
  return { estimate, lower: Math.max(0, center - width), upper: Math.min(1, center + width) };
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function evaluateWithSimulation(factors: readonly EventFactor[], tickets: readonly FundedWager[],
  metadata: AnalysisMetadata, config: MonteCarloOptions, confidence: number, tolerance: number,
  ticketLimit: number, diagnostics: readonly Diagnostic[]): Result<CardAnalysis> {
  if (!config || !Number.isSafeInteger(config.samples) || config.samples < 100 || config.samples > 200_000 ||
      !Number.isSafeInteger(config.seed) || config.seed < 0 || config.seed > 0xffffffff) {
    return fail("invalid-risk", "Simulation needs 100–200,000 samples and an unsigned 32-bit seed.");
  }
  const size = tickets.reduce((sum, ticket) => sum + ticket.indices.length, 0) +
    factors.reduce((sum, factor) => sum + factor.rows.length, 0);
  if (size * config.samples > 40_000_000) {
    return fail("payoff-limit", "Simulation exceeds the configured workload bound. Reduce samples or funded tickets.", "unavailable");
  }
  const deployedStake = tickets.reduce((sum, ticket) => sum + ticket.stake, 0);
  if (!Number.isFinite(deployedStake)) return fail("arithmetic-overflow", "Total stake exceeds numeric range.");
  const unitFactors = factors.map(factor => {
    const mass = factor.rows.reduce((total, row) => total + row.probability, 0);
    return mass === 1 ? factor : { ...factor, rows: factor.rows.map(row => ({ ...row, probability: row.probability / mass })) };
  });
  const ticketExpectations: PortfolioMetrics["ticketExpectations"][number][] = [];
  let expectedProfit = 0;
  for (const ticket of tickets) {
    const gross = exactTicketGross(ticket, unitFactors, ticketLimit);
    if (gross.status !== "ok") return gross;
    const expectedRoi = gross.value - 1;
    const profit = ticket.stake * expectedRoi;
    ticketExpectations.push({ wagerId: ticket.definition.wagerId, stake: ticket.stake, expectedProfit: profit, expectedRoi });
    expectedProfit += profit;
  }
  if (!Number.isFinite(expectedProfit) || !Number.isFinite(expectedProfit / deployedStake)) {
    return fail("arithmetic-overflow", "Expected return exceeds numeric range.");
  }

  const random = makeRandom(config.seed);
  const sortedLosses: number[] = [];
  const outcomes: Outcome[] = [];
  let nProfit = 0;
  let nLoss = 0;
  let nTotal = 0;
  let mean = 0;
  let m2 = 0;
  const factorsWithCdf = unitFactors.map(({ rows }) => {
    let total = 0;
    const cumulative = rows.map(row => total += row.probability);
    return { rows, cumulative, total };
  });
  const caches = tickets.map(() => new Map<string, number>());
  for (let draw = 0; draw < config.samples; draw++) {
    outcomes.length = 0;
    for (const factor of factorsWithCdf) {
      const target = random() * factor.total;
      const index = factor.cumulative.findIndex(cumulative => cumulative > target);
      outcomes.push(...(factor.rows[index] ?? factor.rows.at(-1)!).outcomes);
    }

    let net = 0;
    let totalLoss = true;
    for (const [i, ticket] of tickets.entries()) {
      const row = ticket.indices.map(index => outcomes[index]!);
      const key = row.join(",");
      const cache = caches[i]!;
      let gross = cache.get(key);
      if (gross === undefined) {
        const settled = ticket.settle(row);
        if (settled.status !== "ok") return settled;
        if (settled.value.status !== "settled") return { status: "unavailable", diagnostics: settled.diagnostics };
        gross = settled.value.grossMultiplier;
        if (cache.size < 128) cache.set(key, gross);
      }
      net += ticket.stake * (gross - 1);
      totalLoss &&= gross === 0;
    }
    if (!Number.isFinite(net)) return fail("arithmetic-overflow", "Simulated return exceeds numeric range.");
    if (totalLoss) net = -deployedStake;
    sortedLosses.push(-net);
    nProfit += Number(net > tolerance);
    nLoss += Number(net < -tolerance);
    nTotal += Number(totalLoss);
    const delta = net - mean;
    mean += delta / (draw + 1);
    m2 += delta * (net - mean);
  }
  sortedLosses.sort((a, b) => a - b);
  const quantile = (values: readonly number[], q: number): number => values[Math.max(0, Math.ceil(q * values.length) - 1)]!;
  const epsilon = Math.sqrt(Math.log(40) / (2 * config.samples));
  const interval = confidence - epsilon > 0 && confidence + epsilon < 1
    ? [quantile(sortedLosses, confidence - epsilon), quantile(sortedLosses, confidence + epsilon)] as const : null;
  const tail = (1 - confidence) * config.samples;
  let cvar = 0;
  for (let i = 0; i < Math.ceil(tail); i++) cvar += sortedLosses[config.samples - 1 - i]! * (Math.min(1, tail - i) / tail);
  const profitStdDev = Math.sqrt(Math.max(0, m2) / config.samples);
  const standardError = Math.sqrt(Math.max(0, m2) / (config.samples - 1)) / Math.sqrt(config.samples);
  if (![profitStdDev, standardError, cvar].every(Number.isFinite)) return fail("arithmetic-overflow", "Simulated risk exceeds numeric range.");
  const valueAtRisk = quantile(sortedLosses, confidence);
  const returnSamples = sortedLosses.reverse().map(loss => -loss);
  return ok({ ...metadata, method: "exact-expectation-simulated-risk", deployedStake, expectedProfit,
    expectedRoi: expectedProfit / deployedStake, ticketExpectations,
    risk: { samples: config.samples, seed: config.seed, intervalConfidence: .95, tailConfidence: confidence,
      probabilityOfProfit: wilson(nProfit, config.samples), probabilityOfLoss: wilson(nLoss, config.samples),
      probabilityOfTotalLoss: wilson(nTotal, config.samples), medianProfit: quantile(returnSamples, .5),
      valueAtRisk: { estimate: valueAtRisk, interval },
      conditionalValueAtRisk: cvar, profitStdDev, simulatedMeanStandardError: standardError, returnSamples },
  }, diagnostics);
}

export function analyzeCard(input: CardPopulationInput, wagers: readonly WagerDefinition[], allocations: readonly Allocation[],
  options: CardAnalysisOptions): Result<CardAnalysis> {
  const resolved = resolveCardPopulation(input);
  if (resolved.status !== "ok") return resolved;
  const { population, marginals } = resolved.value;
  const joint = buildEventFactors(marginals, options);
  if (joint.status !== "ok") return joint;
  const { factors, assumptions } = joint.value;
  const ids = factors.flatMap(factor => factor.selectionIds);
  const funded = fundedTickets(wagers, allocations, ids);
  if (funded.status !== "ok") return funded;
  const metadata = { population, assumptions,
    fullTicketPriceStatuses: funded.value.map(ticket => ({ wagerId: ticket.definition.wagerId, status: ticket.definition.price.status })),
  };
  const maxCells = options.maxPayoffCells ?? DEFAULT_MAX_PAYOFF_CELLS;
  const ticketLimit = options.maxTicketScenarios ?? DEFAULT_MAX_SCENARIOS;
  const confidence = options.confidence ?? .95;
  const tolerance = options.profitTolerance ?? 0;
  if (![maxCells, ticketLimit].every(limit => Number.isSafeInteger(limit) && limit > 0) ||
      !isProbability(confidence) || confidence === 0 || confidence === 1 || !Number.isFinite(tolerance) || tolerance < 0) {
    return fail("invalid-risk", "Choose valid confidence, profit tolerance and positive exact workload limits.");
  }
  const byCells = Math.floor(maxCells / funded.value.length);
  const scenarioLimit = options.maxScenarios ?? DEFAULT_MAX_SCENARIOS;
  const exactLimit = Math.min(scenarioLimit, byCells);
  const exact = enumerateFactors(factors, exactLimit);
  if (exact.status === "ok") {
    const matrix = buildPayoffMatrix({ selectionIds: ids, scenarios: exact.value }, marginals,
      funded.value.map(ticket => ticket.definition), maxCells);
    if (matrix.status !== "ok") return matrix;
    const report = evaluatePortfolio(matrix.value, funded.value.map(ticket => ({ wagerId: ticket.definition.wagerId, stake: ticket.stake })),
      { confidence, profitTolerance: tolerance });
    return report.status === "ok" ? ok({ ...metadata, method: "exact", metrics: report.value }, joint.diagnostics) : report;
  }
  const bounds = byCells < scenarioLimit
    ? [{ code: "payoff-limit", message: "Exact outcomes times funded tickets exceed the payoff-cell cap." } as const]
    : exact.diagnostics;
  if (!options.simulation) return { status: exact.status, diagnostics: bounds };
  return evaluateWithSimulation(factors, funded.value, metadata, options.simulation, confidence, tolerance, ticketLimit,
    [...joint.diagnostics, ...bounds]);
}

import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCard, generateCombinations, planCardQuoteRefresh, rankCardAllocations, settleWager, toDecimalOdds } from "edge-finder-probability";
import { at, code, decisive, near, selection, value } from "./fixtures.mjs";

const rule = { settlementRuleId: "ordinary", ruleVersion: "1" };
const dec = value => ({ format: "decimal", value });
const american = value => ({ format: "american", value });
const theoretical = (value = 2) => ({ status: "theoretical", odds: dec(value) });
const id = item => item.selection.selectionId;
const conditional = (i, win = .6) => ({
  selection: selection({ eventId: `game-${String(i).padStart(2, "0")}`, subjectId: `player-${i}`, line: 20.5 }),
  estimate: decisive(win), pushGivenAllPlay: 0, voidGivenAllPlay: 0,
});
const complete = (item, win, push = 0, voidMass = 0) => ({
  selection: item.selection, estimate: { kind: "complete", conditioning: "unconditional",
    outcomes: { win, loss: 1 - (win + push + voidMass), push, void: voidMass } },
});
const cohort = selections => ({ kind: "all-legs-play", basis: "assume-individual-conditions-represent-cohort", selections });
const allStates = marginals => ({ kind: "unconditional", marginals });
const opts = { asOf: at, crossEvent: "assume-independent" };
const funded = (wagers, stake = 1) => wagers.map(wager => ({ wagerId: wager.wagerId, stake }));
function straight(wagerId, selectionId, price = theoretical()) {
  return { wagerId, selectionIds: [selectionId], price, settlement: { kind: "ordinary-straight", ...rule } };
}
function parlay(wagerId, selectionIds, price = theoretical(2 ** selectionIds.length)) {
  return { wagerId, selectionIds, price, settlement: { kind: "multiplicative-parlay", ...rule,
    legPrices: selectionIds.map(selectionId => ({ selectionId, price: theoretical() })) } };
}

test("all-play analysis needs no participation probability and retains its scenario basis", () => {
  const a = conditional(1);
  const wagers = [straight("a", id(a))];
  const report = value(analyzeCard(cohort([a]), wagers, funded(wagers), opts));
  assert.equal(report.method, "exact");
  assert.equal(report.population.kind, "all-legs-play");
  assert.equal(report.population.basis, "assume-individual-conditions-represent-cohort");
  near(report.metrics.expectedRoi, .2);
  code(analyzeCard(cohort([{ ...a, pushGivenAllPlay: null }]), wagers, funded(wagers), opts), "unavailable", "missing-input");
  code(analyzeCard(allStates([a]), wagers, funded(wagers), opts), "unavailable", "missing-input");
  const withActivePush = value(analyzeCard(cohort([{ ...a, pushGivenAllPlay: .1 }]), wagers, funded(wagers), opts));
  near(withActivePush.metrics.expectedRoi, .18);
  near(withActivePush.metrics.probabilityOfBreakEven, .1);
});

test("12-leg round robin crosses the cell bound and returns exact EV plus reproducible sampled risk", () => {
  const legs = Array.from({ length: 12 }, (_, i) => conditional(i));
  const combinations = value(generateCombinations(legs.map(id), 2));
  assert.equal(combinations.length, 66);
  const wagers = combinations.map((ids, i) => parlay(`t-${i}`, ids));
  const run = seed => value(analyzeCard(cohort(legs), wagers, funded(wagers),
    { ...opts, simulation: { samples: 8000, seed } }));
  const result = run(123);
  assert.equal(result.method, "exact-expectation-simulated-risk");
  assert.deepEqual(result, run(123));
  assert.equal(result.risk.returnSamples.length, 8000);
  near(result.expectedProfit, 66 * (4 * .6 ** 2 - 1));
  near(result.expectedRoi, .44);
  const trueTotalLoss = .4 ** 12 + 12 * .6 * .4 ** 11;
  const trueProfit = [7, 8, 9, 10, 11, 12].reduce((total, wins) => {
    let choose = 1;
    for (let i = 0; i < wins; i++) choose *= (12 - i) / (i + 1);
    return total + choose * .6 ** wins * .4 ** (12 - wins);
  }, 0);
  assert.ok(Math.abs(result.risk.probabilityOfTotalLoss.estimate - trueTotalLoss) < .003);
  assert.ok(Math.abs(result.risk.probabilityOfProfit.estimate - trueProfit) < .025);
  assert.ok(result.risk.probabilityOfProfit.lower < result.risk.probabilityOfProfit.upper);
  assert.ok(result.risk.valueAtRisk.interval);
  assert.deepEqual(run(456).population, result.population);
  code(analyzeCard(cohort(legs), wagers, funded(wagers), opts), "unavailable", "payoff-limit");
});

test("factorized payout expectation agrees with enumeration for prices rounded plus pushes and voids", () => {
  const marginals = [complete(conditional(1), .53, .05, .03), complete(conditional(2), .58, .03, .01),
    complete(conditional(3), .55, 0, .08)];
  const legs = marginals.map(id);
  const price = value(toDecimalOdds(american(-110)));
  const wager = { ...parlay("triple", legs), price: { status: "manual", odds: american(596) },
    settlement: { kind: "multiplicative-parlay", ...rule, legPrices: legs.map(selectionId => ({ selectionId, price: theoretical(price) })) } };
  near(value(settleWager(wager, ["win", "win", "win"])).grossMultiplier, 6.96);
  near(value(settleWager(wager, ["win", "void", "win"])).grossMultiplier, price ** 2);
  code(settleWager({ ...wager, price: { status: "manual", odds: american(597) } }, ["win", "win", "win"]), "invalid", "invalid-settlement");
  const exact = value(analyzeCard(allStates(marginals), [wager], funded([wager], 3), opts));
  const sampled = value(analyzeCard(allStates(marginals), [wager], funded([wager], 3), {
    ...opts, maxScenarios: 1, simulation: { seed: 9, samples: 2000 },
  }));
  assert.equal(sampled.method, "exact-expectation-simulated-risk");
  near(exact.metrics.expectedProfit, sampled.expectedProfit);
});

test("simulated risk preserves same-game modeled dependence and does not assume unknown dependence", () => {
  const a = complete(conditional(1), .6);
  const b = { ...complete(conditional(2), .5), selection: selection({ eventId: a.selection.eventId, marketType: "assists", line: 5.5 }) };
  const wager = parlay("ab", [id(a), id(b)]);
  const simulation = { ...opts, maxScenarios: 1, simulation: { samples: 4000, seed: 42 } };
  code(analyzeCard(allStates([a, b]), [wager], funded([wager]), simulation), "unavailable", "unresolved-dependence");
  const result = value(analyzeCard(allStates([a, b]), [wager], funded([wager]), {
    ...simulation, eventDependence: [{ kind: "pair", eventId: a.selection.eventId, selectionIds: [id(a), id(b)],
      model: { kind: "binary-sensitivity", jointWin: .49 } }],
  }));
  near(result.expectedRoi, .96);
  assert.ok(Math.abs(result.risk.probabilityOfProfit.estimate - .49) < .03);
});

test("rare positive-mass unpriced reduction blocks evaluation before sampling can miss it", () => {
  const a = complete(conditional(1), .5, 0, .000001);
  const b = complete(conditional(2), .5);
  const wager = { ...parlay("ab", [id(a), id(b)]),
    settlement: { kind: "priced-reduction", ...rule, reducedPrices: [] } };
  code(analyzeCard(allStates([a, b]), [wager], funded([wager]), {
    ...opts, maxScenarios: 1, simulation: { samples: 100, seed: 42 },
  }), "unavailable", "pricing-required");
});

test("three-leg rounded American match does not need a generic price tolerance", () => {
  const price = value(toDecimalOdds(american(-110)));
  const wager = { ...parlay("round", ["a", "b", "c"]), price: { status: "manual", odds: american(596) },
    settlement: { kind: "multiplicative-parlay", ...rule,
      legPrices: ["a", "b", "c"].map(selectionId => ({ selectionId, price: theoretical(price) })) } };
  assert.equal(value(settleWager(wager, ["win", "win", "win"])).grossMultiplier, 6.96);
  code(settleWager({ ...wager, price: { status: "manual", odds: american(590) } }, ["win", "win", "win"]), "invalid", "invalid-settlement");
});

test("refresh planning groups stale tickets by pregame event and leaves price and forecast clocks separate", () => {
  const common = { sport: "NBA", eventId: "event-1", startAt: "2026-01-01T19:00:00Z", sportsbookId: "dk", market: "points", isLive: false };
  const plan = value(planCardQuoteRefresh([
    { ...common, selectionId: "stale", observedAt: "2026-01-01T17:29:59Z" },
    { ...common, selectionId: "missing", sportsbookId: "fd", market: "assists", observedAt: null },
    { ...common, selectionId: "boundary", observedAt: "2026-01-01T17:30:00Z" },
    { ...common, selectionId: "started", eventId: "event-2", startAt: at, observedAt: null },
  ], { asOf: at, maxQuoteAgeMs: 1_800_000, estimatedCreditsPerEvent: 9 }));
  assert.deepEqual(plan.rows.map(row => row.status), ["stale", "missing", "fresh", "started"]);
  assert.deepEqual(plan.requests, [{ sport: "NBA", eventId: "event-1", sportsbooks: ["dk", "fd"], markets: ["assists", "points"], selectionIds: ["missing", "stale"] }]);
  assert.equal(plan.estimatedCredits, 9);
  code(planCardQuoteRefresh([{ ...common, selectionId: "future", observedAt: "2026-01-01T18:00:01Z" }],
    { asOf: at, maxQuoteAgeMs: 1_800_000 }), "invalid", "invalid-time");
});

test("allocation ranking enumerates budget ticks, honors caps and refuses truncated grids", () => {
  const a = conditional(1, .6);
  const b = conditional(2, .55);
  const input = cohort([a, b]);
  const wagers = [straight("a", id(a)), straight("b", id(b))];
  const plan = { objective: "expected-profit", budgetTicks: 4, stakePerTick: 2.5, shortlistSize: 2 };
  const exact = value(rankCardAllocations(input, wagers, opts, plan));
  assert.equal(exact.evaluated, 5);
  assert.deepEqual(exact.ranked[0].allocations, [{ wagerId: "a", stake: 10 }]);
  const capped = value(rankCardAllocations(input, wagers, opts, { ...plan, maxTicksPerTicket: 3, minFundedTickets: 2 }));
  assert.equal(capped.evaluated, 3);
  assert.deepEqual(capped.ranked[0].allocations, [{ wagerId: "a", stake: 7.5 }, { wagerId: "b", stake: 2.5 }]);
  const risk = value(rankCardAllocations(input, wagers, opts, { ...plan, maxProbabilityOfTotalLoss: .2 }));
  assert.equal(risk.feasible, 3);
  code(rankCardAllocations(input, wagers, opts, { ...plan, maxCandidates: 4 }), "unavailable", "allocation-search-limit");
});

test("17 binary events with an ordinary full parlay can use factorized exact EV", () => {
  const legs = Array.from({ length: 17 }, (_, i) => conditional(i));
  const wager = parlay("full", legs.map(id));
  const result = value(analyzeCard(cohort(legs), [wager], funded([wager]), {
    ...opts, simulation: { samples: 1000, seed: 17 },
  }));
  assert.equal(result.method, "exact-expectation-simulated-risk");
  near(result.expectedRoi, 1.2 ** 17 - 1);
});

test("expected-profit and probability-of-profit objectives can rank different allocations first", () => {
  const a = conditional(1, .4);
  const b = conditional(2, .8);
  const wagers = [straight("a", id(a), theoretical(3)), straight("b", id(b), theoretical(1.2))];
  const args = { budgetTicks: 4, stakePerTick: 2.5 };
  const expected = value(rankCardAllocations(cohort([a, b]), wagers, opts, { ...args, objective: "expected-profit" }));
  const frequent = value(rankCardAllocations(cohort([a, b]), wagers, opts, { ...args, objective: "probability-of-profit" }));
  assert.deepEqual(expected.ranked[0].allocations, [{ wagerId: "a", stake: 10 }]);
  assert.deepEqual(frequent.ranked[0].allocations, [{ wagerId: "b", stake: 10 }]);
  near(frequent.ranked[0].probabilityOfProfit, .8);
});

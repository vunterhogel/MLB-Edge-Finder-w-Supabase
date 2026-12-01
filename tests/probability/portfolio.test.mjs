import assert from "node:assert/strict";
import test from "node:test";
import {
  buildJointScenarios, buildPayoffMatrix, evaluatePortfolio, evaluatePortfolioExpectation, fairCashWinDecimal,
  generateCombinations, settleWager, theoreticalParlayDecimal,
} from "edge-finder-probability";
import { american, at, code, decimal, near, observed, selection, value } from "./fixtures.mjs";

const ordinary = { settlementRuleId: "ordinary-cash", ruleVersion: "1" };
const manual = odds => ({ status: "manual", odds: decimal(odds) });
const theoretical = odds => ({ status: "theoretical", odds: decimal(odds) });
const confirmed = (odds, sportsbookId = "book") => ({ status: "confirmed", odds: decimal(odds), sportsbookId, observedAt: observed });
const straight = (wagerId, selectionId, price = manual(2)) =>
  ({ wagerId, selectionIds: [selectionId], price, settlement: { ...ordinary, kind: "ordinary-straight" } });
const parlay = (wagerId, selectionIds, price = manual(4), prices = selectionIds.map(() => manual(2))) => ({
  wagerId, selectionIds, price, settlement: { ...ordinary, kind: "multiplicative-parlay",
    legPrices: selectionIds.map((selectionId, i) => ({ selectionId, price: prices[i] })) },
});
const marginal = (pick, win, push = 0, voidMass = 0) => ({
  selection: pick, estimate: { kind: "complete", conditioning: "unconditional",
    outcomes: { win, loss: 1 - (win + push + voidMass), push, void: voidMass } },
});
const id = input => input.selection.selectionId;
const a = marginal(selection({ eventId: "a" }), .6);
const b = marginal(selection({ eventId: "b" }), .5);
const aId = id(a);
const bId = id(b);
const aTicket = straight("a", aId);
const bTicket = straight("b", bId);
const bothTicket = parlay("both", [bId, aId]);
const independentOptions = { asOf: at, crossEvent: "assume-independent" };
const allocate = (wagerId, stake) => ({ wagerId, stake });

test("generates round-robin combinations with stable order and an explicit resource limit", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const result = value(generateCombinations(ids, 2));
  assert.equal(result.length, 10);
  assert.deepEqual(result[0], ["a", "b"]);
  assert.deepEqual(result.at(-1), ["d", "e"]);
  assert.equal(result.filter(legs => legs.includes("a")).length, 4);
  assert.deepEqual(value(generateCombinations(ids, 5)), [ids]);
  code(generateCombinations(ids, 2, 9), "unavailable", "combination-limit");
  code(generateCombinations(["a", "a"], 1), "invalid", "invalid-portfolio");
  code(generateCombinations(ids, 0), "invalid", "invalid-portfolio");
});

test("theoretical, fair and actual prices have distinct formulas", () => {
  near(value(theoreticalParlayDecimal([american(-110), decimal(2.5)])), 21 / 11 * 2.5);
  near(value(fairCashWinDecimal(.4, .3)), 1.75);
  near(value(fairCashWinDecimal(.4, .6)), 2.5);
  code(fairCashWinDecimal(0, 1), "unavailable", "missing-input");
  code(fairCashWinDecimal(.8, .5), "invalid", "invalid-probability");
  code(theoreticalParlayDecimal([decimal(Number.MAX_VALUE), decimal(2)]), "invalid", "arithmetic-overflow");
  code(theoreticalParlayDecimal([]), "invalid", "invalid-odds");
});

test("straight cash settlement grades all four outcomes and preserves unresolved price", () => {
  for (const [outcome, amount] of [["win", 2], ["loss", 0], ["push", 1], ["void", 1]]) {
    const cell = value(settleWager(aTicket, [outcome]));
    assert.equal(cell.grossMultiplier, amount);
    assert.equal(cell.appliedRule.ruleVersion, "1");
  }
  const noPrice = straight("unknown-price", aId, { status: "unavailable" });
  const pending = settleWager(noPrice, ["win"]);
  assert.equal(value(pending).status, "pricing-required");
  assert.equal(pending.diagnostics[0].code, "pricing-required");
  assert.equal(value(settleWager(noPrice, ["loss"])).grossMultiplier, 0);
  assert.equal(value(settleWager({ ...aTicket, price: { status: "incompatible" } }, ["void"])).status, "incompatible");
  code(settleWager(aTicket, ["draw"]), "invalid", "invalid-settlement");
});

test("ordinary parlays apply loss precedence and reprice only surviving winning legs", () => {
  const ticket = parlay("3-leg", ["a", "b", "c"], confirmed(12), [confirmed(2), confirmed(3), confirmed(2)]);
  for (const [states, gross] of [
    [["win", "win", "win"], 12], [["win", "loss", "void"], 0],
    [["push", "void", "push"], 1], [["win", "push", "win"], 4], [["void", "win", "push"], 3],
  ]) assert.equal(value(settleWager(ticket, states)).grossMultiplier, gross);
  const reduced = value(settleWager(ticket, ["void", "win", "push"]));
  assert.deepEqual(reduced.remainingSelectionIds, ["b"]);
  assert.equal(reduced.basis, "calculated-from-confirmed");
  assert.equal(value(settleWager(ticket, ["win", "win", "win"])).basis, "confirmed");
  const model = parlay("model", ["a", "b"], theoretical(4), [confirmed(2), confirmed(2)]);
  assert.equal(value(settleWager(model, ["void", "win"])).basis, "theoretical");
  code(settleWager({ ...ticket, price: manual(13) }, ["win", "win", "win"]), "invalid", "invalid-settlement");
  code(settleWager({ ...ticket, price: confirmed(12, "other") }, ["win", "win", "win"]), "invalid", "invalid-settlement");
  code(settleWager(parlay("dup", ["a", "a"]), ["win", "win"]), "invalid", "invalid-wager");
  const missing = parlay("partial", ["a", "b"], manual(4), [manual(2), { status: "unavailable" }]);
  assert.equal(value(settleWager(missing, ["push", "win"])).status, "pricing-required");
  assert.equal(value(settleWager(missing, ["win", "void"])).grossMultiplier, 2);
});

test("sportsbook-specific reductions and explicit cash tables resolve only supplied patterns", () => {
  const ticket = { wagerId: "sgp", selectionIds: [aId, bId], price: confirmed(3.8),
    settlement: { ...ordinary, kind: "priced-reduction", reducedPrices: [
      { outcomes: ["win", "push"], price: confirmed(1.6) },
      { outcomes: ["win", "void"], price: confirmed(1.8) },
    ] } };
  assert.equal(value(settleWager(ticket, ["win", "push"])).grossMultiplier, 1.6);
  assert.equal(value(settleWager(ticket, ["win", "void"])).grossMultiplier, 1.8);
  assert.equal(value(settleWager(ticket, ["push", "win"])).status, "pricing-required");
  assert.equal(value(settleWager(ticket, ["push", "void"])).grossMultiplier, 1);
  assert.equal(value(settleWager(ticket, ["loss", "void"])).grossMultiplier, 0);
  const special = { ...ticket, settlement: { ...ordinary, kind: "explicit-cash-table",
    entries: [{ outcomes: ["loss", "void"], grossMultiplier: 1 }] } };
  assert.equal(value(settleWager(special, ["loss", "void"])).grossMultiplier, 1);
  assert.equal(value(settleWager(special, ["win", "win"])).status, "rule-unavailable");
  assert.equal(value(settleWager({ ...special, settlement: { ...ordinary, kind: "unknown" } }, ["loss", "void"])).status, "rule-unavailable");
  const duplicate = { ...special, settlement: { ...special.settlement,
    entries: [...special.settlement.entries, ...special.settlement.entries] } };
  code(settleWager(duplicate, ["loss", "void"]), "invalid", "invalid-settlement");
});

test("mixed portfolio metrics match a four-row hand-calculated distribution", () => {
  const joint = value(buildJointScenarios([a, b], independentOptions));
  const matrix = value(buildPayoffMatrix(joint, [a, b], [aTicket, bTicket, bothTicket]));
  const allocation = [allocate("a", 2), allocate("b", 1), allocate("both", 1)];
  const metrics = value(evaluatePortfolio(matrix, allocation, { confidence: .7 }));
  assert.equal(metrics.deployedStake, 4);
  near(metrics.expectedProfit, .6);
  near(metrics.expectedRoi, .15);
  near(metrics.probabilityOfProfit, .3);
  near(metrics.probabilityOfBreakEven, .3);
  near(metrics.probabilityOfLoss, .4);
  near(metrics.probabilityOfTotalLoss, .2);
  assert.equal(metrics.medianProfit, 0);
  assert.equal(metrics.worstCaseProfit, -4);
  assert.equal(metrics.worstCaseLoss, 4);
  near(metrics.profitStdDev, 3.8);
  assert.equal(metrics.risk.valueAtRisk, 2);
  near(metrics.risk.conditionalValueAtRisk, 10 / 3);
  near(metrics.hitCounts[1].probability, .5);
  near(metrics.hitCounts[1].expectedProfit, -.8);
  near(metrics.hitCounts[1].expectedRoi, -.2);
  near(metrics.exposure.find(e => e.selectionId === aId).shareOfStake, .75);
  near(metrics.exposure.find(e => e.selectionId === bId).shareOfStake, .5);
  assert.deepEqual(metrics.scenarios.map(s => s.netProfit), [6, 0, -2, -4]);
  near(metrics.ticketExpectations.reduce((sum, ticket) => sum + ticket.expectedProfit, 0), .6);
  const reallocated = value(evaluatePortfolio(matrix, [allocate("b", 9)]));
  near(reallocated.expectedProfit, 0);
  assert.equal(reallocated.exposure.length, 1);
  assert.equal(reallocated.hitCounts.length, 2);
  near(value(evaluatePortfolio(matrix, allocation, { confidence: .8 })).risk.conditionalValueAtRisk, 4);
});

test("VaR uses the lower loss quantile, with exact-boundary and all-winning cases", () => {
  const pick = marginal(a.selection, .8);
  const joint = value(buildJointScenarios([pick], { asOf: at }));
  const matrix = value(buildPayoffMatrix(joint, [pick], [aTicket]));
  const outcome = value(evaluatePortfolio(matrix, [allocate("a", 3)], { confidence: .8 }));
  assert.equal(outcome.risk.valueAtRisk, -3);
  near(outcome.risk.conditionalValueAtRisk, 3);
  const won = value(evaluatePortfolio(matrix, [allocate("a", 3)], { conditions: [{ selectionId: aId, outcomes: ["win"] }] }));
  assert.equal(won.risk.valueAtRisk, -3);
  assert.equal(won.risk.conditionalValueAtRisk, -3);
  assert.equal(won.worstCaseLoss, 0);
  assert.equal(won.hitCounts[0].expectedRoi, null);
  near(won.conditioning.probability, .8);
});

test("unresolved prices block funded scenarios without dropping or inventing mass", () => {
  const c = marginal(selection({ eventId: "b", marketType: "assists" }), .5, 0, .5);
  const d = marginal(selection({ eventId: "b", marketType: "rebounds" }), .6);
  const joint = { selectionIds: [id(c), id(d)], scenarios: [
    { outcomes: ["win", "win"], probability: .2 }, { outcomes: ["win", "loss"], probability: .3 },
    { outcomes: ["void", "win"], probability: .4 }, { outcomes: ["void", "loss"], probability: .1 },
  ] };
  const ticket = { wagerId: "sgp", selectionIds: [id(c), id(d)], price: confirmed(4),
    settlement: { ...ordinary, kind: "priced-reduction", reducedPrices: [] } };
  const safe = straight("safe", id(d));
  const built = buildPayoffMatrix(joint, [c, d], [safe, ticket]);
  assert.equal(built.diagnostics[0].wagerId, "sgp");
  assert.equal(built.diagnostics[0].scenarioIndex, 2);
  const matrix = value(built);
  code(evaluatePortfolio(matrix, [allocate("sgp", 1)]), "unavailable", "pricing-required");
  near(value(evaluatePortfolio(matrix, [allocate("safe", 1), allocate("sgp", 0)])).expectedProfit, .2);
  const active = value(evaluatePortfolio(matrix, [allocate("sgp", 1)], {
    conditions: [{ selectionId: id(c), outcomes: ["win"] }],
  }));
  near(active.expectedProfit, .6);
  near(active.conditioning.probability, .5);
  code(evaluatePortfolio(matrix, [allocate("sgp", 1)], {
    conditions: [{ selectionId: id(c), outcomes: ["push"] }],
  }), "unavailable", "missing-input");

  // Explicit reduced pricing uses the actual conditional teammate marginal .4/.5 in the void branch.
  const priced = { ...ticket, settlement: { ...ticket.settlement,
    reducedPrices: [{ outcomes: ["void", "win"], price: confirmed(1.5) }] } };
  const updated = value(buildPayoffMatrix(joint, [c, d], [priced]));
  const voided = value(evaluatePortfolio(updated, [allocate("sgp", 1)], {
    conditions: [{ selectionId: id(c), outcomes: ["void"] }],
  }));
  near(voided.expectedProfit, .2);
  near(voided.conditioning.probability, .5);
});

test("zero-mass payoff gaps and exact refunds do not count as total loss", () => {
  const pick = marginal(a.selection, 0, .2, .8);
  const joint = { selectionIds: [aId], scenarios: [
    { outcomes: ["win"], probability: 0 }, { outcomes: ["push"], probability: .2 }, { outcomes: ["void"], probability: .8 },
  ] };
  const built = buildPayoffMatrix(joint, [pick], [straight("refund", aId, { status: "unavailable" })]);
  assert.deepEqual(built.diagnostics, []);
  const metrics = value(evaluatePortfolio(value(built), [allocate("refund", .1)]));
  assert.equal(metrics.expectedProfit, 0);
  assert.equal(metrics.probabilityOfBreakEven, 1);
  assert.equal(metrics.probabilityOfTotalLoss, 0);
  assert.equal(metrics.profitStdDev, 0);
});

test("validates matrix, wager references, allocations, conditional filters and risk controls", () => {
  const joint = value(buildJointScenarios([a, b], independentOptions));
  code(buildPayoffMatrix(joint, [a, b], [aTicket], 3), "unavailable", "payoff-limit");
  code(buildPayoffMatrix(joint, [a, b], [aTicket, aTicket]), "invalid", "invalid-wager");
  code(buildPayoffMatrix(joint, [a, b], [straight("missing", "absent")]), "invalid", "selection-mismatch");
  const matrix = value(buildPayoffMatrix(joint, [a, b], [aTicket]));
  code(evaluatePortfolio(matrix, []), "invalid", "invalid-allocation");
  code(evaluatePortfolio(matrix, [allocate("a", Infinity)]), "invalid", "invalid-allocation");
  code(evaluatePortfolio(matrix, [allocate("absent", 1)]), "invalid", "invalid-allocation");
  code(evaluatePortfolio(matrix, [allocate("a", 1), allocate("a", 1)]), "invalid", "invalid-allocation");
  code(evaluatePortfolio(matrix, [allocate("a", 1)], { confidence: 1 }), "invalid", "invalid-risk");
  code(evaluatePortfolio(matrix, [allocate("a", 1)], {
    conditions: [{ selectionId: "absent", outcomes: ["win"] }],
  }), "invalid", "invalid-portfolio");
  code(evaluatePortfolio({ ...matrix, rows: matrix.rows.slice(1) }, [allocate("a", 1)]), "invalid", "invalid-portfolio");
  const huge = value(buildPayoffMatrix(joint, [a, b], [straight("large", aId, manual(5))]));
  code(evaluatePortfolio(huge, [allocate("large", Number.MAX_VALUE)]), "invalid", "arithmetic-overflow");
});

test("ticket-only EV remains computable without assuming a full joint portfolio", () => {
  const input = (wager, stake, marginals) => ({ wager, stake, marginals,
    distribution: value(buildJointScenarios(marginals, independentOptions)) });
  const tickets = [input(aTicket, 2, [a]), input(bTicket, 1, [b]), input(bothTicket, 1, [a, b])];
  const expected = value(evaluatePortfolioExpectation(tickets));
  near(expected.expectedProfit, .6);
  near(expected.expectedRoi, .15);
  assert.equal(expected.tickets.length, 3);
  const conflict = input({ ...aTicket, wagerId: "another-a" }, 1, [marginal(a.selection, .5)]);
  code(evaluatePortfolioExpectation([...tickets, conflict]), "invalid", "infeasible-dependence");
  const unresolved = input(straight("missing", aId, { status: "unavailable" }), 1, [a]);
  code(evaluatePortfolioExpectation([...tickets, unresolved]), "unavailable", "pricing-required");
});

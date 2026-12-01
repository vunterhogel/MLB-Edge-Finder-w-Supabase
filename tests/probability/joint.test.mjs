import assert from "node:assert/strict";
import test from "node:test";
import { buildJointScenarios, jointWinBounds, validateDependenceEstimate, validateJointDistribution } from "edge-finder-probability";
import { at, code, decisive, near, quote, selection, value } from "./fixtures.mjs";

const marginal = (pick, win, push = 0, voidMass = 0) => ({
  selection: pick, estimate: { kind: "complete", conditioning: "unconditional",
    outcomes: { win, loss: 1 - (win + push + voidMass), push, void: voidMass } },
});
const find = (result, outcomes) => result.scenarios.find(row => row.outcomes.join(",") === outcomes)?.probability ?? 0;
const id = input => input.selection.selectionId;
const first = marginal(selection(), .60);
const second = marginal(selection({ marketType: "rebounds" }), .50);
const third = marginal(selection({ marketType: "assists" }), .30);
const training = {
  version: "validated-fixture-1", evidenceId: "held-out", validationStatus: "validated",
  trainingStart: "2025-01-01T00:00:00Z", trainingEnd: "2025-12-01T00:00:00Z",
  validatedAt: "2025-12-31T00:00:00Z", uniqueGames: 150, effectiveSampleSize: 121, shrinkageFactor: .8,
};
const correlation = {
  ...training, selectionA: id(first), selectionB: id(second), relationshipType: "same-player",
  method: "binary-outcomes", coefficient: .2, lowerBound: .1, upperBound: .3,
};
const pair = (a, b, model, constraints = []) => ({
  kind: "pair", eventId: a.selection.eventId, selectionIds: [id(a), id(b)], model, constraints,
});
const both = (model, options = {}) => buildJointScenarios([first, second], {
  asOf: at, eventDependence: [pair(first, second, model)], ...options,
});

test("three independent binary events produce eight scenarios with correct marginals", () => {
  const picks = ["a", "b", "c"].map((eventId, i) => marginal(selection({ eventId }), [.6, .5, .4][i]));
  const options = { asOf: at, crossEvent: "assume-independent" };
  const distribution = value(buildJointScenarios(picks, options));
  assert.equal(distribution.scenarios.length, 8);
  near(find(distribution, "win,win,win"), .12);
  near(find(distribution, "loss,loss,loss"), .12);
  value(validateJointDistribution(distribution, picks));
  assert.deepEqual(distribution, value(buildJointScenarios([...picks].reverse(), options)));
  assert.deepEqual(distribution.assumptions, [{ eventIds: ["a", "b", "c"], method: "cross-event-independence" }]);
  code(buildJointScenarios(picks, { asOf: at }), "unavailable", "independence-required");
  code(buildJointScenarios(picks, { ...options, maxScenarios: 7 }), "unavailable", "scenario-limit");
  assert.equal(value(buildJointScenarios(picks, { ...options, maxScenarios: 8 })).scenarios.length, 8);
});

test("four-state event factorization preserves push and void and omits zero rows", () => {
  const picks = [marginal(selection({ eventId: "a" }), .3, .1, .2), marginal(selection({ eventId: "b" }), 0, 0, 1)];
  const distribution = value(buildJointScenarios(picks, { asOf: at, crossEvent: "assume-independent" }));
  assert.equal(distribution.scenarios.length, 4);
  near(find(distribution, "push,void"), .1);
  near(find(distribution, "void,void"), .2);
  value(validateJointDistribution(distribution, picks));
});

test("quotes of the same selection share a scenario column and conflicting marginals fail", () => {
  const anotherQuote = quote(first.selection, { sportsbookId: "another" });
  assert.equal(anotherQuote.selectionId, id(first));
  const distribution = value(buildJointScenarios([first, first], { asOf: at }));
  assert.deepEqual(distribution.selectionIds, [id(first)]);
  assert.equal(distribution.scenarios.length, 2);
  code(buildJointScenarios([first, marginal(first.selection, .61)], { asOf: at }), "invalid", "infeasible-dependence");
  code(buildJointScenarios([{ ...first, estimate: decisive() }], { asOf: at }), "unavailable", "missing-input");
});

test("alternate lines and complementary sides follow exact interval mathematics", () => {
  const a = marginal(selection({ line: 20.5 }), .65);
  const b = marginal(selection({ line: 25.5 }), .40);
  const distribution = value(buildJointScenarios([a, b], { asOf: at }));
  near(find(distribution, "win,win"), .40);
  near(find(distribution, "win,loss"), .25);
  near(find(distribution, "loss,loss"), .35);
  assert.equal(find(distribution, "loss,win"), 0);
  code(buildJointScenarios([a, marginal(b.selection, .70)], { asOf: at }), "invalid", "infeasible-dependence");

  const under = marginal(selection({ line: 20.5, side: "under" }), .35);
  const common = value(buildJointScenarios([a, b, under], { asOf: at }));
  assert.equal(common.scenarios.length, 3);
  value(validateJointDistribution(common, [a, b, under]));
  const ai = common.selectionIds.indexOf(id(a));
  const ui = common.selectionIds.indexOf(id(under));
  assert.ok(common.scenarios.every(row => row.outcomes[ai] !== row.outcomes[ui]));
});

test("shared-statistic push/void probabilities require coherent CDF and explicit void scope", () => {
  const a = marginal(selection(), .4, .1, .2);
  const b = marginal(selection({ side: "under" }), .3, .1, .2);
  const config = { asOf: at, eventDependence: [{ kind: "shared-statistic", eventId: "game-1" }] };
  code(buildJointScenarios([a, b], { asOf: at }), "unavailable", "unresolved-dependence");
  const joint = value(buildJointScenarios([a, b], config));
  near(find(joint, "push,push"), .1);
  near(find(joint, "void,void"), .2);
  code(buildJointScenarios([a, marginal(b.selection, .3, .1, .19)], config), "invalid", "infeasible-dependence");
  code(buildJointScenarios([a, marginal(b.selection, .3, .2, .2)], config), "invalid", "infeasible-dependence");
  const nestedWithPush = marginal(selection({ line: 21 }), .2, .1, .2);
  const nested = value(buildJointScenarios([nestedWithPush, a], config));
  value(validateJointDistribution(nested, [a, nestedWithPush]));
});

test("implication, mutual exclusion and sensitivity construct distinct binary pair models", () => {
  const implied = value(both({ kind: "exact-binary", relation: "b-win-implies-a-win" }));
  near(find(implied, "win,win"), .5);
  near(find(implied, "win,loss"), .1);
  assert.equal(find(implied, "loss,win"), 0);
  code(both({ kind: "exact-binary", relation: "a-win-implies-b-win" }), "invalid", "infeasible-dependence");
  code(both({ kind: "exact-binary", relation: "mutually-exclusive-wins" }), "invalid", "infeasible-dependence");
  const b = marginal(second.selection, .35);
  const exclusive = value(buildJointScenarios([first, b], { asOf: at,
    eventDependence: [pair(first, b, { kind: "exact-binary", relation: "mutually-exclusive-wins" })] }));
  assert.equal(find(exclusive, "win,win"), 0);
  near(find(exclusive, "loss,loss"), .05);
  const bounds = value(jointWinBounds(.6, .5));
  near(bounds.lower, .1);
  near(bounds.upper, .5);
  code(jointWinBounds(NaN, .5), "invalid", "invalid-probability");
  for (const q of [bounds.lower, bounds.upper]) near(find(value(both({ kind: "binary-sensitivity", jointWin: q })), "win,win"), q);
  near(find(value(both({ kind: "binary-sensitivity", jointWin: .1 })), "win,win"), .1);
  const tiny = value(jointWinBounds(1, 1e-16));
  assert.equal(tiny.lower, 1e-16);
  assert.equal(tiny.upper, 1e-16);
  code(both({ kind: "binary-sensitivity", jointWin: .51 }), "invalid", "infeasible-dependence");
});

test("validated binary correlations require correct pair, evidence, method and feasibility", () => {
  const joint = value(both({ kind: "binary-correlation", estimate: correlation }));
  near(find(joint, "win,win"), .3 + .2 * Math.sqrt(.6 * .4 * .5 * .5));
  assert.equal(joint.assumptions[0].evidenceId, training.evidenceId);
  assert.equal(joint.assumptions[0].provenance.shrinkageFactor, .8);
  value(validateDependenceEstimate(correlation, at));
  for (const correction of [{ trainingEnd: "2026-02-01T00:00:00Z" }, { evidenceId: undefined }, { validatedAt: "2026-02-01T00:00:00Z" },
    { effectiveSampleSize: -1 }, { lowerBound: .25 }, { coefficient: 1.1 }]) {
    code(validateDependenceEstimate({ ...correlation, ...correction }, at), "invalid", "invalid-dependence");
  }
  for (const correction of [{ method: "standardized-residuals" }, { validationStatus: "provisional" }]) {
    code(both({ kind: "binary-correlation", estimate: { ...correlation, ...correction } }), "unavailable", "unresolved-dependence");
  }
  code(both({ kind: "binary-correlation", estimate: { ...correlation, selectionB: id(third) } }), "invalid", "selection-mismatch");
  code(both({ kind: "binary-correlation", estimate: { ...correlation, coefficient: 1, upperBound: 1 } }), "invalid", "infeasible-dependence");
  code(buildJointScenarios([marginal(first.selection, 1), second], { asOf: at,
    eventDependence: [pair(first, second, { kind: "binary-correlation", estimate: correlation })] }), "invalid", "invalid-dependence");
});

test("same-event group must be covered, including when combined with other events", () => {
  const model = { kind: "binary-correlation", estimate: correlation };
  const outside = marginal(selection({ eventId: "game-2" }), .2);
  const options = { asOf: at, crossEvent: "assume-independent", eventDependence: [pair(first, second, model)] };
  code(buildJointScenarios([first, second], { asOf: at }), "unavailable", "unresolved-dependence");
  code(buildJointScenarios([first, second, third, outside], options), "unavailable", "unresolved-dependence");
  const joint = value(buildJointScenarios([first, outside, second], options));
  near(find(joint, "win,win,win"), (.3 + .2 * Math.sqrt(.6 * .4 * .25)) * .2);
  value(validateJointDistribution(joint, [first, second, outside]));
  code(buildJointScenarios([first, third], options), "invalid", "selection-mismatch");
});

test("four-state tables enforce full marginals, shared void, and known threshold logic", () => {
  const a = marginal(first.selection, .4, .1, .2);
  const b = marginal(second.selection, .3, .2, .2);
  const rows = [
    { outcomes: ["win", "win"], probability: .3 },
    { outcomes: ["win", "push"], probability: .1 },
    { outcomes: ["push", "push"], probability: .1 },
    { outcomes: ["loss", "loss"], probability: .3 },
    { outcomes: ["void", "void"], probability: .2 },
  ];
  const model = { kind: "joint-table", basis: "explicit-scenario", cells: rows };
  const build = (candidate, rule = ["shared-void"]) => buildJointScenarios([a, b], {
    asOf: at, eventDependence: [pair(a, b, candidate, rule)],
  });
  assert.equal(value(build(model)).assumptions[0].method, "joint-table:explicit-scenario");
  code(build({ kind: "binary-correlation", estimate: correlation }), "unavailable", "unresolved-dependence");
  code(build(model, ["mutually-exclusive-wins"]), "invalid", "infeasible-dependence");
  code(build({ ...model, cells: [...rows.slice(0, 3), { outcomes: ["loss", "loss"], probability: .1 },
    { outcomes: ["loss", "void"], probability: .2 }, { outcomes: ["void", "loss"], probability: .2 }] }),
    "invalid", "infeasible-dependence");
  assert.equal(value(build({ ...model, basis: "validated-estimate", provenance: training })).assumptions[0].version, training.version);
  code(build({ ...model, basis: "validated-estimate", provenance: { ...training, validationStatus: "provisional" } }),
    "unavailable", "unresolved-dependence");
  const c = marginal(selection({ line: 25.5 }), .4);
  code(buildJointScenarios([first, c], { asOf: at,
    eventDependence: [pair(first, c, { kind: "binary-sensitivity", jointWin: .2 })] }),
    "invalid", "infeasible-dependence");
});

test("joint validator rejects bad rows and distorted marginals even with correct total", () => {
  const distribution = value(both({ kind: "binary-sensitivity", jointWin: .3 }));
  const validate = candidate => validateJointDistribution(candidate, [first, second]);
  const scenarios = distribution.scenarios;
  code(validate({ ...distribution, scenarios: [...scenarios, scenarios[0]] }), "invalid", "invalid-joint-input");
  code(validate({ ...distribution, selectionIds: [id(first), id(first)] }), "invalid", "invalid-joint-input");
  code(validate({ ...distribution, scenarios: [{ outcomes: ["win", "draw"], probability: 1 }] }), "invalid", "invalid-joint-input");
  code(validate({ ...distribution, scenarios: scenarios.slice(1) }), "invalid", "invalid-mass");
  code(validate({ ...distribution, scenarios: [{ outcomes: ["win", "win"], probability: 1 }] }), "invalid", "infeasible-dependence");
});

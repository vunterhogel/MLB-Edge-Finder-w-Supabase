import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDnpRefund, straightCashEv, unresolvedOutcomes, validateEstimate } from "edge-finder-probability";
import { american, code, decisive, near, selection, settlement, value } from "./fixtures.mjs";

const pick = selection();
const context = { settlement, participation: .8, pushGivenParticipation: .1, voidGivenParticipation: 0 };
const partial = {
  kind: "partial", conditioning: "given-participation", outcomes: { win: .5, loss: .3, push: null, void: null },
};

test("validates full and partial distributions and enumerates explicit unknowns", () => {
  const complete = { kind: "complete", conditioning: "unconditional", outcomes: { win: .1, loss: .2, push: .3, void: .4 } };
  value(validateEstimate(complete));
  value(validateEstimate(partial));
  assert.deepEqual(unresolvedOutcomes(partial), ["push", "void"]);
  for (const win of [-.001, 1.1, NaN, Infinity, undefined]) {
    code(validateEstimate({ ...complete, outcomes: { ...complete.outcomes, win } }), "invalid", "invalid-probability");
  }
  code(validateEstimate({ ...partial, outcomes: { ...partial.outcomes, loss: .7 } }), "invalid", "invalid-mass");
  code(validateEstimate({ ...complete, outcomes: { ...complete.outcomes, win: 0 } }), "invalid", "invalid-mass");
  code(validateEstimate({ ...complete, conditioning: "given-participation" }), "invalid", "invalid-estimate");
  code(validateEstimate({ ...decisive(), outcomes: { ...decisive().outcomes, push: null } }), "invalid", "invalid-estimate");
  code(validateEstimate({ ...partial, kind: "complete", conditioning: "unconditional" }), "invalid", "invalid-estimate");
});
test("normalizes decisive win, push and DNP with explicitly zero active void", () => {
  const estimate = value(normalizeDnpRefund(pick, decisive(), context));
  assert.equal(estimate.kind, "complete");
  near(estimate.outcomes.win, .4176);
  near(estimate.outcomes.loss, .3024);
  near(estimate.outcomes.push, .08);
  near(estimate.outcomes.void, .20);
});
test("retains post-participation void mass in both normalization paths", () => {
  const active = { kind: "conditional", conditioning: "given-participation",
    outcomes: { win: .464, loss: .336, push: .1, void: .1 } };
  const direct = value(normalizeDnpRefund(pick, active, { settlement, participation: .8 }));
  const separate = value(normalizeDnpRefund(pick, decisive(), { ...context, voidGivenParticipation: .1 }));
  for (const state of ["win", "loss", "push", "void"]) near(direct.outcomes[state], separate.outcomes[state]);
  near(direct.outcomes.void, .28);
});
test("unknown and contradictory inputs never silently produce a full distribution", () => {
  for (const input of [{ ...context, participation: null }, { ...context, pushGivenParticipation: undefined },
    { ...context, voidGivenParticipation: null }]) {
    code(normalizeDnpRefund(pick, decisive(), input), "unavailable", "missing-input");
  }
  code(normalizeDnpRefund(pick, partial, { settlement, participation: .8 }), "unavailable", "missing-input");
  code(normalizeDnpRefund(pick, partial, context), "invalid", "invalid-estimate");
  code(normalizeDnpRefund(pick, decisive(), { ...context, settlement: { ...settlement, ruleVersion: "2" } }), "invalid", "settlement-mismatch");
  code(normalizeDnpRefund(pick, decisive(), { ...context, settlement: { ...settlement, nonParticipation: "loss" } }), "invalid", "unsupported-settlement");
  code(normalizeDnpRefund(pick, decisive(), { ...context, pushGivenParticipation: .95, voidGivenParticipation: .1 }), "invalid", "invalid-mass");
  code(normalizeDnpRefund(pick, decisive(), { ...context, participation: 2 }), "invalid", "invalid-probability");
});
test("zero-mass branches need no conditional estimates inside that branch", () => {
  assert.deepEqual(value(normalizeDnpRefund(pick, partial, { settlement, participation: 0 })).outcomes,
    { win: 0, loss: 0, push: 0, void: 1 });
  const unavailableDecisive = { ...decisive(), kind: "partial", outcomes: { win: null, loss: null, push: 0, void: 0 } };
  const onlyRefunds = value(normalizeDnpRefund(pick, unavailableDecisive, { ...context, pushGivenParticipation: 1 }));
  near(onlyRefunds.outcomes.push, .8);
  near(onlyRefunds.outcomes.void, .2);
  code(normalizeDnpRefund(pick, decisive(), { ...context, participation: 0, pushGivenParticipation: NaN }), "invalid", "invalid-probability");
});
test("cash EV carries its conditioning and scales with participation", () => {
  const price = american(-110);
  const ev = estimate => value(straightCashEv(price, estimate, "push-and-void-refund"));
  assert.equal(ev(partial).conditioning, "given-participation");
  const full = value(normalizeDnpRefund(pick, decisive(), context));
  near(ev(full).netPerUnit, .8 * .9 * ev(decisive()).netPerUnit);
  code(straightCashEv(price, { ...partial, outcomes: { ...partial.outcomes, loss: null } },
    "push-and-void-refund"), "unavailable", "missing-input");
  code(straightCashEv(price, partial, "other"), "invalid", "unsupported-settlement");
});

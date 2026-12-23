/* NBA engine pins. v6.5 (12/22 checkpoint) changed only the weights: a uniform 0.10 on every player prop, a
   pre-registered prospective test 12/23-1/12. These tests fail if anything changes what the engine projects (the
   v6.4 golden outputs still hold for projections and raw probabilities), pin the v6.5 weights and the production
   formula, and pin the v6.4 correctness fix (props conditional on playing). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CALIB_KEEP, CALIB_KEEP_V64, CALIB_TAU, MODEL_VERSION, calculateInjuryAvailability, evalBet, playerMeans, projectPlayer, propPlayFactor } from "../src/sports/nba/engine";
import { disagreementWeight } from "../src/core/math";
import golden from "./fixtures/nba-v6.4-engine.json";
import { NBA_LINES, NBA_TYPES, nbaCtx } from "./fixtures/nbaCtx";

test("model version is nba-v6.5 during its pre-registered test", () => {
  assert.equal(MODEL_VERSION, "nba-v6.5-2026-12-22");
});

test("v6.5 weights: 0.10 on every player prop, 0 on game lines (pre-registered)", () => {
  for (const [t, w] of Object.entries(CALIB_KEEP)) assert.equal(w, ["Spread", "Total", "Moneyline"].includes(t) ? 0 : 0.10, t);
  assert.deepEqual(Object.keys(CALIB_KEEP).sort(), Object.keys(CALIB_KEEP_V64).sort());
  // the rollback stays exactly the v6.4 pre-registered weights
  assert.deepEqual(
    Object.fromEntries(Object.entries(CALIB_KEEP_V64).filter(([, v]) => v > 0)),
    { "Points": 0.10, "Assists": 0.15, "Steals": 0.05, "Pts+Reb+Ast": 0.10, "Reb+Ast": 0.05 },
  );
});

/* Node versions differ in the last bit of Math.pow / Math.exp (Node 24 vs 22: ~3e-16 relative), so numbers are
   compared to a tolerance far below anything a model change produces: projections to 1e-9 relative (a 0.001 change
   in one rate moves them ~1e-3), probabilities to 1e-4 (one Monte Carlo draw in 50,000 is 2e-5). */
const near = (a, b, rel) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));
const closeTo = (a, b, tol, msg) => assert.ok(a === b || (a != null && b != null && near(a, b, tol)), `${msg}: ${a} vs golden ${b}`);

test("projections and raw probabilities match the v6.4 golden outputs; production = market + 0.10 x disagreement x lean", () => {
  for (const status of [null, "QUESTIONABLE", "DOUBTFUL"]) {
    const ctx = nbaCtx(status);
    for (const t of NBA_TYPES) {
      const line = NBA_LINES[t];
      const pre = projectPlayer(ctx, t, line);
      const two = !(t === "Double-Double" || t === "Triple-Double");
      const ev = evalBet({ ctx, type: t, line: String(line), side: "over", odds: -115, overOdds: -115, underOdds: two ? -105 : null }, pre);
      const g = golden[`${status}|${t}`];
      assert.ok(g, `missing golden ${status}|${t}`);
      closeTo(pre.pOver, g.pOver, 1e-4, `${status}|${t} pOver`);
      closeTo(pre.proj, g.proj, 1e-9, `${status}|${t} proj`);
      assert.equal(pre.calc.logTag, g.logTag, `${status}|${t} logTag`);
      const dis = t === "Double-Double" || t === "Triple-Double" ? 1 : disagreementWeight(pre.proj, line, CALIB_TAU);
      closeTo(ev.modelP, g.novig + 0.10 * dis * (g.rawModelP - g.novig), 1e-4, `${status}|${t} modelP`);
      closeTo(ev.rawModelP, g.rawModelP, 1e-4, `${status}|${t} rawModelP`);
      closeTo(ev.novig, g.novig, 1e-9, `${status}|${t} novig`);
    }
  }
});

/* Correctness fix (joint plan 2.3 / ChatGPT section 3): a prop voids if the player doesn't participate, so its
   projection is conditional on playing. The test checks the expected-availability multiplier (P(play)) is not
   applied. It does not forbid an empirically fitted workload factor for players who do play (doubtful 0.9 today). */
test("player props are conditional on playing: no P(play) multiplier", () => {
  for (const status of ["QUESTIONABLE", "DAY_TO_DAY", "PROBABLE", "DOUBTFUL"]) {
    const m = playerMeans(nbaCtx(status));
    assert.equal(m.avail, propPlayFactor(status), `${status}: minutes use the if-plays factor`);
    assert.notEqual(m.avail, calculateInjuryAvailability(status), `${status}: not the expected-availability factor`);
  }
  const healthy = playerMeans(nbaCtx(null)), q = playerMeans(nbaCtx("QUESTIONABLE"));
  assert.equal(q.minutes, healthy.minutes, "a questionable player who plays is projected like a healthy one");
});

test("an OUT player is not priced", () => {
  const pre = projectPlayer(nbaCtx("OUT"), "Points", 21.5);
  assert.equal(pre.pOver, null);
  assert.equal(pre.proj, null);
});

/* v6.5 shadow: a uniform 0.20 in the same form as production (disagreement weight included), logged as shadowP. */
test("v6.5 shadow prices the same rows at 0.20 with the disagreement weight", async () => {
  const NBA = (await import("../src/sports/nba/adapter")).default as any;
  const { annotateEntry } = await import("../src/core/provenance");
  const e = { type: "Rebounds", line: 4.5, proj: 4.9, rawModelP: 0.58, modelP: null, novig: 0.50, fairP: 0.52, side: "over" };
  const dis = disagreementWeight(4.9, 4.5, CALIB_TAU);
  e.modelP = 0.52 + 0.10 * dis * (0.58 - 0.52);                       // production, anchored on the consensus
  const a = annotateEntry(e, { policy: NBA.policy, modelVersion: MODEL_VERSION });
  assert.equal(a.policy, "nba-v6.5-uniform");
  assert.equal(a.validation, "pre-registered");
  assert.equal(a.shadowLabel, "nba-uniform-0.20");
  assert.ok(Math.abs(a.shadowP - (0.52 + 0.20 * dis * (0.58 - 0.52))) < 1e-4, `shadowP ${a.shadowP}`);
  const line = annotateEntry({ ...e, type: "Total", proj: null }, { policy: NBA.policy, modelVersion: MODEL_VERSION });
  assert.equal(line.shadowP, null);                                    // game lines: no shadow
});

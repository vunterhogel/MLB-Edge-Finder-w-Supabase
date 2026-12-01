/* NBA v6.4 is frozen as a pre-registered prospective test (Option A, joint plan). These tests fail if anything
   changes what the v6.4 engine produces, and pin the v6.4 correctness fix (props conditional on playing). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CALIB_KEEP, MODEL_VERSION, calculateInjuryAvailability, evalBet, playerMeans, projectPlayer, propPlayFactor } from "../src/sports/nba/engine";
import golden from "./fixtures/nba-v6.4-engine.json";
import { NBA_LINES, NBA_TYPES, nbaCtx } from "./fixtures/nbaCtx";

test("model version stays nba-v6.4 during the frozen evaluation", () => {
  assert.equal(MODEL_VERSION, "nba-v6.4-2026-11-30");
});

test("v6.4 production weights are unchanged (pre-registered)", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(CALIB_KEEP).filter(([, v]) => v > 0)),
    { "Points": 0.10, "Assists": 0.15, "Steals": 0.05, "Pts+Reb+Ast": 0.10, "Reb+Ast": 0.05 },
  );
});

/* Node versions differ in the last bit of Math.pow / Math.exp (Node 24 vs 22: ~3e-16 relative), so numbers are
   compared to a tolerance far below anything a model change produces: projections to 1e-9 relative (a 0.001 change
   in one rate moves them ~1e-3), probabilities to 1e-4 (one Monte Carlo draw in 50,000 is 2e-5). */
const near = (a, b, rel) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));
const closeTo = (a, b, tol, msg) => assert.ok(a === b || (a != null && b != null && near(a, b, tol)), `${msg}: ${a} vs golden ${b}`);

test("every projection and probability matches the v6.4 golden outputs", () => {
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
      closeTo(ev.modelP, g.modelP, 1e-4, `${status}|${t} modelP`);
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

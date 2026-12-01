/* Option A (Hunter, 12/1): NHL and NFL production weights 0, previous weights as the shadow policy. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as NHL from "../src/sports/nhl/engine";
import * as NFL from "../src/sports/nfl/engine";
import { applyConsensus } from "../src/core/consensus";

test("versions bumped", () => {
  assert.equal(NHL.MODEL_VERSION, "nhl-v3.6-2026-12-01");
  assert.equal(NFL.MODEL_VERSION, "nfl-v4.5-2026-12-01");
});

test("NHL: every production weight is 0 and an unknown market falls back to 0 (was 0.40)", () => {
  for (const [t, w] of Object.entries(NHL.CALIB_KEEP)) assert.equal(w, 0, t);
  assert.equal(NHL.keepFor("Some New Market"), 0);
  assert.equal(NHL.calibrateToMarket(0.71, 0.52, "Shots on Goal"), 0.52);
  assert.equal(NHL.calibrateToMarket(0.71, 0.52, "Some New Market"), 0.52);
});

test("NHL shadow policy keeps the v3.4 weights", () => {
  assert.equal(NHL.SHADOW_KEEP["Shots on Goal"], 0.08);
  assert.equal(NHL.SHADOW_KEEP["Points"], 0.08);
  assert.equal(NHL.SHADOW_KEEP["Saves"], 0);
  assert.equal(NHL.SHADOW_LABEL, "nhl-v3.4-weights");
});

test("NFL: every production weight is 0, default 0; shadow keeps v4.3", () => {
  for (const [t, w] of Object.entries(NFL.CALIB_KEEP)) assert.equal(w, 0, t);
  assert.equal(NFL.keepFor("Some New Market"), 0);
  assert.equal(NFL.calibrateToMarket(0.66, 0.5, "Receiving Yards"), 0.5);
  assert.equal(NFL.SHADOW_KEEP["Receiving Yards"], 0.15);
  assert.equal(NFL.SHADOW_KEEP["Receptions"], 0.05);
  assert.equal(NFL.SHADOW_KEEP_DEFAULT, 0.10);
});

test("NHL / NFL (anchor off): the consensus is logged but the row keeps its book no-vig price", () => {
  const e = { type: "Shots on Goal", side: "over", line: "2.5", odds: -120, novig: 0.52, rawModelP: 0.71, modelP: 0.52, edge: 0, ev: -0.047 };
  const book = (o, u) => ({ rows: [{ o, u }], gl: {} });
  const match = (x, rows) => (x.side === "over" ? rows[0].o : rows[0].u);
  const out = applyConsensus(e, { fanduel: book(-130, 110), betmgm: book(-125, 105) }, match, false);
  assert.equal(out.modelP, 0.52);
  assert.equal(out.ev, -0.047);
  assert.ok(out.fairP > 0.52 && out.fairBooks === 2);
  assert.deepEqual(out.fairBookKeys, ["fanduel", "betmgm"]);
  assert.equal(out.consensusAnchored, false);
});

test("with weight 0 and the anchor on (NBA), the consensus step prices the row at the consensus exactly", () => {
  const e = { type: "Shots on Goal", side: "over", line: "2.5", odds: -120, novig: 0.52, rawModelP: 0.71, modelP: 0.52 };
  const book = (o, u) => ({ rows: [{ o, u }], gl: {} });
  const match = (x, rows) => (x.side === "over" ? rows[0].o : rows[0].u);
  const out = applyConsensus(e, { fanduel: book(-130, 110), betmgm: book(-125, 105) }, match);
  assert.ok(Math.abs(out.modelP - out.fairP) < 1e-12);
  assert.equal(out.fairBooks, 2);
});

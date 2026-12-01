import { test } from "node:test";
import assert from "node:assert/strict";
import { annotateEntry, effectiveWeight, outcomeKey, quoteKey, refOf, selectionKey } from "../src/core/provenance";

const nhlPolicy = {
  id: "nhl-optionA-market", validation: () => "market-only",
  shadowKeep: (t) => ({ "Shots on Goal": 0.08 })[t] ?? null, shadowLabel: "nhl-v3.4-weights",
  oneSided: new Set(), isLineType: (t) => t === "Moneyline",
};
const nbaPolicy = {
  id: "nba-v6.4-frozen", validation: (t) => (t === "Assists" ? "pre-registered" : "market-only"),
  shadowKeep: null, shadowLabel: null, oneSided: new Set(["Double-Double"]), isLineType: () => false,
};

test("a consensus that was logged but not anchored is not the reference (NHL / NFL)", () => {
  const e = { gamePk: "1", playerId: "9", type: "Shots on Goal", line: "2.5", side: "over", book: "draftkings", odds: -120, novig: 0.52, fairP: 0.55, consensusAnchored: false, rawModelP: 0.7, modelP: 0.52, devigged: true };
  const a = annotateEntry(e, { policy: nhlPolicy, modelVersion: "nhl-v3.6-2026-12-01" });
  assert.equal(a.refSource, "book-novig");
  assert.equal(a.ref, 0.52);
  assert.equal(a.effW, 0);
  assert.equal(a.shadowP, +(0.52 + 0.08 * 0.18).toFixed(4));
});

test("consensus row at weight 0: market-only, shadow priced at ref + 0.08 x lean", () => {
  const e = { gamePk: "1", playerId: "9", type: "Shots on Goal", line: "2.5", side: "over", book: "draftkings", odds: -120, novig: 0.52, fairP: 0.55, rawModelP: 0.7, modelP: 0.55, devigged: true };
  const a = annotateEntry(e, { policy: nhlPolicy, modelVersion: "nhl-v3.5-2026-12-01", quoteAt: "2026-12-01T20:00:00Z", pricedAt: "2026-12-01T20:01:00Z" });
  assert.equal(a.refSource, "consensus");
  assert.equal(a.ref, 0.55);
  assert.equal(a.effW, 0);
  assert.equal(a.validation, "market-only");
  assert.equal(a.shadowP, +(0.55 + 0.08 * 0.15).toFixed(4));
  assert.equal(a.shadowLabel, "nhl-v3.4-weights");
  assert.equal(a.cond, "if-plays");
  assert.equal(a.modelP, 0.55, "annotation never changes the probability");
  assert.equal(a.quoteAt, "2026-12-01T20:00:00Z");
});

test("effective weight is read back off the row (NBA: keep x disagreement weight)", () => {
  assert.equal(effectiveWeight(0.5 + 0.15 * 0.8 * 0.1, 0.6, 0.5), +(0.15 * 0.8).toFixed(3));
  assert.equal(effectiveWeight(0.5, 0.5, 0.5), null, "no lean: not identified");
});

test("reference sources", () => {
  assert.equal(refOf({ novig: 0.5, devigged: true }, nbaPolicy).refSource, "book-novig");
  assert.equal(refOf({ type: "Double-Double", novig: 0.2, devigged: false }, nbaPolicy).refSource, "book-onesided");
  assert.equal(refOf({ type: "Points", novig: 0.5, devigged: false }, nbaPolicy).refSource, "book-implied");
  const a = annotateEntry({ type: "Assists", side: "over", novig: 0.5, fairP: null, devigged: true, rawModelP: 0.6, modelP: 0.515 }, { policy: nbaPolicy, modelVersion: "nba-v6.4-2026-11-30" });
  assert.equal(a.validation, "pre-registered");
  assert.equal(a.shadowP, null);
  assert.equal(a.effW, 0.15);
});

test("identity keys", () => {
  const e = { gamePk: 401, playerId: "77", type: "Points", line: "21.5", side: "over", book: "draftkings", quoteAt: "T" };
  assert.equal(outcomeKey("nba", e), "nba|401|77|Points");
  assert.equal(selectionKey("nba", e), "nba|401|77|Points|21.5|over");
  assert.equal(quoteKey("nba", e), "nba|401|77|Points|21.5|over|draftkings|T");
  assert.equal(outcomeKey("nba", { gamePk: 401, playerId: "", type: "Total" }), "nba|401|game|Total");
});

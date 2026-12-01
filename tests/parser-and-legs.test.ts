import { test } from "node:test";
import assert from "node:assert/strict";
import { putStat } from "../src/core/espn";
import { boardLogLegs } from "../src/parlay/model";
import { firstPerOutcome } from "../src/core/model";

test("made-attempted keeps the made count under the combined name and adds both halves", () => {
  const s = putStat({}, "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "2-5");
  assert.equal(s["threePointFieldGoalsMade-threePointFieldGoalsAttempted"], 2, "unchanged: what the v6.4 engine reads");
  assert.equal(s.threePointFieldGoalsMade, 2);
  assert.equal(s.threePointFieldGoalsAttempted, 5);
  const t = putStat({}, "freeThrowsMade-freeThrowsAttempted", "0-0");
  assert.equal(t.freeThrowsAttempted, 0);
});

test("plain stats are unchanged", () => {
  const s = putStat({}, "points", "27");
  assert.deepEqual(s, { points: 27 });
  assert.deepEqual(putStat({}, "plusMinus", "-7"), { plusMinus: -7 });
});

test("a separately reported half is never overwritten by the split", () => {
  const s = { fieldGoalsMade: 9 };
  putStat(s, "fieldGoalsMade-fieldGoalsAttempted", "8-15");
  assert.equal(s.fieldGoalsMade, 9);
  assert.equal(s.fieldGoalsAttempted, 15);
});

test("a board-log leg never uses the raw model probability as its calibrated probability", () => {
  const sport = { id: "nhl", config: { isLineType: () => false } };
  const legs = boardLogLegs(sport, [
    { logId: "a", settled: false, gamePk: "1", playerId: "2", type: "Points", line: "0.5", side: "over", odds: -120, novig: 0.52, rawModelP: 0.7, calibratedP: null },
    { logId: "b", settled: false, gamePk: "1", playerId: "3", type: "Points", line: "0.5", side: "over", odds: -120, novig: 0.52, rawModelP: 0.7, calibratedP: 0.52, fairP: 0.53, fairBooks: 3, modelVersion: "nhl-v3.5-2026-12-01", refSource: "consensus", effW: 0, validation: "market-only", shadowP: 0.5348 },
  ]);
  assert.equal(legs[0].modelP, null);
  assert.equal(legs[1].modelP, 0.52);
  assert.equal(legs[1].rawModelP, 0.7);
  assert.equal(legs[1].consensusP, 0.53);
  assert.equal(legs[1].validation, "market-only");
  assert.equal(legs[1].cond, "if-plays");
});

test("Model tab scores one row per outcome: the first line logged", () => {
  const rows = [
    { date: "d", gamePk: "1", playerId: "9", type: "Points", side: "over", line: "21.5", loggedAt: "2026-12-01T15:00:00Z" },
    { date: "d", gamePk: "1", playerId: "9", type: "Points", side: "over", line: "22.5", loggedAt: "2026-12-01T18:00:00Z" },
    { date: "d", gamePk: "1", playerId: "9", type: "Points", side: "under", line: "21.5", loggedAt: "2026-12-01T15:00:00Z" },
    { date: "d", gamePk: "1", playerId: "", type: "Spread", side: "home", line: "-3.5", loggedAt: "2026-12-01T15:00:00Z" },
  ];
  const out = firstPerOutcome(rows);
  assert.equal(out.length, 3);
  assert.equal(out.find((r) => r.side === "over").line, "21.5");
});

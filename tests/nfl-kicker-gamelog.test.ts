// NFL kickers (12/24): ESPN's gamelog names the kicker columns as made-attempted pairs and "totalKickingPoints".
// The old aliases matched none of them, so every kicker's per-game Kicking Points / FG Made read as 0.
// Names and the stat row below are verbatim from Ka'imi Fairbairn's live 2026 gamelog (ESPN athlete 2971573).
import test from "node:test";
import assert from "node:assert/strict";
import { STAT_ALIASES, pickAlias, statsByEventFromGamelog, trendValueForGame } from "../src/sports/nfl/data";

const names = ["fieldGoalsMade1_19-fieldGoalAttempts1_19", "fieldGoalsMade20_29-fieldGoalAttempts20_29", "fieldGoalsMade30_39-fieldGoalAttempts30_39",
  "fieldGoalsMade40_49-fieldGoalAttempts40_49", "fieldGoalsMade50-fieldGoalAttempts50", "longFieldGoalMade", "fieldGoalPct",
  "fieldGoalsMade-fieldGoalAttempts", "fieldGoalsMadeYardsAverage", "extraPointsMade-extraPointAttempts", "totalKickingPoints"];
const gamelog = { seasonTypes: [{ categories: [{ events: [
  { eventId: "401873132", stats: ["0-0", "0-0", "0-0", "0-0", "1-1", "59", "100.0", "1-1", "59", "1-1", "4"] },
  { eventId: "401873120", stats: ["0-0", "1-1", "1-1", "1-2", "1-1", "52", "80.0", "4-5", "38", "1-1", "13"] },
] }] }] };

test("kicker columns resolve to the overall FG, XP and points columns (not a distance bucket)", () => {
  assert.equal(pickAlias(names, "fgMade"), 7);
  assert.equal(pickAlias(names, "xpMade"), 9);
  assert.equal(pickAlias(names, "kickPts"), 10);
});

test("per-game kicking points and FG made come through with real values", () => {
  const idx = Object.fromEntries(Object.keys(STAT_ALIASES).map((k) => [k, pickAlias(names, k)]));
  const by = statsByEventFromGamelog(gamelog, idx);
  assert.equal(by["401873132"].kickPts, 4);
  assert.equal(by["401873132"].fgMade, 1);
  assert.equal(by["401873120"].kickPts, 13);
  assert.equal(by["401873120"].fgMade, 4);
  assert.equal(by["401873120"].xpMade, 1);
  assert.equal(trendValueForGame(by["401873120"], "Kicking Points"), 13);
  assert.equal(trendValueForGame(by["401873120"], "Field Goals Made"), 4);
});

test("a stat the gamelog doesn't carry is missing, not a zero", () => {
  assert.equal(trendValueForGame({ rec: 5 }, "Kicking Points"), null);
  assert.equal(trendValueForGame({ rec: 0 }, "Receptions"), 0);
  assert.equal(trendValueForGame({}, "Anytime TD"), 0);   // derived combo: unchanged
});

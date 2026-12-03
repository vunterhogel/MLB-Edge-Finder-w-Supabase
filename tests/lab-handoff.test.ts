// Trend Lab to the Picks optimizer, and My stats' source split (step 4).
import test from "node:test";
import assert from "node:assert/strict";
import { addLabPick, clearPicks, getCard, resolveCard, toPick } from "../src/optimizer/picks";
import { labEntry } from "../src/core/lab/prices";
import { betSource } from "../src/hub/common";

const soon = new Date(Date.now() + 3 * 3600e3).toISOString();
const alt = labEntry({ gamePk: "401", game: "NYK@BOS", pid: "3934672", name: "Jalen Brunson", gameTimeIso: soon }, "Pts+Reb+Ast", "over", 34.5, -250, 0.82, 38.1,
  { odds: -250, text: "-250", src: "alt", fromBoard: null, at: new Date().toISOString() }, "9/10 (last 10), realistic 82%");

test("a Lab line off the Board: its realistic rate is your %, not the board model's", () => {
  clearPicks();
  const p = toPick("nba", alt)!;
  assert.equal(p.boardP, null); assert.equal(p.boardEv, null); assert.equal(p.labNote, "9/10 (last 10), realistic 82%");
  const r = addLabPick("nba", alt, 0.82)!;
  assert.equal(r.full, false);
  assert.equal(getCard().picks[0]!.myP, 0.82);
  // not on any board: flagged as a Lab pick (not "gone from the board"), still usable at your %
  const [res] = resolveCard(getCard(), []);
  assert.deepEqual([res!.onBoard, res!.lab, res!.p, res!.source], [false, true, 0.82, "mine"]);
});

test("a Board play sent from the Lab keeps the Lab's reason at the Board's latest price", () => {
  clearPicks();
  const board = { id: "nba-401-p-pra-37.5-over", gamePk: "401", game: "NYK@BOS", playerId: "3934672", name: "Jalen Brunson", type: "Pts+Reb+Ast", line: "37.5", side: "over", odds: -110, book: "draftkings", modelP: 0.55, novig: 0.5, gameTimeIso: soon };
  addLabPick("nba", { ...board, labNote: "7/10" }, 0.6);
  const live = toPick("nba", { ...board, odds: -120 })!;
  const [res] = resolveCard(getCard(), [live]);
  assert.deepEqual([res!.onBoard, res!.lab, res!.pick.odds, res!.pick.labNote, res!.p], [true, false, -120, "7/10", 0.6]);
  clearPicks();
});

test("bet sources", () => {
  assert.equal(betSource({ source: "trend", optGroup: "opt_1" }), "trend");
  assert.equal(betSource({ optGroup: "opt_1" }), "optimizer");
  assert.equal(betSource({ key: "m-1", book: "manual" }), "manual");
  assert.equal(betSource({ key: "x", book: "draftkings" }), "board");
});

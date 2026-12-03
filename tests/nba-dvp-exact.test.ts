// NBA defense vs position by exact position: box scores only say G / F / C, so players' lines are grouped by
// their depth-chart slot (src/sports/nba/dvp.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { exactPositionRows } from "../src/sports/nba/dvp";

test("each player's line goes to his depth-chart slot; players on no chart are counted as uncovered", () => {
  const rows = [
    { d: "2026-11-30", t: 18, o: 2, p: 100, a: [["1", 34, 28, 4, 9, 3, 1, 0, 3], ["2", 30, 14, 3, 2, 2, 1, 0, 1], ["3", 32, 10, 11, 1, 0, 0, 2, 1], ["9", 4, 2, 1, 0, 0, 0, 0, 0]] },
    { d: "2026-12-01", t: 2, o: 18, p: 98, a: [["4", 36, 30, 5, 10, 4, 2, 0, 4], ["5", 28, 8, 12, 2, 0, 1, 3, 2]] },
  ];
  const slots = { "1": "PG", "2": "SG", "3": "C", "4": "PG", "5": "PF" };
  const { out, coverage } = exactPositionRows(rows, slots);
  assert.deepEqual(out[0].pos.PG, { min: 34, pts: 28, reb: 4, ast: 9, fg3m: 3, stl: 1, blk: 0, tov: 3 });
  assert.equal(out[0].pos.C.reb, 11);
  assert.equal(out[1].pos.PG.pts, 30); assert.equal(out[1].pos.PF.blk, 3);
  assert.equal(out[0].pos.SF, undefined);
  // 4 of 164 minutes were by a player on no depth chart
  assert.ok(Math.abs(coverage - 160 / 164) < 1e-9);
});

// Closing-line scoreboard (src/core/clv.ts) on hand-built snapshot rows.
import test from "node:test";
import assert from "node:assert/strict";
import { clvReport, clvStat } from "../src/core/clv";

const START = "2026-12-01T23:00:00.000Z";
const t = (minsBefore: number) => new Date(Date.parse(START) - minsBefore * 60000).toISOString();
let n = 0;
function row(o: Record<string, unknown>) {
  const side = (o.side as string) ?? "over", line = (o.line as string) ?? "24.5", pk = (o.gamePk as string) ?? "1", pl = (o.playerId as string) ?? "7";
  const outcomeKey = `nba|${pk}|${pl}|Points`;
  return { snapshotId: String(n++), checkpoint: "first", date: "2026-12-01", gameTimeIso: START, book: "draftkings", live: false, type: "Points",
    gamePk: pk, playerId: pl, side, line, outcomeKey, selectionKey: `${outcomeKey}|${line}|${side}`, odds: -110, fairBooks: 3, ...o };
}

test("a price that moves toward the model's side scores positive; the other side mirrors it", () => {
  const rows = [
    row({ at: t(180), lastSeenAt: t(180), novig: 0.5, rawModelP: 0.56, calibratedP: 0.5, fairP: 0.52 }),
    row({ checkpoint: "update", at: t(40), lastSeenAt: t(20), novig: 0.53, rawModelP: 0.56, calibratedP: 0.53, fairP: 0.53 }),
    row({ side: "under", at: t(180), lastSeenAt: t(180), novig: 0.5, rawModelP: 0.44, calibratedP: 0.5, fairP: 0.48 }),
    row({ side: "under", checkpoint: "update", at: t(40), lastSeenAt: t(20), novig: 0.47, rawModelP: 0.44, calibratedP: 0.47, fairP: 0.47 }),
  ];
  const r = clvReport(rows);
  assert.equal(r.graded, 2);
  const s = Object.fromEntries(r.signals.map((x) => [x.id, x]));
  assert.ok(Math.abs(s.all!.move) < 1e-12, "both sides cancel");
  assert.ok(Math.abs(s.modelSide!.move - 0.03) < 1e-12);
  assert.equal(s.modelSide!.n, 1);
  assert.ok(Math.abs(s.consSide!.move - 0.03) < 1e-12, "consensus priced the over higher than DK");
  const d = 1 + 100 / 110;
  assert.ok(Math.abs(s.modelSide!.clvEv - (0.53 * d - 1)) < 1e-12);
  assert.equal(s.modelEv!.n, 1, "0.56 x 1.909 > 1");
  assert.equal(s.boardEv, undefined, "the board never called it +EV");
});

test("no price near the start: not graded; a price first seen at the close: not an early bet", () => {
  const rows = [
    row({ at: t(300), lastSeenAt: t(200), novig: 0.5, rawModelP: 0.6 }),                       // last seen 200 min out
    row({ playerId: "8", at: t(20), lastSeenAt: t(10), novig: 0.5, rawModelP: 0.6 }),          // only seen at the close
  ];
  const r = clvReport(rows);
  assert.equal(r.noClose, 1);
  assert.equal(r.graded, 0);
});

test("tracked bets are graded from their own price; line moves count by direction", () => {
  const rows = [
    row({ at: t(180), lastSeenAt: t(180), novig: 0.5, rawModelP: 0.55 }),
    row({ checkpoint: "update", at: t(60), lastSeenAt: t(15), novig: 0.55, rawModelP: 0.55 }),
    row({ checkpoint: "bet", betKey: "b1", at: t(120), lastSeenAt: t(120), novig: 0.52, odds: -105, rawModelP: 0.55 }),
    // player 9: over 10.5 moves to 11.5 (toward the over)
    row({ playerId: "9", line: "10.5", at: t(200), lastSeenAt: t(150), novig: 0.5, rawModelP: 0.6 }),
    row({ playerId: "9", line: "11.5", at: t(90), lastSeenAt: t(10), novig: 0.5, rawModelP: 0.52 }),
  ];
  const r = clvReport(rows);
  const bet = r.signals.find((x) => x.id === "bets")!;
  assert.equal(bet.n, 1);
  assert.ok(Math.abs(bet.move - 0.03) < 1e-12);
  assert.deepEqual([r.lineMoves.your, r.lineMoves.against], [1, 0]);
  assert.deepEqual([r.lineMoves.byModel.your, r.lineMoves.byModel.against], [1, 0]);
});

test("standard errors cluster by game", () => {
  const pts = [{ gamePk: "a", type: "x", move: 0.02, clvEv: 0 }, { gamePk: "a", type: "x", move: 0.02, clvEv: 0 }, { gamePk: "b", type: "x", move: -0.02, clvEv: 0 }, { gamePk: "b", type: "x", move: -0.02, clvEv: 0 }];
  const s = clvStat(pts)!;
  assert.equal(s.n, 4); assert.equal(s.games, 2);
  assert.ok(Math.abs(s.moveSe - 0.02) < 1e-12, `${s.moveSe}`);
});

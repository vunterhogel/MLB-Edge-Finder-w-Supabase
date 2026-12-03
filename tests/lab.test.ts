// Trend Lab engine (src/core/lab/engine.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FILTER, describeFilter, fairAmerican, filterGames, labGames, ladder, ladderLines, lineAtTarget, marginOf, parseOdds, priceCheck, shrunkRate, wilson } from "../src/core/lab/engine";

// a player's rows, newest first: pts, home/away, minutes, result + score
const mk = (date: string, pts: number, home: boolean, min: number, result = "W", score = "110-100", opp = "BOS", post = false) => ({ date, pts, home, min, result, score, opp, post });
const cur = [
  mk("2026-12-01", 30, true, 36), mk("2026-11-30", 22, false, 34, "L", "99-120", "NYK"), mk("2026-11-27", 28, true, 35),
  mk("2026-11-25", 35, false, 38, "W", "101-99"), mk("2026-11-23", 18, true, 25, "W", "130-95"),
];
const prior = [mk("2026-04-10", 40, true, 40, "W", "100-98", "BOS", true), mk("2026-04-08", 25, false, 33)];
const value = (r: any, m: string) => (m === "Points" ? r.pts : null);
const meta = (r: any) => ({ date: r.date, opp: r.opp, home: r.home, min: r.min, margin: marginOf(r.result, r.score), post: r.post });

test("games are newest first across both seasons, with rest days between them", () => {
  const g = labGames(cur, prior, value, "Points", meta);
  assert.equal(g.length, 7);
  assert.deepEqual(g.map((x) => x.value), [30, 22, 28, 35, 18, 40, 25]);
  assert.equal(g[0].rest, 0);   // 12/1 after 11/30: back-to-back
  assert.equal(g[1].rest, 2);   // 11/30 after 11/27
  assert.equal(g[4].rest, null); // 11/23 after April: a season gap, not rest
  assert.equal(g[0].season, "cur"); assert.equal(g[5].season, "prior");
});

test("filters apply before the window: last 2 home games means two home games", () => {
  const g = labGames(cur, prior, value, "Points", meta);
  const home2 = filterGames(g, { ...DEFAULT_FILTER, window: "l5", venue: "home" }).slice(0, 2);
  assert.deepEqual(home2.map((x) => x.value), [30, 28]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "cur" }).length, 5);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "prior", post: false }).map((x) => x.value), [25]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "all", minMin: 35 }).map((x) => x.value), [30, 28, 35, 40]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "all", rest: "b2b" }).map((x) => x.value), [30]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "all", margin: "blowout", marginPts: 10 }).map((x) => x.value), [22, 18]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "all", opp: "NYK" }).map((x) => x.value), [22]);
  assert.deepEqual(filterGames(g, { ...DEFAULT_FILTER, window: "dates", from: "2026-11-25", to: "2026-11-30" }).map((x) => x.value), [22, 28, 35]);
});

test("the ladder counts hits per line and shrinks toward the longer history", () => {
  const sample = [30, 22, 28, 35, 18], base = [30, 22, 28, 35, 18, 40, 25];
  const r = ladder(sample, base, "over", [19.5, 24.5, 29.5]);
  assert.deepEqual(r.map((x) => [x.hits, x.n]), [[4, 5], [3, 5], [2, 5]]);
  // 24.5: sample 3/5, base 5/7 -> (3 + 6 x 5/7) / 11
  assert.ok(Math.abs(r[1].real! - (3 + 6 * (5 / 7)) / 11) < 1e-12);
  const under = ladder(sample, base, "under", [24.5]);
  assert.equal(under[0].hits, 2);
  // the toughest line he clears 60%+: 24.5 (3 of 5); for unders the lowest
  assert.equal(lineAtTarget(r, 0.6, "over")!.line, 24.5);
  assert.equal(lineAtTarget(ladder(sample, base, "under", [24.5, 29.5, 35.5]), 0.6, "under")!.line, 29.5);
  assert.equal(lineAtTarget(r, 0.95, "over"), null);
});

test("shrink and range behave at the edges", () => {
  assert.equal(shrunkRate(9, 10, 0.6), (9 + 6 * 0.6) / 16);
  assert.equal(shrunkRate(0, 0, null), 0.5);
  const [lo, hi] = wilson(9, 10)!;
  assert.ok(lo > 0.65 && lo < 0.8 && hi > 0.95 && hi <= 1);
  assert.equal(wilson(0, 0), null);
});

test("ladder lines: half points for small stats, round-number rungs for big ones, plus extras", () => {
  assert.deepEqual(ladderLines([0, 1, 3]), [0.5, 1.5, 2.5, 3.5, 4.5]);
  const yds = ladderLines([12, 48, 95, 130]);
  assert.ok(yds.length <= 32 && yds.every((x) => (x + 0.5) % 5 === 0));
  assert.ok(ladderLines([20, 30], [37.5]).includes(37.5));
});

test("prices: break-even, edge and EV against a rate; typed odds parse", () => {
  const p = priceCheck(0.9, -700)!;
  assert.ok(Math.abs(p.breakEven - 0.875) < 1e-9);
  assert.ok(Math.abs(p.edge! - 0.025) < 1e-9);
  assert.ok(Math.abs(p.ev! - (0.9 * (1 + 100 / 700) - 1)) < 1e-9);
  assert.equal(priceCheck(0.5, 50), null);
  assert.equal(parseOdds("-150"), -150); assert.equal(parseOdds("+120"), 120); assert.equal(parseOdds("120"), 120);
  assert.equal(parseOdds("2.5"), 150); assert.equal(parseOdds("1.5"), -200); assert.equal(parseOdds("-50"), null); assert.equal(parseOdds(""), null);
  assert.equal(fairAmerican(0.8), -400); assert.equal(fairAmerican(0.25), 300);
});

test("margin from ESPN's result and score; filter descriptions read plainly", () => {
  assert.equal(marginOf("W", "112-104"), 8); assert.equal(marginOf("L", "99-120"), -21); assert.equal(marginOf("", ""), null);
  assert.equal(describeFilter({ ...DEFAULT_FILTER, venue: "home", minMin: 30 }), "last 10, home, 30+ minutes");
});

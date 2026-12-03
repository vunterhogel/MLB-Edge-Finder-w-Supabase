// Defense vs position (src/core/lab/dvp.ts) and the Lab's defense filter.
import test from "node:test";
import assert from "node:assert/strict";
import { buildDvp, cellFor, describeCell, inTier, ordinal, tierOf } from "../src/core/lab/dvp";
import { DEFAULT_FILTER, filterGames, labGames, describeFilter } from "../src/core/lab/engine";

// three teams; what each offense's guards scored against each defense
const R = (d: string, off: string, def: string, pts: number, ast: number, pace = 100) => ({ d, off, def, pace, pos: { G: { pts, ast }, F: { pts: pts / 2, ast: 1 } } });
const rows = [
  R("2026-11-01", "AAA", "BBB", 40, 10), R("2026-11-01", "BBB", "AAA", 30, 8),
  R("2026-11-03", "CCC", "BBB", 50, 12, 110), R("2026-11-03", "BBB", "CCC", 20, 4),
  R("2026-11-05", "AAA", "CCC", 26, 6), R("2026-11-05", "CCC", "AAA", 34, 9),
];
const POS = [{ key: "G", label: "guards" }, { key: "F", label: "forwards" }];
const STATS = [{ key: "pts", label: "Points" }, { key: "ast", label: "Assists" }, { key: "pa", label: "Pts+Ast", parts: ["pts", "ast"] }, { key: "pts", label: "Points made", side: "offense" as const }];

test("allowed per game by position, ranked 1 = toughest", () => {
  const t = buildDvp(rows, POS, STATS.slice(0, 3));
  assert.deepEqual(t.teams, ["AAA", "BBB", "CCC"]);
  // BBB allowed guards 40 and 50 -> 45; AAA allowed 30 and 34 -> 32; CCC allowed 20 and 26 -> 23
  assert.equal(cellFor(t, "BBB", "G", "pts")!.perGame, 45);
  assert.equal(cellFor(t, "CCC", "G", "pts")!.rank, 1);
  assert.equal(cellFor(t, "BBB", "G", "pts")!.rank, 3);
  assert.equal(cellFor(t, "AAA", "G", "pa")!.perGame, (30 + 8 + 34 + 9) / 2);
  assert.ok(Math.abs(t.league.G.pts! - (45 + 32 + 23) / 3) < 1e-9);
});

test("recent window, pace adjustment and offense-side stats", () => {
  const recent = buildDvp(rows, POS, STATS.slice(0, 1), { window: "recent", recentN: 1 });
  assert.equal(cellFor(recent, "BBB", "G", "pts")!.perGame, 50);
  const pace = buildDvp(rows, POS, STATS.slice(0, 1), { paceAdj: true });
  // BBB's games had 100 and 110 possessions; league average 101.67 -> 90 / 210 x 101.67
  assert.ok(Math.abs(cellFor(pace, "BBB", "G", "pts")!.perGame! - (90 / 210) * (610 / 6)) < 1e-9);
  const off = buildDvp(rows, POS, [STATS[3]]);
  // what each OFFENSE produced: AAA 40+26, BBB 30+20, CCC 50+34 -> BBB produces the least
  assert.equal(cellFor(off, "BBB", "G", "pts")!.rank, 1);
});

test("tiers, ordinals and plain-language cells", () => {
  assert.equal(tierOf(1, 30), "tough"); assert.equal(tierOf(30, 30), "soft"); assert.equal(tierOf(15, 30), "mid");
  assert.equal(tierOf(8, 30), "solid"); assert.equal(tierOf(22, 30), "weak");
  assert.equal(ordinal(1), "1st"); assert.equal(ordinal(22), "22nd"); assert.equal(ordinal(13), "13th");
  assert.equal(describeCell({ games: 20, perGame: 28.44, rank: 28, tier: "soft" }, 30, "Points", "guards"), "allows the 3rd most points to guards (28.4 a game)");
  assert.equal(describeCell({ games: 20, perGame: 20, rank: 2, tier: "tough" }, 30, "Points", "guards"), "allows the 2nd fewest points to guards (20.0 a game)");
  assert.equal(describeCell({ games: 20, perGame: 30, rank: 30, tier: "soft" }, 30, "Points", "guards"), "allows the most points to guards (30.0 a game)");
  assert.ok(inTier(27, 30, "soft5") && !inTier(25, 30, "soft5") && inTier(21, 30, "soft10") && inTier(5, 30, "tough5") && !inTier(6, 30, "tough5"));
});

test("the Lab keeps only games against defenses in the chosen tier", () => {
  const log = [{ date: "2026-11-05", opp: "BBB", v: 30 }, { date: "2026-11-03", opp: "CCC", v: 12 }, { date: "2026-11-01", opp: "BBB", v: 28 }];
  const games = labGames(log, [], (r: any) => r.v, "Points", (r: any) => ({ date: r.date, opp: r.opp, home: null, min: null, margin: null, post: false }));
  const soft = (opp: string | null) => opp === "BBB";
  assert.deepEqual(filterGames(games, { ...DEFAULT_FILTER, window: "all", oppTier: "soft5" }, soft).map((g) => g.value), [30, 28]);
  assert.equal(filterGames(games, { ...DEFAULT_FILTER, window: "all", oppTier: "soft5" }, null).length, 3); // no data: filter can't apply
  assert.equal(describeFilter({ ...DEFAULT_FILTER, oppTier: "soft10" }), "last 10, vs the 10 softest defenses at his position");
});

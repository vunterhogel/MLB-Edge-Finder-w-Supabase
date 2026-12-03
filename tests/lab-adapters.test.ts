// Each sport's Trend Lab adapter reads its own game-log rows into the shared shape.
import test from "node:test";
import assert from "node:assert/strict";
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 };
(globalThis as any).sessionStorage ??= (globalThis as any).localStorage;
(globalThis as any).window ??= globalThis;
(globalThis as any).indexedDB ??= { open: () => ({}) };

test("NBA, NHL, NFL and MLB rows give date, opponent, venue, playing time, margin and the stat", async () => {
  const NBA = (await import("../src/sports/nba/adapter")).default as any;
  const NHL = (await import("../src/sports/nhl/adapter")).default as any;
  const NFL = (await import("../src/sports/nfl/adapter")).default as any;
  const MLB = (await import("../src/sports/mlb/adapter")).default as any;
  const nba = { date: "2026-12-01T00:30Z", atVs: "@", opp: "BOS", result: "L", score: "101-110", postseason: false, min: 34, pts: 28, reb: 6, ast: 5 };
  assert.deepEqual(NBA.lab.meta(nba), { date: "2026-12-01T00:30Z", opp: "BOS", home: false, min: 34, margin: -9, post: false });
  assert.equal(NBA.lab.value(nba, "Pts+Reb+Ast"), 39);
  const nhl = { date: "2026-11-30", atVs: "vs", opp: "TOR", result: "W", score: "4-2", postseason: true, s: { timeOnIcePerGame: 18.5, shotsTotal: 4, goals: 1, assists: 1 } };
  assert.deepEqual(NHL.lab.meta(nhl), { date: "2026-11-30", opp: "TOR", home: true, min: 18.5, margin: 2, post: true });
  assert.equal(NHL.lab.value(nhl, "Shots on Goal"), 4);
  const nfl = { date: "2026-11-29", atVs: "@", opp: "MIA", result: "W", score: "24-17", recYds: 88, rec: 6 };
  assert.deepEqual(NFL.lab.meta(nfl), { date: "2026-11-29", opp: "MIA", home: false, min: null, margin: 7, post: false });
  const mlb = { date: "2026-09-20", opponent: "NYY", homeAway: "vs", stat: { plateAppearances: 4, hits: 2, totalBases: 3, runs: 1, rbi: 2 } };
  assert.deepEqual(MLB.lab.meta(mlb), { date: "2026-09-20", opp: "NYY", home: true, min: 4, margin: null, post: false });
  assert.equal(MLB.lab.value(mlb, "H+R+RBI"), 5);
  for (const s of [NBA, NHL, NFL, MLB]) assert.equal(typeof s.lab.timeLabel, "string");
});

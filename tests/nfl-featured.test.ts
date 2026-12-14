// NFL: which players the Board prices and Trends lists (src/sports/nfl/context.ts, data.ts), 12/13.
// The two cases Hunter found: the Jets' Braelon Allen (RB2 behind Hall, pushed out by the #1 kick returner)
// and the Patriots' Mack Hollins (a starting WR, pushed out by a #1 kick returner who was also listed Out).
import test from "node:test";
import assert from "node:assert/strict";
import { depthFromChart } from "../src/sports/nfl/data";
import { featuredFromRosterAndDepth } from "../src/sports/nfl/context";

const ath = (id: string, rank: number) => ({ rank, athlete: { $ref: `http://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/2026/athletes/${id}?lang=en` } });

test("depth ranks come from offensive spots and the kicker only", () => {
  const chart = { items: [
    { name: "3WR 1TE", positions: { qb: { athletes: [ath("1", 1)] }, rb: { athletes: [ath("20", 1), ath("0", 2), ath("32", 3), ath("3", 4)] }, wr: { athletes: [ath("15", 1)] }, te: { athletes: [ath("85", 1)] } } },
    { name: "Special Teams", positions: { kr: { athletes: [ath("3", 1), ath("18", 2)] }, pr: { athletes: [ath("18", 1), ath("32", 2)] }, pk: { athletes: [ath("9", 1)] }, h: { athletes: [ath("7", 1)] } } },
    { name: "Base 4-3 D", positions: { lde: { athletes: [ath("99", 1)] } } },
  ] };
  const d = depthFromChart(chart);
  assert.deepEqual(d["3"], { pos: "RB", rank: 4 });   // the #1 kick returner stays the RB4
  assert.deepEqual(d["0"], { pos: "RB", rank: 2 });
  assert.deepEqual(d["9"], { pos: "PK", rank: 1 });
  assert.equal(d["18"], undefined); assert.equal(d["99"], undefined); assert.equal(d["7"], undefined);
});

test("Jets: Braelon Allen makes the list; the list goes to RB3", () => {
  const roster = [
    { id: "3", name: "Kene Nwangwu", pos: "RB" }, { id: "0", name: "Braelon Allen", pos: "RB" },
    { id: "32", name: "Isaiah Davis", pos: "RB" }, { id: "20", name: "Breece Hall", pos: "RB" },
  ];
  const depth = { "20": { pos: "RB", rank: 1 }, "0": { pos: "RB", rank: 2 }, "32": { pos: "RB", rank: 3 }, "3": { pos: "RB", rank: 4 } };
  const f = featuredFromRosterAndDepth(roster, depth);
  assert.deepEqual(f.map((p) => [p.name, p.depthRank, p.core]), [["Breece Hall", 1, true], ["Braelon Allen", 2, true], ["Isaiah Davis", 3, false]]);
});

test("Patriots: Out and IR players don't take a spot; WR4 and WR5 and TE2 are listed but not starters", () => {
  const roster = [
    { id: "w1", name: "Romeo Doubs", pos: "WR" }, { id: "w2", name: "DeMario Douglas", pos: "WR" },
    { id: "kw", name: "Kyle Williams", pos: "WR", injuryStatus: "OUT" }, { id: "mh", name: "Mack Hollins", pos: "WR" },
    { id: "ab", name: "A.J. Brown", pos: "WR", injuryStatus: "INJURED_RESERVE" }, { id: "ec", name: "Efton Chism III", pos: "WR" },
    { id: "t1", name: "Hunter Henry", pos: "TE" }, { id: "t2", name: "Eli Raridon", pos: "TE" }, { id: "t3", name: "Cameron Latu", pos: "TE" },
    { id: "q1", name: "Tommy DeVito", pos: "QB" }, { id: "q3", name: "Drake Maye", pos: "QB", injuryStatus: "OUT" },
    { id: "k", name: "Andy Borregales", pos: "PK" },
  ];
  const depth = { w1: { rank: 1 }, w2: { rank: 1 }, mh: { rank: 1 }, kw: { rank: 2 }, ab: { rank: 2 }, ec: { rank: 2 }, t1: { rank: 1 }, t2: { rank: 2 }, t3: { rank: 3 }, q1: { rank: 1 }, q3: { rank: 3 }, k: { rank: 1 } };
  const f = featuredFromRosterAndDepth(roster, depth);
  const wr = f.filter((p) => p.pos === "WR");
  assert.deepEqual(wr.map((p) => [p.name, p.core]), [["Romeo Doubs", true], ["DeMario Douglas", true], ["Mack Hollins", true], ["Efton Chism III", false]]);
  assert.deepEqual(f.filter((p) => p.pos === "TE").map((p) => p.name), ["Hunter Henry", "Eli Raridon"]);
  assert.deepEqual(f.filter((p) => p.pos === "QB").map((p) => p.name), ["Tommy DeVito"]);
  assert.deepEqual(f.filter((p) => p.pos === "PK").map((p) => p.name), ["Andy Borregales"]);
});

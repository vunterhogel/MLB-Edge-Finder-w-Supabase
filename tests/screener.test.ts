// Trend Lab screener (src/core/lab/screener.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { labGames } from "../src/core/lab/engine";
import { BUILT_IN_RULES, DEFAULT_RULE, describeRule, ruleFilter, screen } from "../src/core/lab/screener";

const meta = (r: any) => ({ date: r.date, opp: r.opp, home: r.home, min: r.min, margin: null, post: false });
const mkLog = (vals: number[], opps: string[] = []) => vals.map((v, i) => ({ date: `2026-11-${String(30 - i).padStart(2, "0")}`, v, opp: opps[i] || "AAA", home: i % 2 === 0, min: 30 }));
// Brunson-like: PRA in his last 12 games; the Board has 37.5 (over -110, under -110)
const brunson = mkLog([40, 38, 31, 45, 36, 39, 33, 41, 30, 44, 37, 42], ["SOFT", "HARD", "SOFT", "SOFT", "HARD", "SOFT", "HARD", "SOFT", "HARD", "SOFT", "HARD", "SOFT"]);
const subj = (name: string, log: any[], tonight: string, bookLine: number) => ({
  pid: name, name, game: "AAA@BBB", gamePk: "1", opp: tonight, isHome: true, pos: "PG", props: ["Pts+Reb+Ast"],
  games: (m: string) => labGames(log, [], (r: any) => r.v, m, meta),
  book: () => new Map([[bookLine, { over: { id: `${name}-o`, odds: -110, line: String(bookLine), side: "over" }, under: { id: `${name}-u`, odds: -110, line: String(bookLine), side: "under" } }]]),
});
const soft = new Set(["SOFT"]);
const defense = (opp: string | null) => ({ inTier: (t: string | null, tier: string) => tier === "all" || (tier.startsWith("soft") ? soft.has(String(t)) : !soft.has(String(t))), rank: opp === "SOFT" ? 29 : 4, tier: opp === "SOFT" ? "soft" : "tough", text: `${opp} text` });
const yesNo = () => false;

test("find the line: the toughest line he clears at the target over the sample", () => {
  const rows = screen([subj("Brunson", brunson, "SOFT", 37.5)], { ...DEFAULT_RULE, window: "all", target: 0.9, minGames: 10 }, defense, yesNo);
  assert.equal(rows.length, 1);
  const r = rows[0];
  // 12 games: values >= 31 in 11 of 12 (92%); >= 33 in 10 of 12 (83%) -> 30.5 clears 100%, 31.5? 30 and 31 fail -> 10/12. So 30.5 is it
  assert.equal(r.line, 30.5); assert.equal(r.hits, 11); assert.equal(r.n, 12);
  assert.equal(r.bookLine, 37.5); assert.equal(r.cushion, 30.5 - 37.5);
  assert.equal(r.entry, null); // the Board has no price at 30.5
  // a line floor and a cushion requirement drop it
  assert.equal(screen([subj("B", brunson, "SOFT", 37.5)], { ...DEFAULT_RULE, window: "all", target: 0.9, minGames: 10, minLine: 32 }, defense, yesNo).length, 0);
  assert.equal(screen([subj("B", brunson, "SOFT", 29.5)], { ...DEFAULT_RULE, window: "all", target: 0.9, minGames: 10, minCushion: 1 }, defense, yesNo).length, 1);
  assert.equal(screen([subj("B", brunson, "SOFT", 29.5)], { ...DEFAULT_RULE, window: "all", target: 0.9, minGames: 10, minCushion: 2 }, defense, yesNo).length, 0);
});

test("at the book line, with tonight's matchup and a sample of games vs soft defenses", () => {
  const book = { ...DEFAULT_RULE, window: "all", lineMode: "book" as const, target: 0.5, minGames: 5, side: "both" as const };
  const rows = screen([subj("B", brunson, "SOFT", 37.5)], book, defense, yesNo);
  // over 37.5: 40,38,45,39,41,44,42 = 7 of 12 (58%) passes; under 5 of 12 doesn't
  assert.deepEqual(rows.map((r) => [r.side, r.hits, r.n]), [["over", 7, 12]]);
  assert.equal(rows[0].entry.id, "B-o"); assert.ok(rows[0].edge != null);
  // tonight vs a tough defense: filtered out
  assert.equal(screen([subj("B", brunson, "HARD", 37.5)], { ...book, tonight: "soft10" }, defense, yesNo).length, 0);
  // only past games vs soft defenses: 40,31,45,39,41,44,42 -> over 37.5 in 6 of 7
  const softRows = screen([subj("B", brunson, "SOFT", 37.5)], { ...book, sampleTier: "soft10", target: 0.8 }, defense, yesNo);
  assert.deepEqual(softRows.map((r) => [r.side, r.hits, r.n]), [["over", 6, 7]]);
  // too few games in the sample
  assert.equal(screen([subj("B", brunson, "SOFT", 37.5)], { ...book, minGames: 13 }, defense, yesNo).length, 0);
});

test("venue 'tonight' uses his spot tonight; rules describe themselves", () => {
  assert.equal(ruleFilter({ ...DEFAULT_RULE, venue: "tonight" }, true).venue, "home");
  assert.equal(ruleFilter({ ...DEFAULT_RULE, venue: "tonight" }, false).venue, "away");
  assert.equal(describeRule(BUILT_IN_RULES[0]), "80%+ at the book line; last 10, 8+ games");
  assert.ok(describeRule(BUILT_IN_RULES[3]).includes("games vs the 10 softest defenses") && describeRule(BUILT_IN_RULES[3]).includes("tonight vs the 10 softest"));
});

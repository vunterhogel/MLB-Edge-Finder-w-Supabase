// Trend Lab game details (12/26): the hover card's stat line and the box score parser.
import test from "node:test";
import assert from "node:assert/strict";
import { headshotUrl, parseBox, statLine } from "../src/core/lab/gameCard";

test("stat lines in each sport's terms", () => {
  assert.equal(statLine("nba", { pts: 24, reb: 11, ast: 3, fg3m: 0, stl: 1, blk: 2, tov: 0 }), "24 pts, 11 reb, 3 ast, 1 stl, 2 blk");
  assert.equal(statLine("nhl", { s: { goals: 1, assists: 1, shotsTotal: 4, powerPlayGoals: 0, powerPlayAssists: 1 } }), "1 G, 1 A, 4 SOG, 1 PPP");
  assert.equal(statLine("nhl", { s: { saves: 31, goalsAgainst: 2, savePct: 0.939 } }), "31 saves, 2 GA, .939 SV%");
  assert.equal(statLine("nfl", { rec: 3, targets: 4, recYds: 34, recTd: 0, rushAtt: 0 }), "3/4 rec, 34 yds");
  assert.equal(statLine("nfl", { fgMade: 4, xpMade: 1, kickPts: 13 }), "4 FG, 1 XP, 13 pts");
  assert.equal(statLine("nfl", { passCmp: 22, passAtt: 31, passYds: 251, passTd: 2, ints: 1, rushAtt: 3, rushYds: 12 }), "22/31, 251 pass yds, 2 TD, 1 INT · 3 car, 12 rush yds");
  assert.equal(statLine("mlb", { h: 2 }), null);
  assert.equal(headshotUrl("nba", "3936099"), "https://a.espncdn.com/i/headshots/nba/players/full/3936099.png");
  assert.equal(headshotUrl("nfl", "dst-21"), null);
});

// shape of ESPN's NBA game summary (TOR @ LAC, 11/3; trimmed)
const summary = {
  header: { competitions: [{ date: "2026-11-04T03:30Z", status: { type: { shortDetail: "Final" } }, competitors: [
    { homeAway: "home", score: "117", winner: true, team: { abbreviation: "LAC" }, linescores: [{ displayValue: "30" }, { displayValue: "28" }, { displayValue: "31" }, { displayValue: "28" }] },
    { homeAway: "away", score: "109", winner: false, team: { abbreviation: "TOR" }, linescores: [{ displayValue: "27" }, { displayValue: "30" }, { displayValue: "26" }, { displayValue: "26" }] }] }] },
  gameInfo: { venue: { fullName: "Intuit Dome" } },
  boxscore: { teams: [{ team: { abbreviation: "LAC" }, statistics: [{ name: "fieldGoalPct", label: "Field Goal %", displayValue: "52" }, { name: "assists", label: "Assists", displayValue: "26" }] }], players: [
    { team: { abbreviation: "LAC", displayName: "LA Clippers" }, statistics: [{ name: "", labels: ["MIN", "PTS", "REB", "AST"], totals: ["", "117", "41", "26"], athletes: [
      { athlete: { id: "1", shortName: "D. Garland" }, starter: true, stats: ["36", "22", "4", "9"] },
      { athlete: { id: "2", shortName: "N. Martinelli" }, didNotPlay: true, reason: "COACH'S DECISION", stats: [] }] }] },
    { team: { abbreviation: "TOR", displayName: "Toronto Raptors" }, statistics: [{ name: "", labels: ["MIN", "PTS", "REB", "AST"], athletes: [
      { athlete: { id: "9", shortName: "S. Barnes" }, starter: true, stats: ["38", "27", "10", "6"] }] }] },
  ] },
};

test("box score: both teams, scores, players with stats, DNPs with reasons", () => {
  const b = parseBox(summary, "nba")!;
  assert.equal(b.status, "Final");
  assert.deepEqual(b.teams.map((t) => [t.ab, t.score, t.winner, t.home]), [["LAC", "117", true, true], ["TOR", "109", false, false]]);
  assert.deepEqual(b.teams[0].tables[0].labels, ["MIN", "PTS", "REB", "AST"]);
  assert.deepEqual(b.teams[0].tables[0].rows.map((r) => [r.name, r.stats[1], r.starter]), [["D. Garland", "22", true]]);
  assert.deepEqual(b.teams[0].tables[0].dnp, [{ id: "2", name: "N. Martinelli", reason: "COACH'S DECISION" }]);
  assert.deepEqual(b.teams[0].lines, ["30", "28", "31", "28"]);
  assert.deepEqual(b.teams[0].tables[0].totals, ["", "117", "41", "26"]);
  assert.equal(b.teams[1].tables[0].totals, null);
  assert.deepEqual(b.teams[0].stats.fieldGoalPct, { label: "Field Goal %", value: "52" });
  assert.equal(b.venue, "Intuit Dome");
  assert.equal(parseBox({}, "nba"), null);
});

test("NFL box scores keep the categories that matter for props", () => {
  const d = { header: summary.header, boxscore: { players: [{ team: { abbreviation: "PHI" }, statistics: [
    { name: "passing", text: "Passing", labels: ["C/ATT", "YDS"], athletes: [{ athlete: { id: "1", shortName: "T. McKee" }, stats: ["20/30", "210"] }] },
    { name: "puntReturns", text: "Punt Returns", labels: ["NO"], athletes: [{ athlete: { id: "2", shortName: "B. Covey" }, stats: ["2"] }] },
  ] }] } };
  assert.deepEqual(parseBox(d, "nfl")!.teams[0].tables.map((t) => t.name), ["Passing"]);
});

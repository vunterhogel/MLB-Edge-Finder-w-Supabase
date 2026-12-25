// NFL Trends extras (12/24): players the depth chart ranks too low but with real recent usage. Trends only.
// PHI on 12/24: ESPN ranks the TEs Goedert, Stowers, Mundt, Calcaterra, Ertz; over the last 3 weeks Ertz had
// 0 / 6 / 2 targets, Mundt 0 / 2 / 0, Calcaterra none (real ESPN gamelog numbers).
import test from "node:test";
import assert from "node:assert/strict";
import { trendExtrasFromUsage, USAGE_MIN } from "../src/sports/nfl/context";
import { buildUsage } from "../src/sports/nfl/matchups";

const csv = [
  "player_id,player_name,player_display_name,position,team,week,targets,carries",
  "1,Z.Ertz,Zach Ertz,TE,PHI,13,0,0", "1,Z.Ertz,Zach Ertz,TE,PHI,14,6,0", "1,Z.Ertz,Zach Ertz,TE,PHI,15,2,0",
  "2,J.Mundt,Johnny Mundt,TE,PHI,14,2,0",
  "3,E.Stowers,Eli Stowers,TE,PHI,13,4,0", "3,E.Stowers,Eli Stowers,TE,PHI,14,2,0", "3,E.Stowers,Eli Stowers,TE,PHI,15,5,0",
  "4,X.Cut,Xavier Cut,WR,PHI,15,9,0",                                      // released after week 15: not on the roster
  "5,I.Hurt,Ike Hurt,WR,PHI,14,5,0", "5,I.Hurt,Ike Hurt,WR,PHI,15,4,0",     // on IR now
  "6,N.Guy,New Guy,WR,DAL,13,8,0", "6,N.Guy,New Guy,WR,PHI,15,2,0",       // traded in: only his PHI usage counts
  "7,O.Old,Old Timer,RB,PHI,5,20,0",                                       // usage long ago, none lately
  "8,R.Back,Rb Two Jr.,RB,PHI,13,3,4", "8,R.Back,Rb Two Jr.,RB,PHI,15,1,2",
].join("\n");
const roster = [
  { id: "g", name: "Dallas Goedert", pos: "TE" }, { id: "s", name: "Eli Stowers", pos: "TE" }, { id: "m", name: "Johnny Mundt", pos: "TE" },
  { id: "c", name: "Grant Calcaterra", pos: "TE" }, { id: "e", name: "Zach Ertz", pos: "TE" },
  { id: "h", name: "Ike Hurt", pos: "WR", injuryStatus: "INJURED_RESERVE" }, { id: "n", name: "New Guy", pos: "WR" },
  { id: "o", name: "Old Timer", pos: "RB" }, { id: "r", name: "Rb Two", pos: "RB" },
];
const featured = [{ id: "g" }, { id: "s" }];

test("weekly usage: targets plus carries by team, week and normalized name", () => {
  const u = buildUsage(csv);
  assert.deepEqual(u["PHI|zach ertz"], { pos: "TE", w: { 13: 0, 14: 6, 15: 2 } });
  assert.equal(u["PHI|rb two"].w[13], 7);                 // "Jr." dropped, carries count
  assert.ok(u["DAL|new guy"] && u["PHI|new guy"]);
});

test("Ertz is added; Mundt, the released, the injured, an old role and a new arrival's other-team usage aren't", () => {
  const extras = trendExtrasFromUsage(roster, featured, buildUsage(csv), "PHI");
  assert.deepEqual(extras.map((p) => [p.name, p.usage3]), [["Rb Two", 10], ["Zach Ertz", 8]]);
  const ertz = extras.find((p) => p.name === "Zach Ertz")!;
  assert.equal(ertz.usageAdded, true); assert.equal(ertz.core, false); assert.equal(ertz.usageWeeks, 3);
  assert.ok(USAGE_MIN === 6);
  // featured players are never duplicated
  assert.ok(!extras.some((p) => p.id === "g" || p.id === "s"));
});

test("caps per position, and nothing without the weekly file", () => {
  const many = ["A", "B", "C", "D"].map((n) => ({ id: n, name: `Te ${n}`, pos: "TE" }));
  const lines = ["player_id,player_name,player_display_name,position,team,week,targets,carries", ...many.map((p, i) => `${i},x,${p.name},TE,PHI,15,${10 + i},0`)];
  assert.deepEqual(trendExtrasFromUsage(many, [], buildUsage(lines.join("\n")), "PHI").map((p) => p.name), ["Te D", "Te C"]);
  assert.deepEqual(trendExtrasFromUsage(roster, featured, null, "PHI"), []);
});

// NHL: tonight's opposing goalie in the Trend Lab, the screener, Trends rows and the Opp D table (12/18). Display only.
import test from "node:test";
import assert from "node:assert/strict";
import { goalieInfo, oppGoalie, goalieConfirmed } from "../src/sports/nhl/adapter";
import { goalieShort, goalieText, goalieTone } from "../src/core/lab/goalie";
import { withGoalie } from "../src/core/lab/GoalieTag";

const G = (id: string, side: string, starts: number, starter: boolean, status: string | null, sv = 0.905) =>
  ({ id, name: `First ${id}`, side, starter, starterStatus: status, rates: { starts, svPct: sv, rawSvPct: sv + 0.004 } });
const d = { goalies: {
  a1: G("Alpha", "away", 20, true, "EXPECTED", 0.912), a2: G("Beta", "away", 6, false, null),
  h1: G("Gamma", "home", 18, false, null), h2: G("Delta", "home", 7, true, "CONFIRMED", 0.893),
} };

test("ESPN's status: only Confirmed counts as confirmed", () => {
  assert.equal(goalieConfirmed("CONFIRMED"), true);
  assert.equal(goalieConfirmed("Confirmed"), true);
  assert.equal(goalieConfirmed("EXPECTED"), false);
  assert.equal(goalieConfirmed(null), false);
});

test("a skater faces the other side's listed starter, with starter or backup from season starts", () => {
  const vsHome = oppGoalie(d, true);   // a home skater faces the away goalie
  assert.equal(vsHome.name, "First Alpha"); assert.equal(vsHome.confirmed, false); assert.equal(vsHome.role, "starter");
  const vsAway = oppGoalie(d, false);  // an away skater faces the home goalie: Delta, the backup, confirmed
  assert.equal(vsAway.name, "First Delta"); assert.equal(vsAway.confirmed, true); assert.equal(vsAway.role, "backup");
  assert.equal(goalieInfo({ goalies: { x: G("X", "home", 3, false, null) } }, "home"), null); // nobody listed yet
});

test("tags and tooltips", () => {
  const a = oppGoalie(d, true), b = oppGoalie(d, false);
  assert.equal(goalieShort(a), "Alpha exp");
  assert.equal(goalieShort(b), "Delta BU");
  assert.match(goalieText(b), /^First Delta \(confirmed, backup, 7 starts\): \.897 save %, \.893 as the model uses it, league \.900$/);
  assert.equal(goalieTone(a), "neg");  // a stronger goalie than league: red for the shooter
  assert.equal(goalieTone(b), "pos");  // a weaker one: green
  assert.match(withGoalie("", null, "No number"), /^No number$/);
  assert.match(withGoalie("BOS 5th", b, "No number"), /^BOS 5th\. Opposing goalie: First Delta/);
  // the Opp D table before a game is loaded: ESPN's name and status only
  assert.equal(goalieText({ name: "Z Q", confirmed: false, role: null, rawSvPct: null, svPct: null, lgSvPct: 0.9, starts: null }), "Z Q (expected); open the game to load his save %");
});

test("the game chip before puck drop: goalies expected until both are confirmed", async () => {
  const NHL = (await import("../src/sports/nhl/adapter")).default as any;
  const lab = NHL.game.statusLabel;
  const g = (a: string | null, h: string | null, status = "PENDING") => ({ status, awayGoalie: a ? { name: "A", status: a } : null, homeGoalie: h ? { name: "H", status: h } : null });
  assert.equal(lab(g("Confirmed", "Confirmed")).t, "Goalies confirmed");
  assert.equal(lab(g("Confirmed", "Expected")).t, "Goalies expected");
  assert.equal(lab(g("Confirmed", null)).t, "Goalies expected");
  assert.equal(lab(g(null, null, "SCHEDULED")), null);
  assert.equal(lab(g("Confirmed", "Confirmed", "LIVE")), null);
  assert.equal(NHL.lab.oppGoalie, oppGoalie);
});

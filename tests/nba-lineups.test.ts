// The NBA's daily lineups file -> each team's starting five, confirmed or expected, keyed by ESPN abbreviation
// (display only on the Slate; the model's starters are still the depth chart's).
import test from "node:test";
import assert from "node:assert/strict";
import { parseOfficialLineups } from "../src/sports/nba/data";

const P = (name, pos, lineupStatus = "Expected", rosterStatus = "Active") => ({ playerName: name, position: pos, lineupStatus, rosterStatus });
test("official lineups: expected vs confirmed, bench and inactive, NBA codes mapped to ESPN's", () => {
  const out = parseOfficialLineups({ games: [
    { homeTeam: { teamAbbreviation: "DET", players: [P("A", "PG"), P("B", "SG"), P("C", "SF"), P("D", "PF"), P("E", "C")] },
      awayTeam: { teamAbbreviation: "NOP", players: [P("F", "PG", "Confirmed"), P("G", "SG", "Confirmed"), P("H", "SF", "Confirmed"), P("I", "PF", "Confirmed"), P("J", "C", "Confirmed"), P("K", "", "Confirmed"), P("L", "", "Confirmed", "Inactive")] } },
    { homeTeam: { teamAbbreviation: "GSW", players: [] }, awayTeam: { teamAbbreviation: "UTA", players: [P("M", "PG")] } },
  ] });
  assert.equal(out.DET.status, "expected");
  assert.deepEqual(out.DET.starters.map((s) => s.name), ["A", "B", "C", "D", "E"]);
  assert.equal(out.NO.status, "confirmed", "NOP is ESPN's NO");
  assert.equal(out.NO.starters.length, 5, "the bench (no position) isn't a starter");
  assert.deepEqual(out.NO.inactive, ["L"]);
  assert.equal(out.GS, undefined, "a team with no players listed yet has no lineup");
  assert.equal(out.UTAH.starters.length, 1);
  assert.deepEqual(parseOfficialLineups(null), {});
});

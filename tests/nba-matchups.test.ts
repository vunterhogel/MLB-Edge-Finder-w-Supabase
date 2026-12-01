/* buildSeasonData (split out of the NBA matchup loader unchanged on 2026-12-01, proven byte-identical on the
   2026-27 hoopR files). Hand-checkable synthetic games pin its possessions, roles and missing-starter counts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeasonData } from "../src/sports/nba/matchups";

const team = (g, d, t, o, fga, orb, tov, fta) => ({ game_id: g, season_type: 2, game_date: d, team_id: t, opponent_team_id: o, field_goals_attempted: fga, offensive_rebounds: orb, total_turnovers: tov, turnovers: tov, free_throws_attempted: fta });
const pl = (g, d, a, t, o, min, starter, pos = "G", dnp = false) => ({ game_id: g, season_type: 2, game_date: d, athlete_id: a, team_id: t, opponent_team_id: o, minutes: min, points: 10, rebounds: 4, assists: 3, three_point_field_goals_made: 1, steals: 1, blocks: 0, turnovers: 2, starter, athlete_position_abbreviation: pos, did_not_play: dnp });

test("possessions, pace and the missing-starter count", () => {
  const teams = [], players = [];
  // six games of team 1 vs team 2; player 11 starts the first five for team 1, then sits game 6
  for (let i = 1; i <= 6; i++) {
    const d = `2026-11-0${i}`;
    teams.push(team(i, d, 1, 2, 90, 10, 14, 20), team(i, d, 2, 1, 88, 12, 13, 22));
    players.push(pl(i, d, 11, 1, 2, i === 6 ? 0 : 34, i !== 6, "G", i === 6), pl(i, d, 12, 1, 2, 30, true, "F"), pl(i, d, 21, 2, 1, 32, true, "C"));
  }
  const s = buildSeasonData(teams, players);
  const r = s.rows.find((x) => x.t === 1 && x.d === "2026-11-01");
  assert.equal(r.p, +(90 - 10 + 14 + 0.44 * 20).toFixed(1));                       // own possessions
  assert.equal(r.gp, +(((90 - 10 + 14 + 0.44 * 20) + (88 - 12 + 13 + 0.44 * 22)) / 2).toFixed(1)); // game pace
  assert.equal(s.miss["6:1"], 1, "player 11 started 3+ of the previous 5 and sat game 6");
  assert.equal(s.miss["5:1"], 0);
  assert.equal(s.roles[11].n, 5);
  assert.equal(s.roles[11].gs, 5);
  assert.equal(s.roles[12].st[0][0], 1);
});

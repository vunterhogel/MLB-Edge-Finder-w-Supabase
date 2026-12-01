/* A fixed synthetic NBA player context (deterministic) used by the engine regression tests. */
const row = (i, min, pts, reb, ast, fg3m, stl, blk, tov, starter, score) => ({ eventId: String(900 + i), min, pts, reb, ast, fg3m, stl, blk, tov, team: 13, starter, miss: i % 3 === 0 ? 1 : 0, score });
export function nbaCtx(injuryStatus = null) {
  const cur = [];
  for (let i = 0; i < 14; i++) cur.push(row(i, 30 + (i % 5) - 2, 19 + (i % 7) - 3, 4 + (i % 3), 6 + (i % 4) - 1, 2 + (i % 3) - 1, 1 + (i % 2), i % 4 === 0 ? 1 : 0, 2 + (i % 3) - 1, i !== 3, i === 5 ? "130-104" : "112-108"));
  const prior = [];
  for (let i = 0; i < 60; i++) prior.push({ min: 31 + (i % 6) - 3, pts: 20 + (i % 9) - 4, reb: 4 + (i % 4) - 1, ast: 6 + (i % 5) - 2, fg3m: 2 + (i % 3) - 1, stl: 1 + (i % 3 === 0 ? 1 : 0), blk: i % 5 === 0 ? 1 : 0, tov: 2 + (i % 4) - 1 });
  return {
    kind: "player", pos: "PG", isStarter: true, spotStarter: false, injuryStatus, depthRank: 1,
    hist: { cur, prior, prior2: [] }, teamId: 13, priorTeam: 13, priorStartShare: 0.85, startersOut: 1,
    mx: { pace: 1.02, def: { G: { pts: 1.04, reb: 0.97, ast: 1.06, fg3m: 1.1, stl: 0.95, blk: 1.0, tov: 1.02 } } },
    daysRest: 1, backToBack: false,
  };
}
export const NBA_TYPES = ["Points", "Rebounds", "Assists", "Three-Pointers Made", "Steals", "Blocks", "Turnovers", "Pts+Reb+Ast", "Pts+Reb", "Pts+Ast", "Reb+Ast", "Blocks+Steals", "Double-Double", "Triple-Double"];
export const NBA_LINES = { "Points": 21.5, "Rebounds": 4.5, "Assists": 6.5, "Three-Pointers Made": 1.5, "Steals": 0.5, "Blocks": 0.5, "Turnovers": 1.5, "Pts+Reb+Ast": 32.5, "Pts+Reb": 25.5, "Pts+Ast": 28.5, "Reb+Ast": 11.5, "Blocks+Steals": 1.5, "Double-Double": 0.5, "Triple-Double": 0.5 };

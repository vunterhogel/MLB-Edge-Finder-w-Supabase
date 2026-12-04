// NHL and NFL defense-vs-position sources read their season files into the shared rows (fetch mocked).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const mem: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; }, key: () => null, length: 0 };
(globalThis as any).window ??= globalThis;

const TEAM_CSV = "game_id,team,opponent_team,week,completions,attempts,passing_yards,passing_tds,passing_interceptions,sacks_suffered\ng1,KC,LV,1,20,30,250,2,1,2\ng1,LV,KC,1,25,40,300,1,0,3\ng2,KC,LA,2,18,28,200,1,0,1\ng2,LA,KC,2,22,35,280,3,2,2\n";
const PLAYER_CSV = "game_id,team,opponent_team,week,position,targets,receptions,receiving_yards,receiving_tds,carries,rushing_yards,rushing_tds,fg_made,fg_att,pat_made,fg_made_40_49,fg_made_50_59\ng1,LV,KC,1,WR,8,6,90,1,0,0,0,0,0,0,0,0\ng1,LV,KC,1,QB,0,0,0,0,4,22,0,0,0,0,0,0\ng1,LV,KC,1,RB,3,2,15,0,15,70,1,0,0,0,0,0\ng2,LA,KC,2,WR,10,8,120,0,0,0,0,0,0,0,0,0\ng2,LA,KC,2,TE,5,4,40,1,0,0,0,0,0,0,0,0\ng1,KC,LV,1,WR,7,5,60,0,0,0,0,0,0,0,0,0\ng1,LV,KC,1,K,0,0,0,0,0,0,0,2,3,1,1,0\ng2,LA,KC,2,K,0,0,0,0,0,0,0,1,1,3,0,0\n";
const NHL_PQ = fs.readFileSync(`${process.cwd()}/tests/fixtures/nhl_player_box_mini.parquet`);

(globalThis as any).fetch = async (url: string) => {
  const u = decodeURIComponent(String(url));
  if (/stats_team_week/.test(u)) return new Response(TEAM_CSV);
  if (/stats_player_week/.test(u)) return new Response(PLAYER_CSV);
  if (/nhl_player_boxscores/.test(u)) return new Response(NHL_PQ);
  return new Response("", { status: 404 });
};

test("NFL: what each defense allowed to QBs, RBs, WRs and TEs, with ESPN abbreviations", async () => {
  const { loadNflDvp } = await import("../src/sports/nfl/dvp");
  const { buildDvp, cellFor } = await import("../src/core/lab/dvp");
  const src = (await loadNflDvp("2026-11-30"))!;
  assert.ok(src);
  const m = src.modes[0], t = buildDvp(m.rows, m.positions, src.stats);
  // KC's defense faced LV (300 pass yds) and LA (280): 290 a game; LA shows up as LAR (ESPN)
  assert.equal(cellFor(t, "KC", "QB", "passYds")!.perGame, 290);
  assert.ok(t.teams.includes("LAR") && !t.teams.includes("LA"));
  assert.equal(cellFor(t, "KC", "WR", "recYds")!.perGame, 105);
  // kickers (12/3): LV's kicker had 2 FGs (one from 40-49) and an extra point (7 points), LA's 1 FG and 3 extra points (6)
  assert.equal(cellFor(t, "KC", "K", "kPts")!.perGame, 6.5); assert.equal(cellFor(t, "KC", "K", "fgm")!.perGame, 1.5); assert.equal(cellFor(t, "KC", "K", "fg40")!.perGame, 0.5);
  assert.equal(src.playerPos("PK", "group"), "K"); assert.equal(src.marketStat("Kicking Points"), "kPts");
  assert.equal(cellFor(t, "KC", "QB", "rushYds")!.perGame, 11); // 22 then 0
  assert.equal(src.marketStat("Receiving Yards"), "recYds");
  assert.equal(src.playerPos("FB", "group"), "RB");
  assert.deepEqual(src.statsFor!("TE"), ["rec", "recYds", "tgt", "recTd"]);
});

test("NHL: skaters by exact position with assists and points; goalies matched on the shooting team", async () => {
  const { loadNhlDvp } = await import("../src/sports/nhl/dvp");
  const { buildDvp, cellFor } = await import("../src/core/lab/dvp");
  const src = (await loadNhlDvp("2026-11-30"))!;
  assert.ok(src);
  assert.deepEqual(src.stats.map((s) => s.key), ["sog", "g", "a", "pts", "shots"]);
  const exact = src.modes.find((m) => m.key === "exact")!, t = buildDvp(exact.rows, exact.positions, src.stats);
  // BOS's defense: TOR's centers had 4 SOG (game 1), LAK's centers 2 (game 2) -> 3 a game
  assert.equal(cellFor(t, "BOS", "C", "sog")!.perGame, 3);
  // LAK appears as ESPN's "LA"
  assert.ok(t.teams.includes("LA") && !t.teams.includes("LAK"));
  // goalies: what the SHOOTING team produces. BOS shot 9 then 8 -> 8.5 a game
  assert.equal(cellFor(t, "BOS", "G", "shots")!.perGame, 8.5);
  const grp = src.modes.find((m) => m.key === "group")!, tg = buildDvp(grp.rows, grp.positions, src.stats);
  assert.equal(cellFor(tg, "TOR", "F", "pts")!.perGame, 4); // BOS forwards vs TOR: C 2 goals, R 1 goal + 1 assist
  assert.equal(src.playerPos("LW", "exact"), "L"); assert.equal(src.playerPos("LW", "group"), "F"); assert.equal(src.playerPos("G", "exact"), "G");
  assert.equal(src.marketStat("Saves"), "shots");
});

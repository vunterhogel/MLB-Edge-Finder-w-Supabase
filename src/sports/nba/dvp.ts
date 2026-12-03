/* NBA defense vs position for the Trend Lab (2026-12-03). Built from the same hoopR box-score season file
   the model's matchup inputs use (matchups.ts, cached 6 hours), so it costs no extra download or credits.
   Two views: exact positions (PG / SG / SF / PF / C) and guards / forwards / centers.
   The box scores only say G / F / C, so exact positions come from ESPN's team depth charts (each player's slot,
   the same charts the model reads for starters), fetched once a day for all 30 teams. A player who isn't on any
   depth chart (a deep bench or two-way player) counts in G / F / C but not in the exact view; the page says how
   many minutes that leaves out. */
import { loadNbaMatchupData } from "./matchups";
import { fetchDepthChart, nbaSeasonFor } from "./data";
import { cacheGet, cacheSet } from "../../core/dataProxy";
import { TEAMS } from "./config";
import type { DvpRow, DvpStat } from "../../core/lab/dvp";

const STATS: DvpStat[] = [
  { key: "pts", label: "Points", short: "PTS" }, { key: "reb", label: "Rebounds", short: "REB" }, { key: "ast", label: "Assists", short: "AST" },
  { key: "fg3m", label: "Threes", short: "3PM" }, { key: "pra", label: "Pts+Reb+Ast", short: "PRA", parts: ["pts", "reb", "ast"] },
  { key: "pr", label: "Pts+Reb", short: "P+R", parts: ["pts", "reb"] }, { key: "pa", label: "Pts+Ast", short: "P+A", parts: ["pts", "ast"] },
  { key: "ra", label: "Reb+Ast", short: "R+A", parts: ["reb", "ast"] }, { key: "stl", label: "Steals", short: "STL" }, { key: "blk", label: "Blocks", short: "BLK" },
  { key: "bs", label: "Blocks+Steals", short: "B+S", parts: ["blk", "stl"], minor: true }, { key: "tov", label: "Turnovers", short: "TOV", minor: true },
];
const MARKET_STAT = { Points: "pts", Rebounds: "reb", Assists: "ast", "Three-Pointers Made": "fg3m", Steals: "stl", Blocks: "blk", Turnovers: "tov", "Pts+Reb+Ast": "pra", "Pts+Reb": "pr", "Pts+Ast": "pa", "Reb+Ast": "ra", "Blocks+Steals": "bs", "Double-Double": "pra", "Triple-Double": "pra" };
const GROUPS = [{ key: "G", label: "Guards" }, { key: "F", label: "Forwards" }, { key: "C", label: "Centers" }];
const EXACT = [{ key: "PG", label: "Point guards" }, { key: "SG", label: "Shooting guards" }, { key: "SF", label: "Small forwards" }, { key: "PF", label: "Power forwards" }, { key: "C", label: "Centers" }];
const group = (p) => { const s = String(p || "").toUpperCase(); return s === "C" ? "C" : s.endsWith("F") ? "F" : s.endsWith("G") ? "G" : null; };
const ab = (id) => (TEAMS[id] ? TEAMS[id].ab : null);
const EXACT_KEYS = new Set(EXACT.map((p) => p.key));

/** every player's depth-chart slot (athlete id -> PG / SG / SF / PF / C), all 30 teams, cached 12 hours */
const depthLoads = new Map<number, Promise<Record<string, string>>>();
export function loadNbaDepthPositions(year: number): Promise<Record<string, string>> {
  if (!depthLoads.has(year)) {
    const key = `nbaef_depthpos_${year}_v1`;
    const p = (async () => {
      const cached = cacheGet(key, 12 * 3600 * 1000);
      if (cached) return cached as Record<string, string>;
      const charts = await Promise.all(Object.keys(TEAMS).map((id) => fetchDepthChart(id, year).catch(() => ({}))));
      const out: Record<string, string> = {};
      for (const ch of charts) for (const [id, v] of Object.entries(ch as Record<string, { pos: string }>)) if (EXACT_KEYS.has(String(v.pos).toUpperCase())) out[id] = String(v.pos).toUpperCase();
      if (Object.keys(out).length) cacheSet(key, out);
      return out;
    })().catch(() => ({}));
    depthLoads.set(year, p);
    p.then((m) => { if (!Object.keys(m).length) depthLoads.delete(year); });
  }
  return depthLoads.get(year)!;
}
/** one team-game's production by exact position, from its players' lines and their depth-chart slots */
export function exactPositionRows(rows: any[], slots: Record<string, string>) {
  let exactMin = 0, allMin = 0;
  const out = rows.map((r) => {
    const pos: Record<string, Record<string, number>> = {};
    for (const [id, min, pts, reb, ast, fg3m, stl, blk, tov] of r.a || []) {
      allMin += min;
      const X = slots[String(id)];
      if (!X) continue;
      exactMin += min;
      const t = (pos[X] = pos[X] || { min: 0, pts: 0, reb: 0, ast: 0, fg3m: 0, stl: 0, blk: 0, tov: 0 });
      t.min += min; t.pts += pts; t.reb += reb; t.ast += ast; t.fg3m += fg3m; t.stl += stl; t.blk += blk; t.tov += tov;
    }
    return { r, pos };
  });
  return { out, coverage: allMin ? exactMin / allMin : 0 };
}

/** the Lab's source: { modes, stats, recentN, paceAdj, marketStat, playerPos, through } or null when the file can't load */
export async function loadNbaDvp(date) {
  const year = nbaSeasonFor(date);
  const [data, slots] = await Promise.all([loadNbaMatchupData(year), loadNbaDepthPositions(year)]);
  if (!data || !data.cur || !data.cur.length) return null;
  const cur = data.cur.filter((r) => ab(r.t) && ab(r.o));
  const groupRows: DvpRow[] = cur.map((r) => ({ d: r.d, off: ab(r.t), def: ab(r.o), pace: r.p, pos: r.s }));
  const ex = exactPositionRows(cur, slots);
  const exactRows: DvpRow[] = ex.out.map(({ r, pos }) => ({ d: r.d, off: ab(r.t), def: ab(r.o), pace: r.p, pos }));
  const modes = [{ key: "group", label: "G / F / C", positions: GROUPS, rows: groupRows, note: "" }];
  // exact first: it's the default view whenever the depth charts cover most of the league's minutes
  if (ex.coverage >= 0.6) modes.unshift({ key: "exact", label: "PG / SG / SF / PF / C", positions: EXACT, rows: exactRows,
    note: `Positions from ESPN's depth charts${ex.coverage < 0.99 ? `; ${Math.round((1 - ex.coverage) * 100)}% of minutes are by players on no depth chart, who count in G / F / C only` : ""}.` });
  const coverage = ex.coverage;
  return {
    sport: "nba", modes, stats: STATS, recentN: 10, recentLabel: "Last 10", paceAdj: true,
    marketStat: (m) => MARKET_STAT[m] || null,
    // a player's position for a view: his depth-chart slot (exact), else what his roster lists
    playerPos: (pos, mode, pid = null) => {
      const P = String(pos || "").toUpperCase();
      if (mode === "exact") return (pid != null && slots[String(pid)]) || (EXACT_KEYS.has(P) ? P : null);
      return group(P) || (pid != null && slots[String(pid)] ? group(slots[String(pid)]) : null);
    },
    through: cur.length ? cur.map((r) => r.d).sort().pop() : null, coverage,
    source: "ESPN box scores (hoopR)",
  };
}

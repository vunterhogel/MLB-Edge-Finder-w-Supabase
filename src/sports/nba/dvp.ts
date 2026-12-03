/* NBA defense vs position for the Trend Lab (2026-12-03). Built from the same hoopR box-score season file
   the model's matchup inputs use (matchups.ts, cached 6 hours), so it costs no extra download or credits.
   Two views: guards / forwards / centers (every player), and exact positions (PG / SG / SF / PF / C) when
   ESPN lists most minutes that precisely (players listed only as G or F are left out of that view). */
import { loadNbaMatchupData } from "./matchups";
import { nbaSeasonFor } from "./data";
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

/** the Lab's source: { modes, stats, recentN, paceAdj, marketStat, playerPos, through } or null when the file can't load */
export async function loadNbaDvp(date) {
  const data = await loadNbaMatchupData(nbaSeasonFor(date));
  if (!data || !data.cur || !data.cur.length) return null;
  const cur = data.cur.filter((r) => ab(r.t) && ab(r.o));
  const groupRows: DvpRow[] = cur.map((r) => ({ d: r.d, off: ab(r.t), def: ab(r.o), pace: r.p, pos: r.s }));
  // exact positions: how much of the league's minutes ESPN lists as PG / SG / SF / PF / C
  let exactMin = 0, allMin = 0;
  for (const r of cur) for (const [X, v] of Object.entries(r.f || {})) { allMin += (v as any).min || 0; if (EXACT.some((p) => p.key === X)) exactMin += (v as any).min || 0; }
  const coverage = allMin ? exactMin / allMin : 0;
  const exactRows: DvpRow[] = cur.map((r) => ({ d: r.d, off: ab(r.t), def: ab(r.o), pace: r.p, pos: Object.fromEntries(EXACT.map((p) => [p.key, r.f && r.f[p.key] ? r.f[p.key] : undefined]).filter(([, v]) => v)) }));
  const modes = [{ key: "group", label: "G / F / C", positions: GROUPS, rows: groupRows, note: "" }];
  if (coverage >= 0.5) modes.push({ key: "exact", label: "PG / SG / SF / PF / C", positions: EXACT, rows: exactRows, note: coverage < 0.97 ? `${Math.round((1 - coverage) * 100)}% of minutes belong to players ESPN lists only as G or F; they count in the G / F / C view but not here.` : "" });
  return {
    sport: "nba", modes, stats: STATS, recentN: 10, recentLabel: "Last 10", paceAdj: true,
    marketStat: (m) => MARKET_STAT[m] || null,
    playerPos: (pos, mode) => (mode === "exact" ? (EXACT.some((p) => p.key === String(pos || "").toUpperCase()) ? String(pos).toUpperCase() : null) : group(pos)),
    through: cur.length ? cur.map((r) => r.d).sort().pop() : null, coverage,
    source: "ESPN box scores (hoopR)",
  };
}

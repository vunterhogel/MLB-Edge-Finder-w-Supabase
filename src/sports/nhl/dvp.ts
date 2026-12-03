/* NHL defense vs position for the Trend Lab (2026-12-03). Built from the NHL box-score season file the model's
   matchup inputs already load (matchups.ts, cached 6 hours): no extra download, no credits.
   Skaters by forwards / defensemen, or exact position (C / LW / RW / D). Goalies are matched on the other
   side: a goalie's saves depend on how much the opposing team SHOOTS, so the "Goalies" row ranks offenses
   by shots on goal per game (1 = shoots the least). */
import { ESPN_TO_NHL, loadNhlMatchupData } from "./matchups";
import { espnSeasonFor } from "./data";
import type { DvpRow, DvpStat } from "../../core/lab/dvp";

const NHL_TO_ESPN = Object.fromEntries(Object.entries(ESPN_TO_NHL).map(([e, n]) => [n, e]));
const espn = (t) => NHL_TO_ESPN[t] || t;
const MARKET_STAT = { "Shots on Goal": "sog", Goals: "g", Assists: "a", Points: "pts", "Power Play Points": "pts", Saves: "shots" };
const GROUPS = [{ key: "F", label: "Forwards" }, { key: "D", label: "Defensemen" }, { key: "G", label: "Goalies (opponent shots)" }];
const EXACT = [{ key: "C", label: "Centers" }, { key: "L", label: "Left wings" }, { key: "R", label: "Right wings" }, { key: "D", label: "Defensemen" }, { key: "G", label: "Goalies (opponent shots)" }];
const sumOf = (xs) => { const o = {}; for (const x of xs) if (x) for (const k in x) o[k] = (o[k] || 0) + x[k]; return o; };

export async function loadNhlDvp(date) {
  const rows = await loadNhlMatchupData(espnSeasonFor(date));
  if (!rows || !rows.length || !rows.some((r) => r.x)) return null;
  const hasA = rows.some((r) => r.x && Object.values(r.x).some((v: any) => v && v.a != null));
  const shots = (r) => ({ shots: (r.sog.F || 0) + (r.sog.D || 0) });
  const withPts = (o) => (o && hasA ? { ...o, pts: (o.g || 0) + (o.a || 0) } : o);
  const mk = (exact) => rows.filter((r) => r.x).map((r): DvpRow => ({
    d: r.d, off: espn(r.t), def: espn(r.o),
    pos: exact
      ? { C: withPts(r.x.C), L: withPts(r.x.L), R: withPts(r.x.R), D: withPts(r.x.D), G: shots(r) }
      : { F: withPts(sumOf([r.x.C, r.x.L, r.x.R])), D: withPts(r.x.D), G: shots(r) },
  }));
  const stats: DvpStat[] = [
    { key: "sog", label: "Shots on goal", short: "SOG" }, { key: "g", label: "Goals", short: "G" },
    ...(hasA ? [{ key: "a", label: "Assists", short: "A" }, { key: "pts", label: "Points", short: "PTS" }] : []),
    { key: "shots", label: "Shots (opponent offense)", short: "Shots", side: "offense" as const },
  ];
  return {
    sport: "nhl", stats, recentN: 10, recentLabel: "Last 10", paceAdj: false,
    modes: [{ key: "group", label: "F / D", positions: GROUPS, rows: mk(false), note: "" }, { key: "exact", label: "C / LW / RW / D", positions: EXACT, rows: mk(true), note: "" }],
    marketStat: (m) => (m === "Assists" || m === "Points" || m === "Power Play Points") && !hasA ? null : MARKET_STAT[m] || null,
    playerPos: (pos, mode) => { const p = String(pos || "").toUpperCase(); if (p === "G") return "G"; if (p === "D") return "D"; if (mode === "exact") return p === "LW" || p === "L" ? "L" : p === "RW" || p === "R" ? "R" : p === "C" ? "C" : null; return p ? "F" : null; },
    statsFor: (posKey) => (posKey === "G" ? ["shots"] : stats.filter((s) => s.key !== "shots").map((s) => s.key)),
    through: rows.map((r) => r.d).sort().pop() || null, source: "NHL box scores",
  };
}

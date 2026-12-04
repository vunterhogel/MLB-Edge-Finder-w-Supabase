/* NFL defense vs position for the Trend Lab (2026-12-03). From the nflverse weekly files the model's matchup
   inputs already load (matchups.ts, cached 6 hours): no extra download, no credits. What each defense allowed
   to quarterbacks (the team's passing, plus QB rushing), running backs, wide receivers, tight ends and kickers
   (field goals, by distance, and extra points: the defenses that bend in the red zone without breaking). */
import { ESPN_TO_NFLVERSE, loadMatchupData } from "./matchups";
import type { DvpRow, DvpStat } from "../../core/lab/dvp";

const NFLVERSE_TO_ESPN = Object.fromEntries(Object.entries(ESPN_TO_NFLVERSE).map(([e, n]) => [n, e]));
const espn = (t) => NFLVERSE_TO_ESPN[t] || t;
const seasonFor = (d) => { const [y, m] = String(d).split("-").map(Number); return m >= 3 ? y : y - 1; };
const STATS: DvpStat[] = [
  { key: "passYds", label: "Pass yards", short: "Pass yds" }, { key: "passTd", label: "Pass TDs", short: "Pass TD" }, { key: "int", label: "Interceptions", short: "INT" },
  { key: "cmp", label: "Completions", short: "Cmp" }, { key: "att", label: "Pass attempts", short: "Att" },
  { key: "rushYds", label: "Rush yards", short: "Rush yds" }, { key: "rushTd", label: "Rush TDs", short: "Rush TD" },
  { key: "rec", label: "Receptions", short: "Rec" }, { key: "recYds", label: "Receiving yards", short: "Rec yds" }, { key: "tgt", label: "Targets", short: "Tgt" }, { key: "recTd", label: "Receiving TDs", short: "Rec TD" },
  { key: "kPts", label: "Kicking points", short: "Kick pts" }, { key: "fgm", label: "Field goals made", short: "FGM" }, { key: "fga", label: "Field goal attempts", short: "FGA" },
  { key: "fg40", label: "Field goals of 40+ yards", short: "FG 40+" }, { key: "xp", label: "Extra points made", short: "XP" },
];
const BY_POS = { QB: ["passYds", "passTd", "int", "cmp", "att", "rushYds"], RB: ["rushYds", "rushTd", "rec", "recYds", "tgt"], WR: ["rec", "recYds", "tgt", "recTd"], TE: ["rec", "recYds", "tgt", "recTd"], K: ["kPts", "fgm", "fga", "fg40", "xp"] };
const MARKET_STAT = { "Pass Yards": "passYds", "Pass TDs": "passTd", Interceptions: "int", "Pass Completions": "cmp", "Pass Attempts": "att", "Rush Yards": "rushYds", "Rush TDs": "rushTd", Receptions: "rec", "Receiving Yards": "recYds", "Receiving TDs": "recTd", "Kicking Points": "kPts", "Field Goals Made": "fgm" };
const POSITIONS = [{ key: "QB", label: "Quarterbacks" }, { key: "RB", label: "Running backs" }, { key: "WR", label: "Wide receivers" }, { key: "TE", label: "Tight ends" }, { key: "K", label: "Kickers" }];

export async function loadNflDvp(date) {
  const rows = await loadMatchupData(seasonFor(date));
  if (!rows || !rows.length) return null;
  const out: DvpRow[] = rows.filter((r) => r.team && r.opp).map((r) => {
    const s = r.s, v = (k) => s[k] || 0;
    return { d: r.week, off: espn(r.team), def: espn(r.opp), pos: {
      QB: { passYds: v("passingYards"), passTd: v("passTd"), int: v("interceptions"), cmp: v("completions"), att: v("attempts"), rushYds: v("qbRushYards") },
      RB: { rushYds: v("rbRushYards"), rushTd: v("rbRushTd"), rec: v("rbReceptions"), recYds: v("rbReceivingYards"), tgt: v("rbTargets") },
      WR: { rec: v("wrReceptions"), recYds: v("wrReceivingYards"), tgt: v("wrTargets"), recTd: v("wrRecTd") },
      TE: { rec: v("teReceptions"), recYds: v("teReceivingYards"), tgt: v("teTargets"), recTd: v("teRecTd") },
      K: { kPts: v("kPts"), fgm: v("kFgm"), fga: v("kFga"), fg40: v("kFg40"), xp: v("kXp") },
    } };
  });
  return {
    sport: "nfl", stats: STATS, recentN: 4, recentLabel: "Last 4", paceAdj: false,
    modes: [{ key: "group", label: "QB / RB / WR / TE / K", positions: POSITIONS, rows: out, note: "" }],
    marketStat: (m) => MARKET_STAT[m] || null,
    playerPos: (pos) => { const p = String(pos || "").toUpperCase(); return p === "FB" ? "RB" : p === "PK" ? "K" : BY_POS[p] ? p : null; },
    statsFor: (posKey) => BY_POS[posKey] || [],
    through: rows.length ? `week ${Math.max(...rows.map((r) => r.week))}` : null, source: "nflverse weekly stats",
  };
}

/* Trend Lab game details (12/26): the hover card on a chart bar (photo, result, the game's stat line) and the box
   score that opens when a bar is clicked. Display only. The box score is ESPN's game summary, fetched once per game
   when it's opened and kept in memory for the session; NBA, NHL and NFL (MLB's rows come from another source). */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Team, cx } from "../../ui/kit";
import { teamColor } from "../../ui/teams";
import { espnSite, jget } from "../espn";
import { fetchViaProxy } from "../dataProxy";
import { md } from "./context";
import type { Absence, Exit } from "./context";

const PATH: Record<string, string> = { nba: "basketball/nba", nfl: "football/nfl", nhl: "hockey/nhl" };
export const hasBoxScore = (sportId: string) => !!PATH[sportId];

export function headshotUrl(sportId: string, pid: string): string | null {
  if (!pid || String(pid).startsWith("dst-")) return null;
  if (sportId === "mlb") return `https://img.mlbstatic.com/mlb-photos/image/upload/d_people:generic:headshot:67:current.png/w_213,q_auto:best/v1/people/${pid}/headshot/67/current`;
  return PATH[sportId] ? `https://a.espncdn.com/i/headshots/${sportId}/players/full/${pid}.png` : null;
}

const n0 = (v: any) => (v == null || v === "" ? 0 : Number(v) || 0);
const join = (parts: (string | null | false)[]) => parts.filter(Boolean).join(", ");
/** the game's stat line, in that sport's terms (null when the row doesn't carry stats we know) */
export function statLine(sportId: string, row: any): string | null {
  if (!row) return null;
  if (sportId === "nba") {
    if (row.pts == null && row.reb == null) return null;
    return join([`${n0(row.pts)} pts`, `${n0(row.reb)} reb`, `${n0(row.ast)} ast`, n0(row.fg3m) ? `${n0(row.fg3m)} 3PM` : null, n0(row.stl) ? `${n0(row.stl)} stl` : null, n0(row.blk) ? `${n0(row.blk)} blk` : null, n0(row.tov) ? `${n0(row.tov)} TO` : null]);
  }
  if (sportId === "nhl") {
    const s = row.s || {};
    if (s.saves != null || s.goalsAgainst != null) return join([`${n0(s.saves)} saves`, `${n0(s.goalsAgainst)} GA`, s.savePct != null ? `${Number(s.savePct).toFixed(3).replace(/^0/, "")} SV%` : null]);
    if (s.goals == null && s.assists == null && s.shotsTotal == null) return null;
    return join([`${n0(s.goals)} G`, `${n0(s.assists)} A`, `${n0(s.shotsTotal)} SOG`, n0(s.powerPlayGoals) + n0(s.powerPlayAssists) ? `${n0(s.powerPlayGoals) + n0(s.powerPlayAssists)} PPP` : null]);
  }
  if (sportId === "nfl") {
    const parts: string[] = [];
    if (n0(row.passAtt)) parts.push(`${n0(row.passCmp)}/${n0(row.passAtt)}, ${n0(row.passYds)} pass yds${n0(row.passTd) ? `, ${n0(row.passTd)} TD` : ""}${n0(row.ints) ? `, ${n0(row.ints)} INT` : ""}`);
    if (n0(row.rushAtt)) parts.push(`${n0(row.rushAtt)} car, ${n0(row.rushYds)} rush yds${n0(row.rushTd) ? `, ${n0(row.rushTd)} TD` : ""}`);
    if (n0(row.targets) || n0(row.rec)) parts.push(`${n0(row.rec)}/${n0(row.targets)} rec, ${n0(row.recYds)} yds${n0(row.recTd) ? `, ${n0(row.recTd)} TD` : ""}`);
    if (row.kickPts != null) parts.push(`${n0(row.fgMade)} FG, ${n0(row.xpMade)} XP, ${n0(row.kickPts)} pts`);
    return parts.length ? parts.join(" · ") : null;
  }
  return null;
}
const minutesOf = (sportId: string, g: any) => {
  if (sportId === "nba") return g.min != null ? `${Math.round(Number(g.min))} min` : null;
  if (sportId === "nhl") {
    const raw = g.row && g.row.s ? g.row.s.timeOnIcePerGame : null;
    if (raw == null || raw === "") return null;
    if (String(raw).includes(":")) return `${raw} TOI`;
    const m = Number(raw); if (!isFinite(m)) return null;
    const secs = m > 90 ? m : m * 60;   // seconds, or minutes
    return `${Math.floor(secs / 60)}:${String(Math.round(secs % 60)).padStart(2, "0")} TOI`;
  }
  return null;
};
const resultOf = (row: any) => (row && row.result ? `${row.result}${row.score ? ` ${row.score}` : ""}` : null);

/** the card shown while hovering a bar (or an OUT slot) */
export function GameHover({ sportId, g, name, pid, market, yn, valueText, hit, exit, clickable, style, onBox, onClose }: {
  sportId: string; g: any; name: string; pid: string; market: string; yn: boolean; valueText: string; hit: boolean | null; exit: Exit | null; clickable: boolean; style: React.CSSProperties;
  /** set when the card was pinned by a tap (phone): it takes taps, with a Box score button and a close button */
  onBox?: () => void; onClose?: () => void;
}) {
  const [imgOk, setImgOk] = useState(true);
  const img = headshotUrl(sportId, pid);
  const out: Absence | null = g.out || null;
  const team = out ? out.team : g.team;
  const head = `${md(g.date)} ${(out ? out.home : g.home) === false ? "@" : "vs"} ${(out ? out.opp : g.opp) || ""}`;
  return (
    <div className={cx("lab-hover", onClose && "pinned")} style={style} role={onClose ? "dialog" : "tooltip"} aria-label={onClose ? `${name}, ${head}` : undefined}>
      {onClose ? <button type="button" className="lab-hover-x" aria-label="Close" onClick={onClose}><X size={14} /></button> : null}
      <div className="row" style={{ gap: 10, alignItems: "flex-start" }}>
        {img && imgOk ? <img src={img} alt="" className="avatar" onError={() => setImgOk(false)} /> : null}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6 }}><b className="trunc">{name}</b>{team ? <Team sport={sportId} ab={team} /> : null}</div>
          <div className="note">{head}{!out && resultOf(g.row) ? ` · ${resultOf(g.row)}` : ""}{!out && minutesOf(sportId, g) ? ` · ${minutesOf(sportId, g)}` : ""}</div>
        </div>
      </div>
      {out ? <div className="lab-hover-line"><b>Missed this game</b>{out.reason ? ` (${out.reason})` : ", reason not reported"}{out.note ? <div className="note">{out.note}</div> : null}</div> : <>
        <div className={cx("lab-hover-line", hit == null ? "" : hit ? "pos" : "neg")}><b>{market}: {valueText}</b>{hit == null ? "" : hit ? (yn ? " (hit)" : " (cleared)") : (yn ? " (missed)" : " (short)")}</div>
        {statLine(sportId, g.row) ? <div className="lab-hover-line num">{statLine(sportId, g.row)}</div> : null}
        {exit ? <div className="lab-hover-line warn">Left early{exit.reason ? ` (${exit.reason}` : ""}{exit.returned ? `${exit.reason ? ", " : " ("}returned` : ""}{exit.reason || exit.returned ? ")" : ""}</div> : null}
        {onBox ? <button type="button" className="btn sm lab-hover-box" onClick={onBox}>Box score</button> : clickable && !onClose ? <div className="note" style={{ marginTop: 4 }}>Click for the box score</div> : null}
      </>}
    </div>
  );
}

/* ---- box score (12/26 redesign) ---- */
interface BoxRow { id: string; name: string; stats: string[]; starter: boolean }
interface BoxTable { key: string; name: string; labels: string[]; rows: BoxRow[]; dnp: { id: string; name: string; reason: string | null }[]; totals: string[] | null }
interface BoxTeam { ab: string; name: string; score: string | null; winner: boolean; home: boolean; lines: string[]; tables: BoxTable[]; stats: Record<string, { label: string; value: string }> }
interface Box { teams: BoxTeam[]; status: string | null; date: string | null; venue: string | null }
const boxCache = new Map<string, Promise<Box | null>>();
// NFL categories worth showing (returns, punting and fumbles add rows without helping a props read)
const NFL_CATS = new Set(["passing", "rushing", "receiving", "kicking", "defensive", "interceptions"]);

export function parseBox(d: any, sportId: string): Box | null {
  if (!d) return null;
  const comp = d.header && d.header.competitions && d.header.competitions[0];
  const comps = (comp && comp.competitors) || [];
  const teamStats = (ab: string) => {
    const t = ((d.boxscore && d.boxscore.teams) || []).find((x: any) => x.team && x.team.abbreviation === ab);
    const out: Record<string, { label: string; value: string }> = {};
    for (const st of (t && t.statistics) || []) if (st && st.name) out[st.name] = { label: String(st.label || st.name), value: String(st.displayValue ?? "") };
    return out;
  };
  const teams: BoxTeam[] = ((d.boxscore && d.boxscore.players) || []).map((t: any) => {
    const ab = (t.team && t.team.abbreviation) || "";
    const c = comps.find((x: any) => x.team && x.team.abbreviation === ab) || {};
    const tables: BoxTable[] = (t.statistics || []).filter((cat: any) => sportId !== "nfl" || NFL_CATS.has(String(cat.name))).map((cat: any) => {
      const rows: BoxRow[] = [], dnp: BoxTable["dnp"] = [];
      for (const a of cat.athletes || []) {
        if (!a.athlete) continue;
        const id = String(a.athlete.id), nm = a.athlete.shortName || a.athlete.displayName || "";
        if (a.didNotPlay || !(a.stats && a.stats.length)) dnp.push({ id, name: nm, reason: a.reason || null });
        else rows.push({ id, name: nm, stats: a.stats.map(String), starter: !!a.starter });
      }
      return { key: String(cat.name || ""), name: String(cat.text || cat.name || ""), labels: (cat.labels || []).map(String), rows, dnp, totals: Array.isArray(cat.totals) && cat.totals.some((x: any) => x !== "") ? cat.totals.map(String) : null };
    }).filter((tb: BoxTable) => tb.rows.length || tb.dnp.length);
    return { ab, name: (t.team && (t.team.displayName || t.team.name)) || ab, score: c.score != null ? String(c.score) : null, winner: !!c.winner, home: c.homeAway === "home",
      lines: (c.linescores || []).map((l: any) => String(l.displayValue ?? l.value ?? "")), tables, stats: teamStats(ab) };
  });
  if (!teams.length) return null;
  const st = comp && comp.status && comp.status.type;
  const venue = d.gameInfo && d.gameInfo.venue ? d.gameInfo.venue.fullName || null : null;
  return { teams, status: st ? st.shortDetail || st.detail || null : null, date: comp ? comp.date || null : null, venue };
}
export function fetchBox(sportId: string, eventId: string): Promise<Box | null> {
  const key = `${sportId}:${eventId}`;
  if (!boxCache.has(key)) {
    const url = `${espnSite(PATH[sportId])}/summary?event=${eventId}`;
    const p = (async () => { let d; try { d = await jget(url); } catch { d = JSON.parse(await fetchViaProxy(url)); } return parseBox(d, sportId); })().catch(() => null);
    boxCache.set(key, p);
    p.then((b) => { if (!b) boxCache.delete(key); });
  }
  return boxCache.get(key) as Promise<Box | null>;
}

/* which columns the market reads, so they're highlighted ([table key or "*", label]) */
const MARKET_COLS: Record<string, [string, string][]> = {
  "Points": [["*", "PTS"]], "Rebounds": [["*", "REB"]], "Assists": [["*", "AST"], ["*", "A"]], "Three-Pointers Made": [["*", "3PT"]], "Steals": [["*", "STL"]], "Blocks": [["*", "BLK"]],
  "Turnovers": [["*", "TO"]], "Pts+Reb+Ast": [["*", "PTS"], ["*", "REB"], ["*", "AST"]], "Pts+Reb": [["*", "PTS"], ["*", "REB"]], "Pts+Ast": [["*", "PTS"], ["*", "AST"]],
  "Reb+Ast": [["*", "REB"], ["*", "AST"]], "Blocks+Steals": [["*", "BLK"], ["*", "STL"]], "Double-Double": [["*", "PTS"], ["*", "REB"], ["*", "AST"]], "Triple-Double": [["*", "PTS"], ["*", "REB"], ["*", "AST"]],
  "Shots on Goal": [["*", "SOG"]], "Goals": [["*", "G"]], "Power Play Points": [["*", "PPTOI"]], "Saves": [["goalies", "SV"]],
  "Passing Yards": [["passing", "YDS"]], "Passing TDs": [["passing", "TD"]], "Pass Completions": [["passing", "C/ATT"]], "Pass Attempts": [["passing", "C/ATT"]], "Interceptions": [["passing", "INT"]],
  "Rushing Yards": [["rushing", "YDS"]], "Rush Attempts": [["rushing", "CAR"]], "Rushing TDs": [["rushing", "TD"]],
  "Receptions": [["receiving", "REC"]], "Receiving Yards": [["receiving", "YDS"]], "Receiving TDs": [["receiving", "TD"]],
  "Kicking Points": [["kicking", "PTS"]], "Field Goals Made": [["kicking", "FG"]],
};
// Points in hockey is goals + assists
MARKET_COLS["Points (NHL)"] = [["*", "G"], ["*", "A"]];
const hlCols = (sportId: string, market: string, tb: BoxTable) => {
  const spec = MARKET_COLS[sportId === "nhl" && market === "Points" ? "Points (NHL)" : market] || [];
  return new Set(tb.labels.map((l, i) => (spec.some(([k, lab]) => (k === "*" || k === tb.key) && lab === l) ? i : -1)).filter((i) => i >= 0));
};
// NHL: ESPN sends 21 skater columns; these are the ones a props read uses (the rest behind "Show all columns")
const NHL_SKATER = ["G", "A", "SOG", "+/-", "TOI", "PPTOI", "SHFT", "BS", "HT", "TK", "GV", "PIM", "FO%"];
const NHL_GOALIE = ["SA", "GA", "SV", "SV%", "TOI", "PIM"];
const colsFor = (sportId: string, tb: BoxTable, all: boolean) => {
  if (sportId !== "nhl" || all) return tb.labels.map((_, i) => i);
  const want = tb.key === "goalies" ? NHL_GOALIE : NHL_SKATER;
  return want.map((l) => tb.labels.indexOf(l)).filter((i) => i >= 0);
};
const hex = (c: string) => { const n = parseInt(String(c).replace("#", ""), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const tcolor = (sportId: string, ab: string) => { const st = teamColor(sportId, ab) as any; return st.background && String(st.background).startsWith("#") ? String(st.background) : null; };
const isZero = (v: string) => v === "0" || v === "0-0" || v === "0.0" || v === "0:00" || v === "--";

function BoxTableView({ sportId, team, tb, pid, market, all, color }: { sportId: string; team: BoxTeam; tb: BoxTable; pid: string; market: string; all: boolean; color: string | null }) {
  const hl = hlCols(sportId, market, tb);
  // on a phone the market's columns come first, right after the name, so they're on screen without scrolling (2026-12-26)
  const narrow = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(max-width: 900px)").matches;
  const cols0 = colsFor(sportId, tb, all), cols = narrow ? [...cols0.filter((i) => hl.has(i)), ...cols0.filter((i) => !hl.has(i))] : cols0;
  const showGroups = sportId === "nba" && tb.rows.some((r) => r.starter) && tb.rows.some((r) => !r.starter);
  const groups: [string | null, BoxRow[]][] = showGroups ? [["Starters", tb.rows.filter((r) => r.starter)], ["Bench", tb.rows.filter((r) => !r.starter)]] : [[null, tb.rows]];
  const pm = tb.labels.indexOf("+/-");
  const cell = (v: string, i: number) => <td key={i} className={cx("r num", hl.has(i) && "hl", isZero(v) && !hl.has(i) && "zero", i === pm && v.startsWith("+") && v !== "+0" && "pos", i === pm && v.startsWith("-") && "neg")}>{v}</td>;
  return (
    <div className="box-scroll">
      <table className="box-tbl">
        <thead><tr><th className="box-name">{team.tables.length > 1 ? tb.name : "Player"}</th>{cols.map((i) => <th key={i} className={cx("r", hl.has(i) && "hl")}>{tb.labels[i]}</th>)}</tr></thead>
        <tbody>
          {groups.map(([g, rows]) => <React.Fragment key={g || "all"}>
            {g ? <tr className="box-group"><td colSpan={cols.length + 1}>{g}</td></tr> : null}
            {rows.map((r) => <tr key={r.id} className={cx(r.id === String(pid) && "me")} style={r.id === String(pid) && color ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}>
              <td className="box-name nw">{r.name}</td>{cols.map((i) => cell(r.stats[i] ?? "", i))}</tr>)}
          </React.Fragment>)}
          {tb.totals ? <tr className="box-total"><td className="box-name">Team</td>{cols.map((i) => <td key={i} className={cx("r num", hl.has(i) && "hl")}>{i === pm ? "" : tb.totals![i] ?? ""}</td>)}</tr> : null}
        </tbody>
      </table>
      {tb.dnp.length ? <div className="box-dnp"><span className="note">Did not play</span>{tb.dnp.map((x) => <span key={x.id} className="box-dnp-chip">{x.name}{x.reason ? <span className="note"> · {x.reason.toLowerCase()}</span> : null}</span>)}</div> : null}
    </div>
  );
}

/* team stat comparison: the stats a props read cares about, as paired bars in team colors */
const COMPARE: Record<string, [string, string, boolean][]> = {   // [stat name, label, is a percentage]
  nba: [["fieldGoalPct", "FG%", true], ["threePointFieldGoalPct", "3P%", true], ["freeThrowPct", "FT%", true], ["totalRebounds", "Rebounds", false], ["assists", "Assists", false], ["turnovers", "Turnovers", false],
    ["steals", "Steals", false], ["blocks", "Blocks", false], ["pointsInPaint", "Points in paint", false], ["fastBreakPoints", "Fast break points", false], ["largestLead", "Largest lead", false]],
  nhl: [["shotsTotal", "Shots", false], ["powerPlayGoals", "Power play goals", false], ["faceoffPercent", "Faceoff %", true], ["hits", "Hits", false], ["blockedShots", "Blocked shots", false], ["takeaways", "Takeaways", false], ["giveaways", "Giveaways", false], ["penaltyMinutes", "Penalty minutes", false]],
  nfl: [["totalYards", "Total yards", false], ["netPassingYards", "Passing yards", false], ["rushingYards", "Rushing yards", false], ["firstDowns", "First downs", false], ["thirdDownEff", "3rd down", false], ["turnovers", "Turnovers", false], ["possessionTime", "Possession", false], ["totalPenaltiesYards", "Penalties", false]],
};
function TeamCompare({ sportId, a, b, ca, cb }: { sportId: string; a: BoxTeam; b: BoxTeam; ca: string; cb: string }) {
  const rows = (COMPARE[sportId] || []).filter(([k]) => a.stats[k] || b.stats[k]);
  if (!rows.length) return <div className="note" style={{ padding: "16px 0" }}>ESPN didn't send team stats for this game.</div>;
  const val = (v?: { value: string }) => { const x = parseFloat(String(v ? v.value : "").replace(/[^0-9.]/g, "")); return isFinite(x) ? x : 0; };
  return (
    <div className="box-compare">
      <div className="box-compare-head"><span><Team sport={sportId} ab={a.ab} /></span><span /><span style={{ textAlign: "right" }}><Team sport={sportId} ab={b.ab} /></span></div>
      {rows.map(([k, label, pct]) => {
        const va = val(a.stats[k]), vb = val(b.stats[k]), tot = va + vb || 1;
        return <div key={k} className="box-compare-row">
          <span className="num">{a.stats[k] ? a.stats[k].value : "–"}{pct ? "%" : ""}</span>
          <div><div className="box-compare-label">{label}</div><div className="box-bar"><i style={{ width: `${(va / tot) * 100}%`, background: ca }} /><i style={{ width: `${(vb / tot) * 100}%`, background: cb }} /></div></div>
          <span className="num" style={{ textAlign: "right" }}>{b.stats[k] ? b.stats[k].value : "–"}{pct ? "%" : ""}</span>
        </div>;
      })}
    </div>
  );
}

export function BoxScoreModal({ sportId, eventId, pid, title, market = "", onClose }: { sportId: string; eventId: string; pid: string; title: string; market?: string; onClose: () => void }) {
  const [box, setBox] = useState<Box | null | undefined>(undefined);
  const [tab, setTab] = useState<string | null>(null), [all, setAll] = useState(false);
  useEffect(() => { let live = true; setBox(undefined); fetchBox(sportId, eventId).then((b) => { if (live) setBox(b); }); return () => { live = false; }; }, [sportId, eventId]);
  // Escape closes only the box score, not the Trend Lab panel behind it (capture phase, stopped here)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.stopImmediatePropagation(); onClose(); } }; document.addEventListener("keydown", k, true); return () => document.removeEventListener("keydown", k, true); }, [onClose]);
  const hasMe = (t: BoxTeam) => t.tables.some((tb) => tb.rows.some((r) => r.id === String(pid)) || tb.dnp.some((r) => r.id === String(pid)));
  const ordered = box ? [...box.teams].sort((x, y) => Number(x.home) - Number(y.home)) : [];   // away first, like a scoreboard
  const mine = box ? box.teams.find(hasMe) || box.teams[0] : null;
  const cur = tab || (mine ? mine.ab : null);
  // team colors; if the two are too close, the second falls back to a neutral so the bars stay readable
  const colors: Record<string, string> = {};
  if (box) {
    const [a, b] = ordered, c1 = (a && tcolor(sportId, a.ab)) || "var(--accent)", c2raw = b ? tcolor(sportId, b.ab) : null;
    const close = c1.startsWith("#") && c2raw ? hex(c1).reduce((s, v, i) => s + Math.abs(v - hex(c2raw)[i]), 0) < 90 : false;
    if (a) colors[a.ab] = c1; if (b) colors[b.ab] = !c2raw || close ? "var(--ink-3)" : c2raw;
  }
  const periods = Math.max(0, ...ordered.map((t) => t.lines.length));
  const pName = (i: number) => (i < (sportId === "nhl" ? 3 : 4) ? `${i + 1}` : sportId === "nhl" && i >= 4 ? "SO" : i === (sportId === "nhl" ? 3 : 4) ? "OT" : `${i - 3}OT`);
  const when = box && box.date ? new Date(box.date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : title;
  const team = box && cur ? box.teams.find((t) => t.ab === cur) : null;
  return createPortal(
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog boxdlg" role="dialog" aria-modal="true" aria-label={`Box score ${title}`}>
        <button className="btn icon ghost box-close" aria-label="Close" onClick={onClose}><X size={18} /></button>
        {box === undefined ? <div className="note" style={{ padding: "28px 0" }}>Loading the box score…</div>
          : !box ? <div className="note" style={{ padding: "28px 0" }}>ESPN's box score for this game couldn't be loaded. Try again in a moment.</div>
          : <>
            <div className="box-head">
              <table className="box-line">
                <thead><tr><th />{Array.from({ length: periods }, (_, i) => <th key={i} className="r">{pName(i)}</th>)}<th className="r">T</th></tr></thead>
                <tbody>{ordered.map((t) => (
                  <tr key={t.ab} className={cx(t.winner ? "win" : ordered.some((x) => x.winner) && "lose")}>
                    <td><span className="box-stripe" style={{ background: colors[t.ab] }} /><Team sport={sportId} ab={t.ab} lg /><span className="box-team-name">{t.name}</span></td>
                    {Array.from({ length: periods }, (_, i) => <td key={i} className="r num">{t.lines[i] ?? ""}</td>)}
                    <td className="r num box-score-total">{t.score ?? ""}</td>
                  </tr>))}</tbody>
              </table>
              <div className="box-meta"><b>{box.status || "Final"}</b><span>{when}</span>{box.venue ? <span>{box.venue}</span> : null}</div>
            </div>
            <div className="box-tabs" role="tablist">
              {ordered.map((t) => <button key={t.ab} role="tab" aria-selected={cur === t.ab} className={cx("box-tab", cur === t.ab && "on")} style={cur === t.ab ? { boxShadow: `inset 0 -3px 0 ${colors[t.ab]}` } : undefined} onClick={() => setTab(t.ab)}>
                <Team sport={sportId} ab={t.ab} /> <span className="hide-s">{t.name}</span>{hasMe(t) ? <span className="note"><span className="hide-s"> · </span>his team</span> : null}</button>)}
              {ordered.length === 2 ? <button role="tab" aria-selected={cur === "__cmp"} className={cx("box-tab", cur === "__cmp" && "on")} onClick={() => setTab("__cmp")}>Team stats</button> : null}
              <span className="grow" />
              {sportId === "nhl" && cur !== "__cmp" ? <button className="linkbtn" onClick={() => setAll(!all)}>{all ? "Fewer columns" : "Show all columns"}</button> : null}
            </div>
            {cur === "__cmp" && ordered.length === 2 ? <TeamCompare sportId={sportId} a={ordered[0]} b={ordered[1]} ca={colors[ordered[0].ab]} cb={colors[ordered[1].ab]} />
              : team ? team.tables.map((tb, i) => <BoxTableView key={i} sportId={sportId} team={team} tb={tb} pid={pid} market={market} all={all} color={colors[team.ab] || null} />) : null}
            <div className="note" style={{ marginTop: 10 }}>{market && MARKET_COLS[sportId === "nhl" && market === "Points" ? "Points (NHL)" : market] ? `Highlighted: the columns ${market} reads. ` : ""}Players ruled out before the game don't appear in ESPN's box score{sportId === "nfl" ? "; NFL box scores also leave out anyone without a stat" : ""}.</div>
          </>}
      </div>
    </div>, document.body);
}

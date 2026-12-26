/* Trend Lab game details (12/26): the hover card on a chart bar (photo, result, the game's stat line) and the box
   score that opens when a bar is clicked. Display only. The box score is ESPN's game summary, fetched once per game
   when it's opened and kept in memory for the session; NBA, NHL and NFL (MLB's rows come from another source). */
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Team, cx } from "../../ui/kit";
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
export function GameHover({ sportId, g, name, pid, market, yn, valueText, hit, exit, clickable, style }: {
  sportId: string; g: any; name: string; pid: string; market: string; yn: boolean; valueText: string; hit: boolean | null; exit: Exit | null; clickable: boolean; style: React.CSSProperties;
}) {
  const [imgOk, setImgOk] = useState(true);
  const img = headshotUrl(sportId, pid);
  const out: Absence | null = g.out || null;
  const team = out ? out.team : g.team;
  const head = `${md(g.date)} ${(out ? out.home : g.home) === false ? "@" : "vs"} ${(out ? out.opp : g.opp) || ""}`;
  return (
    <div className="lab-hover" style={style} role="tooltip">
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
        {clickable ? <div className="note" style={{ marginTop: 4 }}>Click for the box score</div> : null}
      </>}
    </div>
  );
}

/* ---- box score ---- */
interface BoxTable { name: string; labels: string[]; rows: { id: string; name: string; stats: string[]; starter: boolean }[]; dnp: { id: string; name: string; reason: string | null }[] }
interface BoxTeam { ab: string; name: string; score: string | null; winner: boolean; home: boolean; tables: BoxTable[] }
interface Box { teams: BoxTeam[]; status: string | null; date: string | null }
const boxCache = new Map<string, Promise<Box | null>>();
// NFL categories worth showing (returns, punting and fumbles add rows without helping a props read)
const NFL_CATS = new Set(["passing", "rushing", "receiving", "kicking", "defensive", "interceptions"]);

export function parseBox(d: any, sportId: string): Box | null {
  if (!d) return null;
  const comp = d.header && d.header.competitions && d.header.competitions[0];
  const comps = (comp && comp.competitors) || [];
  const teams: BoxTeam[] = (d.boxscore && d.boxscore.players || []).map((t: any) => {
    const ab = (t.team && t.team.abbreviation) || "";
    const c = comps.find((x: any) => x.team && x.team.abbreviation === ab) || {};
    const tables: BoxTable[] = (t.statistics || []).filter((cat: any) => sportId !== "nfl" || NFL_CATS.has(String(cat.name))).map((cat: any) => {
      const rows: BoxTable["rows"] = [], dnp: BoxTable["dnp"] = [];
      for (const a of cat.athletes || []) {
        if (!a.athlete) continue;
        const id = String(a.athlete.id), nm = a.athlete.shortName || a.athlete.displayName || "";
        if (a.didNotPlay || !(a.stats && a.stats.length)) dnp.push({ id, name: nm, reason: a.reason || null });
        else rows.push({ id, name: nm, stats: a.stats.map(String), starter: !!a.starter });
      }
      return { name: String(cat.text || cat.name || ""), labels: (cat.labels || []).map(String), rows, dnp };
    }).filter((tb: BoxTable) => tb.rows.length || tb.dnp.length);
    return { ab, name: (t.team && (t.team.displayName || t.team.name)) || ab, score: c.score != null ? String(c.score) : null, winner: !!c.winner, home: c.homeAway === "home", tables };
  });
  if (!teams.length) return null;
  const st = comp && comp.status && comp.status.type;
  return { teams, status: st ? st.shortDetail || st.detail || null : null, date: comp ? comp.date || null : null };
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

export function BoxScoreModal({ sportId, eventId, pid, title, onClose }: { sportId: string; eventId: string; pid: string; title: string; onClose: () => void }) {
  const [box, setBox] = useState<Box | null | undefined>(undefined);
  useEffect(() => { let live = true; setBox(undefined); fetchBox(sportId, eventId).then((b) => { if (live) setBox(b); }); return () => { live = false; }; }, [sportId, eventId]);
  // Escape closes only the box score, not the Trend Lab panel behind it (capture phase, stopped here)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.stopImmediatePropagation(); onClose(); } }; document.addEventListener("keydown", k, true); return () => document.removeEventListener("keydown", k, true); }, [onClose]);
  // his team first
  const teams = box ? [...box.teams].sort((a, b) => Number(b.tables.some((t) => t.rows.concat(t.dnp as any).some((r: any) => r.id === String(pid)))) - Number(a.tables.some((t) => t.rows.concat(t.dnp as any).some((r: any) => r.id === String(pid))))) : [];
  const head = box && box.teams.length === 2 ? (() => { const [a, h] = box.teams[0].home ? [box.teams[1], box.teams[0]] : [box.teams[0], box.teams[1]]; return `${a.ab} ${a.score ?? ""} @ ${h.ab} ${h.score ?? ""}`; })() : title;
  return createPortal(
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog boxdlg" role="dialog" aria-modal="true" aria-label={`Box score: ${head}`}>
        <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
          <div><h2 style={{ margin: 0 }}>{head}</h2><div className="note">{[box && box.status, title].filter(Boolean).join(" · ")}</div></div>
          <button className="btn icon ghost" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {box === undefined ? <div className="note" style={{ padding: "24px 0" }}>Loading the box score…</div>
          : !box ? <div className="note" style={{ padding: "24px 0" }}>ESPN's box score for this game couldn't be loaded. Try again in a moment.</div>
          : teams.map((t) => (
            <section key={t.ab} className="box-team">
              <div className="row" style={{ gap: 8, margin: "14px 0 6px" }}><Team sport={sportId} ab={t.ab} /><b>{t.name}</b>{t.score != null ? <span className={cx("num", t.winner && "pos")}>{t.score}</span> : null}</div>
              {t.tables.map((tb, i) => (
                <div key={i} className="box-scroll">
                  {tb.rows.length ? <table className="tbl box-tbl">
                    <thead><tr><th>{t.tables.length > 1 ? tb.name : "Player"}</th>{tb.labels.map((l, j) => <th key={j} className="r">{l}</th>)}</tr></thead>
                    <tbody>{tb.rows.map((r) => <tr key={r.id} className={cx(r.id === String(pid) && "me")}><td className="nw">{r.name}{r.starter && sportId === "nba" ? <span className="note"> S</span> : null}</td>{r.stats.map((s, j) => <td key={j} className="r num">{s}</td>)}</tr>)}</tbody>
                  </table> : null}
                  {tb.dnp.length ? <div className="note" style={{ margin: "4px 0 8px" }}>Did not play: {tb.dnp.map((x) => `${x.name}${x.reason ? ` (${x.reason.toLowerCase()})` : ""}`).join(", ")}</div> : null}
                </div>
              ))}
            </section>
          ))}
        {box ? <div className="note" style={{ marginTop: 10 }}>Players ruled out before the game don't appear in ESPN's box score{sportId === "nfl" ? "; NFL box scores also leave out anyone without a stat" : ""}.</div> : null}
      </div>
    </div>, document.body);
}

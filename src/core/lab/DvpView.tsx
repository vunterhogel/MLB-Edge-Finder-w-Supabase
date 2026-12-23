/* Trend Lab: defense vs position table (2026-12-03). Every team, what it allows to one position, per stat,
   ranked across the league and colored by tier (green = soft, red = tough). Built from data the projection
   models already load; nothing here spends credits. */
import React, { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Badge, Btn, Seg, Select, Switch, Team, Th, cx } from "../../ui/kit";
import { buildDvp, describeCell, ordinal } from "./dvp";
import { GoalieTag } from "./GoalieTag";
import type { OppGoalie } from "./goalie";

export interface DvpSource {
  sport: string; stats: { key: string; label: string; short?: string; side?: string; minor?: boolean }[]; recentN: number; recentLabel: string; paceAdj: boolean;
  modes: { key: string; label: string; positions: { key: string; label: string }[]; rows: any[]; note: string }[];
  marketStat: (market: string) => string | null; playerPos: (pos: string, mode: string, pid?: string | null) => string | null; statsFor?: (posKey: string) => string[];
  through: string | null; source: string;
}

/** the table the rest of the Lab reads (season window), for a source and mode */
export function seasonTable(src: DvpSource | null, modeKey: string) {
  if (!src) return null;
  const mode = src.modes.find((m) => m.key === modeKey) || src.modes[0];
  return { mode, table: buildDvp(mode.rows, mode.positions, src.stats, { window: "season" }) };
}

// todayGoalies (NHL): the goalie each team playing today puts in net, so shooters facing that team see who's in goal
export function DvpView({ src, loading, modeKey, onMode, todayTeams, todayGoalies = {} }: { src: DvpSource | null; loading: boolean; modeKey: string; onMode: (m: string) => void; todayTeams: Record<string, string>; todayGoalies?: Record<string, OppGoalie | null> }) {
  const mode = src ? src.modes.find((m) => m.key === modeKey) || src.modes[0] : null;
  const [pos, setPos] = useState<string | null>(null);
  const [win, setWin] = useState<"season" | "recent">("season");
  const [pace, setPace] = useState(false);
  const [sort, setSort] = useState<{ k: string; d: number } | null>(null);
  const [todayOnly, setTodayOnly] = useState(false);
  const P = mode ? (mode.positions.find((p) => p.key === pos) || mode.positions[0]) : null;
  const statKeys = src && P ? (src.statsFor ? src.statsFor(P.key) : src.stats.map((s) => s.key)) : [];
  const stats = src ? src.stats.filter((s) => statKeys.includes(s.key)) : [];
  const table = useMemo(() => (src && mode ? buildDvp(mode.rows, mode.positions, src.stats, { window: win, recentN: src.recentN, paceAdj: pace && src.paceAdj }) : null), [src, mode, win, pace]);
  if (!src || !mode || !P || !table) {
    return <div className="scroll"><div className="page"><div className="panel" style={{ padding: 24 }}><div className="note">{loading ? "Loading every team's defensive numbers…" : "Defense vs position isn't available for this sport yet."}</div></div></div></div>;
  }
  const sk = sort && stats.some((s) => s.key === sort.k) ? sort : { k: stats[0] ? stats[0].key : "", d: -1 };
  // back to the default view: the first positions view and position, season, no pace adjustment, every team, first stat
  const changed = mode.key !== src.modes[0].key || pos != null || win !== "season" || pace || todayOnly || sort != null;
  const reset = () => { onMode(src.modes[0].key); setPos(null); setWin("season"); setPace(false); setTodayOnly(false); setSort(null); };
  const n = table.teams.filter((t) => table.cells[t] && table.cells[t][P.key] && table.cells[t][P.key][sk.k] && table.cells[t][P.key][sk.k].perGame != null).length;
  let teams = table.teams.filter((t) => table.cells[t] && table.cells[t][P.key]);
  if (todayOnly) teams = teams.filter((t) => todayTeams[t]);
  teams.sort((a, b) => {
    const va = table.cells[a][P.key][sk.k]?.perGame ?? -Infinity, vb = table.cells[b][P.key][sk.k]?.perGame ?? -Infinity;
    return sk.k === "team" ? a.localeCompare(b) * sk.d : (va - vb) * sk.d;
  });
  const offense = (s) => s.side === "offense";
  return (
    <>
      <div className="bar">
        {src.modes.length > 1 ? <Select label="Positions" value={mode.key} onChange={onMode} options={src.modes.map((m) => [m.key, m.key === "group" ? "Position groups" : "Exact positions"])} /> : null}
        <span className="hide-s"><Seg label="Position" value={P.key} onChange={setPos} options={mode.positions.map((p) => [p.key, p.label])} /></span>
        <span className="show-s"><Select label="Position" value={P.key} onChange={setPos} options={mode.positions.map((p) => [p.key, p.label])} /></span>
        {/* on a phone the table shows one stat at a time */}
        <span className="show-s"><Select label="Stat" value={sk.k} onChange={(k) => setSort({ k, d: -1 })} options={stats.map((x) => [x.key, x.label])} /></span>
        <Seg label="Games" value={win} onChange={setWin} options={[["season", "Season"], ["recent", src.recentLabel]]} />
        {src.paceAdj ? <Switch on={pace} onChange={setPace} title="Per game at league-average pace, so fast teams don't look softer just for playing more possessions">Pace-adjusted</Switch> : null}
        <Switch on={todayOnly} onChange={setTodayOnly}>Today's teams</Switch>
        <span className="grow" />
        <Btn sm kind="ghost" disabled={!changed} onClick={reset} title="Back to the default view"><RotateCcw />Reset</Btn>
      </div>
      <div className="scroll"><div className="page grid" style={{ gap: 12 }}>
      <div className="note">
        What each team allows to {P.label.toLowerCase()} per game{win === "recent" ? ` over its ${src.recentLabel.toLowerCase()} games` : " this season"}{pace && src.paceAdj ? ", at league-average pace" : ""}. The small number is its defense rank: 1st = allows the least (the best defense, red), last = allows the most (the softest, green). Source: {src.source}{src.through ? `, through ${src.through}` : ""}.{mode.note ? ` ${mode.note}` : ""}
      </div>
      <div className="panel" style={{ overflowX: "auto" }}>
        <table className="tbl dense dvp">
          <thead><tr>
            <Th k="team" sort={sk} onSort={setSort}>Team</Th>
            <th className="r hide-s">Games</th>
            {stats.map((s) => <Th key={s.key} k={s.key} sort={sk} onSort={setSort} r className={s.key === sk.k ? "" : cx("hide-s", s.minor && "hide-t")} title={offense(s) ? `${s.label}: what this team's offense produces (rank 1st = most)` : `${s.label} allowed to ${P.label.toLowerCase()}`}>{s.short || s.label}</Th>)}
          </tr></thead>
          <tbody>
            <tr className="dvp-league"><td className="mid">League average</td><td className="hide-s" />{stats.map((s) => <td key={s.key} className={cx("r num mid", s.key === sk.k ? "" : "hide-s", s.key !== sk.k && s.minor && "hide-t")}>{table.league[P.key][s.key] != null ? (table.league[P.key][s.key] as number).toFixed(1) : "–"}</td>)}</tr>
            {teams.map((t) => {
              const row = table.cells[t][P.key], g = row[stats[0] ? stats[0].key : ""];
              return (
                <tr key={t}>
                  <td><span className="row" style={{ gap: 8 }}><Team sport={src.sport} ab={t} />{todayTeams[t] ? <Badge title={`Plays today: ${todayTeams[t]}`}>today</Badge> : null}{todayGoalies[t] ? <span className="note hide-s"><GoalieTag inline g={todayGoalies[t]} /></span> : null}</span></td>
                  <td className="r num mid hide-s">{g ? g.games : "–"}</td>
                  {stats.map((s) => { const c = row[s.key], nn = table.teams.filter((x) => table.cells[x][P.key][s.key]?.perGame != null).length;
                    return <td key={s.key} className={cx("r num dvp-cell", c && c.tier ? `t-${c.tier}` : "", s.key === sk.k ? "" : "hide-s", s.key !== sk.k && s.minor && "hide-t")} title={c ? `${t} ${describeCell(c, nn, s.label, P.label.toLowerCase(), offense(s))}` : ""}>{c && c.perGame != null ? c.perGame.toFixed(1) : "–"}<span className="dvp-rank">{c && c.rank != null ? ordinal(c.rank) : ""}</span></td>; })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {n ? null : <div className="note">No games in this window yet.</div>}
      </div></div>
    </>
  );
}

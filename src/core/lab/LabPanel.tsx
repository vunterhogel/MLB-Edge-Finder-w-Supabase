/* Trend Lab: one player's ladder for one market (2026-12-02). Opens over the Trends list from any row.
   Every line from low to high: how often he cleared it in the games the filters pick, a realistic rate (shrunk
   toward his longer history) with its range, and, when a price is typed in or the Board has one, whether that
   price leaves room. Prices are typed in, come from the Board's pull, or from an on-demand pull of DraftKings'
   alternate lines for this stat in this game (core/lab/prices.ts; about 1 credit, only when you press it). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Download, Plus, RotateCcw, SlidersHorizontal, Sparkles, UserRound, X } from "lucide-react";
import { Badge, Btn, Field, GameTag, Pop, Seg, Select, Switch, Team, TextIn, cx, fOdds, fPct, fSigned, fTime, readLS, tone, writeLS } from "../../ui/kit";
import { OPP_TIERS } from "./dvp";
import { goalieText, goalieTone } from "./goalie";
import { md, stintAverages } from "./context";
import type { Absence, Exit } from "./context";
import { hasPlayerContext, usePlayerContext } from "./playerContext";
import { BoxScoreModal, GameHover, hasBoxScore } from "./gameCard";
import { LS_TARGET, readTarget } from "./target";
import type { PlayerContext } from "./playerContext";
import type { OppGoalie } from "./goalie";
import { DEFAULT_FILTER, clears, describeFilter, fairAmerican, filterGames, labGames, ladder, ladderLines, lineAtTarget, priceCheck } from "./engine";
import type { LabFilter, Side } from "./engine";
import { altLines, getAlt, labEntry, linePrice, prunePrices, setTyped, typedKey, usePrices } from "./prices";
import type { LinePrice } from "./prices";

const LS_FILTER = "ef_lab_filter_v1";
export { readTarget } from "./target";
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const f1 = (x: number | null) => (x == null || isNaN(x) ? "–" : Number(x).toFixed(1));
const lineStr = (l: number) => String(Number(l.toFixed(1)));
const SRC_WORD: Record<string, string> = { typed: "typed in", board: "the Board's line", alt: "DK alt pull" };

export interface LabSubject { name: string; pid: string; pos?: string | null; game: string; gamePk: string; gameTimeIso?: string | null; opp: string | null; isHome: boolean; props: string[]; cur: unknown[]; prior: unknown[]; goalie?: OppGoalie | null; listNote?: string | null }
/** on-demand alt pricing, from the sport page: which markets have an alt ladder, the pull itself, and whether it can run */
export interface LabAlt { has: (market: string) => boolean; pull: (market: string) => void; busy: string | null; reason: string | null }
interface Props {
  sportId: string; date: string;
  lab: { value: (row: any, market: string) => number | null; meta: (row: any) => any; timeLabel: string };
  yesNo: (market: string) => boolean;
  subject: LabSubject; init: { market: string; side: Side; line: number | null; filter?: Partial<LabFilter> | null };
  entries: any[];                     // this player's Board plays in this game
  trackedKeys: Set<string>;
  onTrack: (entry: any, note: string) => void;
  onUntrack: (entry: any) => void;
  onProfile: (() => void) | null;
  onClose: () => void;
  // where tonight's opponent ranks against his position for a market (core/lab/dvp.ts via SportApp), or null
  defense?: (market: string) => { n: number; rank: number | null; cell: any; text: string; posLabel: string; statLabel: string; inTier: (team: string | null, tier: any) => boolean } | null;
  alt?: LabAlt | null;
  onOptimize?: ((entry: any, myP: number | null) => void) | null;
}

export function LabPanel({ sportId, date, lab, yesNo, subject, init, entries, trackedKeys, onTrack, onUntrack, onProfile, onClose, defense, alt = null, onOptimize = null }: Props) {
  const [market, setMarket] = useState(init.market);
  const [side, setSide] = useState<Side>(init.side);
  const [line, setLine] = useState<number | null>(init.line);
  // opened from the screener: the rule's sample; otherwise the filters used last time
  const [f, setF] = useState<LabFilter>(() => ({ ...DEFAULT_FILTER, ...(init.filter || readLS(LS_FILTER, {})), opp: null, team: null }));
  const [vsOpp, setVsOpp] = useState(false);
  const [headOpen, setHeadOpen] = useState(false);   // phone: the folded header details
  const [target, setTargetState] = useState(readTarget);
  const priceVer = usePrices();
  useEffect(() => { prunePrices(date); }, [date]);
  const [custom, setCustom] = useState("");
  const selRef = useRef<HTMLTableRowElement | null>(null);
  // the opponent and team filters belong to this player, so they aren't remembered for the next one
  const setFilter = (patch: Partial<LabFilter>) => setF((p) => { const n = { ...p, ...patch }; const { opp: _o, team: _t, ...keep } = n; writeLS(LS_FILTER, keep); return n; });
  const setTarget = (t: number) => { setTargetState(t); writeLS(LS_TARGET, t); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".pop")) onClose(); }; document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, [onClose]);

  const yn = yesNo(market);
  const def = defense ? defense(market) : null;
  const filter = { ...f, opp: vsOpp ? subject.opp : null, oppTier: def ? f.oppTier : "all" };
  const games = useMemo(() => labGames(subject.cur, subject.prior, lab.value, market, lab.meta), [subject, market, lab]);
  const oppOk = def ? (team: string | null) => def.inTier(team, f.oppTier || "all") : null;
  const sample = useMemo(() => filterGames(games, filter, oppOk), [games, f, vsOpp, def]); // eslint-disable-line react-hooks/exhaustive-deps
  // team changes, games missed and why, games he left early (core/lab/context.ts; display only)
  const pc = usePlayerContext(sportId, subject.pid, games);
  const teams = [...new Set(pc.stints.map((s) => s.team))];
  const curTeam = pc.stints.length ? pc.stints[pc.stints.length - 1].team : null;
  // missed games go on the chart only when the sample is a plain run of games (a venue or opponent filter would make the gaps misleading)
  const plain = f.venue === "all" && !vsOpp && (!def || (f.oppTier || "all") === "all") && f.minMin == null && f.rest === "all" && f.margin === "all";
  const values = sample.map((g) => g.value as number);
  const base = games.filter((g) => g.value != null).map((g) => g.value as number);
  // the Board's lines for this market: line -> { over, under } plays
  const book = useMemo(() => {
    const m = new Map<number, { over?: any; under?: any }>();
    for (const e of entries) if (e.type === market) { const l = Number(e.line); const x = m.get(l) || {}; x[e.side as Side] = e; m.set(l, x); }
    return m;
  }, [entries, market]);
  const customLine = Number(custom);
  const ctx = { sport: sportId, date, pid: subject.pid, name: subject.name, gamePk: subject.gamePk, market };
  const pulled = getAlt(sportId, date, subject.gamePk, market);
  const altL = useMemo(() => (yn ? [] : altLines(ctx, side)), [priceVer, market, side, yn]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (yn ? [0.5] : ladderLines(base.length ? base : values, [...book.keys(), ...altL, ...(line != null ? [line] : []), ...(custom && isFinite(customLine) ? [customLine] : [])])), [base.join(), values.join(), book, altL, line, custom, yn]); // eslint-disable-line react-hooks/exhaustive-deps
  const rungs = useMemo(() => ladder(values, base, side, lines), [values.join(), base.join(), side, lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const atTarget = lineAtTarget(rungs, target, side);
  const bookLine = book.size ? [...book.keys()].sort((a, b) => Math.abs(a - (line ?? a)) - Math.abs(b - (line ?? b)))[0] : null;
  const sel = line != null ? line : bookLine != null ? bookLine : atTarget ? atTarget.line : lines[Math.floor(lines.length / 2)] ?? null;
  // the rungs worth showing: every line where the result varies, one sure line and one never line at the edges,
  // plus the Board's lines, the selected line and the target line
  const shown = useMemo(() => {
    const keep = new Set<number>();
    rungs.forEach((r, i) => {
      const prev = rungs[i - 1], next = rungs[i + 1], mixed = (x: typeof r | undefined) => !!x && x.rate != null && x.rate > 0 && x.rate < 1;
      if (mixed(r) || mixed(prev) || mixed(next)) keep.add(r.line);
    });
    if (!keep.size && rungs.length) { const mid = rungs.findIndex((r) => (r.rate ?? 0) < 1); keep.add(rungs[Math.max(0, mid === -1 ? rungs.length - 1 : mid)].line); }
    for (const l of book.keys()) keep.add(l);
    for (const l of altL) keep.add(l);   // every line DraftKings priced in the alt pull
    if (sel != null) keep.add(sel);
    if (atTarget) keep.add(atTarget.line);
    return rungs.filter((r) => keep.has(r.line));
  }, [rungs, book, altL, sel, atTarget]);
  // keep the selected row in view inside the drawer (scrolling only the drawer, never the page behind it)
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; } // opening shows the top: controls and summary first
    const row = selRef.current, body = row && (row.closest(".drawer-body") as HTMLElement | null);
    if (!row || !body) return;
    const r = row.getBoundingClientRect(), b = body.getBoundingClientRect();
    if (r.bottom > b.bottom) body.scrollTop += r.bottom - b.bottom + 12; else if (r.top < b.top) body.scrollTop -= b.top - r.top + 12;
  }, [sel, market, side]);
  const selRung = rungs.find((r) => r.line === sel) || null;
  const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const sideWord = (s: Side) => (yn ? (s === "over" ? "Yes" : "No") : s === "over" ? "Over" : "Under");
  const desc = describeFilter(filter, lab.timeLabel || "minutes");
  const moreCount = [f.minMin != null, f.rest !== "all", f.margin !== "all", !f.post, f.window === "dates"].filter(Boolean).length;
  const tierOn = !!(f.oppTier && f.oppTier !== "all");
  const priorMissing = !subject.prior || !subject.prior.length;

  const priceFor = (l: number): LinePrice => linePrice(ctx, side, l, (book.get(l) && book.get(l)![side]) || null);
  // the entry to track or send to the optimizer: the Board's own play when the price is the Board's, otherwise a
  // line off the Board at the typed or alt-pulled price. Either way it carries the reason.
  function entryFor(l: number) {
    const r = rungs.find((x) => x.line === l), p = priceFor(l);
    if (!r || p.odds == null) return null;
    const note = `${r.hits}/${r.n} (${desc}), realistic ${fPct(r.real, 0)}`;
    return { e: p.fromBoard ? { ...p.fromBoard, labNote: note, priceSrc: "board" } : labEntry({ ...subject, gameTimeIso: subject.gameTimeIso || null }, market, side, l, p.odds, r.real, avg, p, note), note, real: r.real };
  }
  function track(l: number) { const x = entryFor(l); if (x) onTrack(x.e, x.note); }
  function optimize(l: number) { const x = entryFor(l); if (x && onOptimize) onOptimize(x.e, x.real); }
  const keyFor = (l: number) => { const p = priceFor(l); return p.fromBoard ? p.fromBoard.id : `${subject.gamePk}-${subject.pid}-${market}-${lineStr(l)}-${side}-lab`; };

  const headSummary = [
    def && def.text ? "Matchup" : null,
    hasPlayerContext(sportId) && pc.moves.some((m) => m.season !== "prior") ? "New team" : null,
    hasPlayerContext(sportId) && pc.absences.length ? `Missed ${pc.absences.length}` : null,
    hasPlayerContext(sportId) && pc.exits.length ? "Left early" : null,
    subject.goalie ? "Goalie" : null,
    subject.listNote ? "Note" : null,
  ].filter(Boolean) as string[];
  return (
    <>
      <div className="drawer-scrim" onPointerDown={onClose} />
      <aside className="drawer" role="dialog" aria-label={`Trend Lab: ${subject.name}`}>
        <header className="drawer-head">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 8 }}><span className="h2 trunc">{subject.name}</span><GameTag sport={sportId} game={subject.game} /></div>
            <div className="note">{subject.isHome ? "Home" : "Away"}{subject.opp ? ` vs ${subject.opp}` : ""}. {games.length} games loaded{priorMissing ? " (this season)" : " (this season and last)"}.</div>
            {/* on a phone the matchup, team moves and missed games fold behind one line so the chart is in view (2026-12-26) */}
            {headSummary.length ? <button type="button" className="linkbtn lab-head-toggle" aria-expanded={headOpen} onClick={() => setHeadOpen((o) => !o)}>{headOpen ? "Hide details" : headSummary.join(" · ")} <ChevronDown size={13} style={{ transform: headOpen ? "rotate(180deg)" : undefined, verticalAlign: -2 }} /></button> : null}
            <div className={cx("lab-head-more", !headOpen && "closed")}>
              {def && def.text ? <div className={cx("lab-matchup", def.cell && def.cell.tier ? `opp-${def.cell.tier}` : "")}>Matchup: {def.text}.</div> : null}
              {subject.listNote ? <div className="lab-matchup mid">{subject.listNote}</div> : null}
              {hasPlayerContext(sportId) ? <LabContext pc={pc} games={games} market={market} sportId={sportId} yn={yn} /> : null}
              {subject.goalie ? <div className={cx("lab-matchup", goalieTone(subject.goalie))} title="The model already prices tonight's listed starter; this line just shows who it is. Defense ranks and past-game filters use the whole team, every goalie.">Goalie: {goalieText(subject.goalie)}.</div> : null}
            </div>
          </div>
          {onProfile ? <Btn sm kind="ghost" onClick={onProfile} title="Open his player page"><UserRound /><span className="hide-s">Player page</span></Btn> : null}
          <Btn sm icon kind="ghost" aria-label="Close" onClick={onClose}><X /></Btn>
        </header>
        <div className="drawer-body">
          <div className="row wrap" style={{ gap: 8 }}>
            <Select label="Market" value={market} onChange={(v) => { setMarket(v); setLine(null); setCustom(""); }} options={subject.props.map((t) => [t, t])} />
            <Seg label="Side" value={side} onChange={(v) => setSide(v)} options={[["over", sideWord("over")], ["under", sideWord("under")]]} />
            <Select label="Target hit rate" value={String(target)} onChange={(v) => setTarget(Number(v))} options={[0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map((t) => [String(t), `Target ${Math.round(t * 100)}%`])} />
            {!yn ? <label className="field" style={{ width: 132 }} title="Check any line"><span className="mid" style={{ fontSize: 12.5 }}>Line</span><input inputMode="decimal" value={custom} placeholder={sel != null ? lineStr(sel) : "e.g. 24.5"} onChange={(e) => { setCustom(e.target.value); const x = Number(e.target.value); if (e.target.value && isFinite(x)) setLine(x); }} /></label> : null}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Seg label="Games" value={f.window === "dates" ? "dates" : f.window} onChange={(v) => setFilter({ window: v })} options={[["l5", "L5"], ["l10", "L10"], ["l20", "L20"], ["cur", "Season"], ["prior", "Last season"], ["all", "Both"], ...(f.window === "dates" ? [["dates", "Dates"]] : [])]} />
            <Seg label="Venue" value={f.venue} onChange={(v) => setFilter({ venue: v })} options={[["all", "All"], ["home", "Home"], ["away", "Away"]]} />
            {subject.opp ? <Switch on={vsOpp} onChange={setVsOpp} title={`Only games against ${subject.opp}`}>vs {subject.opp}</Switch> : null}
            {teams.length > 1 && curTeam ? <Switch on={f.team === curTeam} onChange={(v) => setFilter({ team: v ? curTeam : null })} title={`Only games he played for ${curTeam}`}>With {curTeam} only</Switch> : null}
            {def ? <Select label="Opponent defense" value={f.oppTier || "all"} onChange={(v) => setFilter({ oppTier: v })} options={OPP_TIERS.map(([k, l]) => [k, k === "all" ? "Any defense" : `vs ${l.toLowerCase()} D`])} /> : null}
            <Pop width={320} button={(o, t) => <Btn sm on={o || moreCount > 0} onClick={t}><SlidersHorizontal />More{moreCount ? ` (${moreCount})` : ""}</Btn>}>
              {lab.timeLabel ? <Field label={`At least (${lab.timeLabel})`}><TextIn value={f.minMin == null ? "" : String(f.minMin)} placeholder="any" onChange={(v) => setFilter({ minMin: v === "" || isNaN(Number(v)) ? null : Number(v) })} /></Field> : null}
              <label className="frow" style={{ gridTemplateColumns: "1fr 150px" }}><span>Rest before the game</span><Select sm label="Rest" value={f.rest} onChange={(v) => setFilter({ rest: v })} options={[["all", "Any"], ["b2b", "Back-to-back"], ["1", "1 day off"], ["2+", "2+ days off"]]} /></label>
              <label className="frow" style={{ gridTemplateColumns: "1fr 150px" }}><span>Final margin</span><Select sm label="Margin" value={f.margin} onChange={(v) => setFilter({ margin: v })} options={[["all", "Any"], ["close", "Close games"], ["blowout", "Blowouts"]]} /></label>
              {f.margin !== "all" ? <Field label="Close means within (points)"><TextIn value={String(f.marginPts)} onChange={(v) => setFilter({ marginPts: Number(v) || 10 })} /></Field> : null}
              <div className="frow" style={{ gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label className="grid" style={{ gap: 4 }}><span className="note">From</span><input className="field" type="date" value={f.from || ""} onChange={(e) => setFilter({ from: e.target.value || null, window: "dates" })} /></label>
                <label className="grid" style={{ gap: 4 }}><span className="note">To</span><input className="field" type="date" value={f.to || ""} onChange={(e) => setFilter({ to: e.target.value || null, window: "dates" })} /></label>
              </div>
              <Switch on={f.post} onChange={(v) => setFilter({ post: v })}>Include playoff games</Switch>
              <Btn sm kind="ghost" onClick={() => { setFilter({ ...DEFAULT_FILTER, team: null }); setVsOpp(false); }}><RotateCcw />Reset filters</Btn>
            </Pop>
          </div>
          <div className="note">{values.length ? `${values.length} game${values.length === 1 ? "" : "s"}: ${desc}.` : `No games match: ${desc}.`}{(f.window === "prior" || f.window === "all") && priorMissing ? " Last season isn't loaded for this player (it's only fetched when this season's sample is short)." : ""}{tierOn && def ? ` Defense tiers use each team's ${def.statLabel.toLowerCase()} allowed to ${def.posLabel} this season.` : ""}{tierOn && !def ? " No defense numbers for this market, so the defense filter is off." : ""}</div>

          <div className="stats lab-stats">
            <div className="stat"><div className="k">Average</div><div className="v num">{f1(avg)}</div><div className="s num">median {f1(median(values))}</div></div>
            <div className="stat"><div className="k">{sideWord(side)} {sel != null && !yn ? lineStr(sel) : ""}</div><div className="v num">{selRung && selRung.rate != null ? fPct(selRung.rate, 0) : "–"}</div><div className="s num">{selRung ? `${selRung.hits} of ${selRung.n}` : ""}</div></div>
            <div className="stat" title="The sample's hit rate, shrunk toward the same line over every game loaded, so a short hot streak isn't taken at face value. The range is how far the true rate could plausibly sit from this sample (80%)."><div className="k">Realistic</div><div className="v num">{selRung && selRung.real != null ? fPct(selRung.real, 0) : "–"}</div><div className="s num">{selRung && selRung.range ? `range ${fPct(selRung.range[0], 0)} to ${fPct(selRung.range[1], 0)}` : ""}</div></div>
            <div className="stat"><div className="k">Clears {Math.round(target * 100)}%+</div><div className="v num">{atTarget ? (yn ? sideWord(side) : `${side === "over" ? "o" : "u"}${lineStr(atTarget.line)}`) : "–"}</div><div className="s num">{atTarget ? `${atTarget.hits} of ${atTarget.n}` : values.length ? "no line" : ""}</div></div>
          </div>

          {values.length ? <LabChart games={sample} line={sel} side={side} lines={lines} onLine={(l) => { setLine(l); setCustom(""); }}
            sportId={sportId} name={subject.name} pid={subject.pid} market={market} yn={yn}
            absences={plain ? pc.absences.filter((a) => !f.team || a.team === f.team) : []} exits={pc.exits} gapsOff={!plain && pc.absences.length > 0} /> : null}

          {selRung ? (() => {
            const p = priceFor(selRung.line), chk = priceCheck(selRung.real, p.odds), tracked = trackedKeys.has(keyFor(selRung.line));
            return (
              <div className="lab-sel">
                <span className="grow" style={{ minWidth: 0 }}><b className="num">{yn ? sideWord(side) : `${sideWord(side)} ${lineStr(selRung.line)}`}</b>{" "}
                  {p.odds != null ? <><span className="num">at <b>{fOdds(p.odds)}</b></span> <span className="note">({SRC_WORD[p.src || ""] || ""}{p.src === "alt" && p.at ? ` ${fTime(p.at)}` : ""})</span>{chk && chk.edge != null ? <>, edge <b className={cx("num", tone(chk.edge))}>{fSigned(chk.edge)}</b></> : null}</>
                    : <span className="note">no price yet. Type DraftKings' price in the ladder{alt && alt.has(market) && !alt.reason ? ", or price the ladder" : ""}.</span>}</span>
                {p.odds != null ? <span className="row" style={{ gap: 6 }}>
                  <Btn sm on={tracked} onClick={() => (tracked ? onUntrack({ id: keyFor(selRung.line) }) : track(selRung.line))} title={tracked ? "Tracked in My bets (click to remove)" : "Track this line in My bets"}>{tracked ? <Check /> : <Plus />}{tracked ? "Tracked" : "Track"}</Btn>
                  {onOptimize ? <Btn sm onClick={() => optimize(selRung.line)} title={`Add to the Picks optimizer's card with the realistic rate (${fPct(selRung.real, 0)}) as your %`}><Sparkles /><span className="hide-s">Add to optimizer</span><span className="show-s">Optimizer</span></Btn> : null}
                </span> : null}
              </div>
            );
          })() : null}

          {!yn && alt ? (
            <div className="lab-altbar">
              <span className="note grow">{alt.has(market)
                ? pulled ? (altL.length ? `DraftKings alt lines for him from ${fTime(pulled.at)}: ${altL.length} ${side === "under" ? "under" : "over"} line${altL.length === 1 ? "" : "s"}, marked ALT.` : `DraftKings' alt lines from ${fTime(pulled.at)} have no ${side === "under" ? "unders" : "overs"} for him in this stat.`)
                  : alt.reason || "Prices come from the Board's line, or type DraftKings' price. Or pull DK's whole alt ladder for this stat in this game (every player, about 1 credit)."
                : "DraftKings has no alt ladder for this market in the odds feed. Type the price you see."}</span>
              {alt.has(market) && !alt.reason ? <Btn sm disabled={!!alt.busy} onClick={() => alt.pull(market)} title="Pulls DraftKings' alternate lines for this stat in this game, for every player. About 1 odds credit."><Download />{alt.busy === market ? "Pulling…" : pulled ? "Re-pull" : "Price this ladder"}</Btn> : null}
            </div>
          ) : null}

          <div className="lab-ladder">
            <table className="tbl dense">
              <thead><tr>
                <th>Line</th><th className="r hide-s">Hit</th><th className="r">Rate</th>
                <th className="r" title="Shrunk toward his longer history">Realistic</th><th className="r hide-s" title="80% range for the true rate">Range</th>
                <th className="r hide-s" title="The price at which the realistic rate breaks even">Fair</th>
                <th className="r" title="DraftKings' price: typed in, the Board's line, or the alt pull">DK price</th>
                <th className="r" title="Realistic rate minus the price's break-even %">Edge</th><th style={{ width: 44 }} />
              </tr></thead>
              <tbody>{[...shown].reverse().map((r) => {
                const p = priceFor(r.line), chk = priceCheck(r.real, p.odds), k = typedKey(sportId, subject.pid, market, side, r.line, date);
                const isBook = book.has(r.line), isTarget = atTarget && atTarget.line === r.line, isSel = sel === r.line;
                const tracked = trackedKeys.has(keyFor(r.line));
                return (
                  <tr key={r.line} ref={isSel ? selRef : null} className={cx(isSel && "open", "clickrow")} onClick={(e) => { if ((e.target as HTMLElement).closest("input,button")) return; setLine(r.line); setCustom(""); }}>
                    <td className="num" style={{ fontWeight: 640 }}>{yn ? sideWord(side) : `${side === "over" ? "o" : "u"}${lineStr(r.line)}`}{isBook ? <> <Badge title="The line on the Board (DraftKings)">DK</Badge></> : altL.includes(r.line) ? <> <Badge kind="line" title="DraftKings prices this alt line (from the alt pull)">ALT</Badge></> : null}{isTarget ? <> <Badge kind="accent" title={`The toughest line he clears at least ${Math.round(target * 100)}% of the time in this sample`}>{Math.round(target * 100)}%+</Badge></> : null}</td>
                    <td className="r num mid hide-s">{r.hits}/{r.n}</td>
                    <td className="r num"><span className="lab-rate"><span style={{ width: `${Math.round((r.rate ?? 0) * 100)}%` }} /></span>{fPct(r.rate, 0)}<div className="show-s note">{r.hits}/{r.n}</div></td>
                    <td className="r num" style={{ fontWeight: 620 }}>{fPct(r.real, 0)}</td>
                    <td className="r num mid hide-s">{r.range ? `${Math.round(r.range[0] * 100)}–${Math.round(r.range[1] * 100)}` : "–"}</td>
                    <td className="r num mid hide-s">{r.real != null && r.real > 0.02 && r.real < 0.98 ? fOdds(fairAmerican(r.real)) : "–"}</td>
                    <td className="r"><input className={cx("field lab-price num", p.src === "alt" && "alt")} inputMode="text" aria-label={`DraftKings price for ${sideWord(side)} ${lineStr(r.line)}`} title={p.src ? `From ${SRC_WORD[p.src]}${p.src === "alt" && p.at ? ` at ${fTime(p.at)}` : ""}. Type to change it.` : "Type DraftKings' price"} placeholder={isBook ? "" : "odds"} value={p.text} onChange={(e) => setTyped(k, e.target.value)} /></td>
                    <td className={cx("r num", chk && chk.edge != null ? tone(chk.edge) : "dim")} style={{ fontWeight: 620 }} title={chk && chk.ev != null ? `Break-even ${fPct(chk.breakEven)}. EV at the realistic rate ${fSigned(chk.ev)}.` : "Type a price to compare"}>{chk && chk.edge != null ? fSigned(chk.edge) : "–"}</td>
                    <td className="r">{p.odds != null ? <Btn sm icon kind={tracked ? "" : "ghost"} on={tracked} aria-label={tracked ? "Tracked" : "Track this line"} title={tracked ? "Tracked in My bets (click to remove)" : `Track ${sideWord(side)} ${lineStr(r.line)} at ${fOdds(p.odds)}`} onClick={() => (tracked ? onUntrack({ id: keyFor(r.line) }) : track(r.line))}>{tracked ? <Check /> : <Plus />}</Btn> : null}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <p className="note">Hit rates are history, not a prediction. A line he clears 90% of the time is usually priced near 90% too, so the edge column is what matters. Realistic rates mix in {`his longer history`} so a short streak counts for less.</p>
        </div>
      </aside>
    </>
  );
}

/* game-by-game bars, oldest on the left, with the line drawn across; drag (or click) to move the line */
function LabChart({ games, line, side, lines, onLine, absences = [], exits = [], gapsOff = false, sportId = "", name = "", pid = "", market = "", yn = false }: { games: any[]; line: number | null; side: Side; lines: number[]; onLine: (l: number) => void; absences?: Absence[]; exits?: Exit[]; gapsOff?: boolean; sportId?: string; name?: string; pid?: string; market?: string; yn?: boolean }) {
  const ref = useRef<SVGSVGElement | null>(null), drag = useRef(false);
  // 12/26: hover a bar for the game (photo, result, stat line); click a bar for the box score; drag (or click off
  // the bars) to move the line
  const [hover, setHover] = useState<number | null>(null), [box, setBox] = useState<any>(null);
  // a phone has no hover: a tap pins that game's card (with a Box score button) instead of opening the box score
  const [pinned, setPinned] = useState<number | null>(null);
  const touchUi = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(hover: none)").matches;
  useEffect(() => { setPinned(null); }, [games, market]);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  // "Show minutes" (12/26): a thin line of each game's minutes (NHL: ice time) on its own scale at the right, off by default
  const [showMin, setShowMin] = useState<boolean>(() => !!readLS("ef_lab_showmin_v1", false));
  const played = [...games].reverse(), vals = played.map((g) => g.value as number);
  // slots, oldest first: the games in the sample plus the games he missed between its first and last game
  // (12/24). A missed game is a slot with no bar; the hit / miss colors stay green and red.
  const t0 = played.length ? Date.parse(String(played[0].date)) : NaN, t1 = played.length ? Date.parse(String(played[played.length - 1].date)) : NaN;
  const gaps = absences.filter((a) => { const t = Date.parse(a.date); return !isNaN(t) && !isNaN(t0) && t > t0 && t < t1; }).map((a) => ({ out: a, date: a.date }));
  const gs: any[] = [...played, ...gaps].sort((a, b) => Date.parse(String(a.date)) - Date.parse(String(b.date)));
  const exitOf = new Map(exits.filter((e) => e.eventId).map((e) => [e.eventId, e]));
  const minsRaw = played.map((g) => (g.min != null && isFinite(Number(g.min)) && Number(g.min) > 0 ? Number(g.min) : null));
  const minsOk = minsRaw.some((m) => m != null) && (sportId === "nba" || sportId === "nhl");
  const secs = minsRaw.some((m) => m != null && m > 100);   // ice time sent in seconds
  const minOf = (g: any) => { if (g.out || g.min == null) return null; const m = Number(g.min); return isFinite(m) && m > 0 ? (secs ? m / 60 : m) : null; };
  const drawMin = showMin && minsOk;
  const W = 640, H = 206, padL = 30, padB = 22, padT = 26, n = gs.length, padR = drawMin ? 30 : 6;
  const top = Math.max(1, ...vals, line ?? 0, lines.length ? lines[lines.length - 1] * 0.6 : 0) * 1.08;
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / top);
  const bw = (W - padL - padR) / Math.max(n, 1);
  const mTop = Math.max(1, ...gs.map(minOf).filter((m): m is number => m != null)) * 1.1;
  const ym = (m: number) => padT + (H - padT - padB) * (1 - m / mTop);
  const minSegs: string[] = []; { let cur: string[] = []; gs.forEach((g, i) => { const m = minOf(g); if (m == null) { if (cur.length) minSegs.push(cur.join(" ")); cur = []; return; } cur.push(`${padL + (i + 0.5) * bw},${ym(m)}`); }); if (cur.length) minSegs.push(cur.join(" ")); }
  const ticks = [0, top / 2, top].map((t) => Math.round(t));
  const canBox = hasBoxScore(sportId);
  const pos = (ev: React.PointerEvent) => { const svg = ref.current; if (!svg) return null; const r = svg.getBoundingClientRect(); return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H }; };
  const slotAt = (x: number) => { const i = Math.floor((x - padL) / bw); return i >= 0 && i < n ? i : null; };
  const barH = (v: number) => Math.max(3, y(0) - y(v));   // a zero still shows as a small bar, so misses at 0 are visible
  const onBar = (p: { x: number; y: number }) => { const i = slotAt(p.x); if (i == null) return null; const g = gs[i]; if (!g || g.out || !g.eventId) return null; const v = g.value as number; return p.y >= y(0) - barH(v) - 6 && p.y <= y(0) + 4 ? i : null; };
  function pick(ev: React.PointerEvent) {
    const svg = ref.current; if (!svg) return;
    const r = svg.getBoundingClientRect(), py = ((ev.clientY - r.top) / r.height) * H;
    const v = ((H - padB - py) / (H - padT - padB)) * top;
    let best = lines[0]; for (const l of lines) if (Math.abs(l - v) < Math.abs(best - v)) best = l;
    if (best != null) onLine(best);
  }
  return (
    <div className="lab-chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Game by game results against the line"
        onPointerDown={(e) => { drag.current = true; press.current = { x: e.clientX, y: e.clientY, moved: false }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          const p = pos(e); setHover(p ? slotAt(p.x) : null);
          if (drag.current && press.current) { if (Math.abs(e.clientY - press.current.y) + Math.abs(e.clientX - press.current.x) > 4) press.current.moved = true; if (press.current.moved) pick(e); }
        }}
        onPointerUp={(e) => {
          const pr = press.current; drag.current = false; press.current = null;
          if (!pr || pr.moved) return;
          const p = pos(e);
          if (e.pointerType === "touch") {
            // a bar, or a missed game's slot near the bottom of the chart
            const slot = p ? slotAt(p.x) : null, i = p ? (onBar(p) ?? (slot != null && gs[slot] && gs[slot].out && p.y > y(0) - 40 ? slot : null)) : null;
            if (i != null) { if (pinned === i && canBox && !gs[i].out && gs[i].eventId) setBox(gs[i]); else setPinned(i); return; }
            setPinned(null); pick(e); return;
          }
          const i = p ? onBar(p) : null; if (i != null && canBox) { setBox(gs[i]); return; } pick(e);
        }}
        onPointerLeave={() => { if (!drag.current) setHover(null); }} style={{ cursor: hover != null && gs[hover] && !gs[hover].out && canBox ? "pointer" : undefined }}>
        {ticks.map((t) => <g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--grid)" /><text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{t}</text></g>)}
        {/* team changes: a dashed divider and the new team's name; the first team is named at the left */}
        {gs.map((g, i) => {
          if (g.out || !g.team) return null;
          const prev = gs.slice(0, i).reverse().find((p) => !p.out && p.team);
          if (prev && prev.team === g.team) return null;
          const x = padL + i * bw;
          return <g key={`t${i}`}>{prev ? <line x1={x} x2={x} y1={padT - 16} y2={y(0)} stroke="var(--ink-2)" strokeWidth={1.2} strokeDasharray="3 3" /> : null}
            <text x={x + (prev ? 4 : 2)} y={padT - 6} fontSize="10.5" fontWeight="650" fill="var(--ink-2)">{prev ? `→ ${g.team}` : g.team}</text></g>;
        })}
        {gs.map((g, i) => {
          const x = padL + i * bw + bw * 0.15, w = Math.max(2, bw * 0.7);
          if (g.out) {
            const a = g.out as Absence;
            return <g key={i}><rect x={x} y={y(0) - 14} width={w} height={14} rx={2} fill="none" stroke={hover === i ? "var(--ink)" : "var(--ink-3)"} strokeDasharray="2 2" />
              {w >= 16 ? <text x={x + w / 2} y={y(0) - 4} textAnchor="middle" fontSize="8.5" fontWeight="700" fill="var(--ink-3)">OUT</text> : null}
              {n <= 20 ? <text x={x + w / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--ink-3)" opacity={0.6}>{a.opp || ""}</text> : null}</g>;
          }
          const v = g.value as number, hit = line != null && clears(v, line, side), ex = g.eventId ? exitOf.get(g.eventId) : null;
          return <g key={i}><rect x={x} y={y(0) - barH(v)} width={w} height={barH(v)} rx={2} fill={line == null ? "var(--ink-3)" : hit ? "var(--pos)" : "var(--neg)"} opacity={hover === i ? 1 : hit ? 0.9 : 0.6} stroke={hover === i ? "var(--ink)" : "none"} strokeWidth={hover === i ? 1 : 0} />
            {ex ? <circle cx={x + w / 2} cy={y(0) - barH(v) - 6} r={3.2} fill="var(--warn)" /> : null}
            {n <= 20 ? <text x={x + w / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--ink-3)">{g.opp || ""}</text> : null}</g>;
        })}
        {drawMin ? <g pointerEvents="none">
          {[0, Math.round(mTop / 2), Math.round(mTop / 1.1)].map((t) => <text key={t} x={W - 2} y={ym(t) + 4} textAnchor="end" fontSize="10" fill="var(--ink-3)">{t}</text>)}
          <text x={W - 2} y={padT - 6} textAnchor="end" fontSize="10" fill="var(--ink-3)">{sportId === "nhl" ? "TOI" : "MIN"}</text>
          {minSegs.map((pts, k) => <polyline key={k} points={pts} fill="none" stroke="var(--ink-2)" strokeWidth={1.5} strokeLinejoin="round" opacity={0.85} />)}
          {gs.map((g, i) => { const m = minOf(g); return m == null ? null : <circle key={i} cx={padL + (i + 0.5) * bw} cy={ym(m)} r={2.3} fill="var(--panel)" stroke="var(--ink-2)" strokeWidth={1.3} />; })}
        </g> : null}
        {line != null ? <g><line x1={padL} x2={W} y1={y(line)} y2={y(line)} stroke="var(--accent)" strokeWidth={2} strokeDasharray="6 4" /><rect x={W - 58} y={y(line) - 18} width={56} height={16} rx={3} fill="var(--accent)" /><text x={W - 30} y={y(line) - 6} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent-ink)">{lineStr(line)}</text></g> : null}
      </svg>
      {(pinned ?? hover) != null && gs[(pinned ?? hover)!] ? (() => {
        const at = (pinned ?? hover)!, g = gs[at], cx0 = ((padL + (at + 0.5) * bw) / W) * 100, right = cx0 > 58;
        const v = g.value as number, hit = g.out || line == null ? null : clears(v, line, side);
        return <GameHover sportId={sportId} g={g} name={name} pid={pid} market={market} yn={yn} valueText={yn ? (v > 0 ? "Yes" : "No") : String(v)} hit={hit}
          exit={!g.out && g.eventId ? exitOf.get(g.eventId) || null : null} clickable={canBox && !g.out && !!g.eventId}
          style={right ? { right: `${100 - cx0 + 2}%` } : { left: `${cx0 + 2}%` }}
          onBox={pinned != null && canBox && !g.out && g.eventId ? () => setBox(g) : undefined} onClose={pinned != null ? () => setPinned(null) : undefined} />;
      })() : null}
      {box ? <BoxScoreModal sportId={sportId} market={market} eventId={String(box.eventId)} pid={pid} title={`${md(box.date)} ${box.home === false ? "@" : "vs"} ${box.opp || ""}`} onClose={() => setBox(null)} /> : null}
      {minsOk ? <div className="row" style={{ justifyContent: "flex-end", marginTop: 4 }}><Switch on={showMin} onChange={(v) => { setShowMin(v); writeLS("ef_lab_showmin_v1", v); }} title={sportId === "nhl" ? "A line of his ice time each game, on the scale at the right" : "A line of his minutes each game, on the scale at the right"}>{sportId === "nhl" ? "Show ice time" : "Show minutes"}</Switch></div> : null}
      <div className="note">Oldest on the left. Green cleared the {side === "under" ? "under" : "line"}, red didn't.{gaps.length ? " OUT marks a game he missed." : ""}{gs.some((g) => !g.out && g.eventId && exitOf.has(g.eventId)) ? " An amber dot means he left that game early." : ""}{gs.some((g) => !g.out && g.team) && new Set(gs.filter((g) => !g.out && g.team).map((g) => g.team)).size > 1 ? " The dashed line is a change of team." : ""}{gapsOff ? " Missed games show only without venue, opponent or other filters." : ""} {touchUi ? `Tap a bar for that game${canBox ? " (tap again for the box score)" : ""}. Drag on the chart or tap a row to move the line.` : `Hover a bar for that game${canBox ? ", click it for the box score" : ""}. Drag on the chart or click a row to move the line.`}</div>
    </div>
  );
}

/* team history, games missed and why, games he left early (12/24). One line each; details on hover. */
function LabContext({ pc, games, market, sportId, yn }: { pc: PlayerContext; games: any[]; market: string; sportId: string; yn: boolean }) {
  const moves = pc.moves.filter((m) => m.season !== "prior").slice(-2);
  const cur = pc.stints.filter((s) => s.season === "cur");
  const avgs = moves.length ? stintAverages(games, pc.stints).filter((s) => s.games > 0).slice(-3).reverse() : [];
  const abs = pc.absences, shown = abs.slice(0, 5), exits = pc.exits.slice(0, 3);
  const absText = (a: Absence) => `${md(a.date)} ${a.home === false ? "@" : "vs"} ${a.opp || "?"} (${a.reason || "reason not reported"})`;
  const verb = (m: any) => (m.season === "offseason" ? "New team" : /traded|dealt|acquired|trade/i.test(m.note || "") ? "Traded" : /claimed/i.test(m.note || "") ? "Claimed off waivers" : /signed/i.test(m.note || "") ? "Signed" : "Moved");
  const fmtAvg = (v: number | null) => (v == null ? "–" : yn ? `${Math.round(v * 100)}%` : v.toFixed(1));
  return (
    <div className="lab-context">
      {moves.map((m, i) => (
        <div key={i} className="lab-ctx-line" title={m.note || undefined}>
          <b>{verb(m)}:</b> <Team sport={sportId} ab={m.from} /> → <Team sport={sportId} ab={m.to} />
          {m.season === "offseason" ? " (offseason)" : m.at ? `, ${md(m.at)}` : `, between ${md(m.lastOld)} and ${md(m.firstNew)}`}
          {m.season !== "offseason" ? `. ${cur.length ? cur[cur.length - 1].n : 0} game${cur.length && cur[cur.length - 1].n === 1 ? "" : "s"} with ${m.to}` : ""}.
        </div>
      ))}
      {avgs.length > 1 ? <div className="lab-ctx-line num">{market}: {avgs.map((s, i) => <span key={i}>{i ? ", " : ""}<b>{fmtAvg(s.avg)}</b> with {s.team}{s.season === "prior" ? " last season" : ""} ({s.games} g)</span>)}{avgs.some((s) => s.games < 5) ? <span className="note"> (small sample)</span> : null}</div> : null}
      {pc.loading && !abs.length ? <div className="lab-ctx-line note">Checking games missed this season…</div>
        : abs.length ? (
          <div className="lab-ctx-line">
            <b>Missed {abs.length} game{abs.length === 1 ? "" : "s"}</b> this season: {shown.map((a, i) => <span key={a.eventId} title={a.note || "No note found in his news feed or the box score"}>{i ? ", " : ""}{absText(a)}</span>)}
            {abs.length > shown.length ? <Pop width={340} button={(o, t) => <button className="linkbtn" onClick={t}>{` +${abs.length - shown.length} more`}</button>}>
              <div className="grid" style={{ gap: 6 }}>{abs.map((a) => <div key={a.eventId} className="note" title={a.note || undefined}><b>{absText(a)}</b>{a.note ? `: ${a.note}` : ": reason not reported"}</div>)}</div>
            </Pop> : null}.
          </div>
        ) : pc.scheduled && cur.length ? <div className="lab-ctx-line note">Hasn't missed a game this season.</div> : null}
      {exits.length ? <div className="lab-ctx-line">Left early: {exits.map((e, i) => <span key={i} title={e.note}>{i ? ", " : ""}{md(e.date)}{e.reason ? ` (${e.reason}${e.returned ? ", returned" : ""})` : e.returned ? " (returned)" : ""}</span>)}.</div> : null}
    </div>
  );
}

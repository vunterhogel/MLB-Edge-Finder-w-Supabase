/* Picks optimizer (hub). You choose the picks; it works out how to bet them.

   1. Add picks from today's pulled boards (right). One pick per game, up to 12.
   2. Each pick starts at the app's probability (the shared engine's source policy: NBA market consensus,
      otherwise DraftKings no-vig). Type your own % on any pick you see differently.
   3. Set the budget, bankroll and style. The optimizer searches every mix of straights, round robins and the
      full parlay and recommends the split that grows the bankroll fastest at that style (fractional Kelly).
      "Bet nothing" is a real answer.
   4. Compare it with the usual structures, see what happens if k of n hit, customize it, and track it.
   Every number in the recommendation and the comparison comes from the shared probability engine
   (src/vendor/probability) evaluating the actual tickets. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, RefreshCw, SlidersHorizontal, Trash2, X } from "lucide-react";
import { requestPull, useLive } from "../core/live";
import { HubTop } from "../hub/common";
import { HUB_SPORT, HUB_SPORTS } from "../hub/sports";
import { Badge, Banner, Btn, Empty, Panel, SearchField, Seg, Select, SportIcon, Stat, Switch, confirmDialog, cx, fNum, fOdds, fPct, fSigned, fTime, pickLabel, toast, todayYmd, tone } from "../ui/kit";
import { bookName, freshness, ticketsFor, type Headline, type PickInput } from "./engine";
import { optimize, evaluate } from "./client";
import { cardLegs, optLegs, type Engine, type EvaluateResponse, type OptimizeResponse } from "./run";
import { familyReturn, makeFamilies, MAX_PICKS, type BestParlay, type Family, type FamilyStake, type PickFate, type Structure, type StructureMetrics } from "./structure";
import { MAX_CARD, STYLES, addPick, boardPool, clearPicks, removePick, resolveCard, setAllMyP, setMyP, setSettings, startedPick, useCard, type PoolPick, type ResolvedPick } from "./picks";
import { trackTickets } from "./track";

const SPORT_LABELS = Object.fromEntries(HUB_SPORTS.map((s) => [s.id, s.label]));
const u = (x: number | null | undefined, d = 2) => (x == null || Number.isNaN(x) ? "–" : `${fNum(x, d)}u`);
const su = (x: number | null | undefined, d = 2) => (x == null || Number.isNaN(x) ? "–" : `${x > 0.004 ? "+" : x < -0.004 ? "−" : ""}${fNum(Math.abs(x), d)}u`);
const dec = (o: number) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);
const breakEven = (o: number) => 1 / dec(o);
const who = (p: PoolPick) => (p.isLine || !p.name ? String(p.game).replace("@", " at ") : p.name);
const pickText = (p: PoolPick) => (HUB_SPORT[p.sportId] ? pickLabel({ type: p.market, side: p.side, line: p.line, name: p.name }, HUB_SPORT[p.sportId].rowCfg) : `${p.side} ${p.line ?? ""}`);
const age = (ms: number | null) => (ms == null ? "" : ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))}m` : `${fNum(ms / 3600e3, 1)}h`);
const toInput = (p: PoolPick): PickInput => ({
  id: p.id, sport: p.sport, gamePk: p.gamePk, game: p.game, subject: p.subject, market: p.market, side: p.side, line: p.line, odds: p.odds,
  book: p.book, quoteAt: p.quoteAt, pricedAt: p.pricedAt, novig: p.novig, novigMethod: p.novigMethod, consensusP: p.consensusP,
  consensusBooks: p.consensusBooks, boardP: p.boardP, boardLabel: p.boardLabel, live: p.live,
});
function familyName(f: Family, byId: Map<string, PoolPick>) {
  if (f.kind === "straight") { const p = byId.get(f.legIds[0]!); return p ? `${who(p)} ${pickText(p)}` : "Straight"; }
  if (f.kind === "parlay") return `${f.size}-leg parlay`;
  return `Round robin by ${f.size}s`;
}
const toAmerican = (d: number) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
const FATE: Record<PickFate["status"], string> = { bet: "straight", combo: "in combos", thin: "too thin", none: "no edge" };
function fateText(f: PickFate, p: PoolPick, minTicket: number) {
  if (f.status === "none") return `${who(p)}: no edge at this %. It needs more than ${fPct(breakEven(p.odds))} to beat the price.`;
  return `${who(p)}: edge ${f.ev >= 0 ? "+" : ""}${fNum(f.ev * 100, 2)}%, too small to bet. The best stake is ${fNum(f.ideal, 3)}u, under your ${u(minTicket)} minimum ticket.`;
}
const sourceTag = (r: ResolvedPick) => (r.source === "mine" ? "Yours" : r.pick.app.kind === "consensus" ? "Consensus" : r.pick.app.kind === "book-no-vig" ? "DK no-vig" : "None");

/* ---------------- small pieces ---------------- */
function PctInput({ value, placeholder, onChange, label }: { value: number | null; placeholder: string; onChange: (v: number | null) => void; label: string }) {
  const [text, setText] = useState(value != null ? fNum(value * 100, 1) : "");
  useEffect(() => { setText(value != null ? fNum(value * 100, 1) : ""); }, [value]);
  const commit = (t: string) => {
    const v = t.trim() === "" ? null : Number(t.replace("%", ""));
    if (v == null) onChange(null);
    else if (Number.isFinite(v) && v > 0 && v < 100) onChange(v / 100);
    else setText(value != null ? fNum(value * 100, 1) : "");
  };
  return <input className="cell num" style={{ width: 58 }} aria-label={label} inputMode="decimal" value={text} placeholder={placeholder}
    onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}
function NumInput({ value, onChange, label, width = 64, min = 0 }: { value: number; onChange: (v: number) => void; label: string; width?: number; min?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  const commit = (t: string) => { const v = Number(t); if (Number.isFinite(v) && v >= min) onChange(v); else setText(String(value)); };
  return <input className="cell num" style={{ width }} aria-label={label} inputMode="decimal" value={text}
    onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}
// the engine's chance with its 95% interval when it sampled
const chance = (v: number, ci: [number, number] | null) => (ci ? <span title={`95% interval ${fPct(ci[0])} to ${fPct(ci[1])} (sampled)`}>{fPct(v)}<span className="dim"> ±{fNum(((ci[1] - ci[0]) / 2) * 100, 1)}</span></span> : fPct(v));

function Numbers({ h, m, budget }: { h: Headline | null; m: StructureMetrics; budget: number }) {
  const stake = h ? h.stake : m.stake, ev = h ? h.ev : m.ev;
  return (
    <div className="stats" style={{ marginBottom: 14 }}>
      <Stat k="Stake" v={<span className="num">{u(stake)}</span>} s={`of your ${u(budget, 0)} budget`} />
      <Stat k="Expected profit" v={<span className="num">{su(ev)}</span>} cls={tone(ev)} s={stake > 0 ? `${fSigned(ev / stake)} return on stake` : undefined} />
      <Stat k="Chance of profit" v={<span className="num">{h ? chance(h.pProfit, h.pProfitCI) : fPct(m.pProfit)}</span>} s={stake > 0 ? `median ${su(h ? h.median : null)}` : undefined} />
      <Stat k="Lose the whole stake" v={<span className="num">{h ? chance(h.pTotalLoss, h.pTotalLossCI) : fPct(m.pTotalLoss)}</span>} s={stake > 0 ? `worst case ${su(m.worst)}` : undefined} />
      <Stat k="Worth to you" title="The sure profit you should value this bet at, given its risk and your style (certainty equivalent). Positive means worth betting." v={<span className="num">{su(m.ce)}</span>} cls={tone(m.ce)} s="as a sure thing" />
    </div>
  );
}

function Breakdown({ stakes, legs, byId }: { stakes: FamilyStake[]; legs: ReturnType<typeof optLegs>; byId: Map<string, PoolPick> }) {
  if (!stakes.length) return null;
  const rows = [...stakes].sort((a, b) => (a.family.kind === "straight" ? 0 : a.family.size) - (b.family.kind === "straight" ? 0 : b.family.size));
  return (
    <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense inset" style={{ border: "1px solid var(--line)", borderRadius: 8, marginBottom: 14 }}>
      <thead><tr><th>Bet</th><th className="r">Tickets</th><th className="r">Each</th><th className="r">Total</th><th className="r" title="Expected profit of this part of the split">Expected</th></tr></thead>
      <tbody>{rows.map((fs) => {
        const f = fs.family, ret = familyReturn(f, legs);
        const p = f.kind === "straight" ? byId.get(f.legIds[0]!) : null;
        return (
          <tr key={f.key}>
            <td>{p ? <><span className="mid" style={{ display: "inline-block", verticalAlign: "-3px", marginRight: 6 }}><SportIcon sport={p.sportId} size={14} /></span><span className="name">{who(p)}</span> <b>{pickText(p)}</b> <span className="mid">{p.market}</span> <span className="dim num">{fOdds(p.odds)}</span></>
              : <><b>{familyName(f, byId)}</b> <span className="mid">{f.kind === "rr" ? `of ${f.legIds.length} picks` : ""}</span></>}</td>
            <td className="r num">{f.tickets}</td><td className="r num">{u(fs.perTicket)}</td><td className="r num" style={{ fontWeight: 620 }}>{u(fs.stake)}</td>
            <td className={cx("r num", tone(ret - 1))}>{su(fs.stake * (ret - 1))}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function HitTable({ m, n }: { m: StructureMetrics; n: number }) {
  if (m.stake <= 0) return null;
  const rows = m.hits.filter((h) => h.prob > 1e-6).slice().reverse();
  return (
    <>
      <div className="label" style={{ marginBottom: 6 }}>If this many of your {n} picks hit</div>
      <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense inset tight" style={{ border: "1px solid var(--line)", borderRadius: 8 }}>
        <thead><tr><th>Hits</th><th className="r">Chance</th><th className="r">Profit</th><th className="r" title="Which picks hit matters when the prices differ">Range</th></tr></thead>
        <tbody>{rows.map((h) => (
          <tr key={h.wins}><td className="num">{h.wins} of {n}</td><td className="r num">{fPct(h.prob)}</td>
            <td className={cx("r num", tone(h.mean))} style={{ fontWeight: 620 }}>{su(h.mean)}</td>
            <td className="r num mid">{Math.abs(h.max - h.min) < 0.005 ? "" : `${su(h.min)} to ${su(h.max)}`}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}

function WhyNot({ leftOut, idealCombos, combosShown, combosOn, byId, minTicket }: { leftOut: PickFate[]; idealCombos: { family: Family; stake: number; perTicket: number }[]; combosShown: boolean; combosOn: boolean; byId: Map<string, PoolPick>; minTicket: number }) {
  const lines: React.ReactNode[] = leftOut.map((f) => { const p = byId.get(f.id); return p ? <li key={f.id}>{fateText(f, p, minTicket)}</li> : null; });
  if (combosOn && !combosShown) {
    lines.push(<li key="combos">{idealCombos.length
      ? <>Round robins and parlays: the exact best split gives {idealCombos.map((x, i) => <span key={x.family.key}>{i ? ", " : ""}{familyName(x.family, byId).toLowerCase()} {fNum(x.perTicket, 4)}u per ticket</span>)}. That's under your {u(minTicket)} minimum. A combo's best stake is about the product of its legs' straight stakes, so it only grows with bigger edges.</>
      : <>Round robins and parlays: none adds value here. A combo needs at least two picks with an edge, and its best stake is about the product of its legs' straight stakes.</>}</li>);
  }
  if (!lines.length) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <div className="label" style={{ marginBottom: 6 }}>What's left out, and why</div>
      <ul className="note" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>{lines}</ul>
    </div>
  );
}

/* ---------------- the page ---------------- */
export default function Optimizer({ active = true, navigate = null }: { active?: boolean; navigate?: ((page: string, tab?: string | null) => void) | null }) {
  const version = useLive();
  const card = useCard();
  const s = card.settings;
  const style = STYLES[s.style];
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { if (!active) return; const t = setInterval(() => setClock(Date.now()), 60e3); return () => clearInterval(t); }, [active]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pool = useMemo(() => boardPool(), [version, active]);
  const resolved = useMemo(() => resolveCard(card, pool), [card, pool]);
  const fresh = useMemo(() => freshness(resolved.map((r) => ({ ...toInput(r.pick), gameTimeIso: r.pick.gameTimeIso })), new Date(clock).toISOString()), [resolved, clock]);
  const usable = resolved.filter((r) => r.p != null && r.p > 0 && r.p < 1 && !startedPick(r.pick));
  const byId = useMemo(() => new Map(resolved.map((r) => [r.pick.id, r.pick])), [resolved]);
  const runPicks = usable.map((r) => toInput(r.pick));
  const runPs = usable.map((r) => r.p as number);
  const settings = { budget: s.budget, bankroll: s.bankroll, kelly: style.kelly, minTicket: s.minTicket, combos: s.combos };
  const key = JSON.stringify([runPicks.map((p) => [p.id, p.odds, p.book]), runPs, settings]);
  const legs = useMemo(() => optLegs(cardLegs(runPicks, runPs)), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // the search runs in a worker whenever the card or settings change
  const [res, setRes] = useState<OptimizeResponse | null>(null);
  const [resKey, setResKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    if (!active) return;
    if (!runPicks.length) { setRes(null); setResKey(""); setBusy(false); return; }
    const id = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      optimize({ kind: "optimize", picks: runPicks, ps: runPs, settings, asOf: new Date().toISOString() })
        .then((r) => { if (id === seq.current) { setRes(r); setResKey(key); setErr(""); setBusy(false); } })
        .catch((e) => { if (id === seq.current) { setErr(String(e.message || e)); setBusy(false); } });
    }, 200);
    return () => clearTimeout(t);
  }, [key, active]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = res && resKey === key ? res : null;

  // customize: your own stake on each family
  const [custom, setCustom] = useState<{ per: Record<string, string>; combo: string[] } | null>(null);
  const [customRes, setCustomRes] = useState<EvaluateResponse | null>(null);
  const customFams = useMemo(() => (custom ? makeFamilies(legs, custom.combo.filter((id) => legs.some((l) => l.id === id))) : []), [custom, legs]);
  const customStakes: FamilyStake[] = useMemo(() => {
    if (!custom) return [];
    return customFams.map((f) => { const per = Math.max(0, Number(custom.per[f.key]) || 0); return { family: f, perTicket: per, stake: Math.round(per * f.tickets * 1e6) / 1e6 }; }).filter((x) => x.stake > 0);
  }, [custom, customFams]);
  const cseq = useRef(0);
  useEffect(() => {
    if (!custom || !runPicks.length || !customStakes.length) { setCustomRes(null); return; }
    const id = ++cseq.current;
    const t = setTimeout(() => {
      evaluate({ kind: "evaluate", picks: runPicks, ps: runPs, settings, asOf: new Date().toISOString(), stakes: customStakes })
        .then((r) => { if (id === cseq.current) setCustomRes(r); }).catch(() => { /* shown as unavailable */ });
    }, 200);
    return () => clearTimeout(t);
  }, [JSON.stringify(customStakes.map((x) => [x.family.key, x.family.legIds, x.perTicket])), key]); // eslint-disable-line react-hooks/exhaustive-deps
  function startCustom(st: Structure | null) {
    const dk = legs.filter((l) => l.comboOk).map((l) => l.id);
    const combo = st && st.stakes.find((x) => x.family.kind !== "straight") ? st.stakes.find((x) => x.family.kind !== "straight")!.family.legIds : dk;
    const per: Record<string, string> = {};
    if (st) for (const fs of st.stakes) per[fs.family.key] = String(fs.perTicket);
    setCustom({ per, combo });
  }

  // pool (right)
  const [q, setQ] = useState("");
  const [poolSport, setPoolSport] = useState("all");
  const [poolSort, setPoolSort] = useState("board");
  const [showStarted, setShowStarted] = useState(false);
  const inCard = new Set(card.picks.map((c) => `${c.sportId}|${c.id}`));
  const cardGames = new Map(card.picks.map((c) => [c.gameKey, c]));
  const poolRows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    // one side per market: the side the board likes more
    const best = new Map<string, PoolPick>();
    for (const p of pool) {
      if (poolSport !== "all" && p.sportId !== poolSport) continue;
      if (!showStarted && startedPick(p)) continue;
      if (ql && !`${p.name} ${p.game} ${p.market}`.toLowerCase().includes(ql)) continue;
      const k = `${p.sportId}|${p.gamePk}|${p.subject}|${p.market}|${p.line}`;
      const c = best.get(k);
      if (!c || (p.boardEv ?? -9) > (c.boardEv ?? -9)) best.set(k, p);
    }
    const rows = [...best.values()];
    const appEv = (p: PoolPick) => (p.app.p != null ? p.app.p * dec(p.odds) - 1 : -9);
    rows.sort(poolSort === "board" ? (a, b) => (b.boardEv ?? -9) - (a.boardEv ?? -9) : poolSort === "market" ? (a, b) => appEv(b) - appEv(a)
      : (a, b) => String(a.gameTimeIso || "9").localeCompare(String(b.gameTimeIso || "9")));
    return rows;
  }, [pool, q, poolSport, poolSort, showStarted]);
  const pulledSports = HUB_SPORTS.filter((hs) => pool.some((p) => p.sportId === hs.id));

  function add(p: PoolPick) {
    const r = addPick(p);
    if (r.full) toast(`The card holds ${MAX_CARD} picks. Remove one first.`);
    else if (r.replaced) toast(`Replaced ${who(r.replaced)} ${pickText(r.replaced)}: one pick per game.`);
    setCustom(null);
  }
  function refreshPrices() {
    if (!fresh.games.length || !navigate) return;
    const bySport = new Map<string, string[]>();
    for (const g of fresh.games) { const id = g.sport.toLowerCase(); bySport.set(id, [...(bySport.get(id) || []), g.gamePk]); }
    const [first] = [...bySport.keys()];
    // the market types each game's stale picks need, so a combo pick isn't treated as refreshed by a core-stats auto pull
    const types: Record<string, string[]> = {};
    for (const r of stale) (types[r.pick.gamePk] = types[r.pick.gamePk] || []).push(r.pick.market);
    for (const [id, pks] of bySport) requestPull(id, todayYmd(), pks, types);
    toast(bySport.size > 1 ? `Refresh requests are waiting on ${[...bySport.keys()].map((k) => SPORT_LABELS[k]).join(" and ")}. Opening ${SPORT_LABELS[first!]} first.` : `Opening the ${SPORT_LABELS[first!]} board to refresh.`);
    navigate(first!, "board");
  }
  function track(st: { stakes: FamilyStake[] }, label: string) {
    const tickets = ticketsFor(cardLegs(runPicks, runPs), st.stakes);
    const straights = tickets.filter((t) => t.legIds.length === 1).length, parlays = tickets.length - straights;
    const total = tickets.reduce((a, t) => a + t.stake, 0);
    confirmDialog({
      title: `Track the ${label.toLowerCase()}?`, confirm: "Track",
      body: `${straights ? `${straights} straight${straights === 1 ? "" : "s"} go to My bets` : ""}${straights && parlays ? " and " : ""}${parlays ? `${parlays} parlay ticket${parlays === 1 ? "" : "s"} go to tracked parlays` : ""}, ${u(total)} in all. Place the same tickets at DraftKings.`,
      onConfirm: () => {
        const legsById = new Map(usable.map((r) => [r.pick.id, { pick: r.pick, p: r.p as number, source: sourceTag(r) }]));
        const out = trackTickets(tickets, legsById, todayYmd());
        toast(`Tracked ${out.straights} straight${out.straights === 1 ? "" : "s"} and ${out.parlays} parlay ticket${out.parlays === 1 ? "" : "s"} (${u(out.units)}).${out.skipped ? ` ${out.skipped} already tracked, skipped.` : ""}`);
      },
    });
  }

  const rec = current ? current.result.recommended : null;
  const fateById = new Map((current ? current.result.fates : []).map((f) => [f.id, f]));
  const leftOut = current ? current.result.fates.filter((f) => f.status === "thin" || f.status === "none") : [];
  const idealCombos = current ? current.result.ideal.filter((x) => x.family.kind !== "straight" && x.stake > 1e-6) : [];
  const combosShown = !!rec && rec.stakes.some((x) => x.family.kind !== "straight");
  function tryParlay(bp: BestParlay) {
    const per: Record<string, string> = {};
    if (rec) for (const fs of rec.stakes) if (fs.family.kind === "straight") per[fs.family.key] = String(fs.perTicket);
    per.P = String(bp.stake);
    setCustom({ per, combo: bp.legIds });
    setTimeout(() => { const el = document.getElementById("opt-custom"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  }
  const eng = (id: string): Engine | null => (current ? current.engine[id] || null : null);
  const hOf = (e: Engine | null) => (e && e.ok ? e.h : null);
  // a Trend Lab line off the Board isn't refreshed by a board pull, so it isn't counted here (its badge shows its age)
  const stale = resolved.filter((r) => { const f = fresh.byId.get(r.pick.id); return !r.lab && f && (f.status === "stale" || f.status === "missing"); });
  const needP = resolved.filter((r) => r.p == null);
  const startedRows = resolved.filter((r) => startedPick(r.pick));
  const compare = current ? [{ ...current.result.recommended, label: rec && rec.metrics.stake > 0 ? "Recommended" : "Bet nothing" }, ...current.result.references] : [];
  const customH = customRes && customRes.engine.ok ? customRes.engine.h : null;
  const best = (f: (m: StructureMetrics) => number) => Math.max(...compare.filter((c) => c.metrics.stake > 0).map((c) => f(c.metrics)));

  return (
    <>
      <HubTop title="Picks optimizer">
        {card.picks.length ? <Btn onClick={() => confirmDialog({ title: "Clear the card?", body: "Every pick and your own %s are removed. Budget, bankroll and style are kept.", confirm: "Clear", danger: true, onConfirm: () => { clearPicks(); setCustom(null); } })}><Trash2 /><span className="hide-s">Clear card</span></Btn> : null}
      </HubTop>
      <div className="screen"><div className="scroll"><div className="split">
        <div style={{ minWidth: 0 }}>
          <div className="page grid" style={{ gap: 14 }}>
            {stale.length ? <Banner>{stale.length} pick{stale.length === 1 ? " was" : "s were"} priced more than 30 minutes ago. Lines move, so refresh before you bet. Odds also update automatically about 30 minutes before each game. {navigate && fresh.games.length ? <button type="button" className="link" onClick={refreshPrices} title={`Uses the automatic pre-game pulls first (free), then a manual pull for what's left${fresh.credits ? ` (up to about ${fresh.credits} credits)` : ""}`}>Refresh {fresh.games.length} game{fresh.games.length === 1 ? "" : "s"}</button> : null}</Banner> : null}

            <Panel title={`Your card${card.picks.length ? `, ${card.picks.length} pick${card.picks.length === 1 ? "" : "s"}` : ""}`} sub={`One pick per game, up to ${MAX_CARD}. Each starts at the app's probability; type your own % to override.`} flush
              actions={card.picks.length ? <>
                <Btn sm kind="ghost" title="Set every pick to the board model's probability" onClick={() => setAllMyP((_c, live) => live.boardP, new Map(resolved.map((r) => [r.card.id, r.pick])))}>Use board %</Btn>
                <Btn sm kind="ghost" title="Clear your own %s: every pick back to the app's probability" onClick={() => setAllMyP(() => null, new Map())}>Reset %</Btn>
              </> : null}>
              {!card.picks.length ? (
                <Empty title="No picks yet">{pool.length ? "Add picks from today's boards on the right. The optimizer then works out how to bet them: straights, round robins, a parlay, or nothing." : "Pull odds on a sport's board first. Picks come from today's pulled boards, at their latest prices."}</Empty>
              ) : (
                <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense">
                  <thead><tr><th>Pick</th><th className="r">Odds</th><th className="r" title="The win % the price needs to break even">Break-even</th><th className="r" title="The app's probability: NBA market consensus where at least two other books price the line, otherwise DraftKings no-vig">App %</th><th className="r" title="The board model's production probability (not used unless you choose it)">Board</th><th className="r" title="Your own probability. Leave empty to use the app's.">My %</th><th className="r" title="Expected return per unit at the probability used">EV</th><th /></tr></thead>
                  <tbody>{resolved.map((r) => {
                    const p = r.pick, f = fresh.byId.get(p.id), ev = r.p != null ? r.p * dec(p.odds) - 1 : null;
                    const started = startedPick(p);
                    return (
                      <tr key={r.card.id}>
                        <td style={{ whiteSpace: "normal", minWidth: 150, paddingTop: 6, paddingBottom: 6 }}>
                          <span className="mid" style={{ display: "inline-block", verticalAlign: "-3px", marginRight: 6 }} title={SPORT_LABELS[p.sportId]}><SportIcon sport={p.sportId} size={15} /></span>
                          <span className="name trunc" style={{ maxWidth: 150, display: "inline-block", verticalAlign: "bottom" }}>{who(p)}</span> <b>{pickText(p)}</b> <span className="mid">{p.market}</span>
                          {" "}{started ? <Badge kind="live" title="This game has started. It is left out of the optimizer.">Started</Badge>
                            : r.lab ? <Badge kind="accent" title={`From the Trend Lab: ${p.labNote || ""}. An alt line off the Board, at the DraftKings price ${p.pricedAt ? `from ${fTime(p.pricedAt)}` : "you typed"}. A board refresh doesn't update it: check the price in the DK app.`}>Trend Lab{f && f.ageMs != null && f.ageMs > 30 * 60e3 ? `, ${age(f.ageMs)} old` : ""}</Badge>
                            : !r.onBoard ? <Badge kind="warn" title="This play is no longer on today's board (line moved or odds cleared). Its last price is used.">Not on board</Badge>
                            : f && (f.status === "stale" || f.status === "missing") ? <Badge kind="warn" title={`Priced ${age(f.ageMs)} ago. Re-pull before betting.`}>{age(f.ageMs)} old</Badge> : null}
                          {p.book !== "draftkings" ? <> <Badge title="Priced at another book: straights only, never in a DK parlay">{bookName(p.book)}</Badge></> : null}
                          <div className="note num">{String(p.game).replace("@", " at ")}{p.gameTimeIso ? `, ${fTime(p.gameTimeIso)}` : ""}</div>
                        </td>
                        <td className="r num">{fOdds(p.odds)}</td>
                        <td className="r num mid">{fPct(breakEven(p.odds))}</td>
                        <td className="r num" title={`${p.app.label}. ${p.app.detail}`}>{p.app.p != null ? fPct(p.app.p) : "–"}<div className="note">{p.app.kind === "consensus" ? "consensus" : p.app.kind === "book-no-vig" ? "DK no-vig" : "none"}</div></td>
                        <td className="r num" title={p.boardLabel}>{p.boardP != null ? <button type="button" className="link" title="Use the board model's % for this pick" onClick={() => setMyP(r.card.id, p.boardP)}>{fPct(p.boardP)}</button> : "–"}</td>
                        <td className="r"><PctInput value={r.card.myP} placeholder={p.app.p != null ? fNum(p.app.p * 100, 1) : "%"} label={`Your % for ${who(p)}`} onChange={(v) => setMyP(r.card.id, v)} /></td>
                        <td className={cx("r num", tone(ev))} style={{ fontWeight: 620 }}>{fSigned(ev)}{fateById.get(p.id) && !started ? <div className="note" style={{ fontWeight: 400 }}>{FATE[fateById.get(p.id)!.status]}</div> : null}</td>
                        <td className="r"><Btn sm icon kind="ghost" aria-label="Remove from the card" title="Remove from the card" onClick={() => { removePick(r.card.id); setCustom(null); }}><X /></Btn></td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
              )}
              {card.picks.length ? (
                <div className="bar" style={{ borderBottom: 0, borderTop: "1px solid var(--line)", background: "none", gap: 14 }}>
                  <label className="row"><span className="label">Budget</span><NumInput value={s.budget} label="Budget in units" onChange={(v) => setSettings({ budget: v })} />u</label>
                  <label className="row" title="1u = 1% of bankroll is the app's convention, so 100u"><span className="label">Bankroll</span><NumInput value={s.bankroll} label="Bankroll in units" onChange={(v) => setSettings({ bankroll: Math.max(1, v) })} />u</label>
                  <span className="row" title={style.note}><span className="label">Style</span><Seg label="Style" value={s.style} onChange={(v) => setSettings({ style: v })} options={Object.entries(STYLES).map(([k, v]) => [k, v.label])} /></span>
                  <Switch on={s.combos} onChange={(combos) => setSettings({ combos })} title="Let the optimizer use round robins and the parlay. Off: straights only.">Round robins and parlays</Switch>
                  <label className="row" title="The smallest stake on a single ticket"><span className="label">Min ticket</span><NumInput value={s.minTicket} width={52} label="Smallest ticket in units" onChange={(v) => setSettings({ minTicket: Math.max(0.01, v) })} />u</label>
                </div>
              ) : null}
            </Panel>

            {needP.length ? <Banner kind="info">{needP.map((r) => who(r.pick)).join(", ")} {needP.length === 1 ? "has" : "have"} no market price to start from (DK prices one side only). Type your own % to include {needP.length === 1 ? "it" : "them"}.</Banner> : null}
            {startedRows.length ? <Banner kind="info">{startedRows.length} pick{startedRows.length === 1 ? "'s game has" : "s' games have"} started and {startedRows.length === 1 ? "is" : "are"} left out.</Banner> : null}
            {err ? <Banner kind="bad">The optimizer hit a problem: {err}</Banner> : null}

            {usable.length ? (
              <Panel title={rec ? (rec.metrics.stake > 0 ? `Recommended: ${u(rec.metrics.stake)} on ${rec.stakes.reduce((a, x) => a + x.family.tickets, 0)} ticket${rec.stakes.reduce((a, x) => a + x.family.tickets, 0) === 1 ? "" : "s"}` : "Recommended: bet nothing") : "Working out the best split"}
                sub={`Grows your bankroll fastest at ${style.label} (${style.note}). Your edges set the mix, style sets the size. Exact over every win and loss combination of ${usable.length} pick${usable.length === 1 ? "" : "s"}.`}
                actions={<>
                  {busy ? <span className="note row"><RefreshCw size={13} className="spin" />Updating</span> : null}
                  {rec ? <Btn sm onClick={() => (custom ? setCustom(null) : startCustom(rec.metrics.stake > 0 ? rec : null))} on={!!custom}><SlidersHorizontal />{custom ? "Close" : "Customize"}</Btn> : null}
                  {rec && rec.metrics.stake > 0 && !custom ? <Btn sm kind="primary" onClick={() => track(rec, "Recommended split")}><Check />Track</Btn> : null}
                </>}>
                {!rec ? <p className="note">Searching straights, round robins and the parlay…</p> : rec.metrics.stake <= 0 ? (
                  <div className="grid" style={{ gap: 8 }}>
                    <p style={{ fontWeight: 560 }}>{rec.note}</p>
                    <p className="note">Every split below loses value at these probabilities. A pick needs your % above its break-even to be worth a bet. {usable.every((r) => r.source === "app") ? "Market prices alone always sit just under break-even (that gap is DraftKings' margin), so the optimizer only finds bets where you, or the NBA consensus, see the price differently." : ""}</p>
                    <WhyNot leftOut={leftOut} idealCombos={idealCombos} combosShown={combosShown} combosOn={s.combos} byId={byId} minTicket={s.minTicket} />
                  </div>
                ) : (
                  <>
                    <Numbers h={hOf(eng(rec.id))} m={rec.metrics} budget={s.budget} />
                    <Breakdown stakes={rec.stakes} legs={legs} byId={byId} />
                    {current && current.result.capped ? <p className="note" style={{ marginBottom: 12 }}>At {style.label} the full Kelly-style stake would be {u(current.result.kellyTotal)}. Your {u(s.budget, 0)} budget caps it: the same mix, scaled down.</p> : null}
                    {(() => { const e = eng(rec.id); return e && e.ok && e.h.method === "sampled" ? <p className="note" style={{ marginBottom: 12 }}>Expected profit is exact. With {e.tickets.toLocaleString()} tickets, the chances come from {e.h.samples?.toLocaleString()} simulated slates (± is the 95% range).</p> : e && !e.ok ? <p className="note" style={{ marginBottom: 12 }}>Engine check unavailable ({e.why}). Showing the optimizer's own exact numbers.</p> : null; })()}
                    <HitTable m={rec.metrics} n={usable.length} />
                    <WhyNot leftOut={leftOut} idealCombos={idealCombos} combosShown={combosShown} combosOn={s.combos} byId={byId} minTicket={s.minTicket} />
                  </>
                )}
                {custom ? (
                  <div id="opt-custom" style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14, scrollMarginTop: 12 }}>
                    <div className="row" style={{ marginBottom: 8 }}><div className="h2 grow">Your split</div><Btn sm kind="ghost" onClick={() => startCustom(rec && rec.metrics.stake > 0 ? rec : null)}>Reset to recommended</Btn><Btn sm kind="ghost" onClick={() => setCustom({ per: {}, combo: custom.combo })}>Zero all</Btn></div>
                    <p className="note" style={{ marginBottom: 8 }}>Stake per ticket. A round robin puts the same stake on every ticket. Tick which picks go into the round robins and parlay.</p>
                    <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
                      {legs.map((l) => { const p = byId.get(l.id)!, on = custom.combo.includes(l.id); return (
                        <button type="button" key={l.id} disabled={!l.comboOk} className={cx("btn sm", on && "on")} title={l.comboOk ? (on ? "In the round robins and parlay. Click to leave out." : "Not in the round robins and parlay. Click to include.") : "Priced at another book: straights only"}
                          onClick={() => setCustom({ ...custom, combo: on ? custom.combo.filter((x) => x !== l.id) : [...custom.combo, l.id] })}>{on ? <Check /> : <Plus />}{who(p)}</button>); })}
                    </div>
                    <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense inset" style={{ border: "1px solid var(--line)", borderRadius: 8, marginBottom: 12 }}>
                      <thead><tr><th>Bet</th><th className="r">Tickets</th><th className="r">Each</th><th className="r">Total</th></tr></thead>
                      <tbody>{customFams.map((f) => { const per = Math.max(0, Number(custom.per[f.key]) || 0); return (
                        <tr key={f.key}><td>{familyName(f, byId)}{f.kind === "rr" ? <span className="mid"> of {f.legIds.length}</span> : null}</td><td className="r num">{f.tickets}</td>
                          <td className="r"><input className="cell num" style={{ width: 58 }} aria-label={`Stake per ticket, ${familyName(f, byId)}`} inputMode="decimal" value={custom.per[f.key] ?? ""} placeholder="0" onChange={(e) => setCustom({ ...custom, per: { ...custom.per, [f.key]: e.target.value } })} /></td>
                          <td className="r num">{per > 0 ? u(per * f.tickets) : ""}</td></tr>); })}</tbody>
                    </table></div>
                    {customRes && customStakes.length ? <>
                      <Numbers h={customH} m={customRes.metrics} budget={s.budget} />
                      {customRes.metrics.stake > s.budget + 1e-9 ? <p className="note warn" style={{ marginBottom: 10 }}>This is over your {u(s.budget, 0)} budget.</p> : null}
                      <div className="row"><span className="grow" /><Btn sm kind="primary" onClick={() => track({ stakes: customStakes }, "Your split")}><Check />Track your split</Btn></div>
                    </> : <p className="note">Enter a stake to see the numbers.</p>}
                  </div>
                ) : null}
              </Panel>
            ) : null}

            {current && compare.length ? (
              <Panel title="Compared with the usual ways to bet it" sub={`Each at the same total stake (${u(rec && rec.metrics.stake > 0 ? rec.metrics.stake : s.budget)}), at the same probabilities.`} flush>
                <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense">
                  <thead><tr><th>Split</th><th className="r" style={{ whiteSpace: "normal" }}>Expected profit</th><th className="r" style={{ whiteSpace: "normal" }}>Chance of profit</th><th className="r">Lose it all</th><th className="r" style={{ whiteSpace: "normal" }} title="Certainty equivalent at your style: what the split is worth as a sure profit">Worth to you</th><th /></tr></thead>
                  <tbody>{[...compare, ...(customRes && customStakes.length ? [{ id: "custom", label: "Your split", stakes: customStakes, metrics: customRes.metrics, note: undefined } as Structure] : [])].map((c) => {
                    const h = c.id === "custom" ? customH : hOf(eng(c.id)), m = c.metrics, on = m.stake > 0;
                    const ev = h ? h.ev : m.ev, pp = h ? h.pProfit : m.pProfit, pt = h ? h.pTotalLoss : m.pTotalLoss;
                    const top = (v: number, b: number) => on && Math.abs(v - b) < 1e-9;
                    return (
                      <tr key={c.id} className={c.id === "growth" ? "open" : ""}>
                        <td style={{ whiteSpace: "normal", minWidth: 140, paddingTop: 6, paddingBottom: 6 }}><b>{c.label}</b>{c.note ? <span className="mid"> {c.note.replace(/^All on /, "all on ")}</span> : null}{c.id === "growth" && on ? <> <Badge kind="accent">Pick</Badge></> : null}</td>
                        <td className={cx("r num", tone(ev))} style={{ fontWeight: top(m.ev, best((x) => x.ev)) ? 700 : 520 }}>{on ? su(ev) : "–"}</td>
                        <td className="r num" style={{ fontWeight: top(m.pProfit, best((x) => x.pProfit)) ? 700 : 520 }}>{on ? (h ? chance(pp, h.pProfitCI) : fPct(pp)) : "–"}</td>
                        <td className="r num">{on ? fPct(pt) : "–"}</td>
                        <td className={cx("r num", tone(m.ce))} style={{ fontWeight: top(m.ce, best((x) => x.ce)) ? 700 : 520 }}>{on ? su(m.ce) : "–"}</td>
                        <td className="r">{on && c.id !== "custom" ? <Btn sm kind="ghost" title="Open this split in Customize" onClick={() => startCustom(c)}>Edit</Btn> : null}</td>
                      </tr>
                    );
                  })}</tbody>
                </table></div>
                <p className="note" style={{ padding: "10px 20px 14px" }}>Max EV usually means one long parlay: the biggest average, and almost always a total loss. Worth to you weighs both, which is what the recommendation maximizes. Assumes every leg plays (DK voids a leg whose player sits) and picks from different games are independent.</p>
              </Panel>
            ) : null}
            {current && s.combos && current.result.parlays.length ? (
              <Panel title="Best parlays from your picks" sub="The best combination of each size from your picks with an edge, ranked by expected return. Adding one to the recommendation shows what it does to the card's worth." flush>
                <div style={{ overflowX: "auto" }}><table className="tbl pin1 dense">
                  <thead><tr><th>Legs</th><th className="r">Price</th><th className="r">Hits</th><th className="r">EV</th><th className="r" title="What your style would stake on this parlay if it were your only bet">Alone</th><th className="r" title="The best amount to add on top of the recommendation, and what adding it (at least one minimum ticket) does to the card's worth">Add to card</th><th /></tr></thead>
                  <tbody>{current.result.parlays.map((bp) => (
                    <tr key={bp.legIds.join("+")}>
                      <td style={{ whiteSpace: "normal" }}><b>{bp.legIds.length} legs</b> <span className="mid">{bp.legIds.map((id) => { const p = byId.get(id); return p ? who(p) : id; }).join(", ")}</span></td>
                      <td className="r num">{fOdds(toAmerican(bp.decimal))}</td>
                      <td className="r num">{fPct(bp.p)}</td>
                      <td className={cx("r num", tone(bp.ev))}>{fSigned(bp.ev)}</td>
                      <td className="r num">{u(bp.aloneStake)}</td>
                      <td className="r num" title={`Best add: ${fNum(bp.addStake, 3)}u`}>{u(bp.stake)}<div className={cx("note", Math.abs(bp.worthDelta) < 0.0005 ? "" : tone(bp.worthDelta))}>{Math.abs(bp.worthDelta) < 0.0005 ? "worth unchanged" : `worth ${su(bp.worthDelta, 3)}`}</div></td>
                      <td className="r"><Btn sm kind="ghost" title="Open the recommendation plus this parlay in Customize" onClick={() => tryParlay(bp)}>Try</Btn></td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <p className="note" style={{ padding: "10px 20px 14px" }}>A parlay multiplies the edges and the risk together. Alone, a good one can be worth a small bet. On top of straights on the same picks it adds little, because the straights already hold most of the edge.</p>
              </Panel>
            ) : null}
            {usable.length > MAX_PICKS ? <Banner kind="info">Only {MAX_PICKS} picks can be optimized at once.</Banner> : null}
          </div>
        </div>

        <aside><div className="slip">
          <div className="row"><div className="h2 grow">Add picks</div><span className="note num">{poolRows.length.toLocaleString()} plays</span></div>
          {!pool.length ? (
            <div className="grid" style={{ gap: 10 }}>
              <p className="note">No boards pulled today. Pull odds on a sport's board and its plays show up here at their latest prices.</p>
              {navigate ? <div className="row wrap">{HUB_SPORTS.map((hs) => <Btn sm key={hs.id} onClick={() => navigate(hs.id, "board")}><SportIcon sport={hs.id} size={14} />{hs.label}</Btn>)}</div> : null}
            </div>
          ) : (<>
            <div className="grid" style={{ gap: 8 }}>
              <SearchField value={q} onChange={setQ} placeholder="Search player, game, market" width="100%" />
              <div className="row wrap">
                <Select sm label="Sport" value={poolSport} onChange={setPoolSport} options={[["all", "All sports"], ...pulledSports.map((hs) => [hs.id, hs.label])]} />
                <Select sm label="Sort" value={poolSort} onChange={setPoolSort} options={[["board", "Board EV"], ["market", "EV at app %"], ["start", "Start time"]]} />
                <Switch on={showStarted} onChange={setShowStarted}>Started</Switch>
              </div>
            </div>
            <div className="lineup picklist">
              {poolRows.slice(0, 200).map((p) => {
                const here = inCard.has(`${p.sportId}|${p.id}`), taken = cardGames.get(p.gameKey);
                const appEv = p.app.p != null ? p.app.p * dec(p.odds) - 1 : null;
                return (
                  <div className="legrow" key={`${p.sportId}|${p.id}`}>
                    <span className="trunc"><span className="mid" style={{ display: "inline-block", verticalAlign: "-3px", marginRight: 6 }}><SportIcon sport={p.sportId} size={14} /></span><span className="name">{who(p)}</span> <b>{pickText(p)}</b> <span className="mid">{p.market}</span></span>
                    <span className="num">{fOdds(p.odds)}</span>
                    {here ? <Btn sm icon on aria-label="In the card" title="In the card. Click to remove." onClick={() => removePick(p.id)}><Check /></Btn>
                      : <Btn sm icon kind="ghost" aria-label="Add to the card" title={taken ? "Replaces this game's pick in the card (one pick per game)" : "Add to the card"} onClick={() => add(p)}><Plus /></Btn>}
                    <small className="num">{p.isLine ? "" : `${String(p.game).replace("@", " at ")}, `}board EV {fSigned(p.boardEv)}, at app % {fSigned(appEv)}{taken && !here ? ", this game is in the card" : ""}{startedPick(p) ? ", started" : ""}</small>
                  </div>
                );
              })}
            </div>
            {poolRows.length > 200 ? <p className="note">Showing 200 of {poolRows.length.toLocaleString()}. Search or filter to find the rest.</p> : null}
          </>)}
        </div></aside>
      </div></div></div>
    </>
  );
}

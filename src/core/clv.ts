/* Closing-line scoreboard (2026-12-01).

   Wins and losses take months to separate a real edge from luck (a 500-bet sample still has about ±5% ROI
   noise). The closing line answers faster: if the prices we saw early keep moving toward the side a signal
   picked, the signal knows something the market learns later. This grades every signal by that, from the
   snapshot store (core/snapshots.ts: first sighting, every change, and the last time each price was seen).

   For each selection (game, player, market, line, side at one book):
     open   = its first observation (the price you could have bet)
     close  = its last observation, if that was within CLOSE_MINS of the start
     move   = close no-vig − open no-vig, in probability points toward this side (+ = the market came to you)
     clvEv  = close no-vig × open decimal − 1: the open bet's value at the closing fair price ("beat the close")
   A selection needs at least MIN_GAP_MINS between open and close, so a price first seen at the close doesn't
   count as an early bet.
   When the line itself moved (24.5 to 25.5), the old line's price stops being seen before the start; those
   outcomes are counted separately as "line moved your way / against" for over/under markets.

   Signals, judged at the open price:
     every play          the baseline: moves cancel across the two sides; clvEv is about minus the vig
     model's side        the side the raw model leans to (raw model % above DK no-vig)
     model +EV           raw model × DK price > 1
     board +EV           the production probability × DK price > 1 (what the board called a play)
     shadow +EV          the shadow policy's probability × DK price > 1
     consensus side      the side the other books' consensus prices higher than DK (line shopping)
     consensus +EV       consensus × DK price > 1
     your tracked bets   the price each bet was tracked at
   Standard errors are clustered by game. */
import { closingQuality } from "./snapshots";

export const CLOSE_MINS = 60;
export const MIN_GAP_MINS = 30;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const dec = (o: number) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);
const ms = (t: string | null | undefined) => (t ? Date.parse(t) : NaN);

export interface ClvPoint { gamePk: string; type: string; move: number; clvEv: number }
export interface ClvStat { n: number; games: number; move: number; moveSe: number; clvEv: number; clvSe: number; beat: number; toward: number }
export interface ClvSignal extends ClvStat { id: string; label: string; note: string }
export interface ClvMarket { type: string; model: ClvStat | null; consensus: ClvStat | null; all: number }
export interface ClvReport {
  days: string[];
  selections: number;
  graded: number;
  noClose: number;
  lineMoves: { your: number; against: number; byModel: { your: number; against: number }; byConsensus: { your: number; against: number } };
  signals: ClvSignal[];
  markets: ClvMarket[];
}

export function clvStat(points: ClvPoint[]): ClvStat | null {
  if (!points.length) return null;
  const n = points.length;
  const mean = (f: (p: ClvPoint) => number) => points.reduce((a, p) => a + f(p), 0) / n;
  const move = mean((p) => p.move), clvEv = mean((p) => p.clvEv);
  // cluster-robust standard error of a mean (clusters = games)
  const se = (f: (p: ClvPoint) => number, m: number) => {
    const by = new Map<string, number>();
    for (const p of points) by.set(p.gamePk, (by.get(p.gamePk) ?? 0) + f(p) - m);
    if (by.size < 2) return NaN;
    let s = 0; for (const v of by.values()) s += v * v;
    return Math.sqrt(s * by.size / (by.size - 1)) / n;
  };
  return {
    n, games: new Set(points.map((p) => p.gamePk)).size,
    move, moveSe: se((p) => p.move, move), clvEv, clvSe: se((p) => p.clvEv, clvEv),
    beat: points.filter((p) => p.clvEv > 0).length / n, toward: points.filter((p) => p.move > 0.0005).length / n,
  };
}

export function clvReport(rows: Row[]): ClvReport {
  const days = [...new Set(rows.map((r) => r.date))].sort();
  const pre = rows.filter((r) => !r.live && r.gameTimeIso && r.odds != null && r.novig != null);
  const bets = pre.filter((r) => r.checkpoint === "bet");
  const obs = pre.filter((r) => r.checkpoint !== "bet" && ms(r.at) < ms(r.gameTimeIso));
  // selection -> its observations in time order
  const bySel = new Map<string, Row[]>();
  for (const r of obs) { const k = `${r.selectionKey}|${r.book || ""}`; (bySel.get(k) || bySel.set(k, []).get(k)!).push(r); }
  const closeOf = (list: Row[]) => {
    const last = list.reduce((a, r) => (ms(r.lastSeenAt) > ms(a.lastSeenAt) ? r : a), list[0]);
    const q = closingQuality(last.lastSeenAt, last.gameTimeIso);
    return q && q !== "last-observed" ? last : null;
  };
  const sig: Record<string, ClvPoint[]> = { all: [], modelSide: [], modelEv: [], boardEv: [], shadowEv: [], consSide: [], consEv: [], bets: [] };
  const mkt = new Map<string, { model: ClvPoint[]; consensus: ClvPoint[]; all: number }>();
  let graded = 0, noClose = 0;
  const closes = new Map<string, Row>();
  for (const [k, list] of bySel) {
    list.sort((a, b) => ms(a.at) - ms(b.at));
    const open = list[0], close = closeOf(list);
    if (!close) { noClose++; continue; }
    closes.set(k, close);
    if ((ms(close.lastSeenAt) - ms(open.at)) / 60000 < MIN_GAP_MINS) continue;
    graded++;
    const d = dec(open.odds);
    const pt: ClvPoint = { gamePk: String(open.gamePk), type: String(open.type), move: close.novig - open.novig, clvEv: close.novig * d - 1 };
    sig.all.push(pt);
    const m = mkt.get(pt.type) || mkt.set(pt.type, { model: [], consensus: [], all: 0 }).get(pt.type)!;
    m.all++;
    if (open.rawModelP != null && open.rawModelP > open.novig) { sig.modelSide.push(pt); m.model.push(pt); }
    if (open.rawModelP != null && open.rawModelP * d > 1) sig.modelEv.push(pt);
    if (open.calibratedP != null && open.calibratedP * d > 1) sig.boardEv.push(pt);
    if (open.shadowP != null && open.shadowP * d > 1) sig.shadowEv.push(pt);
    if (open.fairP != null && (open.fairBooks ?? 0) >= 2 && open.fairP > open.novig) { sig.consSide.push(pt); m.consensus.push(pt); }
    if (open.fairP != null && (open.fairBooks ?? 0) >= 2 && open.fairP * d > 1) sig.consEv.push(pt);
  }
  for (const b of bets) {
    const close = closes.get(`${b.selectionKey}|${b.book || ""}`);
    if (!close || (ms(close.lastSeenAt) - ms(b.at)) / 60000 < 0) continue;
    sig.bets.push({ gamePk: String(b.gamePk), type: String(b.type), move: close.novig - b.novig, clvEv: close.novig * dec(b.odds) - 1 });
  }
  // line moves on over/under markets: compare the first line seen with the line still up nearest the start
  const lineMoves = { your: 0, against: 0, byModel: { your: 0, against: 0 }, byConsensus: { your: 0, against: 0 } };
  const byOutcome = new Map<string, Row[]>();
  for (const r of obs) if (r.side === "over" || r.side === "under") { const k = `${r.outcomeKey}|${r.side}|${r.book || ""}`; (byOutcome.get(k) || byOutcome.set(k, []).get(k)!).push(r); }
  for (const list of byOutcome.values()) {
    const open = list.reduce((a, r) => (ms(r.at) < ms(a.at) ? r : a), list[0]);
    const last = list.reduce((a, r) => (ms(r.lastSeenAt) > ms(a.lastSeenAt) ? r : a), list[0]);
    const lo = Number(open.line), lc = Number(last.line);
    if (!Number.isFinite(lo) || !Number.isFinite(lc) || lo === lc) continue;
    const q = closingQuality(last.lastSeenAt, last.gameTimeIso);
    if (!q || q === "last-observed") continue;
    const your = open.side === "over" ? lc > lo : lc < lo;
    const tally = (t: { your: number; against: number }) => { if (your) t.your++; else t.against++; };
    tally(lineMoves);
    if (open.rawModelP != null && open.rawModelP > open.novig) tally(lineMoves.byModel);
    if (open.fairP != null && (open.fairBooks ?? 0) >= 2 && open.fairP > open.novig) tally(lineMoves.byConsensus);
  }
  const defs: [string, string, string][] = [
    ["all", "Every play", "Baseline. Moves cancel across the two sides; value at the close is about minus the vig."],
    ["modelSide", "Model's side", "The side the raw model leans to, however small the lean."],
    ["modelEv", "Model +EV", "Raw model probability beats the DK price."],
    ["boardEv", "Board +EV", "What the board called a play (production probability)."],
    ["shadowEv", "Shadow +EV", "The shadow policy's probability beats the DK price."],
    ["consSide", "Consensus side", "Other books price this side higher than DK (line shopping)."],
    ["consEv", "Consensus +EV", "The other books' consensus beats the DK price."],
    ["bets", "Your tracked bets", "The price each bet was tracked at."],
  ];
  const signals: ClvSignal[] = [];
  for (const [id, label, note] of defs) { const s = clvStat(sig[id]!); if (s) signals.push({ id, label, note, ...s }); }
  const markets: ClvMarket[] = [...mkt.entries()].map(([type, m]) => ({ type, model: clvStat(m.model), consensus: clvStat(m.consensus), all: m.all }))
    .sort((a, b) => b.all - a.all);
  return { days, selections: bySel.size, graded, noClose, lineMoves, signals, markets };
}

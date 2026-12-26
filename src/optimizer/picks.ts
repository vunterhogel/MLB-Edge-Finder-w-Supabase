/* Picks Optimizer: where picks come from, and the saved card.

   Picks come from the boards you have pulled today (the same in-memory boards the Today page reads, with the
   latest prices: a re-pull on a sport's board updates them here). The board log is not used: it keeps each
   play's first-seen price, and the optimizer needs the price you can bet now.

   The card (picks, your own %s, budget, bankroll, style) is saved in this browser, so it survives a reload. A
   pick is stored with a snapshot of the play; on every render it is matched back to the live board by its id
   and game, so a re-pull refreshes its price. A pick whose play is gone (line moved, odds cleared) keeps its
   snapshot and is flagged. */
import { useSyncExternalStore } from "react";
import { getBoard, getSlate } from "../core/live";
import { HUB_SPORTS } from "../hub/sports";
import { todayYmd } from "../ui/kit";
import { appProbability, type AppProbability, type PickInput } from "./engine";
import type { Sport } from "../vendor/probability/index";

export const SPORT_CODE: Record<string, Sport> = { mlb: "MLB", nfl: "NFL", nba: "NBA", nhl: "NHL" };
export const MAX_CARD = 12;

export interface PoolPick extends PickInput {
  sportId: string;
  gameKey: string;
  gameTimeIso: string | null;
  isLine: boolean;
  name: string;
  /** board EV per unit at the board's own probability (for sorting the pool) */
  boardEv: number | null;
  app: AppProbability;
  /** the board entry itself (without its model context), for tracking */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  raw: any;
  /** sent from the Trend Lab: the reason (hits, sample, realistic rate). Tracked bets carry it as a trend pick. */
  labNote?: string | null;
}

const num = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const books = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split("|") : []).filter(Boolean);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const slim = (e: any, live: boolean) => { const { ctx: _c, calc: _k, ...rest } = e; return { ...rest, calc: { live } }; };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toPick(sportId: string, e: any, game?: any): PoolPick | null {
  const hs = HUB_SPORTS.find((s) => s.id === sportId);
  const odds = num(e.odds);
  if (!hs || odds == null || odds === 0) return null;
  const policy = hs.sport.policy;
  const novigMethod = e.devigged === false ? (policy && policy.oneSided && policy.oneSided.has(e.type) ? "one-sided" : "implied") : "two-way";
  const isLine = !!hs.sport.config.isLineType(e.type);
  const subject = isLine ? String(e.name || e.side || "game") : String(e.playerId ?? e.name ?? "");
  const p: PickInput = {
    id: String(e.id), sport: SPORT_CODE[sportId]!, gamePk: String(e.gamePk ?? ""), game: String(e.game || ""),
    subject, market: String(e.type || ""), side: String(e.side || ""), line: num(e.line),
    odds, book: String(e.book || "draftkings"), quoteAt: e.quoteAt || null, pricedAt: e.pricedAt || null,
    novig: novigMethod === "implied" ? null : num(e.novig), novigMethod: novigMethod === "one-sided" ? "one-sided" : "two-way",
    consensusP: num(e.fairP), consensusBooks: books(e.fairBookKeys),
    // a Trend Lab line off the Board: its modelP is the Lab's realistic rate, not the board model's
    boardP: e.modelP != null && e.modelP < 0.999 && !offBoard(e) ? num(e.modelP) : null,
    boardLabel: [e.modelVersion, e.validation].filter(Boolean).join(", ") || "board model",
    live: !!((e.calc && e.calc.live) || (game && game.status === "LIVE")),
  };
  return {
    ...p, sportId, gameKey: `${sportId}:${p.gamePk}`, gameTimeIso: e.gameTimeIso || (game && game.gameTimeIso) || null, isLine,
    name: String(e.name || ""), boardEv: offBoard(e) ? null : num(e.ev), app: appProbability(p), raw: slim(e, p.live), labNote: e.labNote || null,
  };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const offBoard = (e: any) => String(e.id || "").endsWith("-lab");

/** every priced play on today's pulled boards, all sports */
export function boardPool(): PoolPick[] {
  const today = todayYmd();
  const out: PoolPick[] = [];
  for (const s of HUB_SPORTS) {
    const b = getBoard(s.id);
    if (!b || b.date !== today || !b.board) continue;
    const sl = getSlate(s.id);
    const games = sl && sl.date === today ? sl.games : [];
    for (const [pk, list] of Object.entries(b.board as Record<string, unknown[]>)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = (games || []).find((x: any) => String(x.pk) === String(pk));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const e of list as any[]) {
        if (e.outsSanityFailed) continue;
        const p = toPick(s.id, e, g);
        if (p) out.push(p);
      }
    }
  }
  return out;
}
export const startedPick = (p: { gameTimeIso: string | null; live: boolean }) => p.live || (p.gameTimeIso ? Date.parse(p.gameTimeIso) <= Date.now() : false);
export function pulledAtOf(sportId: string, gamePk: string): string | null {
  const b = getBoard(sportId);
  return (b && b.pulledAt && b.pulledAt[gamePk]) || null;
}

/* ---------------- the saved card ---------------- */
export type Style = "safe" | "balanced" | "aggressive";
export const STYLES: Record<Style, { label: string; kelly: number; note: string }> = {
  safe: { label: "Safe", kelly: 0.125, note: "1/8 Kelly" },
  balanced: { label: "Balanced", kelly: 0.25, note: "1/4 Kelly, the app's usual sizing" },
  aggressive: { label: "Aggressive", kelly: 0.5, note: "1/2 Kelly" },
};
export interface CardPick { sportId: string; id: string; gameKey: string; snap: PoolPick; myP: number | null; addedAt: string }
export interface CardSettings { budget: number; bankroll: number; style: Style; minTicket: number; combos: boolean }
export interface Card { picks: CardPick[]; settings: CardSettings }
export const DEFAULT_SETTINGS: CardSettings = { budget: 10, bankroll: 100, style: "balanced", minTicket: 0.05, combos: true };

const LS_CARD = "ef_optimizer_card_v1";
const subs = new Set<() => void>();
let card: Card = load();
function load(): Card {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CARD) || "null");
    if (v && Array.isArray(v.picks)) return { picks: v.picks, settings: { ...DEFAULT_SETTINGS, ...v.settings } };
  } catch { /* storage unavailable */ }
  return { picks: [], settings: { ...DEFAULT_SETTINGS } };
}
function save(next: Card) {
  card = next;
  try { localStorage.setItem(LS_CARD, JSON.stringify(next)); } catch { /* storage unavailable: the card lives in memory */ }
  subs.forEach((f) => f());
}
export const getCard = () => card;
// sync (core/syncSetup.ts): another device's card replaces this one; changes here are announced
export function replaceCard(next: Card) { if (next && Array.isArray(next.picks)) save({ picks: next.picks, settings: { ...DEFAULT_SETTINGS, ...next.settings } }); }
export function subscribeCard(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export function useCard(): Card { return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => card); }
export function setSettings(patch: Partial<CardSettings>) { save({ ...card, settings: { ...card.settings, ...patch } }); }

/** add a play; one pick per game (a second pick from the same game replaces the first) */
export function addPick(p: PoolPick, myP: number | null = null): { replaced: PoolPick | null; full: boolean } {
  const same = card.picks.find((c) => c.gameKey === p.gameKey);
  if (!same && card.picks.length >= MAX_CARD) return { replaced: null, full: true };
  const entry: CardPick = { sportId: p.sportId, id: p.id, gameKey: p.gameKey, snap: p, myP, addedAt: new Date().toISOString() };
  save({ ...card, picks: same ? card.picks.map((c) => (c === same ? entry : c)) : [...card.picks, entry] });
  return { replaced: same && same.id !== p.id ? same.snap : null, full: false };
}
/** a line from the Trend Lab or the screener: a Board play or a line priced off the Board (typed or an alt pull),
    with the Lab's realistic rate as your % (change it on the card like any other) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addLabPick(sportId: string, e: any, myP: number | null, game?: any) {
  const p = toPick(sportId, e, game);
  if (!p) return null;
  return { pick: p, already: card.picks.some((c) => c.sportId === sportId && c.id === p.id), ...addPick(p, myP != null && myP > 0 && myP < 1 ? myP : null) };
}
export function removePick(id: string) { save({ ...card, picks: card.picks.filter((c) => c.id !== id) }); }
export function clearPicks() { save({ ...card, picks: [] }); }
export function setMyP(id: string, myP: number | null) { save({ ...card, picks: card.picks.map((c) => (c.id === id ? { ...c, myP } : c)) }); }
export function setAllMyP(fn: (c: CardPick, live: PoolPick) => number | null, live: Map<string, PoolPick>) {
  save({ ...card, picks: card.picks.map((c) => ({ ...c, myP: fn(c, live.get(c.id) || c.snap) })) });
}

/** the card's picks matched to today's live boards: the latest price, or the saved snapshot flagged as gone */
export interface ResolvedPick { card: CardPick; pick: PoolPick; onBoard: boolean; lab: boolean; p: number | null; source: "mine" | "app" | "none" }
export function resolveCard(c: Card, pool: PoolPick[]): ResolvedPick[] {
  const byId = new Map(pool.map((p) => [`${p.sportId}|${p.id}`, p]));
  return c.picks.map((cp) => {
    const live = byId.get(`${cp.sportId}|${cp.id}`);
    // a Board play sent from the Lab keeps the Lab's reason at its latest price
    const pick = live ? (cp.snap.labNote ? { ...live, labNote: cp.snap.labNote } : live) : cp.snap;
    const p = cp.myP != null ? cp.myP : pick.app.p;
    return { card: cp, pick, onBoard: !!live, lab: !live && offBoard(cp.snap), p, source: cp.myP != null ? "mine" : pick.app.p != null ? "app" : "none" };
  });
}

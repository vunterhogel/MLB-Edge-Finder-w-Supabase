/* Trend Lab prices (step 4, 2026-12-03). Where a ladder line's DraftKings price comes from, in this order:
     1. typed in by you (what you see in the DK app), kept for the day
     2. the Board's own play at that line (its latest pull)
     3. an on-demand alt pull: DraftKings' alternate lines for one stat in one game, every player at once
        (The Odds API "<market>_alternate", about 1 credit). Never automatic.
   Kept in this browser for the day and shared by the Lab drawer and the screener, so a pull or a typed price
   shows up in both. */
import { useSyncExternalStore } from "react";
import { normName, oddsProxyFetch, sideOf } from "../odds";
import { fetchServerPull, latestSharedPull } from "../autopull";
import { parseOdds } from "./engine";
import type { Side } from "./engine";

const LS_TYPED = "ef_lab_prices_v1";      // key -> text, as typed (same key format as step 1)
const LS_ALT = "ef_lab_alt_v1";           // altKey -> AltPull
const DK = "draftkings";

/** The Odds API's alternate player markets (betting-markets page, 12/2026). A market not listed has no alt ladder. */
export const ALT_MARKETS = new Set([
  // NBA
  "player_points_alternate", "player_rebounds_alternate", "player_assists_alternate", "player_blocks_alternate", "player_steals_alternate",
  "player_turnovers_alternate", "player_threes_alternate", "player_points_assists_alternate", "player_points_rebounds_alternate",
  "player_rebounds_assists_alternate", "player_points_rebounds_assists_alternate",
  // NHL (player_points / player_assists shared with NBA keys above)
  "player_power_play_points_alternate", "player_goals_alternate", "player_shots_on_goal_alternate", "player_blocked_shots_alternate", "player_total_saves_alternate",
  // NFL
  "player_field_goals_alternate", "player_kicking_points_alternate", "player_pass_attempts_alternate", "player_pass_completions_alternate",
  "player_pass_interceptions_alternate", "player_pass_longest_completion_alternate", "player_pass_tds_alternate", "player_pass_yds_alternate",
  "player_receptions_alternate", "player_reception_longest_alternate", "player_reception_tds_alternate", "player_reception_yds_alternate",
  "player_rush_attempts_alternate", "player_rush_longest_alternate", "player_rush_tds_alternate", "player_rush_yds_alternate", "player_sacks_alternate",
  // MLB
  "batter_total_bases_alternate", "batter_home_runs_alternate", "batter_hits_alternate", "batter_rbis_alternate", "batter_walks_alternate",
  "batter_strikeouts_alternate", "batter_runs_scored_alternate", "batter_hits_runs_rbis_alternate", "pitcher_hits_allowed_alternate",
  "pitcher_walks_alternate", "pitcher_earned_runs_alternate", "pitcher_strikeouts_alternate", "pitcher_outs_alternate",
]);
/** the alt market key for a sport's market type, or null when The Odds API has no alt ladder for it */
export function altMarketKey(typeToMarket: Record<string, string> | undefined, type: string): string | null {
  const base = typeToMarket && typeToMarket[type];
  return base && ALT_MARKETS.has(`${base}_alternate`) ? `${base}_alternate` : null;
}

/* ---- store ---- */
export interface AltPull { at: string; date: string; players: Record<string, Record<string, { over?: number; under?: number }>> } // normName -> line -> prices
const subs = new Set<() => void>();
let version = 0;
const bump = () => { version++; subs.forEach((f) => f()); };
export const usePrices = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
const read = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: memory only */ } };
let typed: Record<string, string> = read(LS_TYPED);
let alt: Record<string, AltPull> = read(LS_ALT);
/** drop anything from an earlier day (called with today's date when a page opens) */
export function prunePrices(today: string) {
  const t: Record<string, string> = {}; for (const [k, v] of Object.entries(typed)) if (k.endsWith(`|${today}`)) t[k] = v;
  const a: Record<string, AltPull> = {}; for (const [k, v] of Object.entries(alt)) if (v && v.date === today) a[k] = v;
  if (Object.keys(t).length !== Object.keys(typed).length) { typed = t; write(LS_TYPED, typed); }
  if (Object.keys(a).length !== Object.keys(alt).length) { alt = a; write(LS_ALT, alt); }
}

export const typedKey = (sport: string, pid: string, market: string, side: Side, line: number, date: string) => `${sport}|${pid}|${market}|${side}|${line}|${date}`;
export const getTyped = (k: string) => typed[k];
export function setTyped(k: string, v: string) { const n = { ...typed, [k]: v }; if (!v) delete n[k]; typed = n; write(LS_TYPED, typed); bump(); }

const altKey = (sport: string, date: string, gamePk: string, market: string) => `${sport}|${date}|${gamePk}|${market}`;
export const getAlt = (sport: string, date: string, gamePk: string, market: string): AltPull | null => alt[altKey(sport, date, gamePk, market)] || null;
export function saveAlt(sport: string, date: string, gamePk: string, market: string, pull: AltPull) { alt = { ...alt, [altKey(sport, date, gamePk, market)]: pull }; write(LS_ALT, alt); bump(); }

/** a player's lines in a pull: by normalized name, or by last name + first initial when that is unique */
function playerLines(pull: AltPull | null, name: string) {
  if (!pull) return null;
  const n = normName(name);
  if (pull.players[n]) return pull.players[n];
  const parts = n.split(" "), last = parts[parts.length - 1], first = (parts[0] || "")[0];
  const hits = Object.keys(pull.players).filter((k) => { const p = k.split(" "); return p[p.length - 1] === last && (p[0] || "")[0] === first; });
  return hits.length === 1 ? pull.players[hits[0]!] : null;
}
export const altLinesFor = (pull: AltPull | null, name: string) => playerLines(pull, name);

/** parse an alt-market response for DraftKings: every player's lines */
export function parseAlt(data: any, market: string, at: string, date: string): AltPull {
  const out: AltPull = { at, date, players: {} };
  const bm = ((data && data.bookmakers) || []).find((b: any) => b.key === DK);
  for (const mk of (bm && bm.markets) || []) {
    if (mk.key !== market) continue;
    for (const o of mk.outcomes || []) {
      let side = sideOf(o.name), player = o.description;
      if (!side && sideOf(o.description)) { side = sideOf(o.description); player = o.name; }
      if (!side || !player || o.point == null || o.price == null) continue;
      const p = (out.players[normName(player)] = out.players[normName(player)] || {});
      const l = (p[String(Number(o.point))] = p[String(Number(o.point))] || {});
      l[side as Side] = Number(o.price);
    }
  }
  return out;
}

export const ALT_SHARED_FRESH_MIN = 30;   // a ladder pulled this recently on any device (or by any access code) is reused
/** pull one alt market for one game (costs credits: about 1 when DraftKings posts it). Returns the pull and credits left.
    2026-12-26: a ladder of the same game and market pulled in the last ALT_SHARED_FRESH_MIN minutes, on any device or
    by any access code, is reused instead (shared: true, no credits). */
export async function fetchAlt(sportKey: string, eventId: string, market: string, date: string) {
  const shared = await latestSharedPull(eventId, `alt:${market}`, new Date(Date.now() - ALT_SHARED_FRESH_MIN * 60000).toISOString());
  if (shared) {
    try { return { pull: parseAlt(await fetchServerPull(shared.id), market, shared.capturedAt, date), remaining: null, shared: true }; }
    catch { /* fall through to a real pull */ }
  }
  const r = await oddsProxyFetch(`/sports/${sportKey}/events/${eventId}/odds`, `regions=us&markets=${market}&oddsFormat=american&bookmakers=${DK}`);
  const remaining = r.headers.get("x-requests-remaining");
  if (!r.ok) throw new Error(`odds ${r.status}`);
  const data = await r.json();
  return { pull: parseAlt(data, market, new Date().toISOString(), date), remaining: remaining != null ? Number(remaining) : null, shared: false };
}

/* ---- one line's price ---- */
export interface LinePrice { odds: number | null; text: string; src: "typed" | "board" | "alt" | null; fromBoard: any | null; at: string | null }
export interface PriceCtx { sport: string; date: string; pid: string; name: string; gamePk: string; market: string }
/** typed > the Board's play at that line > the alt pull */
export function linePrice(c: PriceCtx, side: Side, line: number, boardEntry: any | null): LinePrice {
  const t = typed[typedKey(c.sport, c.pid, c.market, side, line, c.date)];
  if (t != null && t !== "") { const o = parseOdds(t); return { odds: o, text: t, src: "typed", fromBoard: boardEntry && o === Number(boardEntry.odds) ? boardEntry : null, at: null }; }
  if (boardEntry) return { odds: Number(boardEntry.odds), text: fmt(Number(boardEntry.odds)), src: "board", fromBoard: boardEntry, at: boardEntry.pricedAt || null };
  const pull = getAlt(c.sport, c.date, c.gamePk, c.market), pl = playerLines(pull, c.name), x = pl && pl[String(Number(line))];
  const o = x ? x[side] : undefined;
  if (o != null) return { odds: o, text: fmt(o), src: "alt", fromBoard: null, at: pull!.at };
  return { odds: null, text: "", src: null, fromBoard: null, at: null };
}
const fmt = (o: number) => (o > 0 ? `+${o}` : String(o));

/** the alt lines a pull has for a player and side (to add them to the ladder) */
export function altLines(c: PriceCtx, side: Side): number[] {
  const pl = playerLines(getAlt(c.sport, c.date, c.gamePk, c.market), c.name);
  return pl ? Object.entries(pl).filter(([, v]) => v[side] != null).map(([l]) => Number(l)) : [];
}

const lineStr = (l: number) => String(Number(l.toFixed(1)));
/** a tracked-bet entry for a line the Board doesn't have (typed or alt price) */
export function labEntry(s: { gamePk: string; game: string; pid: string; name: string; gameTimeIso?: string | null }, market: string, side: Side, line: number, odds: number, real: number | null, avg: number | null, p: LinePrice, note: string) {
  const dec = odds > 0 ? 1 + odds / 100 : 1 + 100 / -odds;
  return {
    id: `${s.gamePk}-${s.pid}-${market}-${lineStr(line)}-${side}-lab`, gamePk: s.gamePk, game: s.game, playerId: s.pid, name: s.name, gameTimeIso: s.gameTimeIso || null,
    type: market, line: lineStr(line), side, odds, book: DK, modelP: real, rawModelP: null, novig: null, proj: avg, ev: real == null ? null : real * dec - 1,
    pricedAt: p.src === "alt" ? p.at : new Date().toISOString(), priceSrc: p.src, labNote: note,
  };
}

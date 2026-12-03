/* Picks Optimizer: send a split to tracking. Straights become tracked bets in their sport (My bets), each
   combo ticket becomes a tracked parlay (each round-robin ticket is its own parlay, the way DK grades it).
   Every record carries the optimizer's probability and source and one group id per send, so the card can be
   graded as a whole later. */
import { betFromEntry } from "../core/live";
import { suggestedUnits } from "../core/math";
import { setSportBets } from "../hub/useHubBets";
import { HUB_SPORTS } from "../hub/sports";
import { combineLegs, makeLeg } from "../parlay/model";
import { trackParlay } from "../parlay/store";
import { getBets } from "../core/betStore";
import type { Ticket } from "./engine";
import type { PoolPick } from "./picks";

export interface TrackLeg { pick: PoolPick; p: number; source: string }
export interface TrackSummary { straights: number; parlays: number; skipped: number; units: number }

export function trackTickets(tickets: Ticket[], legs: Map<string, TrackLeg>, date: string): TrackSummary {
  const group = `opt_${Date.now()}`;
  const out: TrackSummary = { straights: 0, parlays: 0, skipped: 0, units: 0 };
  const at = new Date().toISOString();
  for (const t of tickets) {
    if (t.legIds.length === 1) {
      const l = legs.get(t.legIds[0]!)!;
      const hs = HUB_SPORTS.find((s) => s.id === l.pick.sportId)!;
      const e = l.pick.raw;
      const rec = { ...betFromEntry(e, date, t.stake, suggestedUnits(e.modelP, Number(e.odds)), l.pick.live), optP: l.p, optSource: l.source, optGroup: group,
        ...(l.pick.labNote ? { source: "trend", trendNote: l.pick.labNote } : {}) };
      if (getBets(hs.sport).some((b: { key: string }) => b.key === rec.key)) { out.skipped++; continue; }
      setSportBets(hs.id, (prev: { key: string }[]) => (prev.some((b) => b.key === rec.key) ? prev : [rec, ...prev]));
      if (hs.sport.storage.snapshots) void hs.sport.storage.snapshots.recordBet(hs.id, e, rec.key, { date, at });
      out.straights++; out.units += t.stake;
      continue;
    }
    const pl = t.legIds.map((id) => {
      const l = legs.get(id)!;
      return { ...makeLeg(l.pick.sportId, { ...l.pick.raw, source: "optimizer", date, loggedAt: at, modelP: l.p, gameTimeIso: l.pick.gameTimeIso }), optSource: l.source, optGroup: group,
        ...(l.pick.labNote ? { trendNote: l.pick.labNote } : {}) };
    });
    trackParlay({ legs: pl, ...combineLegs(pl) }, t.stake);
    out.parlays++; out.units += t.stake;
  }
  return out;
}

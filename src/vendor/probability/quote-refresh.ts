import type { Result, Sport } from "./types.js";
import { fail, isToken, ok, timestampMs } from "./validate.js";

export interface RefreshQuote {
  readonly selectionId: string;
  readonly sport: Sport;
  readonly eventId: string;
  readonly startAt: string;
  readonly sportsbookId: string;
  readonly market: string;
  readonly observedAt: string | null;
  readonly isLive: boolean;
}

export interface RefreshRequest {
  readonly sport: Sport;
  readonly eventId: string;
  readonly sportsbooks: readonly string[];
  readonly markets: readonly string[];
  readonly selectionIds: readonly string[];
}
export interface QuoteRefreshPlan {
  readonly rows: readonly { readonly selectionId: string; readonly eventId: string; readonly sportsbookId: string; readonly status: "fresh" | "stale" | "missing" | "started";
    readonly ageMs: number | null }[];
  readonly requests: readonly RefreshRequest[];
  readonly estimatedCredits: number | null;
}

/** Plans pregame requests. This pure function does not access a provider or spend credits. */
export function planCardQuoteRefresh(quotes: readonly RefreshQuote[], options: {
  readonly asOf: string;
  readonly maxQuoteAgeMs: number;
  readonly estimatedCreditsPerEvent?: number;
}): Result<QuoteRefreshPlan> {
  const asOf = timestampMs(options?.asOf);
  if (asOf === null) return fail("invalid-time", "Quote planning requires an explicit evaluation time.");
  const { maxQuoteAgeMs, estimatedCreditsPerEvent } = options;
  if (!Array.isArray(quotes) || !Number.isSafeInteger(maxQuoteAgeMs) || maxQuoteAgeMs < 0 ||
      (estimatedCreditsPerEvent !== undefined && (!Number.isFinite(estimatedCreditsPerEvent) || estimatedCreditsPerEvent < 0))) {
    return fail("invalid-policy", "Supply valid age and estimated credit settings.");
  }
  const seen = new Set<string>();
  const rows: QuoteRefreshPlan["rows"][number][] = [];
  const targets = new Map<string, { sport: Sport; eventId: string; selectionIds: Set<string>; markets: Set<string>; sportsbooks: Set<string> }>();
  const eventStarts = new Map<string, number>();
  for (const quote of quotes as readonly RefreshQuote[]) {
    if (!quote || !["NBA", "NHL", "NFL", "MLB"].includes(quote.sport) ||
        ![quote.selectionId, quote.eventId, quote.sportsbookId, quote.market].every(isToken) ||
        typeof quote.isLive !== "boolean") return fail("invalid-identity", "Each refresh target needs canonical event, market, selection and sportsbook identifiers.");
    const key = JSON.stringify([quote.sport, quote.eventId]);
    const rowKey = JSON.stringify([key, quote.selectionId, quote.sportsbookId]);
    if (seen.has(rowKey)) return fail("invalid-identity", "Duplicate event, selection and book refresh input.");
    seen.add(rowKey);
    const startAt = timestampMs(quote.startAt);
    const observedAt = quote.observedAt === null ? null : timestampMs(quote.observedAt);
    if (startAt === null || (quote.observedAt !== null && observedAt === null) ||
        (observedAt !== null && observedAt > asOf) || (eventStarts.has(key) && eventStarts.get(key) !== startAt)) {
      return fail("invalid-time", "Quote times must be coherent and known observations cannot be in the future.");
    }
    eventStarts.set(key, startAt);
    const ageMs = observedAt === null ? null : asOf - observedAt;
    const status = startAt <= asOf || quote.isLive ? "started" : ageMs === null ? "missing"
      : ageMs > maxQuoteAgeMs ? "stale" : "fresh";
    rows.push({ selectionId: quote.selectionId, eventId: quote.eventId, sportsbookId: quote.sportsbookId, status, ageMs });
    if (status !== "missing" && status !== "stale") continue;
    const target = targets.get(key) ?? { sport: quote.sport, eventId: quote.eventId,
      selectionIds: new Set<string>(), markets: new Set<string>(), sportsbooks: new Set<string>() };
    target.selectionIds.add(quote.selectionId);
    target.markets.add(quote.market);
    target.sportsbooks.add(quote.sportsbookId);
    targets.set(key, target);
  }
  const requests = [...targets.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, target]) => ({
    sport: target.sport, eventId: target.eventId, selectionIds: [...target.selectionIds].sort(),
    markets: [...target.markets].sort(), sportsbooks: [...target.sportsbooks].sort(),
  }));
  const estimate = estimatedCreditsPerEvent === undefined ? null : estimatedCreditsPerEvent * requests.length;
  return Number.isFinite(estimate) || estimate === null
    ? ok({ rows, requests, estimatedCredits: estimate })
    : fail("arithmetic-overflow", "Estimated refresh total exceeds numeric range.");
}

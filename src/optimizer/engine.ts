/* Picks Optimizer: the bridge to the shared probability engine (src/vendor/probability, ChatGPT's
   edge-finder-probability v1.4.0, vendored unchanged).

   Three jobs:
     1. Identity: a board play becomes a package selection (sport, game, market, subject, side, line, DK rules).
     2. The app's probability: the package's source policy picks it (selectProbabilitySource, DEFAULT_POLICY):
          NBA: cross-book consensus when at least two other books price the line, else DraftKings no-vig
          NFL / NHL / MLB: DraftKings no-vig
        The board's own production number never outranks these: no model is "validated" under the promotion
        gate yet (MODEL_GOVERNANCE.md), so the package will not use it automatically. It is shown next to the
        pick, and "my %" can override any pick.
     3. Final numbers: the chosen split is rebuilt as real tickets (straights, every round-robin ticket, the
        parlay) and evaluated by analyzeCard: exact when the card is small enough, otherwise exact expected
        profit plus seeded sampled risk with 95% intervals.

   Population: all legs play (DK voids a leg whose player sits; that is the population our prices and data
   describe). Picks are from different games and treated as independent ("assume-independent"). */
import {
  analyzeCard, identifyQuote, identifySelection, planCardQuoteRefresh, selectProbabilitySource, toDecimalOdds,
  type Allocation, type AllPlayInput, type CardAnalysis, type MarketQuote, type ProbabilitySource, type Result,
  type SelectionIdentity, type Sport, type WagerDefinition, type RefreshQuote, generateCombinations,
} from "../vendor/probability/index";
import type { Family, FamilyStake } from "./structure";

export const DK = "draftkings";
export const SETTLE_RULE = { settlementRuleId: "dk-2025-08-18", ruleVersion: "1" } as const;
export const ANALYSIS_SAMPLES = 20000;
export const ANALYSIS_SEED = 20261201;
const SIM_WORK = 40_000_000;

/** what the optimizer needs from one board play */
export interface PickInput {
  /** stable id (the board entry id) */
  id: string;
  sport: Sport;
  gamePk: string;
  game: string;
  subject: string;
  /** market name as the board shows it ("Points", "Spread") */
  market: string;
  side: string;
  line: number | null;
  /** price at the book (American) */
  odds: number;
  book: string;
  /** observation time of the book's price (Odds API last_update), ISO */
  quoteAt: string | null;
  /** when the app pulled and priced it, ISO */
  pricedAt: string | null;
  /** the book's own no-vig probability (decisive) */
  novig: number | null;
  /** how novig was made: "two-way" or "one-sided" */
  novigMethod: "two-way" | "one-sided";
  consensusP: number | null;
  consensusBooks: string[];
  /** the board's production probability and where it came from */
  boardP: number | null;
  boardLabel: string;
  live: boolean;
}
export interface AppProbability {
  p: number | null;
  kind: "consensus" | "book-no-vig" | "none";
  label: string;
  detail: string;
}

/* ---------------- identity ---------------- */
const token = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, "-").toLowerCase() || "na";
export const iso = (t: string | null | undefined): string | null => {
  if (!t) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
export function selectionOf(p: PickInput): Result<SelectionIdentity> {
  return identifySelection({
    sport: p.sport, eventId: token(p.gamePk), marketType: token(p.market), subjectId: token(p.subject),
    period: "full-game", statisticScope: "book-default", side: token(p.side),
    ...(p.line != null && Number.isFinite(p.line) ? { line: p.line } : {}), ...SETTLE_RULE,
  });
}
function quoteOf(p: PickInput, sel: SelectionIdentity): Result<MarketQuote> {
  return identifyQuote({
    selectionId: sel.selectionId, status: "observed", sportsbookId: p.book || DK, odds: { format: "american", value: p.odds },
    observedAt: observedAt(p), isLive: p.live,
  });
}
const observedAt = (p: PickInput) => iso(p.quoteAt) || iso(p.pricedAt) || new Date(0).toISOString();
const generatedAt = (p: PickInput) => {
  const a = iso(p.pricedAt), o = observedAt(p);
  return a && Date.parse(a) >= Date.parse(o) ? a : o;
};
const decisive = (win: number) => ({ kind: "conditional" as const, conditioning: "given-decisive-outcome" as const, outcomes: { win, loss: 1 - win, push: 0, void: 0 } });

/* ---------------- the app's probability (package source policy) ---------------- */
export function appProbability(p: PickInput): AppProbability {
  const none = (detail: string): AppProbability => ({ p: null, kind: "none", label: "No market price", detail });
  const sel = selectionOf(p);
  if (sel.status !== "ok") return none(sel.diagnostics.map((d) => d.message).join(" "));
  const quote = quoteOf(p, sel.value);
  if (quote.status !== "ok") return none(quote.diagnostics.map((d) => d.message).join(" "));
  const gen = generatedAt(p), obs = observedAt(p);
  const sources: ProbabilitySource[] = [];
  if (p.novig != null && p.novig > 0 && p.novig < 1) {
    sources.push({
      sourceId: "book-no-vig", selectionId: sel.value.selectionId, kind: "selected-book-no-vig", estimate: decisive(p.novig),
      generatedAt: gen, validationStatus: "provisional", quality: "usable", dataQualityFlags: [],
      referenceBooks: [{ sportsbookId: quote.value.sportsbookId!, observedAt: obs }],
      devigMethod: p.novigMethod === "one-sided" ? "one-sided-gamma" : "two-way-multiplicative", selectedQuoteId: quote.value.quoteId,
    });
  }
  if (p.consensusP != null && p.consensusP > 0 && p.consensusP < 1 && p.consensusBooks.length) {
    sources.push({
      sourceId: "consensus", selectionId: sel.value.selectionId, kind: "cross-book-consensus", estimate: decisive(p.consensusP),
      generatedAt: gen, validationStatus: "provisional", quality: "usable",
      // each book's own observation time is not kept yet: the pull time stands in for all of them
      dataQualityFlags: ["book-times-from-pull"],
      referenceBooks: [...new Set(p.consensusBooks)].map((b) => ({ sportsbookId: b, observedAt: gen })),
      devigMethod: "two-way-multiplicative-mean",
    });
  }
  if (!sources.length) return none("This market has no no-vig price to start from. Enter your own %.");
  // as of the pull: freshness against the clock is shown separately (price age), so an older pull still prices
  const pick = selectProbabilitySource(sel.value, sources, { asOf: gen, mode: "auto", selectedQuote: quote.value });
  if (pick.status !== "ok") return none(pick.diagnostics.map((d) => d.message).join(" "));
  const src = pick.value.source;
  const win = src.estimate.outcomes.win ?? null;
  if (src.kind === "cross-book-consensus") {
    return { p: win, kind: "consensus", label: "Market consensus", detail: `Average no-vig price of ${src.referenceBooks!.length} other books at this line` };
  }
  return { p: win, kind: "book-no-vig", label: p.novigMethod === "one-sided" ? "DK no-vig (one-sided)" : "DK no-vig",
    detail: `${bookName(p.book)}'s own price with the vig removed${p.sport === "NBA" ? " (fewer than 2 other books price this line)" : ""}` };
}
export const bookName = (b: string) => (b === DK || !b ? "DraftKings" : b.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));

/* ---------------- tickets ---------------- */
export interface CardLeg { pick: PickInput; p: number; selection: SelectionIdentity }
export interface Ticket { wagerId: string; family: Family; legIds: string[]; stake: number; decimal: number }

/** the real tickets behind a family split, with each ticket's stake and (theoretical) price */
export function ticketsFor(legs: CardLeg[], stakes: FamilyStake[]): Ticket[] {
  const byId = new Map(legs.map((l) => [l.pick.id, l]));
  const out: Ticket[] = [];
  for (const fs of stakes) {
    const f = fs.family;
    if (f.kind === "straight") {
      const l = byId.get(f.legIds[0]!)!;
      out.push({ wagerId: `S|${l.pick.id}`, family: f, legIds: [l.pick.id], stake: fs.perTicket, decimal: dec(l.pick.odds) });
      continue;
    }
    const combos = generateCombinations(f.legIds, f.size, 100000);
    if (combos.status !== "ok") throw new Error("Too many tickets.");
    for (const ids of combos.value) {
      const d = ids.reduce((a, id) => a * dec(byId.get(id)!.pick.odds), 1);
      out.push({ wagerId: `${f.key}|${ids.join("+")}`, family: f, legIds: [...ids], stake: fs.perTicket, decimal: d });
    }
  }
  return out;
}
const dec = (american: number) => { const r = toDecimalOdds({ format: "american", value: american }); return r.status === "ok" ? r.value : NaN; };

function wagerOf(t: Ticket, byId: Map<string, CardLeg>): WagerDefinition {
  const legPrice = (l: CardLeg) => ({
    status: "confirmed" as const, odds: { format: "american" as const, value: l.pick.odds }, sportsbookId: l.pick.book || DK, observedAt: observedAt(l.pick),
  });
  if (t.legIds.length === 1) {
    const l = byId.get(t.legIds[0]!)!;
    return { wagerId: t.wagerId, selectionIds: [l.selection.selectionId], price: legPrice(l), settlement: { kind: "ordinary-straight", ...SETTLE_RULE } };
  }
  const legs = t.legIds.map((id) => byId.get(id)!);
  return {
    wagerId: t.wagerId, selectionIds: legs.map((l) => l.selection.selectionId),
    // DK shows a rounded parlay price; the exact product of the leg prices is what it pays
    price: { status: "theoretical", odds: { format: "decimal", value: t.decimal } },
    settlement: { kind: "multiplicative-parlay", ...SETTLE_RULE, legPrices: legs.map((l) => ({ selectionId: l.selection.selectionId, price: legPrice(l) })) },
  };
}

/** the package's evaluation of a split: exact, or exact EV plus sampled risk */
export function analyzeSplit(legs: CardLeg[], stakes: FamilyStake[], asOf = new Date().toISOString()): Result<CardAnalysis> & { tickets?: Ticket[] } {
  const tickets = ticketsFor(legs, stakes);
  if (!tickets.length) return { status: "unavailable", diagnostics: [{ code: "invalid-allocation", message: "Nothing is staked." }] };
  const byId = new Map(legs.map((l) => [l.pick.id, l]));
  const used = new Set(tickets.flatMap((t) => t.legIds));
  const selections: AllPlayInput[] = legs.filter((l) => used.has(l.pick.id)).map((l) => ({
    selection: l.selection, estimate: decisive(l.p), pushGivenAllPlay: 0, voidGivenAllPlay: 0,
  }));
  const wagers = tickets.map((t) => wagerOf(t, byId));
  const allocations: Allocation[] = tickets.map((t) => ({ wagerId: t.wagerId, stake: t.stake }));
  // the engine caps simulation work at 40M (sample x ticket-leg) steps; big round robins get fewer samples
  const work = tickets.reduce((a, t) => a + t.legIds.length, 0) + 4 * selections.length;
  const samples = Math.max(100, Math.min(ANALYSIS_SAMPLES, Math.floor(SIM_WORK / work / 1000) * 1000));
  const r = analyzeCard({ kind: "all-legs-play", basis: "assume-individual-conditions-represent-cohort", selections }, wagers, allocations,
    { asOf, crossEvent: "assume-independent", simulation: { samples, seed: ANALYSIS_SEED } });
  return { ...r, tickets };
}

/** headline numbers from either analysis method, in one shape */
export interface Headline {
  method: "exact" | "sampled";
  stake: number;
  ev: number;
  roi: number;
  pProfit: number;
  pProfitCI: [number, number] | null;
  pTotalLoss: number;
  pTotalLossCI: [number, number] | null;
  median: number;
  sd: number;
  samples?: number;
}
export function headline(a: CardAnalysis): Headline {
  if (a.method === "exact") {
    const m = a.metrics;
    return { method: "exact", stake: m.deployedStake, ev: m.expectedProfit, roi: m.expectedRoi, pProfit: m.probabilityOfProfit, pProfitCI: null,
      pTotalLoss: m.probabilityOfTotalLoss, pTotalLossCI: null, median: m.medianProfit, sd: m.profitStdDev };
  }
  const r = a.risk;
  return { method: "sampled", stake: a.deployedStake, ev: a.expectedProfit, roi: a.expectedRoi,
    pProfit: r.probabilityOfProfit.estimate, pProfitCI: [r.probabilityOfProfit.lower, r.probabilityOfProfit.upper],
    pTotalLoss: r.probabilityOfTotalLoss.estimate, pTotalLossCI: [r.probabilityOfTotalLoss.lower, r.probabilityOfTotalLoss.upper],
    median: r.medianProfit, sd: r.profitStdDev, samples: r.samples };
}

/* ---------------- price freshness ---------------- */
export const MAX_QUOTE_AGE_MS = 30 * 60 * 1000;   // the package policy's market age limit
export const CREDITS_PER_GAME = 9;
export interface Freshness {
  byId: Map<string, { status: "fresh" | "stale" | "missing" | "started" | "unknown"; ageMs: number | null }>;
  /** games to re-pull, grouped by sport */
  games: { sport: Sport; gamePk: string }[];
  credits: number;
}
/** which picks' prices are older than the policy allows, and what a re-pull would cost (planCardQuoteRefresh) */
export function freshness(picks: (PickInput & { gameTimeIso: string | null })[], asOf = new Date().toISOString()): Freshness {
  const byId: Freshness["byId"] = new Map();
  const quotes: { id: string; q: RefreshQuote }[] = [];
  for (const p of picks) {
    const sel = selectionOf(p);
    const start = iso(p.gameTimeIso);
    if (sel.status !== "ok" || !start) { byId.set(p.id, { status: "unknown", ageMs: null }); continue; }
    const obs = iso(p.pricedAt) || iso(p.quoteAt);
    quotes.push({ id: p.id, q: { selectionId: sel.value.selectionId, sport: p.sport, eventId: sel.value.eventId, startAt: start, sportsbookId: p.book || DK,
      market: sel.value.marketType, observedAt: obs && Date.parse(obs) <= Date.parse(asOf) ? obs : null, isLive: p.live } });
  }
  const plan = planCardQuoteRefresh(quotes.map((x) => x.q), { asOf, maxQuoteAgeMs: MAX_QUOTE_AGE_MS, estimatedCreditsPerEvent: CREDITS_PER_GAME });
  if (plan.status !== "ok") { for (const x of quotes) byId.set(x.id, { status: "unknown", ageMs: null }); return { byId, games: [], credits: 0 }; }
  plan.value.rows.forEach((r, i) => byId.set(quotes[i]!.id, { status: r.status, ageMs: r.ageMs }));
  const games = plan.value.requests.map((r) => ({ sport: r.sport, gamePk: picks.find((p) => selectionOf(p).status === "ok" && token(p.gamePk) === r.eventId)?.gamePk ?? r.eventId }));
  return { byId, games, credits: plan.value.estimatedCredits ?? 0 };
}

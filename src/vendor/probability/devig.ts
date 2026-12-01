import { identifyQuote, validateSelection } from "./identity.js";
import { breakEven } from "./odds.js";
import type { MarketQuote, Result, SelectionIdentity } from "./types.js";
import { fail, ok, timestampMs } from "./validate.js";

export interface QuotedSide {
  readonly selection: SelectionIdentity;
  readonly quote: MarketQuote;
}

export interface NoVigPair {
  readonly method: "multiplicative-v1";
  readonly conditioning: "given-decisive-outcome";
  readonly sides: readonly [
    { readonly selectionId: string; readonly quoteId: string; readonly win: number },
    { readonly selectionId: string; readonly quoteId: string; readonly win: number },
  ];
  readonly overround: number;
}

/** Adapter attests that the two observed prices came from a single complete market snapshot. */
export function devigTwoWay(
  first: QuotedSide,
  second: QuotedSide,
  market: "same-proposition-pair" | "verified-two-way-winner" = "same-proposition-pair",
): Result<NoVigPair> {
  if (!first || !second || !["same-proposition-pair", "verified-two-way-winner"].includes(market)) return fail("invalid-market", "Two observed complementary quotes are required.");
  for (const { selection, quote } of [first, second]) {
    const identity = validateSelection(selection);
    if (identity.status !== "ok") return identity;
    const rebuilt = identifyQuote(quote);
    if (rebuilt.status !== "ok") return rebuilt;
    if (quote.quoteId !== rebuilt.value.quoteId || quote.selectionId !== selection.selectionId || quote.status !== "observed") {
      return fail("invalid-market", "Each quote must be observed and match its selection and quote IDs.");
    }
  }
  const { selection: a, quote: aq } = first;
  const { selection: b, quote: bq } = second;
  const pair = [a.side, b.side].sort().join("/");
  const sameProposition = a.propositionId === b.propositionId &&
    (pair === "over/under" || pair === "no/yes");
  const winner = market === "verified-two-way-winner" && a.sport === b.sport && a.eventId === b.eventId &&
    a.marketType === b.marketType && a.period === b.period && a.statisticScope === b.statisticScope &&
    a.subjectId !== b.subjectId && a.side === "win" && b.side === "win" && a.line === undefined;
  if ((!sameProposition && !winner) || a.selectionId === b.selectionId || a.line !== b.line ||
      a.settlementRuleId !== b.settlementRuleId || a.ruleVersion !== b.ruleVersion ||
      aq.sportsbookId !== bq.sportsbookId || aq.isLive !== bq.isLive ||
      timestampMs(aq.observedAt) !== timestampMs(bq.observedAt)) {
    return fail("invalid-market", "The prices must cover opposite decisive outcomes at the same line, book, observation and grading rules.");
  }
  if (aq.status !== "observed" || bq.status !== "observed") return fail("invalid-market", "Two prices are required.");
  const pa = breakEven(aq.odds);
  const pb = breakEven(bq.odds);
  if (pa.status !== "ok") return pa;
  if (pb.status !== "ok") return pb;
  const mass = pa.value.value + pb.value.value;
  return ok({
    method: "multiplicative-v1",
    conditioning: "given-decisive-outcome",
    sides: [
      { selectionId: a.selectionId, quoteId: aq.quoteId, win: pa.value.value / mass },
      { selectionId: b.selectionId, quoteId: bq.quoteId, win: pb.value.value / mass },
    ],
    overround: mass - 1,
  });
}

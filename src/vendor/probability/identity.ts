import type { MarketQuote, QuoteInput, Result, SelectionIdentity, SelectionInput } from "./types.js";
import { toDecimalOdds } from "./odds.js";
import { fail, isToken, ok, timestampMs } from "./validate.js";

export function identifySelection(input: SelectionInput): Result<SelectionIdentity> {
  if (!input || !["NBA", "NFL", "NHL", "MLB"].includes(input.sport) ||
      ![input.eventId, input.marketType, input.subjectId, input.period, input.statisticScope,
        input.side, input.settlementRuleId, input.ruleVersion].every(isToken) ||
      (input.line !== undefined && !Number.isFinite(input.line))) {
    return fail("invalid-identity", "Use canonical identifiers and a finite line when applicable.");
  }
  const propositionId = JSON.stringify(["proposition-v1", input.sport, input.eventId, input.marketType,
    input.subjectId, input.period, input.statisticScope]);
  const selectionId = JSON.stringify(["selection-v1", propositionId, input.side, input.line ?? null,
    input.settlementRuleId, input.ruleVersion]);
  return ok({ ...input, propositionId, selectionId });
}

export function validateSelection(selection: SelectionIdentity | undefined): Result<SelectionIdentity> {
  if (!selection) return fail("invalid-identity", "A canonical selection is required.");
  const identity = identifySelection(selection);
  if (identity.status !== "ok") return identity;
  return selection.selectionId === identity.value.selectionId && selection.propositionId === identity.value.propositionId
    ? ok(selection) : fail("invalid-identity", "Selection and proposition IDs must match the canonical fields.");
}

export function identifyQuote(input: QuoteInput): Result<MarketQuote> {
  if (!input || !isToken(input.selectionId) || typeof input.isLive !== "boolean" ||
      !["observed", "manual", "theoretical", "stale", "unavailable"].includes(input.status) ||
      (input.sportsbookId !== undefined && !isToken(input.sportsbookId)) ||
      (["observed", "stale"].includes(input.status) && !isToken(input.sportsbookId))) {
    return fail("invalid-identity", "A quote requires a selection, live status and applicable sportsbook identity.");
  }
  const time = timestampMs(input.observedAt);
  if (time === null) return fail("invalid-time", "Use an ISO UTC observation timestamp.");
  let price: number | null = null;
  if (input.status !== "unavailable") {
    const decimal = toDecimalOdds(input.odds);
    if (decimal.status !== "ok") return decimal;
    price = decimal.value;
  } else if (input.odds !== undefined) {
    return fail("invalid-odds", "An unavailable quote cannot carry a price.");
  }
  // Observed and stale are two labels for the same preserved observation.
  const origin = input.status === "stale" ? "observed" : input.status;
  const quoteId = JSON.stringify(["quote-v1", input.selectionId, input.sportsbookId ?? null,
    time, price, input.isLive, origin]);
  return ok({ ...input, quoteId });
}

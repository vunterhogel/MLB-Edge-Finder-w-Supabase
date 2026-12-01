import { toAmericanOdds, toDecimalOdds } from "./odds.js";
import { OUTCOMES, type Diagnostic, type Outcome, type Result } from "./types.js";
import type { PayoffBasis, ReducedPrice, SettlementCell, TicketPrice, WagerDefinition } from "./portfolio-types.js";
import { fail, isToken, ok, timestampMs } from "./validate.js";

type PriceValue =
  | { readonly status: "priced"; readonly decimal: number; readonly basis: "confirmed" | "manual" | "theoretical"; readonly sportsbookId?: string }
  | { readonly status: "unavailable" | "incompatible" };
type PreparedWager = (outcomes: readonly Outcome[]) => Result<SettlementCell>;

function readPrice(price: TicketPrice): Result<PriceValue> {
  if (!price) return fail("invalid-wager", "Ticket pricing requires an explicit status.");
  switch (price.status) {
    case "unavailable":
    case "incompatible": return ok({ status: price.status });
    case "confirmed":
      if (!isToken(price.sportsbookId) || timestampMs(price.observedAt) === null ||
          (price.quoteId !== undefined && !isToken(price.quoteId))) {
        return fail("invalid-wager", "Confirmed pricing requires a book, an observation timestamp and a valid quote ID if supplied.");
      }
      // Confirmed and analytical prices use the same odds conversion.
    case "manual":
    case "theoretical": {
      const decimal = toDecimalOdds(price.odds);
      return decimal.status === "ok" ? ok({ status: "priced", decimal: decimal.value, basis: price.status, ...(price.status === "confirmed" ? { sportsbookId: price.sportsbookId } : {}) }) : decimal;
    }
    default: return fail("invalid-wager", "Unknown ticket pricing status.");
  }
}

function validOutcomes(outcomes: readonly Outcome[], count: number): boolean {
  if (!Array.isArray(outcomes) || outcomes.length !== count) return false;
  for (const outcome of outcomes) if (!OUTCOMES.includes(outcome)) return false;
  return true;
}

export function prepareWager(wager: WagerDefinition): Result<PreparedWager> {
  if (!wager || !isToken(wager.wagerId) || !Array.isArray(wager.selectionIds) ||
      wager.selectionIds.length === 0 || !wager.selectionIds.every(isToken) ||
      new Set(wager.selectionIds).size !== wager.selectionIds.length) {
    return fail("invalid-wager", "A wager requires an ID and one or more unique selection IDs.");
  }
  const { settlement: rule, selectionIds } = wager;
  if (!rule || !isToken(rule.settlementRuleId) || !isToken(rule.ruleVersion)) {
    return fail("invalid-settlement", "Wager settlement requires a rule ID and version.");
  }
  const full = readPrice(wager.price);
  if (full.status !== "ok") return full;
  const legPrices = new Map<string, PriceValue>();
  const reduced = new Map<string, PriceValue>();
  const explicit = new Map<string, number>();
  switch (rule.kind) {
    case "ordinary-straight":
      if (selectionIds.length !== 1) return fail("invalid-settlement", "An ordinary straight requires exactly one selection.");
      break;
    case "multiplicative-parlay":
      if (selectionIds.length < 2 || !Array.isArray(rule.legPrices) || rule.legPrices.length !== selectionIds.length) {
        return fail("invalid-settlement", "A multiplicative parlay requires one explicit pricing record per leg.");
      }
      for (const leg of rule.legPrices) {
        if (!leg || !selectionIds.includes(leg.selectionId) || legPrices.has(leg.selectionId)) {
          return fail("invalid-settlement", "Multiplicative leg prices must match the unique ticket selections.");
        }
        const price = readPrice(leg.price);
        if (price.status !== "ok") return price;
        if (full.value.status === "priced" && full.value.sportsbookId && price.value.status === "priced" &&
            price.value.sportsbookId && full.value.sportsbookId !== price.value.sportsbookId) {
          return fail("invalid-settlement", "Confirmed leg pricing must match the full-ticket book.");
        }
        legPrices.set(leg.selectionId, price.value);
      }
      // The all-win price and reduced products must describe the same ordinary product when known.
      if (full.value.status === "priced" && [...legPrices.values()].every(p => p.status === "priced")) {
        let product = 1;
        for (const leg of legPrices.values()) if (leg.status === "priced") product *= leg.decimal;
        if (!Number.isFinite(product)) return fail("arithmetic-overflow", "Multiplicative full-ticket price exceeds numeric range.");
        const roundedAmerican = toAmericanOdds({ format: "decimal", value: product });
    const rounded = roundedAmerican.status === "ok"
      ? toDecimalOdds({ format: "american", value: roundedAmerican.value }) : roundedAmerican;
    const reconciles = Math.abs(full.value.decimal - product) <= 1e-10 * product ||
      (rounded.status === "ok" && Math.abs(full.value.decimal - rounded.value) <= 1e-10 * rounded.value);
    if (!reconciles) {
          return fail("invalid-settlement", "Full price is inconsistent with the multiplicative legs. Use explicit reduced prices for a separately priced ticket.");
        }
      }
      break;
    case "priced-reduction":
      if (selectionIds.length < 2 || !Array.isArray(rule.reducedPrices)) {
        return fail("invalid-settlement", "A priced reduction requires multiple selections and an explicit price table.");
      }
      for (const row of rule.reducedPrices as readonly ReducedPrice[]) {
        if (!row || !validOutcomes(row.outcomes, selectionIds.length) ||
            row.outcomes.includes("loss") || !row.outcomes.includes("win") ||
            !row.outcomes.some(outcome => outcome === "push" || outcome === "void")) {
          return fail("invalid-settlement", "Reduced pricing rows must include winners and at least one push or void.");
        }
        const key = row.outcomes.join(",");
        if (reduced.has(key)) return fail("invalid-settlement", "Duplicate reduced pricing patterns are ambiguous.");
        const price = readPrice(row.price);
        if (price.status !== "ok") return price;
        if (full.value.status === "priced" && full.value.sportsbookId && price.value.status === "priced" &&
            price.value.sportsbookId && full.value.sportsbookId !== price.value.sportsbookId) {
          return fail("invalid-settlement", "Confirmed reduced pricing must match the full-ticket book.");
        }
        reduced.set(key, price.value);
      }
      break;
    case "explicit-cash-table":
      if (!Array.isArray(rule.entries)) return fail("invalid-settlement", "Explicit cash settlement requires a table.");
      for (const row of rule.entries) {
        if (!row || !validOutcomes(row.outcomes, selectionIds.length) ||
            !Number.isFinite(row.grossMultiplier) || row.grossMultiplier < 0 || explicit.has(row.outcomes.join(","))) {
          return fail("invalid-settlement", "Explicit payout rows require unique patterns and finite nonnegative cash multipliers.");
        }
        explicit.set(row.outcomes.join(","), row.grossMultiplier);
      }
      break;
    case "unknown": break;
    default: return fail("invalid-settlement", "Unknown settlement rule kind.");
  }

  const appliedRule = { settlementRuleId: rule.settlementRuleId, ruleVersion: rule.ruleVersion };
  // Copy identifiers at preparation time so the evaluator uses the declared ticket order.
  const ids = [...selectionIds];
  return ok(outcomes => {
    if (!validOutcomes(outcomes, ids.length)) return fail("invalid-settlement", "Supply one recognized outcome per ticket selection.");
    const remainingSelectionIds = ids.filter((_, index) => outcomes[index] === "win" || outcomes[index] === "loss");
    const base = { appliedRule, remainingSelectionIds };
    const paid = (grossMultiplier: number, basis: PayoffBasis): Result<SettlementCell> =>
      ok({ ...base, status: "settled", grossMultiplier, basis });
    const missing = (status: "pricing-required" | "rule-unavailable" | "incompatible", message: string): Result<SettlementCell> => {
      const code = status === "incompatible" ? "incompatible-wager" : status;
      const diagnostic: Diagnostic = { code, message, wagerId: wager.wagerId };
      return ok({ ...base, status, grossMultiplier: null }, [diagnostic]);
    };
    const fromPrice = (price: PriceValue | undefined): Result<SettlementCell> =>
      price?.status === "priced" ? paid(price.decimal, price.basis)
        : price?.status === "incompatible" ? missing("incompatible", "The required price is marked incompatible.")
        : missing("pricing-required", "A payout price for this outcome is required.");

    if (full.value.status === "incompatible") return missing("incompatible", "The wager is marked incompatible.");
    if (rule.kind === "unknown") return missing("rule-unavailable", "Settlement rules for this wager are unresolved.");
    if (rule.kind === "explicit-cash-table") {
      const payout = explicit.get(outcomes.join(","));
      return payout === undefined ? missing("rule-unavailable", "The verified cash table has no row for this outcome.")
        : paid(payout, "explicit-cash-table");
    }
    if (outcomes.includes("loss")) return paid(0, "rule-determined");
    if (!remainingSelectionIds.length) return paid(1, "rule-determined");
    if (remainingSelectionIds.length === ids.length) return fromPrice(full.value);
    if (rule.kind === "priced-reduction") return fromPrice(reduced.get(outcomes.join(",")));
    if (rule.kind !== "multiplicative-parlay") return fail("invalid-settlement", "Ordinary straight cannot have multiple active outcomes.");
    let decimal = 1;
    const prices = remainingSelectionIds.map(id => legPrices.get(id)!);
    if (prices.some(price => price.status === "incompatible")) return missing("incompatible", "A remaining leg price is incompatible.");
    if (prices.some(price => price.status !== "priced")) return missing("pricing-required", "A remaining leg price is unavailable.");
    const books = new Set<string>();
    let basis: PayoffBasis = full.value.status === "priced" && full.value.basis !== "confirmed"
      ? full.value.basis : "calculated-from-confirmed";
    for (const price of prices) {
      if (price.status !== "priced") continue;
      decimal *= price.decimal;
      if (price.sportsbookId) books.add(price.sportsbookId);
      if (price.basis === "theoretical" || (price.basis === "manual" && basis === "calculated-from-confirmed")) basis = price.basis;
    }
    if (!Number.isFinite(decimal)) return fail("arithmetic-overflow", "Reduced payout exceeds numeric range.");
    return paid(decimal, books.size > 1 ? "theoretical" : basis);
  });
}

export function settleWager(wager: WagerDefinition, outcomes: readonly Outcome[]): Result<SettlementCell> {
  const prepared = prepareWager(wager);
  return prepared.status === "ok" ? prepared.value(outcomes) : prepared;
}

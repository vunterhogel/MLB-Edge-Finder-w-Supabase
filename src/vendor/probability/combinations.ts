import { toDecimalOdds } from "./odds.js";
import type { Odds, Result } from "./types.js";
import { fail, isProbability, isToken, ok } from "./validate.js";

export const DEFAULT_MAX_COMBINATIONS = 50_000;

/** Returns combinations in caller-supplied selection order. Pricing and eligibility are separate. */
export function generateCombinations(
  selectionIds: readonly string[], size: number, limit = DEFAULT_MAX_COMBINATIONS,
): Result<readonly (readonly string[])[]> {
  if (!Array.isArray(selectionIds) || !selectionIds.every(isToken) ||
      new Set(selectionIds).size !== selectionIds.length ||
      !Number.isSafeInteger(size) || size < 1 || size > selectionIds.length ||
      !Number.isSafeInteger(limit) || limit < 1) {
    return fail("invalid-portfolio", "Use distinct selections, a valid combination size and a positive generation limit.");
  }
  const n = selectionIds.length;
  const smallerSize = Math.min(size, n - size);
  let count = 1n;
  for (let i = 1; i <= smallerSize; i++) {
    count = count * BigInt(n - smallerSize + i) / BigInt(i);
    if (count > BigInt(limit)) return fail("combination-limit", "Combination count would exceed the configured limit.", "unavailable");
  }

  const indices = Array.from({ length: size }, (_, i) => i);
  const combinations: string[][] = [];
  for (;;) {
    combinations.push(indices.map(index => selectionIds[index]!));
    let position = size - 1;
    while (position >= 0 && indices[position] === n - size + position) position--;
    if (position < 0) return ok(combinations);
    indices[position] = indices[position]! + 1;
    for (let i = position + 1; i < size; i++) indices[i] = indices[i - 1]! + 1;
  }
}

/** Fair win price for a binary cash payoff with any remaining mass fully refunded. */
export function fairCashWinDecimal(win: number, loss: number): Result<number> {
  if (!isProbability(win) || !isProbability(loss) || win + loss > 1) {
    return fail("invalid-probability", "Win and loss must be valid masses with a sum at most one.");
  }
  if (win === 0) return fail("missing-input", "No finite, unique fair win price is identified with zero win mass.", "unavailable");
  const decimal = 1 + loss / win;
  if (!Number.isFinite(decimal)) return fail("arithmetic-overflow", "Fair price exceeds numeric range.", "unavailable");
  return ok(decimal);
}

/** Analytical multiplication of individual prices. Does not quote a ticket. */
export function theoreticalParlayDecimal(legOdds: readonly Odds[]): Result<number> {
  if (!Array.isArray(legOdds) || legOdds.length === 0) {
    return fail("invalid-odds", "A theoretical product requires at least one individual price.");
  }
  let product = 1;
  for (const odds of legOdds) {
    const price = toDecimalOdds(odds);
    if (price.status !== "ok") return price;
    product *= price.value;
    if (!Number.isFinite(product)) return fail("arithmetic-overflow", "Theoretical price exceeds numeric range.");
  }
  return ok(product);
}

import type { Odds, Result } from "./types.js";
import { fail, isProbability, ok } from "./validate.js";

export function toDecimalOdds(odds: Odds): Result<number> {
  if (!odds || !Number.isFinite(odds.value)) return fail("invalid-odds", "Odds must be finite.");
  if (odds.format === "decimal" && odds.value > 1) return ok(odds.value);
  if (odds.format === "american" && Number.isSafeInteger(odds.value) && Math.abs(odds.value) >= 100) {
    return ok(1 + (odds.value > 0 ? odds.value / 100 : 100 / Math.abs(odds.value)));
  }
  return fail("invalid-odds", "Use decimal odds greater than one or integer American odds with magnitude at least 100.");
}

/** Rounded for display; canonical even money is +100. */
export function toAmericanOdds(odds: Odds): Result<number> {
  const decimal = toDecimalOdds(odds);
  if (decimal.status !== "ok") return decimal;
  if (odds.format === "american") return ok(odds.value === -100 ? 100 : odds.value);
  const profit = decimal.value - 1;
  const american = Math.round(profit >= 1 ? profit * 100 : -100 / profit);
  return Number.isSafeInteger(american) ? ok(american === -100 ? 100 : american) : fail("invalid-odds", "American display odds exceed the safe integer range.");
}

export function breakEven(odds: Odds): Result<{
  readonly kind: "raw-implied";
  readonly conditioning: "given-decisive-outcome";
  readonly value: number;
}> {
  const decimal = toDecimalOdds(odds);
  return decimal.status === "ok"
    ? ok({ kind: "raw-implied", conditioning: "given-decisive-outcome", value: 1 / decimal.value })
    : decimal;
}

/** Required unconditional win mass when push and void both refund the stake. */
export function breakEvenWinMass(odds: Odds, decisiveMass: number): Result<number> {
  if (!isProbability(decisiveMass)) return fail("invalid-probability", "Decisive mass must be from 0 to 1.");
  const price = breakEven(odds);
  return price.status === "ok" ? ok(decisiveMass * price.value.value) : price;
}

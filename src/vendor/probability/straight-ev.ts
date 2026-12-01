import { toDecimalOdds } from "./odds.js";
import type { Conditioning, Odds, ProbabilityEstimate, Result } from "./types.js";
import { fail, ok, validateEstimate } from "./validate.js";

/** Net return per unit under ordinary cash settlement, with full refunds for push and void. */
export function straightCashEv(
  odds: Odds, estimate: ProbabilityEstimate, settlement: "push-and-void-refund",
): Result<{ readonly conditioning: Conditioning; readonly netPerUnit: number }> {
  if (settlement !== "push-and-void-refund") return fail("unsupported-settlement", "Ordinary cash refund semantics must be explicit.");
  const price = toDecimalOdds(odds);
  if (price.status !== "ok") return price;
  const check = validateEstimate(estimate);
  if (check.status !== "ok") return check;
  const { win, loss } = estimate.outcomes;
  if (win === null || loss === null) return fail("missing-input", "Expected return requires win and loss mass for the stated conditioning.", "unavailable");
  return ok({ conditioning: estimate.conditioning, netPerUnit: win * (price.value - 1) - loss });
}

import type { JointDistribution, JointMarginal } from "./joint-types.js";
import { validateJointDistribution } from "./joint-validate.js";
import type { PayoffMatrix, SettlementCell, WagerDefinition } from "./portfolio-types.js";
import { prepareWager } from "./settlement.js";
import type { Diagnostic, Outcome, Result } from "./types.js";
import { fail, ok } from "./validate.js";

export const DEFAULT_MAX_PAYOFF_CELLS = 250_000;

export function buildPayoffMatrix(
  distribution: JointDistribution, marginals: readonly JointMarginal[], wagers: readonly WagerDefinition[],
  maxCells = DEFAULT_MAX_PAYOFF_CELLS,
): Result<PayoffMatrix> {
  const coherent = validateJointDistribution(distribution, marginals);
  if (coherent.status !== "ok") return coherent;
  if (!Array.isArray(wagers) || wagers.length === 0 || !Number.isSafeInteger(maxCells) || maxCells < 1) {
    return fail("invalid-portfolio", "Provide one or more wagers and a positive payoff matrix limit.");
  }
  if (wagers.length > Math.floor(maxCells / distribution.scenarios.length)) {
    return fail("payoff-limit", "Payoff matrix would exceed the configured cell limit.", "unavailable");
  }
  const columns = new Map(distribution.selectionIds.map((id, index) => [id, index]));
  const seen = new Set<string>();
  const tickets: { settle: (outcomes: readonly Outcome[]) => Result<SettlementCell>; indices: number[] }[] = [];
  for (const wager of wagers as readonly WagerDefinition[]) {
    const prepared = prepareWager(wager);
    if (prepared.status !== "ok") return prepared;
    if (seen.has(wager.wagerId)) return fail("invalid-wager", "Wager IDs must be unique.", "invalid", wager.wagerId);
    seen.add(wager.wagerId);
    const indices = wager.selectionIds.map(id => columns.get(id));
    if (indices.some(index => index === undefined)) {
      return fail("selection-mismatch", "Wager references a selection absent from the distribution.", "invalid", wager.wagerId);
    }
    tickets.push({ settle: prepared.value, indices: indices.map(index => index!) });
  }
  const rows: PayoffMatrix["rows"][number][] = [];
  const diagnostics: Diagnostic[] = [];
  // A single diagnostic per wager and unavailable status keeps large matrices inspectable.
  const reported = new Set<string>();
  for (const [scenarioIndex, scenario] of distribution.scenarios.entries()) {
    const cells: SettlementCell[] = [];
    for (const [wagerIndex, { settle, indices }] of tickets.entries()) {
      const cell = settle(indices.map(index => scenario.outcomes[index]!));
      if (cell.status !== "ok") return cell;
      cells.push(cell.value);
      if (scenario.probability > 0 && cell.diagnostics.length > 0) {
        const wagerId = wagers[wagerIndex]!.wagerId;
        for (const diagnostic of cell.diagnostics) {
          const key = JSON.stringify([wagerId, diagnostic.code]);
          if (reported.has(key)) continue;
          reported.add(key);
          diagnostics.push({ ...diagnostic, wagerId, scenarioIndex });
        }
      }
    }
    rows.push({ probability: scenario.probability, outcomes: [...scenario.outcomes], cells });
  }
  return ok({
    selectionIds: [...distribution.selectionIds],
    wagers: wagers.map(({ wagerId, selectionIds }) => ({ wagerId, selectionIds: [...selectionIds] })),
    rows,
  }, diagnostics);
}

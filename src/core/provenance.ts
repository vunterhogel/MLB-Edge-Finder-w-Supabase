/* Probability provenance (2026-12-01, phase 0 of the joint plan; contract in MODEL_GOVERNANCE.md).

   Every priced board row says where its probability came from, so the board log, tracked bets, parlay legs and the
   coming Picks Optimizer never treat an unvalidated model probability as a validated one:
     modelVersion   the engine version that projected it
     policy         the probability policy that decided how much of the model's lean is used (PROB_POLICY)
     refSource      the market reference the probability is anchored to:
                      "consensus"       other books' de-vigged prices at the same line, averaged (core/consensus.ts);
                                        only where the sport anchors on it (NBA). NHL / NFL log it without anchoring
                      "book-novig"      the selected book's own two-sided no-vig price
                      "book-onesided"   the selected book's one-sided ("Yes" only) price, power de-vigged
                      "book-implied"    one side only and no de-vig possible: still carries the hold
     ref            that reference probability
     effW           the effective weight on the model's lean: modelP = ref + effW x (raw - ref). 0 = market only
     validation     "pre-registered"  weights under a pre-registered prospective test (NBA v6.5, 12/23 to 1/12)
                    "market-only"     no model weight in production (the lean is still projected, logged, scored)
                    "unvalidated"     a market the engine has no configured weight for: priced at the market
                    "legacy"          weights from before the validation gate (MLB, off-season)
     shadowP        the probability a shadow weight policy would have produced (Option A: NHL v3.4 / NFL v4.3
                    weights), logged so it is scored on the same rows as production without being shown as a flag
     cond           "if-plays": a player prop, void if he doesn't participate (DraftKings II(C)(x)(1)), so the
                    probability is conditional on playing. "game": a game line
     settleRule     id of the sportsbook settlement rules assumed (SETTLE_RULES below)
   None of this changes a probability. It only records how each one was produced. */
import { clamp } from "./math";

export const PROB_POLICY = "policy-2026-12-01-optionA";

/* Settlement rules assumed when a row or bet is graded. Early Exit (DraftKings refunds a prop when the player leaves
   injured inside a window that varies by sport and has changed since launch) is deliberately NOT encoded until the
   current official terms are verified for each sport: rows are graded on the sporting outcome only, and the
   sporting outcome (actualStat) is always stored separately from the settlement result. */
export const SETTLE_RULES = {
  "dk-2025-08-18": {
    book: "draftkings",
    source: "DraftKings House Rules 8.18.25 (MA filing)",
    nonParticipation: "void",          // II(C)(x)(1): a selection that doesn't participate is voided
    parlayVoidLeg: "remove-reprice",   // III: void / push legs removed, odds recalculated on the rest
    sgpVoidLeg: "remove-reprice-at-available", // III: SGP repriced on remaining legs at the odds available
    pushOnIntegerLine: true,
    earlyExit: { status: "not-encoded", note: "Terms vary by sport and window; verify before encoding" },
  },
};
export const DEFAULT_SETTLE_RULE = "dk-2025-08-18";

export type ProbabilityPolicy = {
  id: string;
  // validation status of the production probability for a market
  validation: (type: string, effW: number | null) => string;
  // Option A shadow: the weight the shadow policy would use for a market (null = no shadow), and its label
  shadowKeep?: ((type: string) => number | null) | null;
  // optional: the full shadow probability, for engines whose weight isn't a plain ref + k x lean (NBA's disagreement
  // weight). Takes precedence over shadowKeep.
  shadowFn?: ((e: any, ref: number) => number | null) | null;
  shadowLabel?: string | null;
  // markets priced from a one-sided ("Yes" only) price
  oneSided?: Set<string>;
  isLineType: (type: string) => boolean;
  // false: the consensus is logged but the row stays anchored on its own book's no-vig (NHL, NFL since 2026-12-01)
  consensusAnchor?: boolean;
};

const r4 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : +Number(x).toFixed(4));

// the market reference a row's probability is anchored to
export function refOf(e, policy) {
  // anchored on the consensus only when the consensus step actually re-anchored the row (older rows: fairP present)
  if (e.fairP != null && e.consensusAnchored !== false) return { ref: Number(e.fairP), refSource: "consensus" };
  if (e.novig == null) return { ref: null, refSource: null };
  if (e.devigged) return { ref: Number(e.novig), refSource: "book-novig" };
  if (policy && policy.oneSided && policy.oneSided.has(e.type)) return { ref: Number(e.novig), refSource: "book-onesided" };
  return { ref: Number(e.novig), refSource: "book-implied" };
}

// effective weight on the model's lean, read back off the row (works for every engine's calibration form)
export function effectiveWeight(modelP, rawP, ref) {
  if (modelP == null || rawP == null || ref == null) return null;
  const d = Number(rawP) - ref;
  if (Math.abs(d) < 1e-6) return null;            // no lean: the weight is not identified on this row
  return +clamp((Number(modelP) - ref) / d, 0, 1).toFixed(3);
}

// what the shadow policy would have priced this row at (same anchor as production)
export function shadowProbability(e, policy, ref) {
  if (!policy || e.rawModelP == null || ref == null) return null;
  if (policy.shadowFn) { const p = policy.shadowFn(e, ref); return p == null ? null : clamp(p, 0.001, 0.999); }
  if (!policy.shadowKeep) return null;
  const k = policy.shadowKeep(e.type);
  if (k == null) return null;
  return clamp(ref + k * (Number(e.rawModelP) - ref), 0.001, 0.999);
}

/* Annotate one priced board entry (after the consensus has been applied). Pure: returns a new object. */
export function annotateEntry(e, { policy, modelVersion, quoteAt = null, pricedAt = null }) {
  if (!e || !policy) return e;
  const { ref, refSource } = refOf(e, policy);
  const effW = effectiveWeight(e.modelP, e.rawModelP, ref);
  const shadowP = shadowProbability(e, policy, ref);
  return {
    ...e,
    modelVersion, policy: policy.id, refSource, ref: r4(ref), effW,
    validation: policy.validation(e.type, effW),
    shadowP: r4(shadowP), shadowLabel: shadowP != null ? policy.shadowLabel || null : null,
    cond: policy.isLineType(e.type) ? "game" : "if-plays",
    settleRule: DEFAULT_SETTLE_RULE,
    quoteAt: quoteAt || e.quoteAt || null,
    pricedAt: pricedAt || e.pricedAt || null,
  };
}

/* Canonical identities (ChatGPT's four, joint plan section 6):
     outcomeKey   the underlying sporting result (game + player-or-game-line + market)
     selectionKey a proposition on it (line + side; full game; settled per settleRule)
     quoteKey     one sportsbook price of that selection, at the time the book last updated it
     snapshotId   one stored forecast of it (pull time + selection + book) */
export function outcomeKey(sportId, e) { return `${sportId}|${e.gamePk}|${e.playerId != null && e.playerId !== "" ? e.playerId : "game"}|${e.type}`; }
export function selectionKey(sportId, e) { return `${outcomeKey(sportId, e)}|${e.line ?? ""}|${e.side}`; }
export function quoteKey(sportId, e, book) { return `${selectionKey(sportId, e)}|${book || e.book || ""}|${e.quoteAt || e.pricedAt || ""}`; }

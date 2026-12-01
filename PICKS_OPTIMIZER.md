# Picks optimizer

Hub page `#/optimizer`. You choose the picks; it works out how to bet them: straights, round robins, the full
parlay, or nothing.

## How it works

1. **Picks** come from today's pulled boards, at their latest prices (`src/optimizer/picks.ts`). One pick per
   game, up to 12. The card is saved in this browser.
2. **Probability per pick.** The shared engine's source policy picks it (`selectProbabilitySource`):
   - NBA: market consensus when at least two other books price the line, otherwise DraftKings no-vig.
   - NFL, NHL, MLB: DraftKings no-vig.
   - The board's production number is shown but never used automatically: no model is validated under the
     promotion gate yet (`MODEL_GOVERNANCE.md`).
   - "My %" overrides any pick; "Use board %" copies the board model's numbers in.
   - At market prices alone every pick sits just under break-even (DK's margin), so the optimizer only finds
     bets where you, or the NBA consensus, see a price differently. That's by design.
3. **Search** (`src/optimizer/structure.ts`) over families, not tickets:
   - a straight on each pick
   - a round robin by k (k = 2 to m−1) over a combo set, the same stake on every ticket
   - the full parlay
   The combo set is the best k picks by edge, for every k. A pick priced at another book never goes in a combo.
4. **Objective: grow the bankroll.** Maximize E[log(c·B + profit)], where c is the Kelly fraction and B is
   the bankroll.
   - Safe = 1/8, Balanced = 1/4 (the app's usual sizing), Aggressive = 1/2.
   - Outcomes are enumerated exactly (2^n).
   - The mix depends only on the picks. Style and bankroll set its size, and a budget below that size scales
     the same mix down (never toward long parlays).
   - Every ticket gets at least the minimum ticket stake.
5. **Numbers** (`src/optimizer/engine.ts`): the chosen split and each comparison are rebuilt as real tickets
   and evaluated by the engine's `analyzeCard`. It's exact when small enough. Otherwise expected profit is
   exact and the chances are sampled (seeded, with 95% intervals).
6. **Population:** every leg plays (DK voids a leg whose player sits), and picks from different games are
   independent.
7. **Nothing is left out silently.** Each pick shows its fate (straight, in combos, too thin, no edge), and
   the page lists why picks and combos were left out. That includes the combo stakes the exact optimum wanted
   before the minimum ticket removed them (with 3% edges, round robins get about 0.002u per ticket: a combo's
   best stake is about the product of its legs' straight stakes). "Best parlays from your picks" ranks the best
   combination of each size by EV. It shows the parlay's stake alone, the best stake on top of the
   recommendation, and what adding it does to the card's worth; "Try" opens it in Customize.
8. **Price freshness:** `planCardQuoteRefresh` flags prices older than 30 minutes.
   - "Re-pull" opens the sport's board.
   - The board asks before spending credits (about 9 per game), and the optimizer picks up the new prices.
9. **Tracking:**
   - Straights go to My bets.
   - Each combo ticket becomes a tracked parlay.
   - Every record carries `optP`, `optSource` and one `optGroup` id per send.

## Files

| File | Role |
|---|---|
| `src/vendor/probability/` | ChatGPT's engine v1.4.0, unchanged (see its `VENDOR.md`) |
| `src/optimizer/structure.ts` | family payoffs, growth search, comparisons, hit table |
| `src/optimizer/engine.ts` | identities, source policy, tickets, `analyzeCard`, freshness |
| `src/optimizer/run.ts`, `worker.ts`, `client.ts` | one run, off the page thread |
| `src/optimizer/picks.ts` | pick pool and the saved card |
| `src/optimizer/track.ts` | send a split to My bets and tracked parlays |
| `src/optimizer/Optimizer.tsx` | the page |
| `tests/optimizer.test.ts` | Kelly, brute force, optimality, budget scaling, payoffs vs `settleWager`, numbers vs `analyzeCard`, source policy |

## Not yet

- **Same-game picks:** they need a measured dependence model. v1 is one pick per game.
- **Void and push mass:** whole lines are treated as no-push. P(play | status) isn't fit yet.
- **Consensus timing:** each consensus book's own observation time isn't kept; the pull time stands in.

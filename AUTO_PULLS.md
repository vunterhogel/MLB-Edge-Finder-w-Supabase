# Automatic pre-game odds pulls

Since December 1, 2026, every game gets two odds pulls on game day without anyone opening the app:

| Pull | When | Why |
|---|---|---|
| open | about 3 hours before the start | a clean early price to compare against |
| close | about 30 minutes before the start | the closing line, and fresh prices to bet |

Any other pull is a manual pull from the app.

## How it works

1. **Every 5 minutes, pg_cron calls the `odds-collector` edge function** (job `ef-auto-odds`).
2. **It lists the next few hours of games for every sport.** The Odds API events endpoint costs no credits.
3. **It decides which games are due a pull** (`supabase/functions/odds-collector/plan.ts`). Each pull window is 10 minutes wide, so every game gets two chances.
4. **It pulls each due game the way the app's own pull does** (DraftKings plus the consensus books, one call, one
   region of credits), but only for the core stat lines (`markets.json` "auto"; `tests/autopull.test.ts` checks the
   list against the app):

   | Sport | Automatic markets | Manual-only |
   |---|---|---|
   | NBA | points, rebounds, assists, threes, steals, blocks, PRA, R+A, game lines | P+R, P+A, blocks+steals, turnovers, double/triple-double |
   | NHL | every market the app pulls | none |
   | NFL | passing yards, TDs, INTs, completions, attempts; rushing yards; receptions, receiving yards; anytime TD; game lines | longest plays, rush/rec TDs, kicking, sacks, defensive INTs |

   The board keeps a game's earlier plays of the manual-only markets, each with its own older price time.
5. **It stores the raw response, gzipped, in `odds_pulls`.** Pulls are kept 21 days there; since 12/22 an hourly job (`ef-odds-pulls-archive`) copies every pull to `odds_pulls_archive`, which keeps them permanently for closing-line studies.
6. **The app prices those responses itself** (`src/core/autopull.ts`, used by `SportApp`):
   - **Sport pages that are open:** a page applies new pulls when it opens and every 4 minutes after. A sport with odds pulled or an open bet today loads in the background, so its board and its bets' closing lines stay current.
   - **The board and the Picks optimizer** get the new prices.
   - **The snapshot store** records each pull at the time it was captured. That's where the closing-line scoreboard gets its closes.
   - **A pull from a game that has since started** goes only to the snapshot store, as its pregame close.
   - **Tracked bets get their line from the same pull.** Each open pregame bet in that game gets its current price,
     and the 30-minute pull is its closing line (CLV in My bets and My stats, free). A later price never
     overwrites an earlier close, and a bet tracked after a pull isn't priced by it.
   - **No credits are spent in the app** for any of this.
7. **The Picks optimizer's "Refresh" button uses the automatic pulls first.** A manual pull, with its credit prompt, is only for games still priced more than 30 minutes ago.

## Credits

The cap is **7,500 credits a month** (`EF_AUTO_MONTHLY_CAP`), because the Odds API plan is shared with PropLeague. Each pull costs one credit per market that comes back. With the core markets only, that's about:
- NBA: 11 (was 16 with every market)
- NHL: 9
- NFL: about 12

A typical month of close pulls alone is then roughly 5,100 credits (it was about 6,800 with every market). The rest of the cap goes to open pulls, so on busy nights some are skipped.

PRA and R+A stay automatic because they're the NBA combos where the model has shown signal (both contain assists, the strongest market). Adding a market back costs one credit per pull: put it in that sport's "auto" list and redeploy the collector.

| Rule | What it does |
|---|---|
| Close pulls first | They run while the month stays under the cap. |
| Open pulls spend only today's share | The share is (cap − used before today) / days left, keeping back enough for the close pulls still to come today. On a busy slate, some open pulls are skipped. |
| Manual pulls count | `odds-proxy` logs each manual event pull (`odds_manual_pulls`). A game you pulled in the last 150 minutes skips its open pull; one pulled in the last 20 minutes skips its close pull. |
| Account floor | Nothing runs when the account is below 1,000 credits (`ODDS_ACCOUNT_FLOOR`). |

## Checking on it

- **Every tick that pulled something** is logged in `collector_runs` (sport `auto`), with the plan, the skips and the reasons, and the credits.
- **A dry run** returns the plan without pulling: `select public.call_odds_collector('{"job":"tick","dryRun":true}'::jsonb)`. Then read `net._http_response`.
- **Pause:** `select cron.unschedule('ef-auto-odds');`
- **Resume:** `select cron.schedule('ef-auto-odds', '*/5 * * * *', $$select public.call_odds_collector('{"job":"tick"}'::jsonb)$$);`

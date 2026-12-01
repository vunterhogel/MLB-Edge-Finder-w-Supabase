# MLB Edge Finder — Dev Workflow

## Stack
- **GitHub** → source of truth (`https://github.com/vunterhogel/MLB-Edge-Finder-w-Supabase`)
- **Vercel** → the live app (primary host since 2026-12-01). Every push to `main` deploys automatically.
- **StackBlitz** → optional, for quick edits in the browser (`https://stackblitz.com/github/vunterhogel/MLB-Edge-Finder-w-Supabase`)
- **Supabase** → backend (`https://jkpctgapbsyzqjfiiuoe.supabase.co`)

## Before pushing: run the tests

```bash
npm test
```

Every test should pass. `tests/nba-engine.test.ts` fails if anything changes what the frozen NBA v6.4 engine produces (see `MODEL_GOVERNANCE.md`). `tests/probability/` are the shared probability engine's own tests and `tests/optimizer.test.ts` checks the Picks optimizer against it (see `PICKS_OPTIMIZER.md`).

## After Claude makes changes (push to GitHub)

```bash
cd "/Users/huntervogel/Desktop/Edge Finder"
git add .
git commit -m "describe what changed"
git push
```

GitHub will prompt for credentials:
- Username: `vunterhogel`
- Password: your GitHub Personal Access Token (regenerate at GitHub → Settings → Developer settings → PATs)

## After pushing
Vercel builds and deploys `main` on its own (a minute or two). Its settings are the Vite defaults: build `npm run build`,
output `dist`, no environment variables.

## Odds access codes
Odds pulls go through `odds-proxy`, which spends the shared Odds API plan (Edge Finder and PropLeague). Each person
enters their own code once per browser (sidebar → Data and access, or the prompt on the first pull). Codes, each
code's monthly credit cap, and the on/off switch are in Supabase: see the header of
`supabase/migrations/20261201200000_proxy_access_codes.sql`. Credits by person this month:
`select code_label, sum(credits) from odds_manual_pulls where pulled_at >= date_trunc('month', now()) group by 1;`

## Moving your data to another address or device
Everything (bets, parlays, settings, board logs, snapshots) is stored in the browser, per site address. Sidebar →
Data and access → Download all data, then Restore all data on the new address. Restoring merges; nothing is lost.

## Supabase edge functions (already deployed — only needed if functions change)

```bash
cd "/Users/huntervogel/Desktop/Edge Finder"
supabase secrets set ODDS_API_KEY=<key>
supabase functions deploy odds-proxy
supabase functions deploy statcast-proxy
supabase functions deploy odds-collector --no-verify-jwt
```

The automatic pre-game odds pulls (`odds-collector`, scheduled every 5 minutes by pg_cron) are described in `AUTO_PULLS.md`.

Supabase dashboard: `https://supabase.com/dashboard/project/jkpctgapbsyzqjfiiuoe`

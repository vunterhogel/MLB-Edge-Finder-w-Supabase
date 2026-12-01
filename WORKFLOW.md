# MLB Edge Finder — Dev Workflow

## Stack
- **GitHub** → source of truth (`https://github.com/vunterhogel/MLB-Edge-Finder-w-Supabase`)
- **StackBlitz** → test/edit (`https://stackblitz.com/github/vunterhogel/MLB-Edge-Finder-w-Supabase`)
- **Supabase** → backend (`https://jkpctgapbsyzqjfiiuoe.supabase.co`)

## Before pushing: run the tests

```bash
npm test
```

Every test should pass. `tests/nba-engine.test.ts` fails if anything changes what the frozen NBA v6.4 engine produces (see `MODEL_GOVERNANCE.md`). `tests/probability/` are the shared probability engine's own tests and `tests/optimizer.test.ts` checks the Picks optimizer against it (see `PICKS_OPTIMIZER.md`).

## After Claude makes changes (push to GitHub)

```bash
cd "/Users/huntervogel/Desktop/MLB Edge Finder FULL TESTER (Patched)"
git add .
git commit -m "describe what changed"
git push
```

GitHub will prompt for credentials:
- Username: `vunterhogel`
- Password: your GitHub Personal Access Token (regenerate at GitHub → Settings → Developer settings → PATs)

## After pushing, update StackBlitz
Open `https://stackblitz.com/github/vunterhogel/MLB-Edge-Finder-w-Supabase` to get the latest.

## Supabase edge functions (already deployed — only needed if functions change)

```bash
cd "/Users/huntervogel/Desktop/MLB Edge Finder FULL TESTER (Patched)"
supabase secrets set ODDS_API_KEY=<key>
supabase functions deploy odds-proxy
supabase functions deploy statcast-proxy
supabase functions deploy odds-collector --no-verify-jwt
```

The automatic pre-game odds pulls (`odds-collector`, scheduled every 5 minutes by pg_cron) are described in `AUTO_PULLS.md`.

Supabase dashboard: `https://supabase.com/dashboard/project/jkpctgapbsyzqjfiiuoe`

-- 2026-12-01: automatic pre-game odds pulls (odds-collector). Two per game: about 3 hours and about 30 minutes
-- before the start, under a monthly credit cap (EF_AUTO_MONTHLY_CAP, 7,500 by default). The app reads
-- odds_pulls and prices the stored responses itself.

create table public.odds_pulls (
  id bigserial primary key,
  sport text not null,                -- app sport id: nba / nhl / nfl / mlb
  odds_event_id text not null,        -- The Odds API event id
  kind text not null check (kind in ('open', 'close')),
  captured_at timestamptz not null default now(),
  commence_time timestamptz,
  home_team text, away_team text,
  credits int, remaining int,
  books text,                         -- bookmakers that came back
  markets int,                        -- distinct markets that came back
  payload_gz text not null,           -- the raw event-odds response, gzip + base64
  unique (sport, odds_event_id, kind)
);
create index odds_pulls_commence_idx on public.odds_pulls (sport, commence_time);
alter table public.odds_pulls enable row level security;
create policy "public read" on public.odds_pulls for select to anon, authenticated using (true);

-- manual event-odds pulls from the app, logged by odds-proxy (service role only)
create table public.odds_manual_pulls (
  id bigserial primary key,
  sport_key text not null,            -- The Odds API sport key
  odds_event_id text not null,
  pulled_at timestamptz not null default now(),
  credits int
);
create index odds_manual_pulls_idx on public.odds_manual_pulls (pulled_at);
alter table public.odds_manual_pulls enable row level security;

create or replace function public.call_odds_collector(payload jsonb) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://jkpctgapbsyzqjfiiuoe.supabase.co/functions/v1/odds-collector',
    headers := jsonb_build_object('content-type','application/json',
      'x-collector-token', (select decrypted_secret from vault.decrypted_secrets where name = 'collector_token')),
    body := payload, timeout_milliseconds := 120000);
$$;
revoke all on function public.call_odds_collector(jsonb) from public, anon, authenticated;

-- every 5 minutes; each pull window is 10 minutes wide, so every game gets two chances per pull
select cron.schedule('ef-auto-odds', '*/5 * * * *', $$select public.call_odds_collector('{"job":"tick"}'::jsonb)$$);
-- old manual-pull log rows are only needed for a few hours
select cron.schedule('ef-manual-pulls-prune', '17 9 * * *', $$delete from public.odds_manual_pulls where pulled_at < now() - interval '3 days'$$);

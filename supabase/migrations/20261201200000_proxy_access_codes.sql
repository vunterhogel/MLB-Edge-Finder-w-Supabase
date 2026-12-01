-- 2026-12-01: access codes for the odds proxy. The proxy spends the shared Odds API plan (Edge Finder and
-- PropLeague), so each person using Edge Finder gets a code: odds-proxy checks it, enforces that code's monthly
-- credit limit, and logs each manual pull's credits under the code's label. Codes are stored hashed (sha256).
--
-- Enforcement is a switch (proxy_settings.enforce) so the app update can ship before old clients are cut off:
--   update public.proxy_settings set enforce = true;
-- Add a code (the hash of the plain code, a label, and an optional monthly credit cap):
--   insert into public.access_codes (code_hash, label, monthly_cap) values (encode(extensions.digest('EF-XXXX-XXXX','sha256'),'hex'), 'name', 1500);
-- Turn one off:  update public.access_codes set active = false where label = 'name';

create table public.access_codes (
  code_hash text primary key,
  label text not null unique,
  monthly_cap int,                    -- manual-pull credits per calendar month (ET); null = no limit
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.access_codes enable row level security;   -- no policies: service role only

create table public.proxy_settings (id int primary key default 1 check (id = 1), enforce boolean not null default false);
insert into public.proxy_settings (id, enforce) values (1, false);
alter table public.proxy_settings enable row level security;

alter table public.odds_manual_pulls add column code_label text;
create index odds_manual_pulls_label_idx on public.odds_manual_pulls (code_label, pulled_at);

-- one call per proxy request: is the code valid, is enforcement on, and how much of its cap is used this month
create or replace function public.proxy_access(code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with c as (
    select label, monthly_cap, active from public.access_codes
    where code_hash = encode(extensions.digest(coalesce(code, ''), 'sha256'), 'hex')
  ), m as (
    select date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York' as start
  )
  select jsonb_build_object(
    'enforce', (select enforce from public.proxy_settings where id = 1),
    'label', (select label from c),
    'active', coalesce((select active from c), false),
    'cap', (select monthly_cap from c),
    'used', coalesce((select sum(credits) from public.odds_manual_pulls p, m
                      where p.code_label = (select label from c) and p.pulled_at >= m.start), 0)
  );
$$;
revoke all on function public.proxy_access(text) from public, anon, authenticated;

-- the monthly caps need the month's manual-pull log: keep 40 days (was 3)
select cron.unschedule('ef-manual-pulls-prune');
select cron.schedule('ef-manual-pulls-prune', '17 9 * * *', $$delete from public.odds_manual_pulls where pulled_at < now() - interval '40 days'$$);

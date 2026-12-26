-- 2026-12-26: automatic odds pulls can be paused (the Odds API plan is shared with PropLeague and resets on the 1st).
-- proxy_settings.auto_paused_until: null = automatic pulls on; a time = paused until then (odds-collector checks it
-- every tick). Set from the app by an admin access code (ef-sync, op "settings-set").
alter table public.proxy_settings add column if not exists auto_paused_until timestamptz;
alter table public.access_codes add column if not exists admin boolean not null default false;
update public.access_codes set admin = true where label = 'hunter';
-- first pause: 969 credits left on 12/26, plan resets 1/1
update public.proxy_settings set auto_paused_until = '2027-01-01 00:00:00 America/New_York' where id = 1;

-- manual pulls can be paused too (odds-proxy refuses event-odds pulls until then; the free events list still works)
alter table public.proxy_settings add column if not exists manual_paused_until timestamptz;
create or replace function public.proxy_access(code text)
 returns jsonb language sql stable security definer set search_path to '' as $function$
  with c as (
    select label, monthly_cap, active from public.access_codes
    where code_hash = encode(extensions.digest(coalesce(code, ''), 'sha256'), 'hex')
  ), m as (
    select date_trunc('month', now() at time zone 'America/New_York') at time zone 'America/New_York' as start
  )
  select jsonb_build_object(
    'enforce', (select enforce from public.proxy_settings where id = 1),
    'manualPausedUntil', (select manual_paused_until from public.proxy_settings where id = 1),
    'label', (select label from c),
    'active', coalesce((select active from c), false),
    'cap', (select monthly_cap from c),
    'used', coalesce((select sum(credits) from public.odds_manual_pulls p, m
                      where p.code_label = (select label from c) and p.pulled_at >= m.start), 0)
  );
$function$;

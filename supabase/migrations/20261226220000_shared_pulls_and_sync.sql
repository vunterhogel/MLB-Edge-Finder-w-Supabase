-- 2026-12-26: shared manual odds pulls + per-access-code sync.
--
-- 1. Manual pulls are shared. odds-proxy now stores the full response of every manual event-odds pull here (gzipped),
--    with the app's sport id and a scope: "board" (a whole-game pull) or "alt:<market>" (one alternate-line ladder).
--    Every device and every access code reads them, so a game pulled on one device is priced on all of them and
--    nobody pays credits for it twice. Who pulled (code_label) stays private: anon can read only the listed columns.
alter table public.odds_manual_pulls
  add column if not exists sport text,
  add column if not exists scope text,
  add column if not exists commence_time timestamptz,
  add column if not exists home_team text,
  add column if not exists away_team text,
  add column if not exists books text,
  add column if not exists payload_gz text;
create index if not exists odds_manual_pulls_shared_idx on public.odds_manual_pulls (sport, commence_time) where payload_gz is not null;
create index if not exists odds_manual_pulls_event_idx on public.odds_manual_pulls (odds_event_id, pulled_at desc);

drop policy if exists "shared read" on public.odds_manual_pulls;
create policy "shared read" on public.odds_manual_pulls for select to anon, authenticated using (payload_gz is not null);
revoke all on public.odds_manual_pulls from anon, authenticated;
grant select (id, sport, sport_key, odds_event_id, pulled_at, credits, scope, commence_time, home_team, away_team, books, payload_gz)
  on public.odds_manual_pulls to anon, authenticated;

-- manual pulls are kept 40 days (ef-manual-pulls-prune); the archive keeps them for the model reviews, like odds_pulls_archive
create table if not exists public.odds_manual_pulls_archive (like public.odds_manual_pulls including all);
alter table public.odds_manual_pulls_archive enable row level security;
revoke all on public.odds_manual_pulls_archive from anon, authenticated;
select cron.alter_job(
  (select jobid from cron.job where jobname = 'ef-odds-pulls-archive'),
  command := 'insert into public.odds_pulls_archive select * from public.odds_pulls on conflict do nothing; '
          || 'insert into public.odds_manual_pulls_archive select * from public.odds_manual_pulls where payload_gz is not null on conflict do nothing'
);

-- 2. Per-access-code sync (edge function ef-sync). Each code's bets, parlays, settings, board logs and snapshots, kept
--    as rows: small items (a bet, a parlay, a setting) as JSON in data; a whole day of a board log or snapshots as
--    gzipped JSON in gz. Every write takes a new rev from one sequence; a device pulls everything after the last rev it
--    saw. Day chunks are written only if nobody changed them since the device last read them (base_rev), so two
--    devices merge instead of overwriting each other. Only the service role (the edge function) can reach it.
create sequence if not exists public.ef_sync_rev;
create table if not exists public.ef_sync (
  owner text not null,
  coll text not null,
  id text not null,
  data jsonb,
  gz text,
  deleted boolean not null default false,
  rev bigint not null default nextval('public.ef_sync_rev'),
  updated_at timestamptz not null default now(),
  primary key (owner, coll, id)
);
create index if not exists ef_sync_owner_rev_idx on public.ef_sync (owner, rev);
alter table public.ef_sync enable row level security;
revoke all on public.ef_sync from anon, authenticated;
revoke all on sequence public.ef_sync_rev from anon, authenticated;

create or replace function public.ef_sync_push(p_owner text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb; nrev bigint; cur bigint;
  acc jsonb := '[]'::jsonb; conf jsonb := '[]'::jsonb;
begin
  for r in select value from jsonb_array_elements(p_rows) loop
    nrev := nextval('public.ef_sync_rev');
    if r ? 'base_rev' then
      if jsonb_typeof(r->'base_rev') = 'null' then
        insert into public.ef_sync (owner, coll, id, data, gz, deleted, rev, updated_at)
        values (p_owner, r->>'coll', r->>'id', r->'data', r->>'gz', coalesce((r->>'deleted')::boolean, false), nrev, now())
        on conflict do nothing;
      else
        update public.ef_sync set data = r->'data', gz = r->>'gz', deleted = coalesce((r->>'deleted')::boolean, false), rev = nrev, updated_at = now()
        where owner = p_owner and coll = r->>'coll' and id = r->>'id' and rev = (r->>'base_rev')::bigint;
      end if;
      if found then
        acc := acc || jsonb_build_object('coll', r->>'coll', 'id', r->>'id', 'rev', nrev);
      else
        select s.rev into cur from public.ef_sync s where s.owner = p_owner and s.coll = r->>'coll' and s.id = r->>'id';
        conf := conf || jsonb_build_object('coll', r->>'coll', 'id', r->>'id', 'rev', cur);
      end if;
    else
      insert into public.ef_sync (owner, coll, id, data, gz, deleted, rev, updated_at)
      values (p_owner, r->>'coll', r->>'id', r->'data', r->>'gz', coalesce((r->>'deleted')::boolean, false), nrev, now())
      on conflict (owner, coll, id) do update set data = excluded.data, gz = excluded.gz, deleted = excluded.deleted, rev = excluded.rev, updated_at = now();
      acc := acc || jsonb_build_object('coll', r->>'coll', 'id', r->>'id', 'rev', nrev);
    end if;
  end loop;
  return jsonb_build_object('accepted', acc, 'conflicts', conf);
end $$;

-- changes after a rev, oldest first, without the gzipped chunks (the device asks for those it needs)
create or replace function public.ef_sync_pull(p_owner text, p_since bigint, p_limit int)
returns table (coll text, id text, data jsonb, deleted boolean, rev bigint, gz_bytes int)
language sql stable security definer set search_path = '' as $$
  select s.coll, s.id, s.data, s.deleted, s.rev, octet_length(s.gz)
  from public.ef_sync s where s.owner = p_owner and s.rev > p_since
  order by s.rev limit greatest(1, least(p_limit, 1000));
$$;

create or replace function public.ef_sync_get(p_owner text, p_keys jsonb)
returns table (coll text, id text, gz text, rev bigint)
language sql stable security definer set search_path = '' as $$
  select s.coll, s.id, s.gz, s.rev from public.ef_sync s
  join jsonb_to_recordset(p_keys) as k(coll text, id text) on k.coll = s.coll and k.id = s.id
  where s.owner = p_owner;
$$;

revoke all on function public.ef_sync_push(text, jsonb) from public, anon, authenticated;
revoke all on function public.ef_sync_pull(text, bigint, int) from public, anon, authenticated;
revoke all on function public.ef_sync_get(text, jsonb) from public, anon, authenticated;
grant execute on function public.ef_sync_push(text, jsonb) to service_role;
grant execute on function public.ef_sync_pull(text, bigint, int) to service_role;
grant execute on function public.ef_sync_get(text, jsonb) to service_role;

-- 3. advisor: the tracked_bets foreign key had no covering index
create index if not exists tracked_bets_sport_event_idx on public.tracked_bets (sport, event_id);

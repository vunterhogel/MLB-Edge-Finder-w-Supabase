-- Permanent copy of odds_pulls (12/22). The odds-collector prunes odds_pulls after 21 days (RETAIN_DAYS), which was
-- deleting the start of the 12/1 evaluation window. The archive keeps every raw pull (all books, open and T-30 close)
-- for closing-line and market studies. Append-only; nothing reads or deletes it automatically.
create table if not exists public.odds_pulls_archive (like public.odds_pulls including all);
alter table public.odds_pulls_archive enable row level security;
insert into public.odds_pulls_archive select * from public.odds_pulls on conflict do nothing;
comment on table public.odds_pulls_archive is 'Permanent copy of odds_pulls (which the collector prunes after 21 days). Created 2026-12-22 for model evaluation; append-only.';

-- copy new pulls every hour, well before the 21-day prune
select cron.schedule('ef-odds-pulls-archive', '41 * * * *',
  $$insert into public.odds_pulls_archive select * from public.odds_pulls on conflict do nothing$$);

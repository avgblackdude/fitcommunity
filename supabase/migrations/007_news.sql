-- ============================================================
-- 007: Daily AI news (Social › News)
-- One row per day, written by the "daily-news" Edge Function
-- (Claude searches a list of credible sites and summarizes).
-- Signed-in users can read it; only the Edge Function (service
-- role) can write it.
-- ============================================================

create table if not exists public.news_digests (
  digest_date date primary key,
  items       jsonb not null default '[]'::jsonb,
  model       text,
  created_at  timestamptz not null default now()
);

alter table public.news_digests enable row level security;

drop policy if exists "news readable by signed-in users" on public.news_digests;
create policy "news readable by signed-in users" on public.news_digests
  for select to authenticated using (true);

revoke all on public.news_digests from anon, authenticated;
grant select on public.news_digests to authenticated;

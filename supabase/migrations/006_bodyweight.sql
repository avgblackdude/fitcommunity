-- =====================================================================
--  BODYWEIGHT TRACKER
--  Run this whole file once in Supabase -> SQL Editor. Safe to run again.
--  (New projects don't need it: the same SQL is at the end of schema.sql.)
-- =====================================================================

-- One weight per user per day. Private: only the owner can see their entries.
create table if not exists public.bodyweights (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  measured_on  date not null default current_date,
  weight       numeric(5,1) not null check (weight between 20 and 1000),
  unit         text not null default 'lb' check (unit in ('lb', 'kg')),
  created_at   timestamptz not null default now(),
  unique (user_id, measured_on)
);
create index if not exists bodyweights_user_day_idx on public.bodyweights (user_id, measured_on);

-- No future dates (+1 day allows for time zones ahead of the server's UTC clock)
create or replace function public.check_bodyweight_date()
returns trigger language plpgsql as $$
begin
  if new.measured_on > current_date + 1 then
    raise exception 'RATE_LIMIT: Bodyweight can''t be logged for a future date.';
  end if;
  return new;
end $$;
drop trigger if exists bodyweights_date_guard on public.bodyweights;
create trigger bodyweights_date_guard before insert or update on public.bodyweights
  for each row execute function public.check_bodyweight_date();

-- Security: owner-only rows
alter table public.bodyweights enable row level security;
revoke all on public.bodyweights from anon;
grant select, insert, delete on public.bodyweights to authenticated;
revoke update on public.bodyweights from authenticated;
-- (the app saves with an upsert, which re-sets every column it sends; the
--  policies below still pin rows to their owner)
grant update (user_id, measured_on, weight, unit) on public.bodyweights to authenticated;

drop policy if exists "bodyweights: read your own" on public.bodyweights;
create policy "bodyweights: read your own" on public.bodyweights for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "bodyweights: log as yourself" on public.bodyweights;
create policy "bodyweights: log as yourself" on public.bodyweights for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
drop policy if exists "bodyweights: edit your own" on public.bodyweights;
create policy "bodyweights: edit your own" on public.bodyweights for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "bodyweights: delete your own" on public.bodyweights;
create policy "bodyweights: delete your own" on public.bodyweights for delete to authenticated
  using (user_id = auth.uid());

-- =====================================================================
--  WORKOUT LOG + RANK TIERS
--  Already ran schema.sql before this feature existed? Run this whole
--  file once in Supabase -> SQL Editor. It is safe to run again.
--  (New projects don't need it: the same SQL is at the end of schema.sql.)
-- =====================================================================

-- Each workout a user completes. Private: only the owner can read the rows;
-- everyone can see the COUNTS through the workout_ranks view below.
create table if not exists public.workouts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  performed_on date not null default current_date,
  title        text check (title is null or char_length(title) <= 60),
  unit         text not null default 'lb' check (unit in ('lb', 'kg')),
  dist_unit    text not null default 'mi' check (dist_unit in ('mi', 'km')),
  exercises    jsonb not null check (
                 jsonb_typeof(exercises) = 'array'
                 and jsonb_array_length(exercises) between 1 and 30
                 and pg_column_size(exercises) < 20000),
  notes        text not null default '' check (char_length(notes) <= 1000),
  post_id      uuid references public.posts(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists workouts_user_day_idx on public.workouts (user_id, performed_on desc);

-- Bring in workouts that were already shared as posts (runs before the
-- date/rate-limit triggers exist, so old dates are allowed here only)
insert into public.workouts (user_id, performed_on, title, unit, dist_unit, exercises, notes, post_id, created_at)
select p.author_id, p.created_at::date,
       left(p.workout->>'title', 60),
       case when p.workout->>'unit' = 'kg' then 'kg' else 'lb' end,
       case when p.workout->>'distUnit' = 'km' then 'km' else 'mi' end,
       p.workout->'exercises', '', p.id, p.created_at
from public.posts p
where p.kind = 'workout'
  and jsonb_typeof(p.workout->'exercises') = 'array'
  and jsonb_array_length(p.workout->'exercises') between 1 and 30
  and not exists (select 1 from public.workouts w where w.post_id = p.id);

-- Workouts can be logged for today or up to 7 days back, never the future.
-- (+1 day allows for time zones ahead of the server's UTC clock.)
create or replace function public.check_workout_date()
returns trigger language plpgsql as $$
begin
  if new.performed_on < current_date - 7 or new.performed_on > current_date + 1 then
    raise exception 'RATE_LIMIT: Workouts can only be logged for today or the past 7 days.';
  end if;
  return new;
end $$;
drop trigger if exists workouts_date_guard on public.workouts;
create trigger workouts_date_guard before insert on public.workouts
  for each row execute function public.check_workout_date();

-- Anti-spam limits (same function as in schema.sql, plus the workouts branch)
create or replace function public.enforce_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if tg_table_name = 'posts' then
    select count(*) into n from public.posts
      where author_id = new.author_id and created_at > now() - interval '10 minutes';
    if n >= 5 then
      raise exception 'RATE_LIMIT: You can share up to 5 posts every 10 minutes. Take a breather and try again soon.';
    end if;
  elsif tg_table_name = 'comments' then
    select count(*) into n from public.comments
      where author_id = new.author_id and created_at > now() - interval '10 minutes';
    if n >= 30 then
      raise exception 'RATE_LIMIT: You are commenting very fast. Please wait a few minutes.';
    end if;
  elsif tg_table_name = 'reports' then
    select count(*) into n from public.reports
      where reporter_id = new.reporter_id and created_at > now() - interval '1 day';
    if n >= 10 then
      raise exception 'RATE_LIMIT: You have reached the daily limit for reports.';
    end if;
  elsif tg_table_name = 'groups' then
    select count(*) into n from public.groups
      where created_by = new.created_by and created_at > now() - interval '1 day';
    if n >= 3 then
      raise exception 'RATE_LIMIT: You can create up to 3 groups per day.';
    end if;
  elsif tg_table_name = 'workouts' then
    select count(*) into n from public.workouts
      where user_id = new.user_id and created_at > now() - interval '1 day';
    if n >= 12 then
      raise exception 'RATE_LIMIT: You can log up to 12 workouts per day.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists workouts_rate_limit on public.workouts;
create trigger workouts_rate_limit before insert on public.workouts
  for each row execute function public.enforce_rate_limit();

-- Security: owner-only rows
alter table public.workouts enable row level security;
revoke all on public.workouts from anon;
grant select, insert, delete on public.workouts to authenticated;
revoke update on public.workouts from authenticated;
grant update (title, notes, exercises) on public.workouts to authenticated;

drop policy if exists "workouts: read your own" on public.workouts;
create policy "workouts: read your own" on public.workouts for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "workouts: log as yourself" on public.workouts;
create policy "workouts: log as yourself" on public.workouts for insert to authenticated
  with check (
    user_id = auth.uid() and not public.is_banned()
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  );
drop policy if exists "workouts: edit your own" on public.workouts;
create policy "workouts: edit your own" on public.workouts for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "workouts: delete your own" on public.workouts;
create policy "workouts: delete your own" on public.workouts for delete to authenticated
  using (user_id = auth.uid());

-- Rank counts. At most 2 workouts per day count toward rank.
-- Deliberately NOT security_invoker: it reads every user's workouts but only
-- exposes the counts, never the workouts themselves.
create or replace view public.workout_ranks as
with per_day as (
  select w.user_id, w.performed_on, least(count(*), 2)::int as counted
  from public.workouts w
  group by w.user_id, w.performed_on
)
select pr.id as user_id,
       coalesce(sum(d.counted), 0)::int as total_counted,
       coalesce(sum(d.counted) filter (where d.performed_on >= date_trunc('month', current_date)::date), 0)::int as month_counted
from public.profiles pr
left join per_day d on d.user_id = pr.id
group by pr.id;

revoke all on public.workout_ranks from anon;
grant select on public.workout_ranks to authenticated;

-- Profile cards now include workout counts (new columns go at the end)
create or replace view public.profile_cards with (security_invoker = true) as
select pr.id, pr.username, pr.display_name, pr.bio, pr.is_admin, pr.created_at,
       (select count(*) from public.posts p where p.author_id = pr.id)::int                      as post_count,
       (select count(*) from public.posts p where p.author_id = pr.id and p.kind = 'pr')::int    as pr_count,
       (select count(*) from public.follows f where f.followee_id = pr.id)::int                  as follower_count,
       (select count(*) from public.follows f where f.follower_id = pr.id)::int                  as following_count,
       exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = pr.id) as is_following,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_total,
       coalesce((select wr.month_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_month
from public.profiles pr;

revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

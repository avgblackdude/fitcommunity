-- =====================================================================
--  GYMS: gym locator (OpenStreetMap) + text reviews
--  Run this whole file once in Supabase -> SQL Editor (after 004).
--  It is safe to run again. New projects don't need it: the same SQL is
--  at the end of schema.sql.
-- =====================================================================

-- Gyms people have opened or reviewed. OSM gyms keep their OpenStreetMap id;
-- gyms added by members have no OSM id.
create table if not exists public.gyms (
  id         uuid primary key default gen_random_uuid(),
  osm_type   text check (osm_type in ('node', 'way', 'relation')),
  osm_id     bigint,
  name       text not null check (char_length(btrim(name)) between 1 and 100),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  address    text not null default '' check (char_length(address) <= 200),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check ((osm_type is null) = (osm_id is null))
);
create unique index if not exists gyms_osm_unique on public.gyms (osm_type, osm_id);
create index if not exists gyms_lat_lon_idx on public.gyms (lat, lon);

-- One text review per person per gym (editable)
create table if not exists public.gym_reviews (
  id         uuid primary key default gen_random_uuid(),
  gym_id     uuid not null references public.gyms(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  body       text not null check (char_length(btrim(body)) between 10 and 2000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  unique (gym_id, author_id)
);
create index if not exists gym_reviews_gym_idx on public.gym_reviews (gym_id, created_at desc);
create index if not exists gym_reviews_author_idx on public.gym_reviews (author_id, created_at desc);

-- Reviews can be reported (user_id = the review's author keeps the existing check happy)
alter table public.reports add column if not exists review_id uuid references public.gym_reviews(id) on delete cascade;

-- Anti-spam limits (same function as before, plus gyms and gym_reviews)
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
  elsif tg_table_name = 'gyms' then
    select count(*) into n from public.gyms
      where created_by = new.created_by and osm_id is null and created_at > now() - interval '1 day';
    if new.osm_id is null and n >= 5 then
      raise exception 'RATE_LIMIT: You can add up to 5 gyms per day.';
    end if;
  elsif tg_table_name = 'gym_reviews' then
    select count(*) into n from public.gym_reviews
      where author_id = new.author_id and created_at > now() - interval '1 day';
    if n >= 10 then
      raise exception 'RATE_LIMIT: You can write up to 10 gym reviews per day.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists gyms_rate_limit on public.gyms;
create trigger gyms_rate_limit before insert on public.gyms
  for each row execute function public.enforce_rate_limit();
drop trigger if exists gym_reviews_rate_limit on public.gym_reviews;
create trigger gym_reviews_rate_limit before insert on public.gym_reviews
  for each row execute function public.enforce_rate_limit();

-- Security
alter table public.gyms enable row level security;
alter table public.gym_reviews enable row level security;
revoke all on public.gyms, public.gym_reviews from anon;
grant select, insert, delete on public.gyms, public.gym_reviews to authenticated;
revoke update on public.gyms, public.gym_reviews from authenticated;
grant update (name, address) on public.gyms to authenticated;          -- admins only, by policy
grant update (body, edited_at) on public.gym_reviews to authenticated;

drop policy if exists "gyms: read" on public.gyms;
create policy "gyms: read" on public.gyms for select to authenticated using (true);
drop policy if exists "gyms: add as yourself" on public.gyms;
create policy "gyms: add as yourself" on public.gyms for insert to authenticated
  with check (created_by = auth.uid() and not public.is_banned());
drop policy if exists "gyms: admins edit" on public.gyms;
create policy "gyms: admins edit" on public.gyms for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "gyms: admins delete" on public.gyms;
create policy "gyms: admins delete" on public.gyms for delete to authenticated
  using (public.is_admin());

drop policy if exists "gym reviews: read (except blocked)" on public.gym_reviews;
create policy "gym reviews: read (except blocked)" on public.gym_reviews for select to authenticated
  using (not public.is_blocked_between(author_id));
drop policy if exists "gym reviews: write as yourself" on public.gym_reviews;
create policy "gym reviews: write as yourself" on public.gym_reviews for insert to authenticated
  with check (author_id = auth.uid() and not public.is_banned());
drop policy if exists "gym reviews: edit your own" on public.gym_reviews;
create policy "gym reviews: edit your own" on public.gym_reviews for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "gym reviews: delete yours (admins: any)" on public.gym_reviews;
create policy "gym reviews: delete yours (admins: any)" on public.gym_reviews for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

-- Views the app reads from (security_invoker = the policies above apply)
create or replace view public.gym_cards with (security_invoker = true) as
select g.*,
       (select count(*) from public.gym_reviews r where r.gym_id = g.id)::int as review_count,
       (select max(r.created_at) from public.gym_reviews r where r.gym_id = g.id) as last_review_at
from public.gyms g;

create or replace view public.gym_review_list with (security_invoker = true) as
select r.*,
       a.username, a.display_name,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = r.author_id), 0) as author_days,
       g.name as gym_name
from public.gym_reviews r
join public.profiles a on a.id = r.author_id
join public.gyms g on g.id = r.gym_id;

revoke all on public.gym_cards, public.gym_review_list from anon;
grant select on public.gym_cards, public.gym_review_list to authenticated;

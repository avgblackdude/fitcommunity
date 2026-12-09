-- =====================================================================
--  DAY LOG: one workout row per user per day (Fitness Quest style),
--  rank = number of days trained, days editable for 7 days.
--  Run this whole file once in Supabase -> SQL Editor (after 002).
--  It is safe to run again. New projects don't need it: the same SQL is
--  at the end of schema.sql.
-- =====================================================================

-- The edit-window trigger (below) must not block the one-time merge
drop trigger if exists workouts_edit_window on public.workouts;

-- Drop the old 1-30 exercises limit (a day can hold more exercises)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.workouts'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%exercises%'
  loop
    execute format('alter table public.workouts drop constraint %I', c.conname);
  end loop;
end $$;

-- Merge several workouts logged on the same day into the earliest one
with ranked as (
  select id, user_id, performed_on,
         row_number() over (partition by user_id, performed_on order by created_at, id) as rn,
         count(*)     over (partition by user_id, performed_on) as n
  from public.workouts
),
merged as (
  select r.id,
         (select jsonb_agg(e.value order by w.created_at, w.id, e.ord)
            from public.workouts w
            cross join lateral jsonb_array_elements(w.exercises) with ordinality as e(value, ord)
           where w.user_id = r.user_id and w.performed_on = r.performed_on) as ex,
         (select string_agg(btrim(w.notes), E'\n\n' order by w.created_at, w.id)
            from public.workouts w
           where w.user_id = r.user_id and w.performed_on = r.performed_on and btrim(w.notes) <> '') as notes
  from ranked r
  where r.rn = 1 and r.n > 1
)
update public.workouts w
   set exercises = jsonb_path_query_array(m.ex, '$[0 to 59]'),
       notes     = left(coalesce(m.notes, ''), 1000)
  from merged m
 where w.id = m.id;

delete from public.workouts w
 using public.workouts k
 where k.user_id = w.user_id and k.performed_on = w.performed_on
   and (k.created_at, k.id) < (w.created_at, w.id);

-- One row per user per day
create unique index if not exists workouts_user_day_unique on public.workouts (user_id, performed_on);

-- New limit: 1-60 exercises per day
alter table public.workouts add constraint workouts_exercises_check check (
  jsonb_typeof(exercises) = 'array'
  and jsonb_array_length(exercises) between 1 and 60
  and pg_column_size(exercises) < 40000);

-- The day log can also switch weight / distance units
grant update (title, notes, exercises, unit, dist_unit) on public.workouts to authenticated;

-- Days older than 7 days can't be changed
create or replace function public.check_workout_edit_window()
returns trigger language plpgsql as $$
begin
  if old.performed_on < current_date - 7 then
    raise exception 'RATE_LIMIT: Workouts older than 7 days can''t be changed.';
  end if;
  return new;
end $$;
create trigger workouts_edit_window before update on public.workouts
  for each row execute function public.check_workout_edit_window();

-- Rank = number of days trained (all-time and this month)
create or replace view public.workout_ranks as
select pr.id as user_id,
       (select count(distinct w.performed_on) from public.workouts w
         where w.user_id = pr.id)::int as total_counted,
       (select count(distinct w.performed_on) from public.workouts w
         where w.user_id = pr.id and w.performed_on >= date_trunc('month', current_date)::date)::int as month_counted
from public.profiles pr;

revoke all on public.workout_ranks from anon;
grant select on public.workout_ranks to authenticated;

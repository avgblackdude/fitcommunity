-- =====================================================================
--  TEAM CHALLENGES: the whole group fills one goal, counted from the
--  training log (sessions, total volume, or one lift's volume / reps).
--  Run this whole file once in Supabase -> SQL Editor (after 009).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

-- Views that read challenges.goal must go before its type can change
drop view if exists public.challenge_cards;
drop view if exists public.challenge_leaderboard;

-- metric: 'posts'    = the original per-person challenge (tagged workout posts)
--         'sessions' = days trained by everyone who joined
--         'volume'   = reps x weight of every set, in `unit`
--         'lift'     = one exercise only: reps x weight (lift_measure 'volume', in `unit`) or reps ('reps')
alter table public.challenges add column if not exists metric text not null default 'posts';
alter table public.challenges add column if not exists exercise text;
alter table public.challenges add column if not exists lift_measure text;
alter table public.challenges add column if not exists unit text;

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.challenges'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) ilike '%goal%' or conname like 'challenges_team_%')
  loop
    execute format('alter table public.challenges drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.challenges alter column goal type bigint;
alter table public.challenges add constraint challenges_team_metric check (metric in ('posts', 'sessions', 'volume', 'lift'));
alter table public.challenges add constraint challenges_team_goal check (
     (metric = 'posts'    and goal between 1 and 365)
  or (metric = 'sessions' and goal between 1 and 100000)
  or (metric in ('volume', 'lift') and goal between 1 and 1000000000));
alter table public.challenges add constraint challenges_team_fields check (
      (exercise is null or char_length(btrim(exercise)) between 1 and 60)
  and (lift_measure is null or lift_measure in ('volume', 'reps'))
  and (unit is null or unit in ('lb', 'kg'))
  and (metric <> 'lift' or (exercise is not null and lift_measure is not null))
  and (metric <> 'volume' or unit is not null)
  and (metric <> 'lift' or lift_measure = 'reps' or unit is not null));

-- Same views as before (they now include the new columns)
create view public.challenge_cards with (security_invoker = true) as
select ch.*,
       g.slug as group_slug, g.name as group_name,
       (select count(*) from public.challenge_participants cp where cp.challenge_id = ch.id)::int as participant_count,
       exists (select 1 from public.challenge_participants cp
               where cp.challenge_id = ch.id and cp.user_id = auth.uid()) as is_participant
from public.challenges ch
left join public.groups g on g.id = ch.group_id;

create view public.challenge_leaderboard with (security_invoker = true) as
select cp.challenge_id, cp.user_id, pr.username, pr.display_name, ch.goal,
       (select count(*) from public.posts p
         where p.challenge_id = cp.challenge_id and p.author_id = cp.user_id and p.kind = 'workout'
           and p.created_at::date between ch.starts_on and ch.ends_on)::int as progress
from public.challenge_participants cp
join public.challenges ch on ch.id = cp.challenge_id
join public.profiles pr on pr.id = cp.user_id;

revoke all on public.challenge_cards, public.challenge_leaderboard from anon;
grant select on public.challenge_cards, public.challenge_leaderboard to authenticated;

-- What each participant added to a team challenge, from their training log.
-- Security definer because workouts are owner-only; it returns totals only.
create or replace function public.challenge_team_progress(cid uuid)
returns table (user_id uuid, username text, display_name text, amount numeric)
language sql stable security definer set search_path = public as $$
  with ch as (
    select * from public.challenges c where c.id = cid and auth.uid() is not null
  ),
  people as (
    select cp.user_id from public.challenge_participants cp join ch on cp.challenge_id = ch.id
  ),
  days as (
    select w.user_id, w.performed_on, w.unit, w.exercises
    from public.workouts w join people p on p.user_id = w.user_id
    cross join ch
    where w.performed_on between ch.starts_on and ch.ends_on
  ),
  sets as (
    select d.user_id,
           case when jsonb_typeof(s.value->'reps') = 'number' then (s.value->>'reps')::numeric else 0 end as reps,
           case when jsonb_typeof(s.value->'weight') = 'number' then (s.value->>'weight')::numeric else 0 end
             * case when ch.unit is null or d.unit = ch.unit then 1 when ch.unit = 'kg' then 1 / 2.20462 else 2.20462 end as wt
    from days d cross join ch
    cross join lateral jsonb_array_elements(d.exercises) e
    cross join lateral jsonb_array_elements(case when jsonb_typeof(e.value->'sets') = 'array' then e.value->'sets' else '[]'::jsonb end) s
    where ch.metric = 'volume'
       or (ch.metric = 'lift' and lower(btrim(e.value->>'name')) = lower(btrim(ch.exercise)))
  )
  select pr.id, pr.username, pr.display_name,
         round(case (select metric from ch)
           when 'sessions' then (select count(distinct d.performed_on) from days d where d.user_id = pr.id)
           when 'lift' then case (select lift_measure from ch)
             when 'reps' then coalesce((select sum(s.reps) from sets s where s.user_id = pr.id), 0)
             else coalesce((select sum(s.reps * s.wt) from sets s where s.user_id = pr.id), 0) end
           when 'volume' then coalesce((select sum(s.reps * s.wt) from sets s where s.user_id = pr.id), 0)
           else 0 end)
  from people pe
  join public.profiles pr on pr.id = pe.user_id
  where pr.id = auth.uid() or not public.is_blocked_between(pr.id)
  order by lower(coalesce(nullif(pr.display_name, ''), pr.username));
$$;
revoke execute on function public.challenge_team_progress(uuid) from public, anon;
grant execute on function public.challenge_team_progress(uuid) to authenticated;

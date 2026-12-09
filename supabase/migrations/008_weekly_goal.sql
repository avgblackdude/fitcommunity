-- =====================================================================
--  WEEKLY GOAL + STREAK
--  Run this whole file once in Supabase -> SQL Editor. Safe to run again.
--  (New projects don't need it: the same SQL is at the end of schema.sql.)
-- =====================================================================

-- Sessions per week you aim for (1-7). Null = no goal.
alter table public.profiles add column if not exists weekly_goal smallint
  check (weekly_goal is null or weekly_goal between 1 and 7);
grant update (display_name, bio, weekly_goal) on public.profiles to authenticated;

-- Days trained this week, the goal, and the streak = weeks in a row the goal
-- was met (the current week counts once it is met). Weeks start on Monday.
-- p_today is the caller's local date (must be within a day of the server's).
-- Security definer because workouts are owner-only; it only returns counts.
create or replace function public.week_progress(uid uuid, p_today date)
returns table (this_week int, goal int, streak int)
language plpgsql stable security definer set search_path = public as $$
declare
  g int; wk date; cur int; s int := 0; n int;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_today < current_date - 1 or p_today > current_date + 1 then p_today := current_date; end if;
  if uid <> auth.uid() and public.is_blocked_between(uid) then return; end if;
  wk := date_trunc('week', p_today)::date;
  select p.weekly_goal into g from public.profiles p where p.id = uid;
  select count(distinct w.performed_on) into cur from public.workouts w
   where w.user_id = uid and w.performed_on >= wk and w.performed_on <= p_today;
  if g is not null then
    loop
      select count(distinct w.performed_on) into n from public.workouts w
       where w.user_id = uid and w.performed_on >= wk - 7 * (s + 1) and w.performed_on < wk - 7 * s;
      exit when n < g or s >= 520;
      s := s + 1;
    end loop;
    if cur >= g then s := s + 1; end if;
  end if;
  return query select cur, g, s;
end $$;
revoke execute on function public.week_progress(uuid, date) from public, anon;
grant execute on function public.week_progress(uuid, date) to authenticated;

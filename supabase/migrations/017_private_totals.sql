-- =====================================================================
--  017 - Profile totals are private: only you and your followers see them
--  (All-time workouts, Followers, Following). Run once in Supabase ->
--  SQL Editor, after 016. Safe to run again.
-- =====================================================================

-- Can the signed-in user see this person's totals? (it's them, or they follow them)
create or replace function public.can_see_totals(uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    uid = auth.uid()
    or exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = uid));
$$;
revoke all on function public.can_see_totals(uuid) from public, anon;
grant execute on function public.can_see_totals(uuid) to authenticated;

-- The three totals, or nulls when you're not allowed to see them.
-- Security definer so it can count follow rows the caller can no longer read.
create or replace function public.profile_totals(uid uuid)
returns table (followers int, following int, workouts int)
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.follows f where f.followee_id = uid)::int,
         (select count(*) from public.follows f where f.follower_id = uid)::int,
         (select count(distinct w.performed_on) from public.workouts w where w.user_id = uid)::int
  where public.can_see_totals(uid);
$$;
revoke all on function public.profile_totals(uuid) from public, anon;
grant execute on function public.profile_totals(uuid) to authenticated;

-- Follow rows: you can only read the ones you're part of
-- (the app only ever reads "who do I follow"; counts come from profile_totals).
drop policy if exists "follows: read" on public.follows;
create policy "follows: read" on public.follows for select to authenticated
  using (follower_id = auth.uid() or followee_id = auth.uid());

-- Workout counts per user: only for you and people you follow
create or replace view public.workout_ranks as
select pr.id as user_id,
       (select count(distinct w.performed_on) from public.workouts w
         where w.user_id = pr.id)::int as total_counted,
       (select count(distinct w.performed_on) from public.workouts w
         where w.user_id = pr.id and w.performed_on >= date_trunc('month', current_date)::date)::int as month_counted
from public.profiles pr
where public.can_see_totals(pr.id);
revoke all on public.workout_ranks from anon;
grant select on public.workout_ranks to authenticated;

-- Profile cards: totals are null unless you may see them (same columns, plus totals_visible at the end)
create or replace view public.profile_cards with (security_invoker = true) as
select pr.id, pr.username, pr.display_name, pr.bio, pr.is_admin, pr.created_at,
       (select count(*) from public.posts p where p.author_id = pr.id)::int                      as post_count,
       (select count(*) from public.posts p where p.author_id = pr.id and p.kind = 'pr')::int    as pr_count,
       t.followers                                                                               as follower_count,
       t.following                                                                               as following_count,
       exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = pr.id) as is_following,
       t.workouts                                                                                as workout_total,
       coalesce((select wr.month_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_month,
       pr.avatar_url,
       public.can_see_totals(pr.id)                                                              as totals_visible
from public.profiles pr
left join lateral public.profile_totals(pr.id) t on true;
revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

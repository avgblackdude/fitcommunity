-- =====================================================================
--  020 - Bookmarks (Follow is now called Bookmark) + public profile counts
--  Profiles show "Shared Workouts" and "Bookmarks" to everyone signed in.
--  Bookmarks still live in the follows table, so existing follows are
--  bookmarks now. Run once in Supabase -> SQL Editor, after 019.
--  Safe to run again.
-- =====================================================================

-- How many people bookmarked this person, and how many workouts they shared.
-- Security definer: follow rows are only readable by the people in them.
create or replace function public.profile_counts(uid uuid)
returns table (bookmarks int, shared_workouts int)
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.follows f where f.followee_id = uid)::int,
         (select count(*) from public.posts p where p.author_id = uid and p.kind = 'workout')::int
  where auth.uid() is not null;
$$;
revoke all on function public.profile_counts(uuid) from public, anon;
grant execute on function public.profile_counts(uuid) to authenticated;

-- Profile cards: same columns as 018 (same order), plus the two counts at the end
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
       public.can_see_totals(pr.id)                                                              as totals_visible,
       pr.is_private,
       c.bookmarks                                                                               as bookmark_count,
       c.shared_workouts                                                                         as shared_workout_count
from public.profiles pr
left join lateral public.profile_totals(pr.id) t on true
left join lateral public.profile_counts(pr.id) c on true;
revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

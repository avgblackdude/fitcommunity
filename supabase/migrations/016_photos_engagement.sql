-- =====================================================================
--  PROFILE PHOTOS + ENGAGEMENT
--  * profiles.avatar_url: a photo people upload (no photo = stick figure).
--    Stored in the public Storage bucket "avatars" at <user id>/avatar.jpg.
--  * engagement_scores(): points over the last 30 days, used to put
--    active accounts first in Explore's "Top" sort. Scores are never
--    shown to anyone.
--      profile photo  +2
--      workout posted +2 each
--      like received  +10 each (on your posts, from other people)
--      comment received +4 each (on your posts, from other people)
--  Run this whole file once in Supabase -> SQL Editor (after 015).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

-- 1. Photo column. Only a URL into your own folder of the avatars bucket is accepted.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles add constraint profiles_avatar_url_check check (
  avatar_url is null or (
    char_length(avatar_url) <= 400 and
    avatar_url ~ ('^https://[a-z0-9.-]+/storage/v1/object/public/avatars/' || id::text || '/avatar\.jpg\?v=[0-9]+$')
  ));
grant update (display_name, bio, weekly_goal, avatar_url) on public.profiles to authenticated;

-- 2. Storage bucket (public so photos load anywhere; 2 MB, images only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: signed-in users read" on storage.objects;
create policy "avatars: signed-in users read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars');
drop policy if exists "avatars: upload to your own folder" on storage.objects;
create policy "avatars: upload to your own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_banned());
drop policy if exists "avatars: replace your own" on storage.objects;
create policy "avatars: replace your own" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_banned());
drop policy if exists "avatars: delete yours (admins: any)" on storage.objects;
create policy "avatars: delete yours (admins: any)" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Admins can take down someone's photo
create or replace function public.admin_clear_avatar(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can do that.'; end if;
  update public.profiles set avatar_url = null where id = uid;
end $$;
revoke execute on function public.admin_clear_avatar(uuid) from public, anon;
grant execute on function public.admin_clear_avatar(uuid) to authenticated;

-- 3. Views carry the photo (new columns go at the end)
create or replace view public.feed_posts with (security_invoker = true) as
select p.*,
       a.username, a.display_name,
       g.slug  as group_slug,  g.name as group_name,
       ch.title as challenge_title,
       (select count(*) from public.comments c where c.post_id = p.id)::int as comment_count,
       coalesce((select jsonb_object_agg(x.kind, x.n)
                 from (select r.kind, count(*) as n from public.reactions r where r.post_id = p.id group by r.kind) x),
                '{}'::jsonb) as reaction_counts,
       coalesce((select jsonb_agg(r.kind) from public.reactions r where r.post_id = p.id and r.user_id = auth.uid()),
                '[]'::jsonb) as my_reactions,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = p.author_id), 0) as author_days,
       a.avatar_url
from public.posts p
join public.profiles a on a.id = p.author_id
left join public.groups g on g.id = p.group_id
left join public.challenges ch on ch.id = p.challenge_id;
revoke all on public.feed_posts from anon;
grant select on public.feed_posts to authenticated;

create or replace view public.comment_list with (security_invoker = true) as
select c.*,
       a.username, a.display_name,
       coalesce((select jsonb_object_agg(x.kind, x.n)
                 from (select r.kind, count(*) as n from public.reactions r where r.comment_id = c.id group by r.kind) x),
                '{}'::jsonb) as reaction_counts,
       coalesce((select jsonb_agg(r.kind) from public.reactions r where r.comment_id = c.id and r.user_id = auth.uid()),
                '[]'::jsonb) as my_reactions,
       a.avatar_url
from public.comments c
join public.profiles a on a.id = c.author_id;
revoke all on public.comment_list from anon;
grant select on public.comment_list to authenticated;

create or replace view public.profile_cards with (security_invoker = true) as
select pr.id, pr.username, pr.display_name, pr.bio, pr.is_admin, pr.created_at,
       (select count(*) from public.posts p where p.author_id = pr.id)::int                      as post_count,
       (select count(*) from public.posts p where p.author_id = pr.id and p.kind = 'pr')::int    as pr_count,
       (select count(*) from public.follows f where f.followee_id = pr.id)::int                  as follower_count,
       (select count(*) from public.follows f where f.follower_id = pr.id)::int                  as following_count,
       exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = pr.id) as is_following,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_total,
       coalesce((select wr.month_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_month,
       pr.avatar_url
from public.profiles pr;
revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

-- "Trained today" strip: same as before plus the photo
drop function if exists public.crew_today(date);
create or replace function public.crew_today(p_day date)
returns table (user_id uuid, username text, display_name text, trained boolean, exercises jsonb, post_id uuid, avatar_url text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_day < current_date - 1 or p_day > current_date + 1 then
    raise exception 'RATE_LIMIT: Only today''s activity can be shown.';
  end if;
  return query
  with people as (
    select auth.uid() as pid
    union
    select f.followee_id from public.follows f where f.follower_id = auth.uid()
  )
  select pr.id, pr.username, pr.display_name,
         (w.id is not null),
         coalesce((select jsonb_agg(jsonb_build_object('name', x.e->>'name', 'category', x.e->>'category', 'cardio', x.e ? 'cardio') order by x.o)
                     from jsonb_array_elements(w.exercises) with ordinality as x(e, o)), '[]'::jsonb),
         (select p.id from public.posts p
           where p.author_id = pr.id and p.kind = 'workout' and p.created_at::date between p_day - 1 and p_day + 1
           order by p.created_at desc limit 1),
         pr.avatar_url
  from people pe
  join public.profiles pr on pr.id = pe.pid
  left join public.workouts w on w.user_id = pr.id and w.performed_on = p_day
  where pr.id = auth.uid() or (not pr.is_banned and not public.is_blocked_between(pr.id))
  order by (pr.id = auth.uid()) desc, (w.id is not null) desc,
           jsonb_array_length(coalesce(w.exercises, '[]'::jsonb)) desc, pr.username
  limit 100;
end $$;
revoke execute on function public.crew_today(date) from public, anon;
grant execute on function public.crew_today(date) to authenticated;

-- 4. Engagement score for up to 500 accounts (last 30 days). Likes and comments
--    you leave on your own posts don't count.
create or replace function public.engagement_scores(uids uuid[])
returns table (user_id uuid, score int)
language sql stable security definer set search_path = public as $$
  with ids as (select distinct u as id from unnest(uids[1:500]) as u),
       since as (select now() - interval '30 days' as t)
  select i.id,
         (  (case when pr.avatar_url is not null then 2 else 0 end)
          + 2  * (select count(*) from public.posts p, since
                   where p.author_id = i.id and p.kind = 'workout' and p.created_at >= since.t)
          + 10 * (select count(*) from public.reactions r join public.posts p on p.id = r.post_id, since
                   where p.author_id = i.id and r.user_id <> i.id and r.created_at >= since.t)
          + 4  * (select count(*) from public.comments c join public.posts p on p.id = c.post_id, since
                   where p.author_id = i.id and c.author_id <> i.id and c.created_at >= since.t)
         )::int
  from ids i
  join public.profiles pr on pr.id = i.id
  where auth.uid() is not null and not pr.is_banned;
$$;
revoke execute on function public.engagement_scores(uuid[]) from public, anon;
grant execute on function public.engagement_scores(uuid[]) to authenticated;

create index if not exists reactions_created_at on public.reactions (created_at);
create index if not exists comments_created_at  on public.comments (created_at);

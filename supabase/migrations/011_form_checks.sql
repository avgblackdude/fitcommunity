-- =====================================================================
--  FORM-CHECK VIDEOS: short lift videos posted in groups for feedback.
--  Videos live in a private Storage bucket "form-checks" (50 MB max;
--  the app also keeps them to 60 seconds). Only signed-in users can watch.
--  Run this whole file once in Supabase -> SQL Editor (after 010).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

-- Storage path: <author id>/<random uuid>.<mp4|mov|webm>
alter table public.posts add column if not exists video_path text
  check (video_path is null or video_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp4|mov|webm)$');

-- Post kinds: + 'formcheck' (needs a video and a group)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.posts'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format('alter table public.posts drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.posts add constraint posts_kind_check
  check (kind in ('text', 'workout', 'pr', 'recap', 'formcheck'));
alter table public.posts add constraint posts_content_check check (
     (kind = 'text'      and char_length(btrim(body)) > 0)
  or (kind = 'workout'   and workout is not null)
  or (kind = 'pr'        and pr is not null)
  or (kind = 'recap'     and recap is not null)
  or (kind = 'formcheck' and video_path is not null and group_id is not null)
);

-- A post's video must be in the author's own folder
drop policy if exists "posts: create as yourself" on public.posts;
create policy "posts: create as yourself" on public.posts for insert to authenticated
  with check (
    author_id = auth.uid() and not public.is_banned()
    and (group_id is null or exists (select 1 from public.group_members m
                                     where m.group_id = posts.group_id and m.user_id = auth.uid()))
    and (challenge_id is null or exists (select 1 from public.challenge_participants cp
                                         where cp.challenge_id = posts.challenge_id and cp.user_id = auth.uid()))
    and (video_path is null or split_part(video_path, '/', 1) = auth.uid()::text)
  );

-- Anti-spam limits (same as before, plus 3 form-check videos per day)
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
    if new.kind = 'formcheck' then
      select count(*) into n from public.posts
        where author_id = new.author_id and kind = 'formcheck' and created_at > now() - interval '1 day';
      if n >= 3 then
        raise exception 'RATE_LIMIT: You can post up to 3 form-check videos per day.';
      end if;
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

-- Rebuild the feed view so it includes video_path
drop view if exists public.feed_posts;
create view public.feed_posts with (security_invoker = true) as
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
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = p.author_id), 0) as author_days
from public.posts p
join public.profiles a on a.id = p.author_id
left join public.groups g on g.id = p.group_id
left join public.challenges ch on ch.id = p.challenge_id;

revoke all on public.feed_posts from anon;
grant select on public.feed_posts to authenticated;

-- ---------------------------------------------------------------------
--  Storage bucket (private) + who can upload / watch / delete
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-checks', 'form-checks', false, 52428800, array['video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "form-checks: signed-in users watch" on storage.objects;
create policy "form-checks: signed-in users watch" on storage.objects for select to authenticated
  using (bucket_id = 'form-checks');
drop policy if exists "form-checks: upload to your own folder" on storage.objects;
create policy "form-checks: upload to your own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'form-checks' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_banned());
drop policy if exists "form-checks: delete yours (admins: any)" on storage.objects;
create policy "form-checks: delete yours (admins: any)" on storage.objects for delete to authenticated
  using (bucket_id = 'form-checks' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

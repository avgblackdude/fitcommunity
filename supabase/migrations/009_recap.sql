-- =====================================================================
--  WEEKLY RECAP POSTS
--  Run this whole file once in Supabase -> SQL Editor (after 008).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

-- recap = { week_start, week_end, sessions, sets, volume, unit, prs: [...], bw_change, bw_unit, goal, goal_met }
alter table public.posts add column if not exists recap jsonb
  check (recap is null or (jsonb_typeof(recap) = 'object' and pg_column_size(recap) < 4000));

-- Replace the post-kind checks so 'recap' is allowed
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
  check (kind in ('text', 'workout', 'pr', 'recap'));
alter table public.posts add constraint posts_content_check check (
     (kind = 'text'    and char_length(btrim(body)) > 0)
  or (kind = 'workout' and workout is not null)
  or (kind = 'pr'      and pr is not null)
  or (kind = 'recap'   and recap is not null)
);

-- The feed view lists p.* when it is created, so rebuild it to pick up the new column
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

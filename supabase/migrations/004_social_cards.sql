-- =====================================================================
--  SOCIAL: "who trained today" strip + author tier on posts
--  Run this whole file once in Supabase -> SQL Editor (after 003).
--  It is safe to run again. New projects don't need it: the same SQL is
--  at the end of schema.sql.
-- =====================================================================

-- Me + everyone I follow, with what body parts they trained on p_day.
-- Exposes exercise names/body parts only (never sets or weights), for one day.
create or replace function public.crew_today(p_day date)
returns table (user_id uuid, username text, display_name text, trained boolean, exercises jsonb, post_id uuid)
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
           order by p.created_at desc limit 1)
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

-- Posts now carry the author's days trained (for the tier badge); new column at the end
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
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = p.author_id), 0) as author_days
from public.posts p
join public.profiles a on a.id = p.author_id
left join public.groups g on g.id = p.group_id
left join public.challenges ch on ch.id = p.challenge_id;

revoke all on public.feed_posts from anon;
grant select on public.feed_posts to authenticated;

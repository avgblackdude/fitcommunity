-- =====================================================================
--  018 - Private profiles
--  A private account only uses the Personal tab: it can't post, comment,
--  like, follow or join groups, nobody can follow it, and it doesn't show
--  in search. Going private removes all its follows (both ways), so going
--  public again starts at 0 followers / 0 following. Old posts, comments
--  and likes stay visible. Run once in Supabase -> SQL Editor, after 017.
--  Safe to run again.
-- =====================================================================

alter table public.profiles add column if not exists is_private boolean not null default false;
-- Not in the column update grant on purpose: the only way to change it is
-- set_profile_private(), so the follows are always cleared.

create or replace function public.set_profile_private(p_private boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Not signed in'; end if;
  update public.profiles set is_private = coalesce(p_private, false) where id = me;
  if p_private then
    delete from public.follows where follower_id = me or followee_id = me;
  end if;
end $$;
revoke all on function public.set_profile_private(boolean) from public, anon;
grant execute on function public.set_profile_private(boolean) to authenticated;

-- Server-side guard: private accounts can't add anything social,
-- and nobody can follow a private account.
create or replace function public.block_private_social()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and exists (select 1 from public.profiles where id = auth.uid() and is_private) then
    raise exception 'Private accounts can''t use Social. Make your profile public in Settings first.'
      using errcode = 'P0001';
  end if;
  -- Nested on purpose: new.followee_id only exists on follows (see 019)
  if tg_table_name = 'follows' then
    if exists (select 1 from public.profiles where id = new.followee_id and is_private) then
      raise exception 'This account is private.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists private_guard on public.posts;
create trigger private_guard before insert on public.posts for each row execute function public.block_private_social();
drop trigger if exists private_guard on public.comments;
create trigger private_guard before insert on public.comments for each row execute function public.block_private_social();
drop trigger if exists private_guard on public.reactions;
create trigger private_guard before insert on public.reactions for each row execute function public.block_private_social();
drop trigger if exists private_guard on public.follows;
create trigger private_guard before insert on public.follows for each row execute function public.block_private_social();
drop trigger if exists private_guard on public.group_members;
create trigger private_guard before insert on public.group_members for each row execute function public.block_private_social();
drop trigger if exists private_guard on public.challenge_participants;
create trigger private_guard before insert on public.challenge_participants for each row execute function public.block_private_social();

-- Profile cards: same as 017 plus is_private at the end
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
       pr.is_private
from public.profiles pr
left join lateral public.profile_totals(pr.id) t on true;
revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

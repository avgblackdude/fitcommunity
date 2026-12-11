-- =====================================================================
--  LiftScroller database schema
--  Run this ONCE in a new Supabase project:
--  Dashboard -> SQL Editor -> New query -> paste this whole file -> Run
-- =====================================================================

-- ---------------------------------------------------------------------
--  PROFILES (one per user, created automatically at sign-up)
-- ---------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default '' check (char_length(display_name) <= 40),
  bio          text not null default '' check (char_length(bio) <= 280),
  is_admin     boolean not null default false,
  is_banned    boolean not null default false,
  created_at   timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  uname text := lower(coalesce(new.raw_user_meta_data->>'username', ''));
begin
  if uname !~ '^[a-z0-9_]{3,20}$' or exists (select 1 from public.profiles where username = uname) then
    uname := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, uname, left(coalesce(new.raw_user_meta_data->>'display_name', uname), 40));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Lets the sign-up form check a username before the account exists
create or replace function public.username_available(name text)
returns boolean language sql stable security definer set search_path = public as $$
  select lower(name) ~ '^[a-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles where username = lower(name));
$$;

-- ---------------------------------------------------------------------
--  SOCIAL GRAPH
-- ---------------------------------------------------------------------
create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index on public.follows (followee_id);

create table public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_blocked_fk foreign key (blocked_id) references public.profiles(id) on delete cascade,
  check (blocker_id <> blocked_id)
);
create index on public.blocks (blocked_id);

-- ---------------------------------------------------------------------
--  HELPER FUNCTIONS used by the security policies
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.is_banned()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_banned from public.profiles where id = auth.uid()), false);
$$;

-- true if the signed-in user blocked `other`, or `other` blocked them
create or replace function public.is_blocked_between(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = auth.uid() and blocked_id = other)
       or (blocker_id = other and blocked_id = auth.uid())
  );
$$;

-- ---------------------------------------------------------------------
--  GROUPS & CHALLENGES
-- ---------------------------------------------------------------------
create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name        text not null check (char_length(name) between 3 and 60),
  description text not null default '' check (char_length(description) <= 500),
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create table public.group_members (
  group_id  uuid not null references public.groups(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index on public.group_members (user_id);

-- The creator automatically becomes the group's owner
create or replace function public.add_group_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into public.group_members (group_id, user_id, role) values (new.id, new.created_by, 'owner');
  end if;
  return new;
end $$;
create trigger on_group_created after insert on public.groups
  for each row execute function public.add_group_owner();

create table public.challenges (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid references public.groups(id) on delete cascade,
  title       text not null check (char_length(title) between 3 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  goal        int  not null check (goal between 1 and 365),
  starts_on   date not null,
  ends_on     date not null,
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on),
  check (ends_on - starts_on <= 366)
);
create index on public.challenges (group_id);

create table public.challenge_participants (
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  joined_at    timestamptz not null default now(),
  primary key (challenge_id, user_id)
);
create index on public.challenge_participants (user_id);

-- ---------------------------------------------------------------------
--  POSTS, COMMENTS, REACTIONS
-- ---------------------------------------------------------------------
create table public.posts (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  kind         text not null check (kind in ('text', 'workout', 'pr')),
  body         text not null default '' check (char_length(body) <= 2000),
  workout      jsonb check (workout is null or (jsonb_typeof(workout) = 'object' and pg_column_size(workout) < 20000)),
  pr           jsonb check (pr is null or (jsonb_typeof(pr) = 'object' and pg_column_size(pr) < 2000)),
  group_id     uuid references public.groups(id) on delete cascade,
  challenge_id uuid references public.challenges(id) on delete set null,
  created_at   timestamptz not null default now(),
  edited_at    timestamptz,
  check (
       (kind = 'text'    and char_length(btrim(body)) > 0)
    or (kind = 'workout' and workout is not null)
    or (kind = 'pr'      and pr is not null)
  )
);
create index on public.posts (created_at desc);
create index on public.posts (author_id, created_at desc);
create index on public.posts (group_id, created_at desc);
create index on public.posts (challenge_id);

create table public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  body       text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index on public.comments (post_id, created_at);

create table public.reactions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  post_id    uuid references public.posts(id) on delete cascade,
  comment_id uuid references public.comments(id) on delete cascade,
  kind       text not null check (kind in ('strong', 'fire', 'clap', 'love')),
  created_at timestamptz not null default now(),
  check (num_nonnulls(post_id, comment_id) = 1)
);
create unique index reactions_post_unique    on public.reactions (user_id, post_id, kind)    where post_id is not null;
create unique index reactions_comment_unique on public.reactions (user_id, comment_id, kind) where comment_id is not null;
create index on public.reactions (post_id);
create index on public.reactions (comment_id);

-- ---------------------------------------------------------------------
--  NOTIFICATIONS (written only by the triggers below)
-- ---------------------------------------------------------------------
create table public.notifications (
  id           bigint generated always as identity primary key,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id     uuid not null,
  type         text not null check (type in ('comment', 'reaction', 'follow', 'challenge_join')),
  detail       text,
  post_id      uuid references public.posts(id) on delete cascade,
  challenge_id uuid references public.challenges(id) on delete cascade,
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  constraint notifications_actor_fk foreign key (actor_id) references public.profiles(id) on delete cascade
);
create index on public.notifications (recipient_id, created_at desc);

create or replace function public.notify(recipient uuid, actor uuid, ntype text, ndetail text, npost uuid, nchallenge uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if recipient is null or recipient = actor then return; end if;
  if exists (select 1 from public.blocks
             where (blocker_id = recipient and blocked_id = actor) or (blocker_id = actor and blocked_id = recipient)) then
    return;
  end if;
  insert into public.notifications (recipient_id, actor_id, type, detail, post_id, challenge_id)
  values (recipient, actor, ntype, ndetail, npost, nchallenge);
end $$;
revoke execute on function public.notify(uuid, uuid, text, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.on_comment_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify((select author_id from public.posts where id = new.post_id), new.author_id, 'comment',
                        left(new.body, 80), new.post_id, null);
  return new;
end $$;
create trigger comment_notify after insert on public.comments
  for each row execute function public.on_comment_notify();

create or replace function public.on_reaction_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.post_id is not null then
    perform public.notify((select author_id from public.posts where id = new.post_id), new.user_id, 'reaction',
                          new.kind, new.post_id, null);
  else
    perform public.notify((select author_id from public.comments where id = new.comment_id), new.user_id, 'reaction',
                          new.kind, (select post_id from public.comments where id = new.comment_id), null);
  end if;
  return new;
end $$;
create trigger reaction_notify after insert on public.reactions
  for each row execute function public.on_reaction_notify();

create or replace function public.on_follow_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(new.followee_id, new.follower_id, 'follow', null, null, null);
  return new;
end $$;
create trigger follow_notify after insert on public.follows
  for each row execute function public.on_follow_notify();

create or replace function public.on_challenge_join_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify((select created_by from public.challenges where id = new.challenge_id), new.user_id,
                        'challenge_join', null, null, new.challenge_id);
  return new;
end $$;
create trigger challenge_join_notify after insert on public.challenge_participants
  for each row execute function public.on_challenge_join_notify();

-- ---------------------------------------------------------------------
--  MODERATION
-- ---------------------------------------------------------------------
create table public.reports (
  id          bigint generated always as identity primary key,
  reporter_id uuid not null default auth.uid(),
  post_id     uuid references public.posts(id) on delete cascade,
  comment_id  uuid references public.comments(id) on delete cascade,
  user_id     uuid,
  reason      text not null check (char_length(btrim(reason)) between 1 and 500),
  status      text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint reports_reporter_fk foreign key (reporter_id) references public.profiles(id) on delete cascade,
  constraint reports_user_fk     foreign key (user_id)     references public.profiles(id) on delete cascade,
  check (num_nonnulls(post_id, comment_id, user_id) >= 1)
);
create index on public.reports (status, created_at desc);

-- Admin-only: ban or unban a user (banned users can still read but not post, comment or react)
create or replace function public.admin_set_banned(target uuid, banned boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can do that'; end if;
  update public.profiles set is_banned = banned where id = target and not is_admin;
end $$;

-- Deletes the signed-in user's account and (by cascade) everything they posted
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------
--  RATE LIMITS (anti-spam)
-- ---------------------------------------------------------------------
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
  end if;
  return new;
end $$;
create trigger posts_rate_limit    before insert on public.posts    for each row execute function public.enforce_rate_limit();
create trigger comments_rate_limit before insert on public.comments for each row execute function public.enforce_rate_limit();
create trigger reports_rate_limit  before insert on public.reports  for each row execute function public.enforce_rate_limit();
create trigger groups_rate_limit   before insert on public.groups   for each row execute function public.enforce_rate_limit();

-- ---------------------------------------------------------------------
--  ROW LEVEL SECURITY
--  Logged-out visitors (anon) get nothing. Signed-in users read everything
--  except content from people they blocked / who blocked them.
-- ---------------------------------------------------------------------
alter table public.profiles               enable row level security;
alter table public.follows                enable row level security;
alter table public.blocks                 enable row level security;
alter table public.groups                 enable row level security;
alter table public.group_members          enable row level security;
alter table public.challenges             enable row level security;
alter table public.challenge_participants enable row level security;
alter table public.posts                  enable row level security;
alter table public.comments               enable row level security;
alter table public.reactions              enable row level security;
alter table public.notifications          enable row level security;
alter table public.reports                enable row level security;

-- Table access for signed-in users (the policies below then narrow it down row by row)
grant usage on schema public to anon, authenticated;
grant select, insert, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.admin_set_banned(uuid, boolean) to authenticated;

-- Only some columns may be changed by users (stops e.g. someone making themselves admin)
revoke update on public.profiles      from anon, authenticated;
revoke update on public.posts         from anon, authenticated;
revoke update on public.notifications from anon, authenticated;
revoke update on public.reports       from anon, authenticated;
revoke update on public.groups        from anon, authenticated;
revoke update on public.challenges    from anon, authenticated;
grant update (display_name, bio)  on public.profiles      to authenticated;
grant update (body, edited_at)    on public.posts         to authenticated;
grant update (read_at)            on public.notifications to authenticated;
grant update (status, resolved_by) on public.reports      to authenticated;
grant update (name, description)  on public.groups        to authenticated;
grant update (title, description) on public.challenges    to authenticated;

-- profiles
create policy "profiles: signed-in users can read" on public.profiles
  for select to authenticated using (true);
create policy "profiles: edit your own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- follows
create policy "follows: read" on public.follows for select to authenticated using (true);
create policy "follows: follow as yourself" on public.follows for insert to authenticated
  with check (follower_id = auth.uid() and not public.is_banned() and not public.is_blocked_between(followee_id));
create policy "follows: unfollow" on public.follows for delete to authenticated using (follower_id = auth.uid());

-- blocks (private: only you see who you blocked)
create policy "blocks: read your own" on public.blocks for select to authenticated using (blocker_id = auth.uid());
create policy "blocks: add" on public.blocks for insert to authenticated with check (blocker_id = auth.uid());
create policy "blocks: remove" on public.blocks for delete to authenticated using (blocker_id = auth.uid());

-- groups
create policy "groups: read" on public.groups for select to authenticated using (true);
create policy "groups: create" on public.groups for insert to authenticated
  with check (created_by = auth.uid() and not public.is_banned());
create policy "groups: owner or admin edits" on public.groups for update to authenticated
  using (created_by = auth.uid() or public.is_admin());
create policy "groups: owner or admin deletes" on public.groups for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

-- group members
create policy "members: read" on public.group_members for select to authenticated using (true);
create policy "members: join" on public.group_members for insert to authenticated
  with check (user_id = auth.uid() and role = 'member' and not public.is_banned());
create policy "members: leave" on public.group_members for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- challenges
create policy "challenges: read" on public.challenges for select to authenticated using (true);
create policy "challenges: create" on public.challenges for insert to authenticated
  with check (
    created_by = auth.uid() and not public.is_banned()
    and (group_id is null or exists (select 1 from public.group_members m
                                     where m.group_id = challenges.group_id and m.user_id = auth.uid()))
  );
create policy "challenges: creator or admin edits" on public.challenges for update to authenticated
  using (created_by = auth.uid() or public.is_admin());
create policy "challenges: creator or admin deletes" on public.challenges for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

-- challenge participants
create policy "participants: read" on public.challenge_participants for select to authenticated using (true);
create policy "participants: join" on public.challenge_participants for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
create policy "participants: leave" on public.challenge_participants for delete to authenticated
  using (user_id = auth.uid());

-- posts
create policy "posts: read (except blocked)" on public.posts for select to authenticated
  using (not public.is_blocked_between(author_id));
create policy "posts: create as yourself" on public.posts for insert to authenticated
  with check (
    author_id = auth.uid() and not public.is_banned()
    and (group_id is null or exists (select 1 from public.group_members m
                                     where m.group_id = posts.group_id and m.user_id = auth.uid()))
    and (challenge_id is null or exists (select 1 from public.challenge_participants cp
                                         where cp.challenge_id = posts.challenge_id and cp.user_id = auth.uid()))
  );
create policy "posts: edit your own" on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "posts: delete your own (admins: any)" on public.posts for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

-- comments
create policy "comments: read (except blocked)" on public.comments for select to authenticated
  using (not public.is_blocked_between(author_id));
create policy "comments: create as yourself" on public.comments for insert to authenticated
  with check (
    author_id = auth.uid() and not public.is_banned()
    and not public.is_blocked_between((select p.author_id from public.posts p where p.id = post_id))
  );
create policy "comments: delete yours, on your post, or as admin" on public.comments for delete to authenticated
  using (
    author_id = auth.uid() or public.is_admin()
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
  );

-- reactions
create policy "reactions: read" on public.reactions for select to authenticated using (true);
create policy "reactions: add as yourself" on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
create policy "reactions: remove your own" on public.reactions for delete to authenticated
  using (user_id = auth.uid());

-- notifications
create policy "notifications: read your own" on public.notifications for select to authenticated
  using (recipient_id = auth.uid());
create policy "notifications: mark your own read" on public.notifications for update to authenticated
  using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
create policy "notifications: delete your own" on public.notifications for delete to authenticated
  using (recipient_id = auth.uid());

-- reports
create policy "reports: file as yourself" on public.reports for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'open' and resolved_by is null);
create policy "reports: read your own (admins: all)" on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());
create policy "reports: admins resolve" on public.reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
--  VIEWS the app reads from (security_invoker = the policies above apply)
-- ---------------------------------------------------------------------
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
                '[]'::jsonb) as my_reactions
from public.posts p
join public.profiles a on a.id = p.author_id
left join public.groups g on g.id = p.group_id
left join public.challenges ch on ch.id = p.challenge_id;

create view public.comment_list with (security_invoker = true) as
select c.*,
       a.username, a.display_name,
       coalesce((select jsonb_object_agg(x.kind, x.n)
                 from (select r.kind, count(*) as n from public.reactions r where r.comment_id = c.id group by r.kind) x),
                '{}'::jsonb) as reaction_counts,
       coalesce((select jsonb_agg(r.kind) from public.reactions r where r.comment_id = c.id and r.user_id = auth.uid()),
                '[]'::jsonb) as my_reactions
from public.comments c
join public.profiles a on a.id = c.author_id;

create view public.profile_cards with (security_invoker = true) as
select pr.id, pr.username, pr.display_name, pr.bio, pr.is_admin, pr.created_at,
       (select count(*) from public.posts p where p.author_id = pr.id)::int                      as post_count,
       (select count(*) from public.posts p where p.author_id = pr.id and p.kind = 'pr')::int    as pr_count,
       (select count(*) from public.follows f where f.followee_id = pr.id)::int                  as follower_count,
       (select count(*) from public.follows f where f.follower_id = pr.id)::int                  as following_count,
       exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = pr.id) as is_following
from public.profiles pr;

create view public.group_cards with (security_invoker = true) as
select g.*,
       (select count(*) from public.group_members m where m.group_id = g.id)::int as member_count,
       exists (select 1 from public.group_members m where m.group_id = g.id and m.user_id = auth.uid()) as is_member
from public.groups g;

create view public.challenge_cards with (security_invoker = true) as
select ch.*,
       g.slug as group_slug, g.name as group_name,
       (select count(*) from public.challenge_participants cp where cp.challenge_id = ch.id)::int as participant_count,
       exists (select 1 from public.challenge_participants cp
               where cp.challenge_id = ch.id and cp.user_id = auth.uid()) as is_participant
from public.challenges ch
left join public.groups g on g.id = ch.group_id;

-- Progress = workout posts tagged with the challenge, inside its date range
create view public.challenge_leaderboard with (security_invoker = true) as
select cp.challenge_id, cp.user_id, pr.username, pr.display_name, ch.goal,
       (select count(*) from public.posts p
         where p.challenge_id = cp.challenge_id and p.author_id = cp.user_id and p.kind = 'workout'
           and p.created_at::date between ch.starts_on and ch.ends_on)::int as progress
from public.challenge_participants cp
join public.challenges ch on ch.id = cp.challenge_id
join public.profiles pr on pr.id = cp.user_id;

-- Views are for signed-in users only
revoke all on public.feed_posts, public.comment_list, public.profile_cards,
              public.group_cards, public.challenge_cards, public.challenge_leaderboard from anon;
grant select on public.feed_posts, public.comment_list, public.profile_cards,
                public.group_cards, public.challenge_cards, public.challenge_leaderboard to authenticated;

-- ---------------------------------------------------------------------
--  REALTIME: live updates for new posts, comments and notifications
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.posts, public.comments, public.notifications;

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/002_workout_log.sql)
-- ---------------------------------------------------------------------
-- =====================================================================
--  WORKOUT LOG + RANK TIERS
--  Already ran schema.sql before this feature existed? Run this whole
--  file once in Supabase -> SQL Editor. It is safe to run again.
--  (New projects don't need it: the same SQL is at the end of schema.sql.)
-- =====================================================================

-- Each workout a user completes. Private: only the owner can read the rows;
-- everyone can see the COUNTS through the workout_ranks view below.
create table if not exists public.workouts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  performed_on date not null default current_date,
  title        text check (title is null or char_length(title) <= 60),
  unit         text not null default 'lb' check (unit in ('lb', 'kg')),
  dist_unit    text not null default 'mi' check (dist_unit in ('mi', 'km')),
  exercises    jsonb not null check (
                 jsonb_typeof(exercises) = 'array'
                 and jsonb_array_length(exercises) between 1 and 30
                 and pg_column_size(exercises) < 20000),
  notes        text not null default '' check (char_length(notes) <= 1000),
  post_id      uuid references public.posts(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists workouts_user_day_idx on public.workouts (user_id, performed_on desc);

-- Bring in workouts that were already shared as posts (runs before the
-- date/rate-limit triggers exist, so old dates are allowed here only)
insert into public.workouts (user_id, performed_on, title, unit, dist_unit, exercises, notes, post_id, created_at)
select p.author_id, p.created_at::date,
       left(p.workout->>'title', 60),
       case when p.workout->>'unit' = 'kg' then 'kg' else 'lb' end,
       case when p.workout->>'distUnit' = 'km' then 'km' else 'mi' end,
       p.workout->'exercises', '', p.id, p.created_at
from public.posts p
where p.kind = 'workout'
  and jsonb_typeof(p.workout->'exercises') = 'array'
  and jsonb_array_length(p.workout->'exercises') between 1 and 30
  and not exists (select 1 from public.workouts w where w.post_id = p.id);

-- Workouts can be logged for today or up to 7 days back, never the future.
-- (+1 day allows for time zones ahead of the server's UTC clock.)
create or replace function public.check_workout_date()
returns trigger language plpgsql as $$
begin
  if new.performed_on < current_date - 7 or new.performed_on > current_date + 1 then
    raise exception 'RATE_LIMIT: Workouts can only be logged for today or the past 7 days.';
  end if;
  return new;
end $$;
drop trigger if exists workouts_date_guard on public.workouts;
create trigger workouts_date_guard before insert on public.workouts
  for each row execute function public.check_workout_date();

-- Anti-spam limits (same function as in schema.sql, plus the workouts branch)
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
  end if;
  return new;
end $$;
drop trigger if exists workouts_rate_limit on public.workouts;
create trigger workouts_rate_limit before insert on public.workouts
  for each row execute function public.enforce_rate_limit();

-- Security: owner-only rows
alter table public.workouts enable row level security;
revoke all on public.workouts from anon;
grant select, insert, delete on public.workouts to authenticated;
revoke update on public.workouts from authenticated;
grant update (title, notes, exercises) on public.workouts to authenticated;

drop policy if exists "workouts: read your own" on public.workouts;
create policy "workouts: read your own" on public.workouts for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "workouts: log as yourself" on public.workouts;
create policy "workouts: log as yourself" on public.workouts for insert to authenticated
  with check (
    user_id = auth.uid() and not public.is_banned()
    and (post_id is null or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  );
drop policy if exists "workouts: edit your own" on public.workouts;
create policy "workouts: edit your own" on public.workouts for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "workouts: delete your own" on public.workouts;
create policy "workouts: delete your own" on public.workouts for delete to authenticated
  using (user_id = auth.uid());

-- Rank counts. At most 2 workouts per day count toward rank.
-- Deliberately NOT security_invoker: it reads every user's workouts but only
-- exposes the counts, never the workouts themselves.
create or replace view public.workout_ranks as
with per_day as (
  select w.user_id, w.performed_on, least(count(*), 2)::int as counted
  from public.workouts w
  group by w.user_id, w.performed_on
)
select pr.id as user_id,
       coalesce(sum(d.counted), 0)::int as total_counted,
       coalesce(sum(d.counted) filter (where d.performed_on >= date_trunc('month', current_date)::date), 0)::int as month_counted
from public.profiles pr
left join per_day d on d.user_id = pr.id
group by pr.id;

revoke all on public.workout_ranks from anon;
grant select on public.workout_ranks to authenticated;

-- Profile cards now include workout counts (new columns go at the end)
create or replace view public.profile_cards with (security_invoker = true) as
select pr.id, pr.username, pr.display_name, pr.bio, pr.is_admin, pr.created_at,
       (select count(*) from public.posts p where p.author_id = pr.id)::int                      as post_count,
       (select count(*) from public.posts p where p.author_id = pr.id and p.kind = 'pr')::int    as pr_count,
       (select count(*) from public.follows f where f.followee_id = pr.id)::int                  as follower_count,
       (select count(*) from public.follows f where f.follower_id = pr.id)::int                  as following_count,
       exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = pr.id) as is_following,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_total,
       coalesce((select wr.month_counted from public.workout_ranks wr where wr.user_id = pr.id), 0) as workout_month
from public.profiles pr;

revoke all on public.profile_cards from anon;
grant select on public.profile_cards to authenticated;

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/003_day_log.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/004_social_cards.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/005_gyms.sql)
-- ---------------------------------------------------------------------
-- =====================================================================
--  GYMS: gym locator (OpenStreetMap) + text reviews
--  Run this whole file once in Supabase -> SQL Editor (after 004).
--  It is safe to run again. New projects don't need it: the same SQL is
--  at the end of schema.sql.
-- =====================================================================

-- Gyms people have opened or reviewed. OSM gyms keep their OpenStreetMap id;
-- gyms added by members have no OSM id.
create table if not exists public.gyms (
  id         uuid primary key default gen_random_uuid(),
  osm_type   text check (osm_type in ('node', 'way', 'relation')),
  osm_id     bigint,
  name       text not null check (char_length(btrim(name)) between 1 and 100),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  address    text not null default '' check (char_length(address) <= 200),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check ((osm_type is null) = (osm_id is null))
);
create unique index if not exists gyms_osm_unique on public.gyms (osm_type, osm_id);
create index if not exists gyms_lat_lon_idx on public.gyms (lat, lon);

-- One text review per person per gym (editable)
create table if not exists public.gym_reviews (
  id         uuid primary key default gen_random_uuid(),
  gym_id     uuid not null references public.gyms(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  body       text not null check (char_length(btrim(body)) between 10 and 2000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz,
  unique (gym_id, author_id)
);
create index if not exists gym_reviews_gym_idx on public.gym_reviews (gym_id, created_at desc);
create index if not exists gym_reviews_author_idx on public.gym_reviews (author_id, created_at desc);

-- Reviews can be reported (user_id = the review's author keeps the existing check happy)
alter table public.reports add column if not exists review_id uuid references public.gym_reviews(id) on delete cascade;

-- Anti-spam limits (same function as before, plus gyms and gym_reviews)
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
drop trigger if exists gyms_rate_limit on public.gyms;
create trigger gyms_rate_limit before insert on public.gyms
  for each row execute function public.enforce_rate_limit();
drop trigger if exists gym_reviews_rate_limit on public.gym_reviews;
create trigger gym_reviews_rate_limit before insert on public.gym_reviews
  for each row execute function public.enforce_rate_limit();

-- Security
alter table public.gyms enable row level security;
alter table public.gym_reviews enable row level security;
revoke all on public.gyms, public.gym_reviews from anon;
grant select, insert, delete on public.gyms, public.gym_reviews to authenticated;
revoke update on public.gyms, public.gym_reviews from authenticated;
grant update (name, address) on public.gyms to authenticated;          -- admins only, by policy
grant update (body, edited_at) on public.gym_reviews to authenticated;

drop policy if exists "gyms: read" on public.gyms;
create policy "gyms: read" on public.gyms for select to authenticated using (true);
drop policy if exists "gyms: add as yourself" on public.gyms;
create policy "gyms: add as yourself" on public.gyms for insert to authenticated
  with check (created_by = auth.uid() and not public.is_banned());
drop policy if exists "gyms: admins edit" on public.gyms;
create policy "gyms: admins edit" on public.gyms for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "gyms: admins delete" on public.gyms;
create policy "gyms: admins delete" on public.gyms for delete to authenticated
  using (public.is_admin());

drop policy if exists "gym reviews: read (except blocked)" on public.gym_reviews;
create policy "gym reviews: read (except blocked)" on public.gym_reviews for select to authenticated
  using (not public.is_blocked_between(author_id));
drop policy if exists "gym reviews: write as yourself" on public.gym_reviews;
create policy "gym reviews: write as yourself" on public.gym_reviews for insert to authenticated
  with check (author_id = auth.uid() and not public.is_banned());
drop policy if exists "gym reviews: edit your own" on public.gym_reviews;
create policy "gym reviews: edit your own" on public.gym_reviews for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "gym reviews: delete yours (admins: any)" on public.gym_reviews;
create policy "gym reviews: delete yours (admins: any)" on public.gym_reviews for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

-- Views the app reads from (security_invoker = the policies above apply)
create or replace view public.gym_cards with (security_invoker = true) as
select g.*,
       (select count(*) from public.gym_reviews r where r.gym_id = g.id)::int as review_count,
       (select max(r.created_at) from public.gym_reviews r where r.gym_id = g.id) as last_review_at
from public.gyms g;

create or replace view public.gym_review_list with (security_invoker = true) as
select r.*,
       a.username, a.display_name,
       coalesce((select wr.total_counted from public.workout_ranks wr where wr.user_id = r.author_id), 0) as author_days,
       g.name as gym_name
from public.gym_reviews r
join public.profiles a on a.id = r.author_id
join public.gyms g on g.id = r.gym_id;

revoke all on public.gym_cards, public.gym_review_list from anon;
grant select on public.gym_cards, public.gym_review_list to authenticated;

-- =====================================================================
--  (copied from supabase/migrations/006_bodyweight.sql)
-- =====================================================================
--  BODYWEIGHT TRACKER
--  Run this whole file once in Supabase -> SQL Editor. Safe to run again.
--  (New projects don't need it: the same SQL is at the end of schema.sql.)
-- =====================================================================

-- One weight per user per day. Private: only the owner can see their entries.
create table if not exists public.bodyweights (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  measured_on  date not null default current_date,
  weight       numeric(5,1) not null check (weight between 20 and 1000),
  unit         text not null default 'lb' check (unit in ('lb', 'kg')),
  created_at   timestamptz not null default now(),
  unique (user_id, measured_on)
);
create index if not exists bodyweights_user_day_idx on public.bodyweights (user_id, measured_on);

-- No future dates (+1 day allows for time zones ahead of the server's UTC clock)
create or replace function public.check_bodyweight_date()
returns trigger language plpgsql as $$
begin
  if new.measured_on > current_date + 1 then
    raise exception 'RATE_LIMIT: Bodyweight can''t be logged for a future date.';
  end if;
  return new;
end $$;
drop trigger if exists bodyweights_date_guard on public.bodyweights;
create trigger bodyweights_date_guard before insert or update on public.bodyweights
  for each row execute function public.check_bodyweight_date();

-- Security: owner-only rows
alter table public.bodyweights enable row level security;
revoke all on public.bodyweights from anon;
grant select, insert, delete on public.bodyweights to authenticated;
revoke update on public.bodyweights from authenticated;
-- (the app saves with an upsert, which re-sets every column it sends; the
--  policies below still pin rows to their owner)
grant update (user_id, measured_on, weight, unit) on public.bodyweights to authenticated;

drop policy if exists "bodyweights: read your own" on public.bodyweights;
create policy "bodyweights: read your own" on public.bodyweights for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "bodyweights: log as yourself" on public.bodyweights;
create policy "bodyweights: log as yourself" on public.bodyweights for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
drop policy if exists "bodyweights: edit your own" on public.bodyweights;
create policy "bodyweights: edit your own" on public.bodyweights for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "bodyweights: delete your own" on public.bodyweights;
create policy "bodyweights: delete your own" on public.bodyweights for delete to authenticated
  using (user_id = auth.uid());

-- ============================================================
-- 007: Daily AI news (Social › News)
-- One row per day, written by the "daily-news" Edge Function
-- (Claude searches a list of credible sites and summarizes).
-- Signed-in users can read it; only the Edge Function (service
-- role) can write it.
-- ============================================================

create table if not exists public.news_digests (
  digest_date date primary key,
  items       jsonb not null default '[]'::jsonb,
  model       text,
  created_at  timestamptz not null default now()
);

alter table public.news_digests enable row level security;

drop policy if exists "news readable by signed-in users" on public.news_digests;
create policy "news readable by signed-in users" on public.news_digests
  for select to authenticated using (true);

revoke all on public.news_digests from anon, authenticated;
grant select on public.news_digests to authenticated;

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/008_weekly_goal.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/009_recap.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/010_team_challenges.sql)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
--  (copied from supabase/migrations/011_form_checks.sql)
-- ---------------------------------------------------------------------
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

-- =====================================================================
--  LIKES ONLY (migration 012): a single like replaces the emoji reactions
-- =====================================================================
-- 1. Keep one reaction per person per post / comment (the oldest)
delete from public.reactions r
 using public.reactions k
 where r.user_id = k.user_id
   and r.id > k.id
   and ((r.post_id is not null and r.post_id = k.post_id)
     or (r.comment_id is not null and r.comment_id = k.comment_id));

-- 2. Every reaction is a like from now on
alter table public.reactions drop constraint if exists reactions_kind_check;
update public.reactions set kind = 'like' where kind <> 'like';
alter table public.reactions alter column kind set default 'like';
alter table public.reactions add constraint reactions_kind_check check (kind = 'like');

-- 3. Like notifications say whether a post or a comment was liked
create or replace function public.on_reaction_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.post_id is not null then
    perform public.notify((select author_id from public.posts where id = new.post_id), new.user_id, 'reaction',
                          'post', new.post_id, null);
  else
    perform public.notify((select author_id from public.comments where id = new.comment_id), new.user_id, 'reaction',
                          'comment', (select post_id from public.comments where id = new.comment_id), null);
  end if;
  return new;
end $$;

-- =====================================================================
--  LOG IN WITH USERNAME (migration 013)
-- =====================================================================
-- Failed log-in attempts (only the function below reads or writes this)
create table if not exists public.login_attempts (
  username text not null,
  at       timestamptz not null default now()
);
create index if not exists login_attempts_username_at on public.login_attempts (username, at);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;

create or replace function public.login_email(uname text, pw text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  name  text := lower(ltrim(btrim(coalesce(uname, '')), '@'));
  fails int;
  acct  record;
begin
  select count(*) into fails from public.login_attempts
   where username = name and at > now() - interval '15 minutes';
  if fails >= 10 then
    raise exception 'RATE_LIMIT: Too many attempts. Try again in 15 minutes.';
  end if;

  select u.email, u.encrypted_password into acct
    from public.profiles p join auth.users u on u.id = p.id
   where p.username = name;

  if acct.email is null or acct.encrypted_password is null or coalesce(pw, '') = ''
     or extensions.crypt(pw, acct.encrypted_password) <> acct.encrypted_password then
    insert into public.login_attempts (username) values (name);
    delete from public.login_attempts where at < now() - interval '1 day';
    return null;
  end if;
  return acct.email;
end $$;
revoke all on function public.login_email(text, text) from public;
grant execute on function public.login_email(text, text) to anon, authenticated;

-- =====================================================================
--  USERNAME RULES: banned words + no all-number usernames.
--  The banned words live in the table public.banned_username_words.
--  Edit it any time in Supabase -> Table Editor (no app update needed):
--    word      lowercase letters only, e.g. "badword"
--    anywhere  true  = block it anywhere in a name ("xx_badword_xx")
--              false = block only the word on its own, optionally with
--                      numbers around it ("badword", "badword99"). Use
--                      this for short words that hide inside normal
--                      names, like "ass" in "glass".
--  Simple swaps are caught too: underscores are ignored and
--  0->o 1->i 3->e 4->a 5->s 7->t 8->b, so "b4d_w0rd" matches "badword".
--  Existing accounts are not changed. To list usernames that break the rules:
--    select username from public.profiles where public.username_problem(username) is not null;
--  Run this whole file once in Supabase -> SQL Editor (after 013).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

-- 1. The list (private: only the functions below read it)
create table if not exists public.banned_username_words (
  word       text primary key check (word ~ '^[a-z]{2,20}$'),
  anywhere   boolean not null default true,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.banned_username_words enable row level security;
revoke all on public.banned_username_words from anon, authenticated;

-- Starter list. Add or remove words in the Table Editor whenever you like.
insert into public.banned_username_words (word, anywhere, note) values
  -- reserved: would look official
  ('admin', true, 'reserved'), ('administrator', true, 'reserved'), ('moderator', true, 'reserved'),
  ('liftscroller', true, 'reserved'), ('fitcommunity', true, 'reserved'), ('official', true, 'reserved'),
  ('support', true, 'reserved'), ('staff', false, 'reserved'), ('mod', false, 'reserved'),
  ('root', false, 'reserved'), ('system', false, 'reserved'), ('null', false, 'reserved'),
  ('undefined', false, 'reserved'), ('help', false, 'reserved'), ('security', false, 'reserved'),
  ('anonymous', false, 'reserved'),
  -- profanity / sexual
  ('fuck', true, 'profanity'), ('shit', true, 'profanity'), ('bitch', true, 'profanity'),
  ('cunt', true, 'profanity'), ('asshole', true, 'profanity'), ('bastard', true, 'profanity'),
  ('whore', true, 'profanity'), ('slut', true, 'profanity'), ('pussy', true, 'profanity'),
  ('twat', true, 'profanity'), ('wank', true, 'profanity'), ('jizz', true, 'profanity'),
  ('dildo', true, 'profanity'), ('porn', true, 'profanity'), ('penis', true, 'profanity'),
  ('vagina', true, 'profanity'), ('blowjob', true, 'profanity'), ('handjob', true, 'profanity'),
  ('motherfucker', true, 'profanity'), ('nude', false, 'profanity'), ('nudes', false, 'profanity'),
  ('ass', false, 'profanity'), ('dick', false, 'profanity'), ('cock', false, 'profanity'),
  ('cum', false, 'profanity'), ('tit', false, 'profanity'), ('tits', false, 'profanity'),
  ('sex', false, 'profanity'), ('anal', false, 'profanity'), ('boobs', false, 'profanity'),
  -- slurs / hate
  ('nigger', true, 'slur'), ('nigga', true, 'slur'), ('faggot', true, 'slur'),
  ('retard', true, 'slur'), ('tranny', true, 'slur'), ('chink', true, 'slur'),
  ('wetback', true, 'slur'), ('beaner', true, 'slur'), ('kkk', true, 'hate'),
  ('hitler', true, 'hate'), ('nazi', false, 'hate'), ('fag', false, 'slur'),
  ('dyke', false, 'slur'), ('spic', false, 'slur'), ('kike', false, 'slur'),
  ('coon', false, 'slur'), ('homo', false, 'slur'),
  -- harm
  ('rapist', true, 'harm'), ('rape', false, 'harm'), ('pedophile', true, 'harm'),
  ('pedo', false, 'harm'), ('molest', true, 'harm')
on conflict (word) do nothing;

-- 2. What's wrong with a username? null = fine, otherwise
--    'format' | 'numbers' | 'not_allowed'
create or replace function public.username_problem(name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  n    text := lower(coalesce(name, ''));
  bare text;   -- without underscores
  leet text;   -- ... with number swaps turned into letters
  core text;   -- ... without numbers at the start or end
begin
  if n !~ '^[a-z0-9_]{3,20}$' then return 'format'; end if;
  bare := replace(n, '_', '');
  if bare = '' then return 'format'; end if;
  if bare ~ '^[0-9]+$' then return 'numbers'; end if;
  leet := translate(bare, '0134578', 'oieastb');
  core := regexp_replace(bare, '^[0-9]+|[0-9]+$', '', 'g');
  if exists (
    select 1 from public.banned_username_words w
     where (w.anywhere and (strpos(bare, w.word) > 0 or strpos(leet, w.word) > 0))
        or (not w.anywhere and w.word in (bare, leet, core))
  ) then
    return 'not_allowed';
  end if;
  return null;
end $$;
revoke all on function public.username_problem(text) from public, anon, authenticated;

-- 3. For the sign-up form: 'ok' | 'format' | 'numbers' | 'not_allowed' | 'taken'
--    (never says which word matched)
create or replace function public.username_check(name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare p text := public.username_problem(name);
begin
  if p is not null then return p; end if;
  if exists (select 1 from public.profiles where username = lower(name)) then return 'taken'; end if;
  return 'ok';
end $$;
revoke all on function public.username_check(text) from public;
grant execute on function public.username_check(text) to anon, authenticated;

-- Older copies of the app use this one
create or replace function public.username_available(name text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.username_problem(name) is null
     and not exists (select 1 from public.profiles where username = lower(name));
$$;

-- 4. Sign-up: a name that breaks the rules gets a neutral fallback (the form blocks it first)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  uname text := lower(coalesce(new.raw_user_meta_data->>'username', ''));
begin
  if public.username_problem(uname) is not null or exists (select 1 from public.profiles where username = uname) then
    uname := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, uname, left(coalesce(new.raw_user_meta_data->>'display_name', uname), 40));
  return new;
end $$;

-- 5. The database itself refuses banned usernames, also when someone tries to rename
--    their profile directly (the app has no rename screen, but the API would allow it)
create or replace function public.check_username_rules()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' or new.username is distinct from old.username)
     and new.username !~ '^user_[0-9a-f]{10}$'
     and public.username_problem(new.username) is not null then
    raise exception 'RATE_LIMIT: That username isn''t allowed.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_username_rules on public.profiles;
create trigger profiles_username_rules
  before insert or update of username on public.profiles
  for each row execute function public.check_username_rules();

-- ---------------------------------------------------------------------
--  MY EXERCISES (same as migrations/015_custom_exercises.sql)
-- ---------------------------------------------------------------------
create table if not exists public.custom_exercises (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  name       text not null check (char_length(btrim(name)) between 1 and 60 and name = btrim(name)),
  category   text not null check (category in ('Legs', 'Back', 'Chest', 'Arms', 'Shoulders', 'Abs', 'Cardio', 'Other')),
  created_at timestamptz not null default now()
);
create unique index if not exists custom_exercises_user_name on public.custom_exercises (user_id, lower(name));

-- Up to 200 exercises per person
create or replace function public.check_custom_exercise_limit()
returns trigger language plpgsql as $$
begin
  if (select count(*) from public.custom_exercises where user_id = new.user_id) >= 200 then
    raise exception 'RATE_LIMIT: You can save up to 200 of your own exercises.';
  end if;
  return new;
end $$;
drop trigger if exists custom_exercises_limit on public.custom_exercises;
create trigger custom_exercises_limit before insert on public.custom_exercises
  for each row execute function public.check_custom_exercise_limit();

alter table public.custom_exercises enable row level security;
revoke all on public.custom_exercises from anon;
grant select, insert, delete on public.custom_exercises to authenticated;
grant update (name, category) on public.custom_exercises to authenticated;

drop policy if exists "custom_exercises: read your own"   on public.custom_exercises;
drop policy if exists "custom_exercises: add your own"    on public.custom_exercises;
drop policy if exists "custom_exercises: edit your own"   on public.custom_exercises;
drop policy if exists "custom_exercises: remove your own" on public.custom_exercises;
create policy "custom_exercises: read your own" on public.custom_exercises
  for select to authenticated using (user_id = auth.uid());
create policy "custom_exercises: add your own" on public.custom_exercises
  for insert to authenticated with check (user_id = auth.uid() and not public.is_banned());
create policy "custom_exercises: edit your own" on public.custom_exercises
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "custom_exercises: remove your own" on public.custom_exercises
  for delete to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------
--  PROFILE PHOTOS + ENGAGEMENT (same as migrations/016_photos_engagement.sql)
-- ---------------------------------------------------------------------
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

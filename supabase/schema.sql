-- =====================================================================
--  FitCommunity database schema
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

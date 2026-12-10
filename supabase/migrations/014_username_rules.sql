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

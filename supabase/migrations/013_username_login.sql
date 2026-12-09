-- =====================================================================
--  LOG IN WITH USERNAME: the login page asks for username + password.
--  Supabase signs in by email, so the app asks login_email() for the
--  account's email first. It only answers when the password is right,
--  so nobody can look up other people's emails. Too many wrong tries
--  on one username pause it for 15 minutes.
--  Run this whole file once in Supabase -> SQL Editor (after 012).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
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

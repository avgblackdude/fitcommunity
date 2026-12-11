-- =====================================================================
--  019 - Fix the private-profile guard from 018
--  Bug: posting, commenting, liking and joining groups failed with
--  'record "new" has no field "followee_id"'. Postgres checked
--  new.followee_id even on tables that aren't follows. The follows check
--  is now nested so it only runs for follows.
--  Run once in Supabase -> SQL Editor, after 018. Safe to run again.
-- =====================================================================

create or replace function public.block_private_social()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and exists (select 1 from public.profiles where id = auth.uid() and is_private) then
    raise exception 'Private accounts can''t use Social. Make your profile public in Settings first.'
      using errcode = 'P0001';
  end if;
  -- Nested on purpose: new.followee_id only exists on follows
  if tg_table_name = 'follows' then
    if exists (select 1 from public.profiles where id = new.followee_id and is_private) then
      raise exception 'This account is private.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

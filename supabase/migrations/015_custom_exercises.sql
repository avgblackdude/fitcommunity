-- =====================================================================
--  MY EXERCISES: people can add their own exercises (name + body part).
--  They show up in the exercise picker next to the built-in ones.
--  Private: only the owner can see, add or remove their own.
--  Run this whole file once in Supabase -> SQL Editor (after 014).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
-- =====================================================================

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

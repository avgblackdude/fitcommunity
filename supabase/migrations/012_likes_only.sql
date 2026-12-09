-- =====================================================================
--  LIKES ONLY: the emoji reactions (strong / fire / clap / love) are
--  replaced by a single like (thumbs up). Existing reactions become likes:
--  one like per person per post or comment.
--  Run this whole file once in Supabase -> SQL Editor (after 011).
--  Safe to run again. (New projects don't need it: the same SQL is at the
--  end of schema.sql.)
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

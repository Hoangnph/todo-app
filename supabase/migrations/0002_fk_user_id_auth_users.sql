-- =============================================================================
-- Migration: 0002_fk_user_id_auth_users
-- What:  Adds a foreign key from public.todos.user_id -> auth.users(id)
--        with ON DELETE CASCADE.
-- Why:   Referential integrity. The table has always relied on a
--        `default auth.uid()` for user_id and RLS to scope rows, but nothing
--        structurally guaranteed user_id pointed at a real auth user, and a
--        deleted user's todos would have been orphaned. Surfaced by the
--        engineering-academy database review (2026-08-04) as a genuine,
--        pre-existing referential-integrity gap.
--        Safe to add now: public.todos has 0 rows, so no existing row can
--        violate the new constraint. ON DELETE CASCADE means removing an
--        auth user removes their todos (correct for a per-user todo list).
-- Date:  2026-08-04
-- Author: Database Engineer (academy hardening follow-up to 0001)
-- =============================================================================

alter table public.todos
  add constraint todos_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;

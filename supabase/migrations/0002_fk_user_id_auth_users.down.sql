-- Down/rollback for 0002_fk_user_id_auth_users.
-- Removes the foreign key constraint. Non-destructive to data.
alter table public.todos
  drop constraint if exists todos_user_id_fkey;

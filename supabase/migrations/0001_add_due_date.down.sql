-- =============================================================================
-- Down/rollback for: 0001_add_due_date
-- What:  Reverses 0001_add_due_date.sql — drops the composite due-date index,
--        then drops the due_date column itself.
-- Why:   Reversibility per the migration convention in supabase/README.md.
--        Order matters: the index depends on the column, so it must be
--        dropped first (though `drop column` would also implicitly drop any
--        dependent index — dropping it explicitly first keeps the intent
--        of this file self-documenting and order-correct regardless).
-- Date:  2026-08-04
-- Author: Database Engineer (student exercise)
-- =============================================================================

drop index if exists idx_todos_user_id_due_date;

alter table public.todos
  drop column if exists due_date;

-- Note: this is a destructive rollback — any due_date values written after
-- 0001 was applied are lost when this runs. Safe only because, at time of
-- writing, this column has never been backfilled with non-null production
-- data at the point this down-migration would realistically be used (i.e.
-- immediately after a failed forward-migration verification, not months
-- later once users have set real due dates). Do not run this against a
-- database where due_date is already in active use without first exporting
-- the column's data if it needs to be preserved.

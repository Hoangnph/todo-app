# Database migrations

This directory did not exist before `0001_add_due_date.sql`. Schema state for
this project previously lived only in the hosted Supabase project, applied
by hand through Supabase Studio, with no artifact in version control. That
made schema changes unreviewable and unreproducible — this README
establishes the convention going forward, starting with this first migration.

## Naming convention

```
supabase/migrations/<NNNN>_<short_description>.sql          -- forward (up) migration
supabase/migrations/<NNNN>_<short_description>.down.sql      -- matching rollback
```

- `NNNN` is a zero-padded, sequential 4-digit integer (`0001`, `0002`, ...),
  incremented once per migration, in the order migrations must be applied.
  Sequential integers (rather than timestamps) are used because this project
  is small, single-team, and applies migrations in a strictly linear order —
  a monotonic counter is simpler to eyeball ("did 0001 run before 0002?")
  than comparing timestamps, and avoids any ambiguity from clock skew between
  contributors' machines. If/when this project grows multiple concurrent
  contributors branching schema changes at the same time, switch to a
  timestamp prefix (`YYYYMMDDHHMMSS_description.sql`) to avoid numbering
  collisions — not needed yet.
- `short_description` is a lowercase, `snake_case`, few-word summary of what
  the migration does (matches the table/column naming convention already
  used in the schema itself, e.g. `todos.due_date`, `todos.user_id`).
- Every forward migration (`NNNN_description.sql`) must have a matching
  `NNNN_description.down.sql` that exactly reverses it. A migration without a
  working down-file is not considered complete.

## What belongs in a migration file

- A header comment block: **what** it changes, **why** (link the relevant
  design doc, e.g. `docs/product/design-due-dates.md`, and/or backlog item),
  and the **date** it was authored.
- DDL that is idempotent where sensible: prefer `add column if not exists`,
  `create index if not exists`, `drop ... if exists` in the down-file, so
  re-running a migration that partially applied (e.g. after a connection
  drop) does not error out on the second attempt.
- A comment explaining any index's justification (what query pattern it
  serves), not just the `CREATE INDEX` statement itself — see `0001` for the
  expected level of detail.
- An explicit note on RLS impact: either "no RLS change needed, because ..."
  (with the reason — e.g. row-scoped policies already cover new columns) or
  the new/updated policy statements themselves. Never leave RLS impact
  unstated.

## How migrations are applied

No Supabase CLI / local dev stack is adopted yet (a separate, bigger decision
for the team — see `docs/product/design-due-dates.md`'s "Migration
mechanism" section for the rationale on why that's out of scope for now).
Until that changes, migrations are applied **manually, in order, via the
Supabase Studio SQL editor** (or `psql` against the project's connection
string) against the hosted project:

1. Open the next unapplied migration file in numeric order (never skip
   ahead, never apply out of order).
2. Run its full contents in the SQL editor / `psql`.
3. Verify the change: for a column addition, query
   `information_schema.columns`; for an index, query `pg_indexes`; for RLS,
   query `pg_policies` and `pg_tables.rowsecurity`. Confirm row counts are
   unchanged (no data loss) before/after.
4. Record that the migration was applied (commit message, PR description, or
   a follow-up entry in this file — whichever the team settles on next; not
   yet formalized).

Each migration file is the durable, reviewable record of *what* changed and
*why*, independent of how/when it was actually run — this is strictly better
than an undocumented Studio click even without full CLI automation.

## How migrations are rolled back

Run the matching `NNNN_description.down.sql` file the same way (Studio SQL
editor / `psql`), against the same project. Down-migrations are written to
be safe to run immediately after their forward migration (e.g. if
verification in step 3 above fails) but are not guaranteed to be
non-destructive once real user data has accumulated in any column/table they
drop — read the down-file's own header comment for migration-specific
caveats (e.g. `0001_add_due_date.down.sql` drops the `due_date` column,
which discards any due dates already set).

## Migration log

| # | File | What | Applied to live DB? |
|---|---|---|---|
| 0001 | `0001_add_due_date.sql` | Adds nullable `todos.due_date date` + partial composite index `(user_id, due_date) where due_date is not null` | ✅ Applied & verified 2026-08-04 (column type `date`/nullable/no-default, index def confirmed, RLS + 4 policies intact, 0 rows preserved). |
| 0002 | `0002_fk_user_id_auth_users.sql` | Adds FK `todos.user_id → auth.users(id) ON DELETE CASCADE` (referential-integrity hardening; was missing) | ✅ Applied & verified 2026-08-04 (`pg_constraint` confirms `FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`). |

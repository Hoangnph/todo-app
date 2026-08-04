-- =============================================================================
-- Migration: 0001_add_due_date
-- What:  Adds a nullable `due_date date` column to public.todos, plus a
--        composite index to support per-user due-date sorting/filtering.
-- Why:   Backlog Feature 2, "Persist & display due dates" — see
--        docs/product/design-due-dates.md for the full design rationale.
--        Decision (Axis A, design doc): `date` (not `text`, not `timestamptz`)
--        because parseDueDateVN() only ever produces day-granularity local
--        dates, and a `timestamptz` round-tripped via `.toISOString()` would
--        silently shift the stored calendar date across the UTC boundary for
--        users in ICT/UTC+7 (the app's Vietnamese-locale audience) — a live
--        correctness bug, not a hypothetical one. `date` has no TZ offset to
--        misinterpret and matches the column's actual semantics exactly.
-- Date:  2026-08-04
-- Author: Database Engineer (student exercise)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Column: due_date date, nullable, no default.
--
--    Nullable + no default => Postgres backfills every existing row's
--    due_date with NULL as a metadata-only operation (no table rewrite, no
--    lock beyond a brief ACCESS EXCLUSIVE for the DDL itself). Table has 0
--    rows at time of writing, but this is safe at any row count for this
--    exact shape (nullable column, no default, no NOT NULL, no CHECK to
--    validate against existing data). No backfill script required.
-- ---------------------------------------------------------------------------
alter table public.todos
  add column if not exists due_date date;

comment on column public.todos.due_date is
  'Optional due date (day granularity only, no time-of-day). Populated client-side via parseDueDateVN() + date-fns format(date, ''yyyy-MM-dd'') — never via Date.toISOString(), which would UTC-shift the calendar date for non-UTC users. See docs/product/design-due-dates.md.';

-- ---------------------------------------------------------------------------
-- 2. Index: composite (user_id, due_date), partial on due_date IS NOT NULL.
--
--    Justification (why composite, why this column order, why partial):
--
--    - Every real query against `todos` is already scoped to a single user,
--      both because RLS enforces `auth.uid() = user_id` on every row and
--      because the app's own access pattern (Feature 3: "sort my todos by
--      due date / show my overdue todos") is inherently per-user — there is
--      no cross-user query in this app's design. A single-column index on
--      `due_date` alone would force Postgres to either scan across all
--      users' rows on that index and then filter by user_id, or fall back to
--      the existing user_id-less scan entirely; neither is as good as an
--      index whose leading column matches the equality predicate every query
--      already carries.
--    - Leading column is `user_id` (equality predicate from RLS / the app's
--      "my todos" queries), trailing column is `due_date` (the range/sort
--      predicate from Feature 3: `ORDER BY due_date` / `WHERE due_date <
--      today()` for "overdue"). This (equality-column-first,
--      range-or-sort-column-second) ordering is the standard btree pattern
--      for "filter by X, order by Y" and lets Postgres satisfy both the
--      per-user filter and the due-date ordering from a single index scan,
--      with no separate sort step.
--    - Partial (`where due_date is not null`): todos with no due date are
--      never meaningfully "sorted by due date" or eligible for "overdue"
--      filtering, so including them in this index only adds bloat and
--      write-amplification for the common "todo without a due date" case
--      (the whole table today, since this column starts all-NULL) with zero
--      read benefit. A partial index keeps it small and cheap to maintain.
--    - `todos_pkey` (id) already exists and is untouched by this migration;
--      no index currently exists on user_id alone or on due_date alone —
--      this migration intentionally adds the composite instead of two
--      separate single-column indexes, since the composite serves both the
--      existing RLS-scoped access pattern and the new due-date sort/filter
--      pattern in one structure.
-- ---------------------------------------------------------------------------
create index if not exists idx_todos_user_id_due_date
  on public.todos (user_id, due_date)
  where due_date is not null;

-- ---------------------------------------------------------------------------
-- 3. RLS: intentionally NOT modified by this migration.
--
--    RLS policies on Postgres/Supabase are row-scoped (USING / WITH CHECK
--    clauses evaluated per row via auth.uid() = user_id), not column-scoped.
--    The four existing policies on public.todos (select/insert/update/delete,
--    all keyed off auth.uid() = user_id) already govern every column of
--    every row, including due_date, automatically — there is no per-column
--    grant/policy mechanism in Postgres RLS to extend. A user who is allowed
--    to select/update a given todo row can already select/update its
--    due_date the moment the column exists; a user who is not allowed to
--    touch the row still cannot, regardless of which columns it has. No new
--    policy is required or would have any effect.
-- ---------------------------------------------------------------------------

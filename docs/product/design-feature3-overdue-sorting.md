# Design: Due-Date Sorting & Overdue/Due-Soon Indicators (Backlog Feature 3)

**Author:** Engineering Academy student, Round 2 (Analysis + Solution Design + Architecture)
**Date:** 2026-08-05
**Status:** Draft for engineering review
**Backlog reference:** `docs/product/backlog.md`, Feature 3, Should-have, Rank 3
(depends on Feature 2, which is now live).

This is a focused increment on top of round-1 groundwork. It does **not**
repeat what's already decided there — it references it. Round-1 docs read in
full before writing this one:

- `docs/product/backlog.md` (Feature 3's own "Why," priority rationale,
  acceptance criteria, in/out of scope, edge cases, NFRs — lines 280–369)
- `docs/product/design-due-dates.md` (Feature 2's Axis A/B decisions: `date`
  column, local-component serialization, `parseDueDateVN` untouched)
- `docs/architecture/ADR-001-due-date-persistence.md` (layering, trust
  boundary, the RLS-silent-failure gap, the local-vs-UTC formatting rule)
- `docs/architecture/overview.md` (current layer diagram)

Real code read (not assumed) before writing this doc:

- `src/lib/todos.ts` — the typed data-access layer. `fetchTodos()` (lines
  91–102) currently does `.order("created_at", { ascending: false })` only —
  **no due-date ordering exists today.** `updateTodo`/`toggleTodo`/`deleteTodo`
  all chain `.select()` and throw a typed `TodosError` if zero rows come
  back — this closes the RLS-silent-failure gap ADR-001 flagged as an open
  risk against `toggleTodo`; that gap is **already fixed** as of this data
  layer, a fact this doc's Architecture section corrects against ADR-001.
- `src/components/TodoApp.tsx` — the only screen. `filteredTodos` (line 132)
  is a plain `.filter()` over `todos` state, recomputed every render, no
  memoization. `parseLocalDate()` (lines 17–20) already parses a
  `"YYYY-MM-DD"` string using local `y/m/d` components (`new Date(y, m-1,
  d)`), matching the convention this doc must reuse for "today." There is
  **no edit-in-place UI visible in this file today** (Feature 1 appears
  unshipped in the UI), which is irrelevant to Feature 3 but confirms the
  file's current real shape rather than an assumed one.
- `src/lib/supabase.ts` — live `Todo` type: `due_date: string | null`
  (`"YYYY-MM-DD"`), comment already warns against `.toISOString()`.
- `src/lib/parseDueDate.ts` — confirms the canonical "local today" construction
  this app already committed to: `new Date(now.getFullYear(), now.getMonth(),
  now.getDate())` (line 21).
- `supabase/migrations/0001_add_due_date.sql` — **the schema Feature 3 needs
  already exists.** `due_date date null` plus
  `idx_todos_user_id_due_date on todos(user_id, due_date) where due_date is
  not null` (composite, partial) — the migration's own comment (lines 34–68)
  explicitly names Feature 3 as the reason this index was pre-built:
  `ORDER BY due_date` / `WHERE due_date < today()`. RLS is confirmed
  row-scoped, not column-scoped (migration comment, lines 74–87), so no new
  policy work is needed regardless of which alternative below is chosen.
- `src/lib/todos.test.ts` and `src/components/TodoApp.test.tsx` — existing
  Vitest suites. `todos.test.ts` mocks `supabase.from(...)` chains directly;
  `TodoApp.test.tsx` has existing `describe` blocks
  (`"TodoApp - due date entry"`, `"TodoApp - rendering todos"`) whose
  pattern this feature's new tests should extend, not replace.
- `package.json` — `date-fns@^3.6.0` is available (`isBefore`, `isToday`,
  `isAfter`, `differenceInCalendarDays`, `compareAsc` all present in this
  version — no new dependency needed).
- Confirmed by grep: no `overdue`/`dueSoon`/`sortByDueDate` symbol exists
  anywhere in the repo today — this is genuinely new logic, not a rename.

---

## 1. Analysis

### 1.1 A gap in round-1's own backlog, resolved here

`docs/product/backlog.md`'s Feature 3 is titled "Due-Date Sorting &
**Overdue/Due-Soon** Indicators," but its Acceptance Criteria section (lines
299–320) only ever specifies two visual states — **overdue** and **due
today**. "Due soon" is named in the title and nowhere else defined. This
doc treats that as an open requirements gap left by round 1, not a settled
decision, and resolves it below rather than silently either dropping
"due soon" or inventing it without justification.

### 1.2 Precise definitions

All classification is relative to **local today** — the same construction
already used twice in this codebase (`parseDueDate.ts` line 21;
`TodoApp.tsx`'s `parseLocalDate`, lines 17–20):

```
today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
```

computed in the **browser**, from the browser's own clock — never from a
server/database "now." (Why this matters architecturally is in §3.)

Given a todo's `due_date` (a `"YYYY-MM-DD"` string, parsed via
`parseLocalDate` into a local-midnight `Date`, call it `d`) and `today`:

| Status | Condition | Mutually exclusive with |
|---|---|---|
| **Overdue** | `d < today` | due-today, due-soon (never more than one applies) |
| **Due today** | `d.getTime() === today.getTime()` | overdue, due-soon |
| **Due soon** | `today < d <= today + DUE_SOON_WINDOW_DAYS` | overdue, due-today |
| **Future (no badge)** | `d > today + DUE_SOON_WINDOW_DAYS` | — |
| **No due date** | `due_date === null` | — (never classified, never badged) |

`DUE_SOON_WINDOW_DAYS = 3` (tomorrow, +2 days, +3 days count as "soon";
+4 days and beyond render as a plain, unbadged date). This is a product
default, not derived from user research — chosen because a personal
single-user todo list is typically short, and flagging "everything due
within a week" as urgent would make the badge lose meaning by flagging most
of the list. It is defined as one named, exported constant (not a scattered
magic number) specifically so it is trivially tunable later without hunting
call sites.

**Completed todos are never classified as urgent**, regardless of date —
this reuses the precedence the current UI already gives `completed`
(`TodoApp.tsx` line 261: `todo.completed && "border-muted bg-muted/20"`
overrides other row styling) and matches the backlog's own AC (line 311–316:
completed suppresses overdue/due-soon styling). A completed todo whose
`due_date` was yesterday shows **no** badge, not a dimmed one — the date
text itself may still render (so the user can see what it *was* due), but
the urgency signal is gone, because urgency about a finished task is noise.

**Sort order:** ascending `due_date`, `NULL`s last, secondary sort
`created_at desc` as a stable tie-break (matches today's only existing order
and disambiguates same-day due dates). Because ascending order naturally
places past dates before today before future dates, "sort by ascending
`due_date`" and "surface overdue first" are the same operation — no separate
"overdue bucket" sort step is needed.

### 1.3 Acceptance criteria (given/when/then, each naming its test target)

All new pure-logic tests target a **new** file, `src/lib/dueDateStatus.ts`,
tested in a **new**, sibling `src/lib/dueDateStatus.test.ts` — following the
exact pattern `parseDueDate.ts`/`parseDueDate.test.ts` already establishes
for pure, dependency-free logic (no `supabase` mock needed, unlike
`todos.test.ts`). Rendering-level ACs target the existing
`src/components/TodoApp.test.tsx`, extending its existing
`"TodoApp - rendering todos"` `describe` block.

1. **Overdue classification**
   Given a `due_date` of yesterday relative to a fixed `today`, when
   `classifyDueDate(dueDate, today)` runs, then it returns `"overdue"`.
   *Test:* `src/lib/dueDateStatus.test.ts` — `describe("classifyDueDate") > it("returns 'overdue' for yesterday")`.

2. **Due-today classification**
   Given a `due_date` equal to `today`, when `classifyDueDate` runs, then it
   returns `"due-today"`, never `"overdue"`.
   *Test:* `dueDateStatus.test.ts > it("returns 'due-today' for today, not 'overdue'")`.

3. **Due-soon window, inclusive/exclusive boundaries**
   Given `today + 3` days, when `classifyDueDate` runs, then it returns
   `"due-soon"`; given `today + 4` days, then it returns `"future"`.
   *Test:* `dueDateStatus.test.ts > it("classifies today+3 as due-soon and today+4 as future")`
   (boundary test — this is exactly the kind of off-by-one the window
   definition must pin down explicitly, not leave to whoever implements it).

4. **No due date**
   Given `due_date === null`, when `classifyDueDate` runs, then it returns
   `"none"` regardless of `today`.
   *Test:* `dueDateStatus.test.ts > it("returns 'none' for a null due date")`.

5. **Completed suppression**
   Given a todo with `due_date` = yesterday and `completed === true`, when
   `getDueStatus(todo, today)` runs (the todo-shaped wrapper, not the raw
   date function — see §3.2), then it returns `"none"`, not `"overdue"`.
   *Test:* `dueDateStatus.test.ts > it("suppresses status to 'none' when the todo is completed")`.

6. **Sort places overdue/due-soon ahead of future/null, stable on ties**
   Given an unsorted array of todos with a mix of past, today, future, and
   null `due_date` values plus two todos sharing the same `due_date`, when
   `sortTodosForDisplay(todos)` runs, then the output is ordered by ascending
   `due_date` (nulls last) with same-`due_date` pairs ordered by `created_at desc`.
   *Test:* `dueDateStatus.test.ts > describe("sortTodosForDisplay") > it("orders by due_date ascending, nulls last, created_at desc tie-break")`.

7. **Sort composes with the existing filter, doesn't fight it**
   Given the `"active"` filter is applied to a list containing both active
   and completed todos with due dates, when the list renders, then only
   active todos appear and they are still ordered by the Feature 3 sort —
   the existing `filteredTodos` derivation in `TodoApp.tsx` is unchanged,
   only fed through `sortTodosForDisplay` before render.
   *Test:* extend `src/components/TodoApp.test.tsx`'s existing
   `"TodoApp - rendering todos"` block: `it("sorts by due date within the active filter")`.

8. **Overdue badge is not color-only**
   Given a todo classified `"overdue"`, when it renders, then the DOM
   contains the visible text `"Overdue"` (not just a CSS color class).
   *Test:* `TodoApp.test.tsx > it("renders visible 'Overdue' text, not only a color class, for a past due date")`
   — this test should assert on `screen.getByText("Overdue")`/text content,
   not on a class name, precisely so a future refactor that only changes
   colors (and silently drops the text) fails the test.

9. **No-op for an all-null-due-date list**
   Given every todo in the list has `due_date === null`, when
   `sortTodosForDisplay` runs, then the resulting order equals the input
   order (i.e., unchanged from today's `created_at desc` fetch order) — this
   feature must be invisible to users who never set a due date.
   *Test:* `dueDateStatus.test.ts > it("is a no-op ordering when every due_date is null")`.

### 1.4 Edge cases (beyond what §1.3's ACs already pin down)

- **Timezone boundary at local midnight:** `today` is built from the
  browser's local clock via `new Date(now.getFullYear(), now.getMonth(),
  now.getDate())`, identical to `parseDueDateVN`'s own construction. A todo
  due "today" at 23:59 local time and one due "today" at 00:01 local time
  both classify as `"due-today"` — correct, because `due_date` is
  day-granularity by design (Feature 2 explicitly excludes time-of-day). The
  risk this guards against is a **client/server** timezone mismatch (covered
  in §2), not an intra-day one — there is no intra-day boundary to get wrong
  once `due_date` itself has no time component.
- **Due date in the past on a freshly-created todo:** Feature 2's backlog
  already allows backfilling a past due date at creation time (no
  validation error). Feature 3 must render it as `"overdue"` immediately on
  creation — there is no grace period.
- **List with a single todo, due today:** sort is trivially a no-op array of
  length 1; classification still applies normally. Not a special case in the
  implementation, but worth a literal test given off-by-one bugs often hide
  at n=1 (left as a documented case, not a mandatory new test — §1.3's item 6
  with a larger fixture already exercises the comparator logic that would
  also govern this case).
- **Filter = "completed" combined with sort:** per backlog AC (line
  317–320), sort still applies within the completed subset — completed
  todos are ordered by `due_date` like any other subset, they just never
  show the urgency badge (§1.2). Sorting and badge-suppression are
  independent: one is about *order*, the other is about *display*, and they
  must not be conflated into one "hide/skip completed" branch.

### 1.5 Non-functional requirements (delta only — see backlog for the rest)

`docs/product/backlog.md` already states perf/security/a11y expectations
for Feature 3 (lines 357–368); this doc does not repeat them verbatim. Two
refinements this design adds:

- **Perf:** `filteredTodos` in `TodoApp.tsx` (line 132) is currently
  recomputed on every render with no memoization. Adding a second derived
  computation (`sortTodosForDisplay`) on top makes an unmemoized double-pass
  more visible; this design recommends wrapping the combined
  filter-then-sort derivation in `useMemo(() => sortTodosForDisplay(filtered),
  [todos, filter])` at implementation time. Not a hard blocker (the backlog
  itself says this is cheap at realistic list sizes) but worth doing since
  it's a one-line change once the pure function exists.
- **A11y (refining the backlog's "ideally an `aria-label`" note, line
  367–368):** WCAG 1.4.1 requires the status not be color-only. A **visible
  text badge** (`"Overdue"` / `"Due today"` / `"Due soon"`) already fully
  discharges that requirement on its own — visible DOM text is already in
  the accessibility tree in reading order, so screen readers announce it
  without any extra markup. An additional `aria-label` on the list item
  that *duplicates* that same text would be redundant, not additive (a
  known a11y anti-pattern: redundant labels can make screen-reader output
  more verbose, not more informative). Recommendation: ship the visible
  text badge as the single source of truth for both sighted and
  screen-reader users; skip a duplicate `aria-label`. An `aria-label` would
  only become necessary if a future iteration made the badge icon-only.

---

## 2. Solution design: where the sort/classification logic lives

### Option A — Client-side pure functions over the already-fetched list

Add `src/lib/dueDateStatus.ts` (new, pure, no I/O) exporting
`classifyDueDate`, `getDueStatus`, and `sortTodosForDisplay`. `TodoApp.tsx`
calls `sortTodosForDisplay(filteredTodos)` before rendering. `todos.ts`'s
`fetchTodos()` is **untouched** — still one `.order("created_at", {
ascending: false })` fetch on mount, exactly as today.

**Pros**
- Zero schema/query change — `fetchTodos()` (`src/lib/todos.ts` lines
  91–102) doesn't move. Lowest-risk change possible for a Should-have,
  Rank-3 item.
- "Today" is computed once, in the browser, from the browser's own clock —
  **guaranteed to match the user's actual local calendar day**, the same
  guarantee `parseDueDateVN` and `parseLocalDate` already provide. No new
  place for a client/server timezone disagreement to creep in.
- Trivially testable in isolation (§1.3) — no Supabase mock, no async, pure
  input→output functions. Matches the architecture's own stated preference
  (ADR-001's "Testability" section) for isolating pure logic from I/O.
- Matches the existing pattern exactly: `filteredTodos` is already a plain
  client-side derivation over the fetched array; this adds one more
  derivation of the same kind, not a new data-fetching paradigm.
- Correct at this app's actual scale: a personal todo list is realistically
  tens, not thousands, of rows; an in-memory `O(n log n)` sort of an
  already-fetched array is unmeasurably cheap.

**Cons**
- Does **not** use `idx_todos_user_id_due_date`, the composite partial
  index `supabase/migrations/0001_add_due_date.sql` built specifically
  citing this feature as its reason for existing (migration comment, lines
  49–56). The index sits unused by Feature 3 as designed here — an honest
  cost, not hidden (see Decision below for why this is still the right
  call).
- If the app ever adopts pagination or a very large per-user todo count,
  this approach stops scaling — the whole list must be fetched before any
  sorting/classification can happen, and a client-side sort of a large
  fetched array is strictly worse than letting Postgres do it with an
  index.
- Two competing "what counts as today" implementations could emerge if a
  second engineer adds date logic elsewhere without reusing this module —
  mitigated by putting `classifyDueDate`'s local-today construction in one
  exported place rather than repeating `new Date(y,m,d)` inline again.

### Option B — Server-side ordering via `.order('due_date')` + a DB view/filter

Change `fetchTodos()` to `.order("due_date", { ascending: true, nullsFirst:
false }).order("created_at", { ascending: false })`, letting Postgres (via
`idx_todos_user_id_due_date`) return rows pre-sorted. Overdue/due-soon
classification would need either (a) a computed column/view comparing
`due_date` to `current_date`, or (b) client-side classification still
running on the pre-sorted array (classification and sorting are separable
even under this option).

**Pros**
- Uses the index that was already built and justified for exactly this
  purpose — no "unused infrastructure" gap.
- Scales cleanly if the app ever adds pagination, infinite scroll, or a
  large per-user todo count — sorting happens where the data lives, not
  after shipping the whole table to the browser.
- `supabase-js`'s `.order()` chaining (multiple `.order()` calls) and
  `nullsFirst` option make the "nulls last, then `due_date` asc" part
  straightforward — no new query-builder gap.

**Cons**
- **A real, non-hypothetical timezone bug if classification moves
  server-side.** Any SQL comparison against `current_date` or `now()`
  evaluates in the **database session's** timezone (Supabase defaults to
  UTC), not the requesting browser's local timezone. This app's entire
  due-date architecture — `parseDueDateVN`'s local-midnight construction,
  Feature 2's Axis A rejection of `timestamptz` specifically to avoid a
  UTC-shift bug for ICT/UTC+7 users, ADR-001's explicit local-vs-UTC
  formatting rule — exists *because* this app's users are not in UTC. Moving
  "is this overdue" comparison into SQL would reintroduce, in a new form,
  the exact class of bug the rest of this app's due-date work has been
  built to avoid: a todo due "today" in Ho Chi Minh City (UTC+7) could
  read as `current_date - 1` in a UTC database session for part of the day,
  flipping it to "overdue" when it isn't yet, locally. This is disqualifying
  for the *classification* half of this option on its own, independent of
  effort — it is not a preference, it's a correctness bug for this app's
  stated audience.
- Requires touching `fetchTodos()`, a function with existing test coverage
  in `todos.test.ts` and a stable, documented contract (`"Fetch all todos
  visible to the current user (RLS-scoped), newest first"` — that doc
  comment itself would need to change and be re-verified).
- More moving parts for a Should-have feature at this app's real (small)
  scale: a DB view or generated column is new schema surface with its own
  migration, for a benefit (avoiding an in-memory sort of ~tens of rows)
  that doesn't exist yet at this app's actual size.
- Classification would still need *some* answer to "whose timezone is
  today" even if only the *sort* moves server-side and classification stays
  client-side (a hybrid is possible — see Decision) — so this option doesn't
  fully avoid the client-side date logic either way, it only moves the
  ordering.

### Decision

**Option A — client-side pure functions — for this increment,** with the
composite index treated as validated-but-not-yet-needed forward
infrastructure rather than wasted work.

Rationale, directly answering the two questions this doc was asked to
settle:

- **Must the sort use `idx_todos_user_id_due_date`? No, not for this
  feature as scoped.** The index remains correct, cheap (partial, so it
  costs nothing for the still-common no-due-date row), and ready for the
  day this app's access pattern actually changes (pagination, a large user's
  todo count, or a future "overdue across my account" summary query) — but
  today's `fetchTodos()` already ships the full per-user list in one
  round-trip, and sorting an array already sitting in memory is strictly
  cheaper than adding query complexity to save time on an operation that
  isn't the bottleneck. Building the index in `0001_add_due_date.sql`
  before this decision was made was still the right call: it costs nothing
  to have, and this decision can flip to Option B later without a new
  migration, purely by changing `fetchTodos()`'s `.order()` calls and
  moving `classifyDueDate`'s comparison logic — the index would then already
  be in place and correctly shaped.
- **Must date comparisons use LOCAL "today," not UTC/DB "today"? Yes, and
  this is the deciding factor against Option B's classification half**, not
  a minor style preference. `classifyDueDate`'s `today` parameter is always
  supplied from the browser's own `new Date()`, exactly mirroring
  `parseDueDateVN` (write path) and `parseLocalDate` (read path) — the same
  "local components, always" rule Feature 2's design and ADR-001 already
  established for `due_date` itself now extends to the *comparison* against
  `due_date`, closing the loop rather than leaving one local-date rule
  (storage) sitting next to one UTC-risk rule (comparison).

This is also the option that changes the least existing, tested code:
`fetchTodos()`'s contract, tests, and doc comment are all untouched.

### Data-model / API impact

**None.** `due_date date` and `idx_todos_user_id_due_date` already exist
(migration `0001_add_due_date.sql`, already applied per Feature 2). This
feature adds:

- One new file: `src/lib/dueDateStatus.ts` — no schema, no RLS, no new
  Supabase call.
- One new client-state derivation in `TodoApp.tsx`: `sortTodosForDisplay(filteredTodos)`
  inserted between the existing `filteredTodos` computation and the `<ul>`
  render — no new component state variable, no new `useEffect`.
- No change to `Todo` (`src/lib/supabase.ts`), `todos.ts`, or any RLS
  policy.

### Failure & edge handling

- **No network calls of this feature's own** (confirmed against the
  backlog's own claim, line 353–355, and true under Option A specifically
  since `fetchTodos()` is unchanged) — so there is no new error state to
  design. All failure modes for *fetching* the list remain exactly
  ADR-001's existing ones (network error → existing error banner).
- **Empty list:** `sortTodosForDisplay([])` returns `[]`; the existing empty
  state copy in `TodoApp.tsx` (`"No tasks yet..."` etc.) renders unchanged
  — the sort function is never called in a way that could alter that
  branch, since it runs *after* the empty check would already short-circuit
  rendering (or, if placed before, sorting an empty array is a safe no-op
  either way).
- **All-null due dates:** covered by AC §1.3 item 9 — output order equals
  input order, i.e. today's `created_at desc` behavior, unchanged.
- **Stale "today" across a long-lived tab:** if a user leaves the tab open
  across local midnight, `today` is recomputed fresh on each render (it is
  not memoized/cached in component state) since `classifyDueDate`/`getDueStatus`
  are called during render, not once on mount — so a todo due "today" will
  correctly become "overdue" on the next render after midnight without a
  page reload. Documented here as intentional, not accidental: the
  function takes `today` as a parameter precisely so this is a render-time
  fact, not a mount-time snapshot.

### Implementation outline (ordered)

1. Create `src/lib/dueDateStatus.ts`: `DUE_SOON_WINDOW_DAYS` constant,
   `getLocalToday()`, `classifyDueDate(dueDate, today)`,
   `getDueStatus(todo, today)` (wraps `classifyDueDate` + completed
   suppression), `compareTodosForDisplay(a, b)`, `sortTodosForDisplay(todos)`.
2. Add `src/lib/dueDateStatus.test.ts` covering AC items 1–6 and 9 from §1.3
   (pure, no mocks — mirrors `parseDueDate.test.ts`'s existing shape).
3. In `TodoApp.tsx`: replace the direct `.map()` over `filteredTodos` with
   `.map()` over `sortTodosForDisplay(filteredTodos)` (optionally wrapped in
   `useMemo`, per §1.5).
4. In `TodoApp.tsx`'s render, add the visible text badge
   (`"Overdue"`/`"Due today"`/`"Due soon"`) next to the existing due-date
   `<span>` (line ~298–302), driven by `getDueStatus(todo, today)`, styled
   with the existing `cn()` conditional-class convention already used
   throughout the file — no new styling library.
5. Extend `TodoApp.test.tsx`'s `"TodoApp - rendering todos"` block with AC
   items 7–8 from §1.3.
6. No migration step, no RLS step — both already satisfied by
   `0001_add_due_date.sql`.

### Consistency with existing architecture

- Reuses the `cn()` conditional-class pattern already used for `completed`
  styling (`TodoApp.tsx` line 258–262) — no new styling approach.
- Reuses the pure-function-plus-sibling-test-file pattern `parseDueDate.ts`/
  `parseDueDate.test.ts` already established, rather than inventing a
  different testing convention for this feature's logic.
- Leaves the Supabase client, RLS trust boundary, and `todos.ts` contract
  entirely untouched — no new credential, no new query surface, matching
  ADR-001's explicit recommendation against adding moving parts this app's
  actual scale doesn't need.

---

## 3. Architecture: ADR-002 (delta on ADR-001)

### Context

ADR-001 fixed the layering for **persisting** a due date (client parses/
formats, Postgres/RLS is the sole authority on whether a write is allowed).
Feature 3 introduces a new kind of logic that ADR-001 doesn't cover:
**deriving a display-only status** (`overdue` / `due-today` / `due-soon` /
`none`) and a **display order** from data that is already fetched and
already authorized. Unlike a write, there is no RLS decision to make here —
the question this delta answers is purely: *which layer computes "is this
overdue," and against whose clock?*

### Decision

1. **Overdue/due-soon classification and sort-order computation belong
   entirely in the client data-access/pure-logic layer** (the same layer
   ADR-001 assigns `parseDueDate.ts` to), specifically a new module
   `src/lib/dueDateStatus.ts` — **not** in `TodoApp.tsx` (presentation) and
   **not** in Postgres/Supabase (authoritative layer). It is pure
   derivation over data the presentation layer already holds, with no I/O
   of its own, which is exactly the shape ADR-001's layering already
   reserves for `src/lib/*` pure helpers.
2. **"Today" is always the browser's local clock, never the database's.**
   This is the one new rule this ADR adds on top of ADR-001: any future
   date-comparison logic in this app (not just Feature 3's) must construct
   "today" via local `Date` components in the client, the same way
   `parseDueDateVN` already does for "now," and must never delegate that
   comparison to a SQL `current_date`/`now()` evaluated in the database's
   own (UTC, by Supabase default) session timezone. §2's rejection of
   Option B's classification half is the concrete instance of this rule;
   this ADR generalizes it so the next feature that needs "is X due/overdue"
   doesn't have to re-derive the same reasoning from scratch.
3. **No new trust boundary, no new authorization surface.** Classification
   and sorting operate only on rows the RLS-scoped `fetchTodos()` already
   returned for the authenticated user — there is nothing here for RLS to
   additionally authorize, and nothing here that could leak another user's
   data, since the input set is already scoped before this logic ever runs.

### Layer responsibilities (delta table, extends ADR-001's table)

| Concern | Client (`dueDateStatus.ts`) | Client (`TodoApp.tsx`) | Supabase |
|---|---|---|---|
| Computing "local today" | **Yes** | No (calls into `dueDateStatus.ts`) | No |
| Classifying overdue/due-today/due-soon/none | **Yes**, pure, unit-testable | No | No |
| Suppressing status for completed todos | **Yes** (`getDueStatus` wraps `classifyDueDate`) | No | No |
| Sort-order computation | **Yes** (`sortTodosForDisplay`) | No (calls into it) | No (per §2 Decision) |
| Rendering the visible text badge | No | **Yes** | No |
| Fetching the authorized row set to sort/classify | No | Calls `todos.ts` | **Yes** — RLS-scoped, unchanged from ADR-001 |

This keeps classification **testable in the pure lib layer**, per the
task's own framing — `dueDateStatus.test.ts` needs no Supabase mock, no
React Testing Library render, and no fake network at all, only fixed
`Date`/string inputs, exactly mirroring the testability property ADR-001
already documents for `parseDueDateVN`.

### Consistency with ADR-001

- Extends, does not contradict, ADR-001's three-layer model
  (presentation / client data-access / authoritative). `dueDateStatus.ts`
  slots into the same "client data-access layer" ADR-001 already defines,
  alongside `parseDueDate.ts` and `supabase.ts`.
- Extends ADR-001's local-vs-UTC rule (which ADR-001 states only for
  *writing* `due_date`) to *comparing against* `due_date` — one rule, two
  applications, not two separate rules that could drift apart.
- **Correction to ADR-001, not a new gap:** ADR-001's "Negative
  Consequences" section (lines 356–365) names an RLS-silent-failure gap in
  `toggleTodo`, attributing it to `.update()` calls that don't chain
  `.select()`. Reading `src/lib/todos.ts` (lines 140–180, 183–185) shows
  every mutation **already chains `.select()`** and throws a typed
  `TodosError` on zero rows — this gap was closed when the data layer moved
  from raw `TodoApp.tsx`-embedded Supabase calls (what ADR-001 described) to
  the current typed `todos.ts` module (what exists now). This ADR notes the
  correction because Feature 3 reads `todos.ts`, not the pre-`todos.ts`
  shape ADR-001 was written against, and an accurate architecture record
  should not carry forward a fixed gap as if still open.

### A11y constraint (WCAG 1.4.1)

Per the backlog's own a11y note and §1.5's refinement above: overdue/due-soon
status must be conveyed by **visible text**, not color alone. This is
enforced at the presentation layer (`TodoApp.tsx`'s badge render, §2 step 4),
not the logic layer — `dueDateStatus.ts` returns a plain status string
(`"overdue"` etc.), and it is `TodoApp.tsx`'s responsibility to always pair
that value with literal text content (`"Overdue"`) alongside any color
class, never a color class alone. AC §1.3 item 8 exists specifically to make
a future regression (someone ships only a color change) fail a test, not
just a visual review.

### Consequences

**Positive**
- Classification/sort logic is fully unit-testable with zero mocking,
  extending ADR-001's testability property to a second pure module.
- No new schema, no new RLS surface, no new credential — Feature 3 adds
  zero attack surface and zero migration risk.
- The local-today rule is now stated once, generally, instead of being
  re-derivable ad hoc by whoever writes the next date-comparison feature.
- Corrects ADR-001's now-stale claim about `todos.ts`'s RLS-silent-failure
  gap, keeping the architecture record accurate rather than letting a fixed
  issue linger as documented risk.

**Negative (real, not hand-waved)**
- **The composite index built for this exact feature goes unused by the
  chosen approach.** This is a real, named cost (§2), accepted because the
  app's actual scale doesn't need it yet — but it means Feature 3 as shipped
  does not exercise `idx_todos_user_id_due_date`, and that should not be
  quietly forgotten as a "why did we build that" question later. This ADR
  is the paper trail: the index is validated forward infrastructure, not
  currently load-bearing.
- **This client-side approach does not scale past "fetch the whole
  per-user list."** If this app ever adds pagination, a large per-user todo
  count, or a cross-user overdue-count feature, this decision must be
  revisited (Option B in §2), and the "today must be local" rule would then
  need a different enforcement mechanism (e.g., passing the client's
  resolved local date as a query parameter to a server-side comparison,
  rather than trusting `current_date`) — not a trivial flip, flagged
  honestly rather than implied to be a free future swap.
- **Two now-independent places construct "local today"**
  (`parseDueDate.ts` internally, `dueDateStatus.ts`'s `getLocalToday()`) —
  functionally identical but not literally shared code. A future refactor
  could extract one shared `getLocalToday()` helper both modules import;
  not done here to avoid modifying `parseDueDate.ts`, which Feature 2's
  design doc explicitly committed to leaving untouched.

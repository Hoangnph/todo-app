# Todo App — Product Backlog (Next 3 Features)

**Author:** Requirements Analyst (student exercise)
**Date:** 2026-08-04
**Status:** Draft for engineering review

## Grounding: current app state (verified by reading source, not assumed)

Before proposing features, the following files were read in full to establish
ground truth:

- `src/lib/supabase.ts` — defines the `Todo` type persisted in Supabase:
  `{ id: string; text: string; completed: boolean; created_at: string; user_id: string }`.
  **There is no `due_date` (or any date-ish) field on `Todo` today.**
- `src/components/TodoApp.tsx` — the only screen. It does: fetch all todos
  ordered by `created_at desc` on mount; add (`insert({ text })` — note: does
  **not** pass `user_id` explicitly, so a DB default/trigger or RLS policy
  must be supplying it — flagged as an open question below); toggle
  `completed` with an optimistic update + revert-on-error; delete with
  optimistic remove + revert-on-error; client-side filter (`all` /
  `active` / `completed`). **There is no edit/rename affordance anywhere in
  the UI** — the only way to fix a typo in a task is to delete it and
  re-add it.
- `src/lib/parseDueDate.ts` — exports `parseDueDateVN(input: string): Date | null`,
  a fully-implemented Vietnamese due-date parser (`'hôm nay'`, `'ngày mai'`,
  `'ngày kia'`, `dd/mm/yyyy`, `dd/mm`) with its own test file
  (`src/lib/parseDueDate.test.ts`). **It is not called anywhere in
  `TodoApp.tsx` or any component** — it is dead code today, a parser with no
  writer and no reader in the product surface.
- `src/lib/auth.tsx` — real Supabase email/password auth (`signUp`, `signIn`,
  `signOut`), session restored via `supabase.auth.getSession()` and kept in
  sync via `onAuthStateChange`. Confirms the app is single-tenant-per-user;
  there is no sharing/collaboration model, so all features below assume
  todos are private to their owning `user_id`.
- `package.json` — confirms `date-fns` is already a dependency (usable for
  due-date formatting without adding a new package) and `vitest` is the test
  runner (`npm test`), with an existing `src/__tests__/todo.test.ts`.

**Open question for engineering (not resolved by reading the client code):**
`addTodo()` inserts `{ text }` with no `user_id`, yet `Todo.user_id` is
non-optional. This implies either a Postgres default (`user_id uuid default auth.uid()`)
or a trigger/RLS policy fills it server-side. No SQL/migration files exist in
the repo to confirm this. Feature 1 below explicitly calls this out because a
due-date column will need the same treatment (RLS must scope `todos` reads/writes
to `auth.uid() = user_id`), and it should be verified, not assumed, before
implementation.

---

## Priority summary

| # | Feature | Priority (MoSCoW) | Rank |
|---|---|---|---|
| 1 | Edit todo text (inline rename) | Must | 1 |
| 2 | Persist & display due dates (activate `parseDueDateVN`) | Must | 2 |
| 3 | Due-date sorting & overdue/due-soon indicators | Should | 3 |

Rank order reflects impact-vs-effort: fix the missing core CRUD op first
(cheapest, highest immediate usability impact), then land the schema change
that unlocks due dates (medium effort, high value, already half-built),
then layer a UX enhancement on top of it (depends on #2, standalone effort
is small).

---

## Feature 1: Edit Todo Text (Inline Rename)

**Why:** Users who make a typo or need to reword a task currently have no
way to fix it short of deleting and re-adding the todo, which loses its
`created_at` ordering and `completed` state — this feature lets them correct
a task in place without losing its history.

### Priority: Must-have — Rank 1

**Rationale (impact vs. effort):** Impact is high — editing text is a
baseline expectation for *any* todo app, and its total absence (verified by
reading `TodoApp.tsx`: the `<li>` render has only a checkbox button and a
delete button, no edit affordance) is a usability gap, not a missing
"nice-to-have." Effort is low — the existing `toggleTodo` function already
established the pattern of optimistic update + Supabase `.update().eq("id", id)`
+ revert-on-error; renaming reuses that exact pattern against the `text`
column with no schema change required.

### Acceptance Criteria

- Given a todo in the list, when the user clicks/taps its text (or an edit
  icon shown on hover, consistent with the existing delete-icon pattern),
  then the text becomes an editable input pre-filled with the current value
  and receives focus.
- Given the todo is in edit mode, when the user changes the text and presses
  Enter (or blurs the input), then the app optimistically updates the list
  item and calls `supabase.from("todos").update({ text: newText }).eq("id", id)`.
- Given the update call succeeds, when it resolves, then the item stays in
  its edited state and exits edit mode.
- Given the update call fails, when the error returns, then the item text
  reverts to its previous value (mirroring the existing revert pattern in
  `toggleTodo`/`deleteTodo`) and the shared error banner shows
  `"Không thể cập nhật công việc."` (reusing the existing Vietnamese error
  string style already used for the toggle-failure case).
- Given the user edits the text to an empty/whitespace-only string, when
  they attempt to submit, then the edit is rejected inline (no request is
  sent) and the input shows a validation state, OR the input keeps the
  previous value on blur — exact behavior mirrors the existing "Add" button
  guard (`disabled={!input.trim()}`) so empty todos can never be created via
  edit either.
- Given the user presses Escape while editing, when the keypress fires, then
  edit mode is cancelled and the original text is restored with no network
  call.
- Given the user clicks outside the input (blur) without pressing Enter,
  when the blur fires, then the edit is committed (same as Enter) — this
  must be explicitly decided and documented in the PR, not left ambiguous,
  since it differs from "cancel on blur."

### In scope
- Editing the `text` field of an existing todo owned by the signed-in user.
- Client-side trim of leading/trailing whitespace before save (matching
  `addTodo`'s `input.trim()` behavior).
- Reusing the existing optimistic-update-with-revert pattern.

### Out of scope
- Rich text / multi-line editing (todos remain single-line plain text).
- Edit history / undo beyond the single revert-on-error case.
- Bulk edit of multiple todos at once.
- Editing `completed` or (future) `due_date` from this same control — those
  have their own interactions.

### Edge cases & error/empty/loading states
- **Empty/whitespace input on save:** rejected client-side, no request sent (see AC above).
- **Network/Supabase error on update:** revert to previous text + show error banner (existing pattern).
- **Concurrent edit:** user has the todo open in two tabs and edits differ —
  last write wins server-side; no optimistic-locking/conflict UI is in scope
  for this feature (documented limitation, not silently ignored).
- **Editing while offline:** the update call fails like any other network
  error; same revert behavior applies. No offline queue is in scope.
- **Very long text:** no client-side max-length exists today for `addTodo`
  either; this feature does not introduce one, but engineering should decide
  whether to add a shared max-length validator for both add and edit (open
  question, not silently deferred).
- **RLS/authz failure** (e.g., session expired mid-edit): the `.update()`
  call returns an error object per Supabase's client contract; treated
  identically to any other update error (revert + banner). No silent data
  loss.
- **Loading state:** no separate loading spinner is needed for a single-row
  edit (optimistic update covers it), consistent with how `toggleTodo`/`deleteTodo`
  already skip a loading state.

### Non-functional requirements
- **Perf:** edit-to-save must feel instant via the existing optimistic-update
  convention already used for toggle/delete — no visible spinner for the
  happy path.
- **Security/authz:** the Supabase `.update()` call must be constrained by
  Row Level Security so a user can only edit rows where `user_id = auth.uid()`;
  this is the same trust boundary the app already relies on for toggle/delete,
  so no new authz surface is introduced, but it must be verified (see the
  open RLS question in the Grounding section) rather than assumed.
- **A11y:** the edit input must be reachable and operable by keyboard alone
  (Tab to focus the edit trigger, Enter to commit, Escape to cancel), and the
  edit control needs an `aria-label` (e.g. `"Edit task"`) following the
  existing convention already used for the checkbox
  (`aria-label={todo.completed ? "Mark as incomplete" : "Mark as complete"}`)
  and delete button (`aria-label="Delete task"`).

---

## Feature 2: Persist & Display Due Dates

**Why:** Users can already type a Vietnamese due-date phrase and the app can
parse it (`parseDueDateVN` exists and is tested), but that date is thrown
away today — this feature lets users actually save and see a due date on
each task so the todo list can help them plan, not just list.

### Priority: Must-have — Rank 2

**Rationale (impact vs. effort):** Impact is high — due dates are one of the
most-requested todo-app capabilities, and the parsing logic is *already
built and tested* (`src/lib/parseDueDate.ts` + `src/lib/parseDueDate.test.ts`),
meaning the hard natural-language-parsing problem is solved and sitting
unused. Effort is medium, not low: it requires a schema change
(`todos.due_date`), an RLS/migration review, and new UI (input trigger +
display + formatting), which is why it ranks below Feature 1 despite
comparable business value — there's no live migration tooling visible in
this repo (no `supabase/migrations` directory found), so the schema change
path itself needs to be established by engineering as part of this feature.

### Acceptance Criteria

- Given the `todos` table, when this feature ships, then it has a new
  nullable `due_date` column (date or timestamptz — engineering to decide
  based on whether time-of-day is ever meaningful; recommend `date` since
  `parseDueDateVN` only ever returns day-granularity `Date` objects with
  midnight local time).
- Given the add-todo input, when the user types free text containing a
  trailing due-date phrase recognized by `parseDueDateVN` (e.g.
  `"Nộp báo cáo ngày mai"`), then the app either (a) auto-detects and strips
  the date phrase, storing it as `due_date`, or (b) provides a separate,
  explicit due-date input field alongside the text input — **engineering/design
  must pick one interaction model before implementation; both are valid
  reads of "activate parseDueDateVN" and the ambiguity must not be silently
  resolved by whoever happens to implement it first.** For acceptance-testing
  purposes, assume model (b) — an explicit optional due-date input next to
  the existing text `<Input>` — as the default unless design overrides it.
- Given a user types a due-date string `parseDueDateVN` cannot parse (e.g.
  `"asdf"`), when they attempt to submit, then the todo is still created
  with `due_date = null` and an inline hint is shown (no silent data loss,
  no hard error blocking task creation — matching the parser's own contract
  of returning `null` rather than throwing).
- Given a todo has a non-null `due_date`, when it renders in the list, then
  the due date is shown in a human-readable Vietnamese-locale format (e.g.
  via `date-fns`, already a project dependency) next to the todo text.
- Given a todo has `due_date = null` (the default for all existing rows and
  any todo added without a date), when it renders, then no due-date UI
  clutter is shown (no "No due date" label by default — keep the existing
  clean empty look).
- Given the user edits an existing todo's due date, when they clear it, then
  `due_date` is set back to `null` and the update follows the same
  optimistic-update/revert pattern as Feature 1.

### In scope
- Adding `due_date` to the `todos` schema (nullable, backward compatible
  with all existing rows).
- Setting a due date at creation time and editing it afterward.
- Displaying the due date on each todo item.
- Using the existing, already-tested `parseDueDateVN` for any free-text date
  entry path.

### Out of scope
- Recurring/repeating due dates.
- Due-time-of-day (only day-level granularity, matching `parseDueDateVN`'s
  current return type).
- Notifications/reminders when a due date approaches or passes (that is a
  separate, larger feature — push/email infra doesn't exist in this repo).
- Timezone-aware due dates across devices (the parser uses the browser's
  local time via `new Date()`; multi-timezone correctness is explicitly
  deferred).
- Sorting/overdue highlighting — that is Feature 3, deliberately separated
  so this feature can ship (schema + basic display) without blocking on
  visual-design decisions for overdue states.

### Edge cases & error/empty/loading states
- **Unparseable date input:** `parseDueDateVN` returns `null` per its
  documented contract (verified by reading the function: `if (!match) return null;`
  and similar early-returns) — the todo is still created, `due_date` stays
  null, no blocking error.
- **Empty due-date input:** treated identically to "no date provided" — `null`.
  stored, nothing rendered.
- **Ambiguous `dd/mm` with no year:** `parseDueDateVN` defaults to the
  current year (verified in source: `year = match[3] ? parseInt(match[3], 10) : today.getFullYear();`);
  the UI must not re-derive or second-guess this — it should trust the
  parser's return value as-is to avoid divergent logic.
- **Invalid calendar date** (e.g. `31/02`): already rejected by
  `parseDueDateVN`'s `daysInMonth` check, returns `null` — same "no date
  stored, inline hint" handling as any unparseable input.
- **Due date in the past at creation time:** allowed (a user may legitimately
  log a task that was already due, e.g. backfilling); no validation error,
  though Feature 3's overdue styling will visually flag it.
- **Existing todos (pre-migration):** must render correctly with
  `due_date = null`/absent — this is a required backward-compatibility check
  before shipping, since the current `Todo` type in `src/lib/supabase.ts`
  has no such field today and all current rows predate it.
- **Update/save failure:** same revert-on-error pattern as Features 1 and
  the existing `toggleTodo`.

### Non-functional requirements
- **Perf:** date formatting must not block the initial render of a long
  list — use a lightweight `date-fns` formatter per row, no heavy locale
  bundle loaded eagerly if avoidable.
- **Security/authz:** the new `due_date` column must be covered by the same
  RLS policy that scopes all other `todos` columns to `auth.uid() = user_id`
  — this is not a new authz surface but must be explicitly included when the
  migration is written, not assumed to "just work" because other columns
  are protected.
- **A11y:** the due-date input/display needs a programmatic label (e.g.
  `aria-label="Due date"` or a visible `<label>`), and any color-coding
  planned for Feature 3 must not be the *only* signal (see Feature 3's a11y
  note) — Feature 2 itself should ensure the raw date text is always
  present in the accessibility tree, not conveyed by icon/color alone.

---

## Feature 3: Due-Date Sorting & Overdue / Due-Soon Indicators

**Why:** Once due dates exist (Feature 2), users need the list to help them
act on what's urgent rather than making them scan every row manually — this
feature surfaces what's overdue or due soon so the most time-sensitive task
is easy to find at a glance.

### Priority: Should-have — Rank 3

**Rationale (impact vs. effort):** Impact is medium — it's a real quality-of-life
improvement but the app is usable without it once Feature 2 ships (users can
still read each due date manually in a short list). Effort is low-to-medium
on its own, but it is **hard-blocked on Feature 2** (there is no `due_date`
to sort or compare against `today` until that schema/UI exists), which is
why it is ranked third rather than in parallel — sequencing it after,
not alongside, Feature 2 avoids building sort/highlight logic against a
field that doesn't exist yet and may still change shape during Feature 2's
implementation.

### Acceptance Criteria

- Given the todo list contains items with and without due dates, when the
  user views the list, then items with a `due_date` are sorted by ascending
  due date (soonest first) ahead of items with `due_date = null`, which
  retain the existing `created_at desc` ordering among themselves.
- Given a todo's `due_date` is strictly before today (local date), when it
  renders, then it is visually marked "overdue" (e.g. a distinct color/badge)
  in addition to showing the date text itself.
- Given a todo's `due_date` is today, when it renders, then it is visually
  marked "due today," distinct from both "overdue" and "future."
  a task can only be either "overdue" or "due today," never both.
- Given a todo's `due_date` is completed (`todo.completed === true`), when
  it renders, then overdue/due-soon styling is suppressed — a finished task
  should never look "urgent" regardless of its date, reusing the same
  precedence the current UI already gives to the `completed` visual state
  (verified in `TodoApp.tsx`: completed items get `border-muted bg-muted/20`
  and struck-through text, overriding other styling).
- Given the "Active" or "Completed" filter is applied (existing `Filter`
  type: `"all" | "active" | "completed"`), when combined with due-date
  sorting, then the due-date sort applies *within* the filtered subset — the
  existing filter behavior in `TodoApp.tsx` is not altered, only composed with.

### In scope
- Sort order change for the todo list based on `due_date`.
- Visual indicator classes for "overdue" and "due today," reusing the
  existing Tailwind/shadcn styling conventions already in `TodoApp.tsx`
  (e.g. the `cn()` helper and existing conditional class patterns).

### Out of scope
- A dedicated "sort by" control/toggle letting users pick sort strategy —
  this feature defines one sensible default sort, not user-configurable sorting.
- Grouping/sectioning the list by date (e.g. "Today," "This week," "Later"
  headers) — that's a heavier UI change deferred to a future backlog item.
- Any notification/reminder trigger tied to overdue status (see Feature 2's
  out-of-scope note — no notification infra exists).

### Edge cases & error/empty/loading states
- **All todos have `due_date = null`:** list order is unchanged from today's
  `created_at desc` behavior — this feature must be a no-op for users who
  never set a due date, not a regression.
- **Empty todo list:** existing empty-state copy in `TodoApp.tsx`
  (`"No tasks yet. Add one above!"` etc.) is unaffected; sorting logic never
  runs on an empty array in a way that changes that message.
- **Two todos with the identical `due_date`:** tie-break falls back to
  `created_at desc` (stable secondary sort), so ordering doesn't flicker
  between renders.
- **Due date exactly at local midnight boundary:** "today" must be computed
  from the same local-midnight convention `parseDueDateVN` already uses
  (verified in source: `const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());`)
  so the UI's notion of "today" never disagrees with the parser's.
- **Loading state:** no new loading state is introduced; sorting is a pure
  client-side computation over already-fetched `todos`, same as the existing
  `filteredTodos` derivation.
- **Error state:** no new error states — this feature does not add network
  calls of its own; it only changes client-side rendering of already-fetched
  data.

### Non-functional requirements
- **Perf:** sorting must be a cheap client-side operation (comparable to the
  existing `filteredTodos` filter) with no added network round-trips; for
  the realistic list sizes of a personal todo app this is O(n log n) on an
  already-small array and not a concern, but should not be recomputed more
  than once per render via unnecessary re-sorts.
- **Security/authz:** none beyond what Feature 2 already establishes — this
  feature only reorders/styles data the user is already authorized to see.
- **A11y:** overdue/due-soon status must not be conveyed by color alone
  (WCAG 1.4.1) — pair the color/badge with a text label (e.g. "Overdue" /
  "Due today") and, ideally, an `aria-label` addition on the list item so
  screen reader users get the same urgency signal sighted users get from color.

---

## Cross-cutting notes for engineering

- None of the three features require changes to `src/lib/auth.tsx` — all
  assume the existing single-user-owns-their-todos model holds.
- Feature 1 has no schema dependency and can ship independently and first.
- Feature 2 requires a schema migration; this repo has no visible
  `supabase/migrations` directory, so the migration mechanism (Supabase
  Studio manual change vs. a checked-in SQL migration) must be decided by
  engineering — this backlog does not assume one.
- Feature 3 is strictly sequenced after Feature 2 and should not start
  implementation in parallel.
- Existing test files (`src/__tests__/todo.test.ts`, `src/lib/parseDueDate.test.ts`)
  should be extended, not replaced, when implementing Features 2 and 3, since
  `parseDueDateVN` is already unit-tested and that coverage should carry
  forward into the integration.

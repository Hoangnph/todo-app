import { differenceInCalendarDays } from "date-fns";
import { type Todo } from "@/lib/supabase";

/**
 * Pure, dependency-free due-date classification and display-order logic.
 *
 * See docs/product/design-feature3-overdue-sorting.md for the full design
 * (§1.2 definitions, §2 "Option A: client-side pure functions", §3 ADR-002).
 *
 * The one rule this whole module exists to enforce: "today" is ALWAYS the
 * browser's local clock, NEVER a server/UTC date. Supabase stores/returns
 * `due_date` as a plain "YYYY-MM-DD" string (a Postgres `date`, no
 * timezone). Comparing it against anything derived from UTC (e.g.
 * `new Date().toISOString()`, or a database `current_date`) shifts the
 * effective day for any user east of UTC — a todo due "today" in Ho Chi
 * Minh City (UTC+7) can already read as "tomorrow" in UTC for part of the
 * day. Every function below that needs "today" takes it (or the `now` it's
 * derived from) as an explicit parameter, both for that correctness reason
 * and so tests can supply a fixed value instead of depending on the wall
 * clock at test-run time.
 */

/**
 * Due-date urgency status for a todo, relative to local "today".
 *
 * - "overdue"    due_date is strictly before today.
 * - "due-today"  due_date is today.
 * - "due-soon"   due_date is within the next DUE_SOON_WINDOW_DAYS days,
 *                inclusive (tomorrow .. today + DUE_SOON_WINDOW_DAYS).
 * - "upcoming"   due_date is further out than the due-soon window.
 * - "none"       no due_date, OR the todo is completed — urgency is
 *                suppressed for completed todos regardless of date (see
 *                `classifyDueDate`).
 */
export type DueStatus = "overdue" | "due-today" | "due-soon" | "upcoming" | "none";

/**
 * Number of days ahead of today that still count as "due soon": tomorrow
 * through today + DUE_SOON_WINDOW_DAYS (inclusive) are "due-soon"; anything
 * further out is "upcoming". A single named, exported constant rather than
 * a magic number scattered across call sites, so the window is trivially
 * tunable later.
 */
export const DUE_SOON_WINDOW_DAYS = 3;

/**
 * Local midnight for "today", built from LOCAL Date components
 * (`getFullYear`/`getMonth`/`getDate`) — never from UTC. `now` is
 * injectable (defaults to the real wall clock) so callers get a
 * deterministic, testable "today" instead of reaching for `new Date()`
 * internally.
 */
export function getLocalToday(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Parse a Postgres `date`-shaped "YYYY-MM-DD" string into a local-midnight
 * `Date`, using LOCAL calendar components (`new Date(y, m-1, d)`) rather
 * than `new Date(due_date)` (which parses "YYYY-MM-DD" as UTC midnight and
 * would shift the calendar day for any user east of UTC). This is the same
 * logic as the `parseLocalDate` helper in `src/components/TodoApp.tsx`;
 * TodoApp now imports this implementation instead of keeping its own copy,
 * so there is exactly one place that decides what "the due date" means as
 * a local `Date`.
 *
 * Returns `null` for a `null` input (no due date). Overloaded so a call
 * site that has already narrowed its argument to `string` (e.g. inside an
 * `if (todo.due_date)` guard) gets back `Date`, not `Date | null`, without
 * needing a non-null assertion.
 */
export function parseLocalDueDate(due_date: string): Date;
export function parseLocalDueDate(due_date: null): null;
export function parseLocalDueDate(due_date: string | null): Date | null;
export function parseLocalDueDate(due_date: string | null): Date | null {
  if (due_date === null) return null;
  const [y, m, d] = due_date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Classify a single local-midnight due date against local-midnight
 * "today". Pure date-in/status-out, with no knowledge of `completed` —
 * kept as a private helper (not exported) so the date-boundary rules
 * (overdue / due-today / due-soon / upcoming) live in one small function
 * that `classifyDueDate` composes with the completed-suppression rule.
 *
 * Boundary behavior, explicitly:
 *  - dueDate === today                          -> "due-today" (never
 *    "overdue" — today has not yet passed).
 *  - dueDate === today + DUE_SOON_WINDOW_DAYS    -> "due-soon" (inclusive
 *    upper boundary).
 *  - dueDate === today + DUE_SOON_WINDOW_DAYS+1  -> "upcoming" (exclusive).
 *
 * Uses date-fns's `differenceInCalendarDays` rather than a raw millisecond
 * subtraction so a DST transition between `today` and `dueDate` (which can
 * make a "day" 23 or 25 hours long) can never shift the result by a
 * fractional day.
 */
function classifyByDate(dueDate: Date | null, today: Date): DueStatus {
  if (dueDate === null) return "none";

  const diffDays = differenceInCalendarDays(dueDate, today);

  if (diffDays < 0) return "overdue";
  if (diffDays === 0) return "due-today";
  if (diffDays <= DUE_SOON_WINDOW_DAYS) return "due-soon";
  return "upcoming";
}

/**
 * Classify a todo's due-date urgency relative to `now` (defaults to the
 * real wall clock; pass a fixed `Date` in tests for determinism).
 *
 * Edge cases, explicitly:
 *  - `completed === true` -> always `"none"`, regardless of `due_date`,
 *    even a `due_date` in the past. A finished task carries no urgency
 *    signal ("urgency about a finished task is noise" — design doc §1.2).
 *    This check runs before date parsing, so a completed+overdue todo
 *    never touches the date-comparison branch at all.
 *  - `due_date === null` -> `"none"`.
 *  - `due_date === today` -> `"due-today"`, never `"overdue"`.
 *  - `due_date === today + DUE_SOON_WINDOW_DAYS` -> `"due-soon"` (last day
 *    still inside the window); `today + DUE_SOON_WINDOW_DAYS + 1` ->
 *    `"upcoming"`.
 *
 * Note on naming: the design doc (§2 step 1, §1.3 AC item 5) describes two
 * functions — a raw-date `classifyDueDate(dueDate, today)` and a
 * todo-shaped wrapper `getDueStatus(todo, today)` that adds completed
 * suppression. This implementation combines both responsibilities into
 * this single function (the completed check plus the date classification),
 * and exports `getDueStatus` below as an alias so either name resolves to
 * the same behavior.
 */
export function classifyDueDate(
  todo: Pick<Todo, "due_date" | "completed">,
  now: Date = new Date()
): DueStatus {
  if (todo.completed) return "none";

  const today = getLocalToday(now);
  const dueDate = parseLocalDueDate(todo.due_date);
  return classifyByDate(dueDate, today);
}

/**
 * Alias for `classifyDueDate`, kept for parity with the `getDueStatus`
 * naming used in the design doc. Identical behavior — see `classifyDueDate`
 * for the full contract.
 */
export const getDueStatus = classifyDueDate;

/** Tie-break: `created_at` descending — matches `fetchTodos()`'s existing
 * "newest first" order (`src/lib/todos.ts`), so groups of todos that don't
 * differ by due_date (including "both have no due date") keep today's
 * familiar order instead of an arbitrary one. */
function compareByCreatedAtDesc(a: Todo, b: Todo): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

/**
 * Comparator for display order: ascending `due_date` (nulls last), with
 * `created_at` descending as the tie-break for equal `due_date` values —
 * including the "both null" case, which keeps an all-null-due-date list in
 * exactly today's fetch order (design doc §1.3 AC item 9).
 *
 * `completed` is deliberately NOT special-cased here. Per the design doc
 * (§1.4, "Filter = 'completed' combined with sort"), ordering and badge
 * suppression are independent concerns: a completed todo sorts by its
 * `due_date` exactly like any other todo — it simply never renders an
 * urgency badge, which is `classifyDueDate`'s job, not this comparator's.
 * Bucketing completed todos to the bottom (or top) here would conflate the
 * two concerns the design doc explicitly says to keep separate.
 */
function compareTodosForDisplay(a: Todo, b: Todo): number {
  const aDate = parseLocalDueDate(a.due_date);
  const bDate = parseLocalDueDate(b.due_date);

  if (aDate === null && bDate === null) return compareByCreatedAtDesc(a, b);
  if (aDate === null) return 1; // nulls sort last
  if (bDate === null) return -1;

  const diff = aDate.getTime() - bDate.getTime();
  if (diff !== 0) return diff;
  return compareByCreatedAtDesc(a, b);
}

/**
 * Return a NEW array (the input `todos` array and its elements are never
 * mutated) ordered by `compareTodosForDisplay`: overdue todos first
 * (earliest `due_date` first), then due-today, then due-soon, then
 * upcoming, with no-due-date todos last. Because ascending `due_date`
 * already places past dates before today before future dates, "sort
 * ascending by due_date" and "surface overdue first" are the same
 * operation — no separate status-bucket pass is needed (design doc §1.2).
 *
 * `now` is accepted for signature symmetry with `classifyDueDate` (and to
 * leave room for a future status-bucket-based sort) but the current
 * comparator orders directly by `due_date` value and does not need "today"
 * to do so — an empty list, or a list where every `due_date` is `null`,
 * both return unaffected (empty, or in original order) regardless of `now`.
 */
export function sortTodosForDisplay(todos: Todo[], now: Date = new Date()): Todo[] {
  void now;
  return [...todos].sort(compareTodosForDisplay);
}

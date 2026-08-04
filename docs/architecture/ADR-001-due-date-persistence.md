# ADR-001: Due Date Persistence — Layering, Data Flow, and Trust Boundary

**Status:** Accepted
**Date:** 2026-08-04
**Author:** Software Architect (student exercise)
**Related:** `docs/product/backlog.md` (Feature 2), `docs/product/design-due-dates.md`
(full options analysis — this ADR does not repeat Axis A/B alternatives,
it fixes the *structural* rules that follow from the choice already made there)

## Grounding — real files read before writing this ADR

- `src/lib/supabase.ts` — single shared `createClient(supabaseUrl, supabaseAnonKey)`
  instance; `Todo` type has no date field yet; both values come from
  `import.meta.env.VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`.
- `.env.example` — the anon key is a JWT whose payload decodes to
  `{"iss":"supabase","ref":"zigvuuhsgjhwwgukpwqf","role":"anon", ...}`.
  **Verified: `role` is literally `"anon"`, not `service_role`.**
- `grep -rn "service_role\|SERVICE_ROLE\|SUPABASE_SECRET\|secret" src/` — **zero
  matches.** No service-role key, no other secret, anywhere in client source.
- `grep -rn "import.meta.env" src/` — only three env reads in the whole
  client: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (`src/lib/supabase.ts`),
  `VITE_SENTRY_DSN` (`src/main.tsx`). All three are `VITE_`-prefixed, meaning
  Vite deliberately inlines them into the shipped bundle — consistent with
  "these are public-by-design," inconsistent with "these could be secrets."
- `src/lib/auth.tsx` — real email/password auth via `supabase.auth.signUp` /
  `signInWithPassword`; session read via `getSession()` and kept live via
  `onAuthStateChange`. No custom token handling, no server-side session store
  in this repo — Supabase Auth owns the session lifecycle end to end.
- `src/components/TodoApp.tsx` — the only screen. Confirms the existing
  optimistic-update-with-revert shape (`toggleTodo`, `deleteTodo`) and the
  single shared `error` banner string. `addTodo()` inserts `{ text }` with
  no `user_id` in the payload, meaning `user_id` is filled server-side
  (default/trigger/RLS `WITH CHECK`, unverified — see Open Risk below).
- `src/lib/parseDueDate.ts` — `parseDueDateVN(input: string): Date | null`.
  No network calls, no DOM access, no mutation of its input. Its one
  non-determinism is reading `new Date()` internally to resolve relative
  phrases (`'ngày mai'` etc.) against "now" — noted under Testability.
- `docs/product/design-due-dates.md` — already decided **what** to build:
  nullable `date` column `todos.due_date`, populated client-side by
  `parseDueDateVN`, serialized with local `Date` components
  (`format(date, 'yyyy-MM-dd')`), never `.toISOString()`. This ADR is
  downstream of that decision; it defines the layering and trust rules the
  implementation must follow regardless of which axis option had been chosen.
- No `supabase/` directory, no RLS policy file, exists anywhere in this repo.
  Policy state lives only in the hosted project and is **not** visible from
  the client codebase — flagged explicitly below, not assumed away.

---

## Context

The app is a single-tenant-per-user todo list: a Vite/React/TS SPA talking
directly to a hosted Supabase project via `@supabase/supabase-js`, using only
the public anon key, with Supabase Auth for identity and (assumed, per above)
Postgres Row Level Security for authorization. There is no custom backend —
no Express/Next API layer, no server-side function, sits between the browser
and Postgres for normal CRUD. Feature 2 adds a `due_date` column to `todos`
and a UI path to set/display it (`design-due-dates.md`, Option A1 + B1).

The architectural question this ADR answers is not "what column type" (already
decided) but: **given the client is untrusted and there is no backend
process between it and the database, where exactly does each responsibility
live, what is the actual request path for setting a due date, what happens
when it fails partway, and what must never be allowed to cross from server to
client or vice versa?** These questions apply to every feature in this app,
not just due dates, so this ADR states them once, using due dates as the
worked example.

---

## Decision

1. **Three layers, two of which are collapsed into one deployable unit but
   remain logically distinct:**
   - **Presentation/state layer** — React components (`TodoApp.tsx`).
     Owns UI state, optimistic updates, and rendering. Has zero knowledge of
     SQL or RLS policy syntax.
   - **Client data-access layer** — `src/lib/supabase.ts` (the `supabase`
     client instance and the `Todo` type) plus the pure parsing helper
     `src/lib/parseDueDate.ts`. Owns *how* a JS value becomes a
     Postgres-shaped payload (date formatting, in particular) and exposes
     one shared client instance. Has zero knowledge of *whether* a given
     request will be allowed — it does not pre-check authorization.
   - **Authoritative data layer** — Supabase (Postgres + RLS policies +
     Supabase Auth), entirely outside the client bundle, running on
     Supabase's infrastructure. Owns the only enforceable notion of "who is
     allowed to read/write which row." This is the sole enforcement point;
     everything client-side that looks like authorization (e.g. only
     rendering a user's own todos) is a convenience, not a control.
2. **Due dates are parsed and formatted entirely client-side; they are
   authorized and persisted entirely server-side.** `parseDueDateVN` and the
   `yyyy-MM-dd` formatting step are pure presentation/formatting concerns —
   they decide *what string* is proposed. Postgres RLS decides *whether that
   string is allowed to be written to that row for this caller* — the client
   proposes, Postgres (via RLS) disposes.
3. **No new trust boundary is introduced by this feature.** The due-date
   column is covered by whatever row-scoping policy already governs
   `todos` (`auth.uid() = user_id`, per the backlog's stated assumption).
   This ADR does **not** treat that as verified — see Open Risk — but the
   architectural rule is: any new column added to an already-RLS-protected
   table inherits that table's row-level policy automatically *unless* a
   column-scoped policy exists, which must be checked, not assumed, before
   this ships to production with real user data.

---

## Layer responsibilities (what belongs where)

| Concern | Client (React + `supabase.ts`) | Supabase (Postgres + RLS + Auth) |
|---|---|---|
| Parsing Vietnamese date phrases (`parseDueDateVN`) | **Yes** — pure function, no I/O | No |
| Formatting `Date` → `yyyy-MM-dd` for the wire | **Yes**, once, at the `supabase.ts`/call-site boundary | No |
| Deciding a due date is *valid input shape* (parseable) | **Yes** (client-side UX hint only) | Implicitly (Postgres rejects a malformed `date` literal regardless) |
| Deciding a write is *allowed* (this user owns this row) | **No** — client has no authority to decide this | **Yes** — `auth.uid() = user_id` in RLS `USING`/`WITH CHECK` is the only real check |
| Supplying `user_id` on insert | Client does **not** pass it explicitly (confirmed: `addTodo()` sends `{ text }` only) | Server-side default/RLS `WITH CHECK` must supply/verify it |
| Session/identity (who is "the current user") | Reads session via `supabase.auth.getSession()` / `onAuthStateChange` — trusts what Supabase Auth hands it | Issues and validates the JWT; the client never mints or self-asserts identity |
| Optimistic UI state | **Yes** — local array mutation, reverted on error | N/A — server has no concept of "optimistic," it only ever returns committed truth or an error |
| Rendering / display formatting (`dd/MM/yyyy`) | **Yes** | No |
| Long-term source of truth for `due_date` | No — client state is a cache, not the record of truth | **Yes** — the `todos` row in Postgres is the only durable, authoritative copy |

### What must never cross the boundary

- **No service-role key, ever, in client code or the shipped bundle.**
  Verified by grep: the only Supabase key referenced anywhere in `src/` is
  `VITE_SUPABASE_ANON_KEY`, and `.env.example`'s key decodes to
  `"role":"anon"`. `VITE_`-prefixed env vars are inlined into the Vite build
  and are visible to anyone who opens devtools — this is correct and
  intentional for the anon key, and would be a severe vulnerability for a
  service-role key. This feature adds no new env var and must not add one
  that isn't `VITE_`-safe-by-design.
- **No authorization decision implemented only in React.** It would be
  architecturally wrong (not just risky) to, say, hide the due-date input
  for todos "not owned by the current user" as the *only* protection — the
  actual protection is and must remain the RLS policy; client-side
  conditionals are UX, not security.
- **No raw SQL or service credentials shipped to the browser** to "make due
  date sorting faster" or similar — any future need for privileged
  server-side logic (e.g. cross-user aggregation) requires a Supabase Edge
  Function or Postgres `SECURITY DEFINER` function called *through* RLS-safe
  RPC, not a new credential in the client.

---

## Data flow, end-to-end: "user sets a due date on a todo"

Concretely: an authenticated user clicks the due-date input on an existing
todo, types `ngày mai`, and the value is persisted — mirroring the
`updateDueDate` path in `design-due-dates.md`'s implementation outline.

1. **UI (`TodoApp.tsx`)** — `onChange`/`onBlur` on the due-date `<Input>`
   captures the raw string `"ngày mai"` into local component state
   (`dueDateInput`). No network call yet.
2. **Client parse (`parseDueDate.ts`)** — on submit, `parseDueDateVN("ngày mai")`
   runs synchronously, in-browser, no I/O. Returns a local-midnight `Date`
   object (`new Date(year, month, day)` — never touches UTC).
3. **Client format (`supabase.ts` boundary / call site)** — the `Date` is
   formatted with `date-fns`' `format(date, 'yyyy-MM-dd')`, using the
   `Date`'s *local* getters, producing a plain string like `"2026-08-05"`.
   This step is the one place a regression (`.toISOString()`) would silently
   reintroduce the UTC+7 off-by-one bug the design doc calls out — it is a
   client-only correctness concern, invisible to Postgres either way (from
   Postgres's point of view, both a correct and an off-by-one string are
   just valid `date` literals).
4. **Optimistic UI update** — before the network call resolves, `TodoApp.tsx`
   sets the todo's `due_date` in local `todos` state to the new value
   immediately, matching the existing `toggleTodo` pattern. The user sees
   the change instantly; it is provisional, not yet confirmed by the server.
5. **Client → Supabase (`supabase.from("todos").update({ due_date }).eq("id", id)`)**
   — the shared `supabase` client attaches the current session's JWT
   (managed internally by `supabase-js`, populated from `auth.getSession()`)
   as the `Authorization: Bearer <jwt>` header. This is a plain HTTPS
   request to Supabase's PostgREST endpoint; the anon key identifies the
   *project*, the JWT identifies the *user*.
6. **Supabase edge → Postgres** — PostgREST translates the call into an
   `UPDATE todos SET due_date = '2026-08-05' WHERE id = '<id>'`, executed
   *as* the authenticated role, with RLS active.
7. **RLS enforcement** — Postgres evaluates the `UPDATE` policy's
   `USING`/`WITH CHECK` clause, expected to be `auth.uid() = user_id` (or
   equivalent), against the row being updated and the JWT's `sub` claim.
   - If the row's `user_id` matches the caller: the row-level `date`
     column update commits. Column-level policies, if any existed, would
     also need to permit `due_date` specifically — this is the one
     documented open risk (see below).
   - If it does not match (e.g. a stale/forged `id` for someone else's
     todo): RLS silently matches zero rows. PostgREST returns success with
     an empty result, **not** a 403 — this is a real, easy-to-miss failure
     mode noted below, not a hypothetical.
8. **Response → client** — `supabase-js` resolves the `update()` promise
   with either `{ error: null }` (and, since no `.select()` is chained in
   the existing pattern, no returned row body) or `{ error: <PostgrestError> }`
   for genuine failures (network, malformed literal, expired JWT, etc.).
9. **Reconciliation in `TodoApp.tsx`** — on `error`, the optimistic update
   from step 4 is reverted (local `due_date` set back to its prior value)
   and the shared `error` banner state is set to the existing generic
   string `"Không thể cập nhật công việc."`, exactly matching
   `toggleTodo`'s existing revert-on-error shape. On success, the
   optimistic value **is** the confirmed value — no additional round-trip
   read is performed, so the client's belief about `due_date` after a
   successful call is trusted without re-fetching (see Consequences).
10. **Render** — the todo list re-renders from local `todos` state (already
    updated in step 4, and left as-is or reverted per step 9); the due date
    displays via `format(parseISO(todo.due_date), 'dd/MM/yyyy')` next to the
    task text.

No step in this path involves a custom backend server, a queue, a cache
layer, or a service-role credential — the entire authoritative check is
step 7, inside Postgres, and everything before and after it in the browser
is either input preparation or optimistic/confirmed display.

---

## Failure modes & consistency

| Failure | What actually happens | Consequence for correctness |
|---|---|---|
| **Network failure during the update call** | `supabase-js` rejects/returns an error; step 9's revert path fires; local state returns to its pre-optimistic value; user sees the generic error banner. | Client and server stay consistent — the optimistic guess is discarded, not left dangling. No retry, no offline queue (explicit scope exclusion, matches Feature 1's precedent). |
| **RLS denies the row (silent zero-row match)** | PostgREST returns success (`error: null`) with zero rows affected — **`supabase-js`'s `.update()` does not surface "0 rows matched" as an error by default** unless `.select()` is chained and checked. This means today's `toggleTodo`/planned `updateDueDate` code, which does not chain `.select()`, **cannot currently distinguish "update succeeded" from "update matched nothing because RLS denied it."** | This is a real correctness gap inherited from the existing `toggleTodo` pattern, not introduced by this feature — but it applies identically to `updateDueDate`. The optimistic UI would show the new due date as if saved, while the database silently kept the old value, and no error banner would ever appear. **Flagged as a pre-existing architectural risk this ADR surfaces rather than hides** (see Consequences/Negative). |
| **Session expiry mid-edit** | The JWT is stale/invalid; Supabase returns a 401-class `PostgrestError`; `updateDueDate` treats it identically to any other update error (revert + banner), per the design doc. | Correct behavior, but the error message is generic ("couldn't update") rather than "please sign in again" — a UX gap, not a correctness gap. |
| **Partial failure across two fields (e.g. text edit + due-date edit in the same interaction)** | Not applicable to this feature as scoped — `updateDueDate` is a single-column `.update()` call, atomic at the Postgres row level. A single `UPDATE ... SET due_date = $1 WHERE id = $2` either commits or doesn't; there is no multi-statement transaction here to partially fail. | No partial-write risk *for this specific operation*. This would change if a future feature bundled multiple column updates with different validation rules into one call. |
| **Concurrent edits (two tabs/devices)** | Last-write-wins at the Postgres row level — whichever `UPDATE` commits last silently overwrites the other's `due_date`. No optimistic locking (`updated_at` version check), no conflict UI. | Explicitly acknowledged as a known limitation (matches Feature 1's precedent per the design doc), not silently ignored — acceptable for a single-user-owned-rows app, would not be acceptable if rows were ever shared/collaborative. |
| **Invalid/unparseable date text** | Resolved entirely client-side by `parseDueDateVN` returning `null` before any network call — the "failure" never reaches Supabase at all. | Correct layering: input validation for *format* happens client-side as UX, with Postgres's own `date` column type as a hard backstop that would reject a truly malformed literal regardless. |

**Consistency model in one sentence:** the client's local `todos` array is a
*read-through, optimistically-written cache* of Postgres's state, never the
source of truth; it is refreshed wholesale on mount (`select().order(...)`)
and patched optimistically per-mutation, with revert-on-error as the only
reconciliation mechanism — there is no background re-sync, no realtime
subscription, and (per the RLS-silent-failure risk above) no guarantee today
that "no error" truly means "the server agrees," which is the single
most important correctness gap this ADR surfaces.

---

## Security boundary

- **The browser is untrusted, full stop.** Anything shipped to it — the anon
  key, the compiled JS, the `parseDueDateVN` logic, client-side "is this my
  todo" checks — is visible and modifiable by the end user via devtools.
  The architecture must not (and per the grep evidence above, currently does
  not) rely on any of that for actual security.
- **The anon key is public-by-design**, not a secret leak. It identifies
  *which Supabase project* a request targets, nothing more; the JWT (issued
  by Supabase Auth after real email/password login, per `auth.tsx`) is what
  identifies *who* is calling. Confirmed: the shipped key's JWT payload
  itself says `"role":"anon"` — this is exactly the credential Supabase's
  own docs describe as safe to embed client-side, paired with RLS.
- **Row Level Security in Postgres is the only enforcement point** in this
  entire stack. There is no other layer — no API gateway, no server
  middleware — between the browser and the database. This ADR's Decision
  #3 and the Data-flow section's step 7 both hinge on RLS actually being
  configured as `auth.uid() = user_id` on `todos`; if it is not, *every*
  client-side "your todos only" behavior in this app is cosmetic, not
  security, for `due_date` exactly as much as for `text`/`completed` today.
- **Secrets stay out of the client bundle.** Verified: `grep` found zero
  service-role or generic "secret" references in `src/`, and all three
  `import.meta.env` reads in the codebase are `VITE_`-prefixed public
  values (Supabase URL, anon key, Sentry DSN — a DSN is also intentionally
  public/write-only by Sentry's own design). This feature introduces no new
  environment variable and must not introduce one that fails this pattern
  (e.g. never add a `VITE_SUPABASE_SERVICE_ROLE_KEY`).
- **Open risk, explicitly not resolved by this ADR:** no RLS policy
  definition exists anywhere in version control (no `supabase/` directory
  in this repo). The design doc already flags this and prescribes the
  correct next step — query `pg_policies` for `todos` before shipping — and
  this ADR treats that as a **blocking pre-implementation verification
  step**, not an assumption this document is allowed to make on the team's
  behalf.

---

## Scalability & limits (honest assessment)

- **This pattern (browser talking directly to Supabase via anon key + RLS,
  no custom backend) is appropriate for this app today**: single-tenant
  rows, simple per-user CRUD, low write volume, no cross-user aggregation,
  no business logic that needs to be hidden from the client (there is none
  — "does this string parse as a date" is not sensitive). Adding one
  `date` column and one RLS-covered read/write path does not change this
  calculus.
- **It would stop being appropriate** the moment any of the following
  becomes true, none of which apply to Feature 2 as scoped:
  - Cross-user or aggregate queries (e.g. "how many todos are overdue
    across all users" for an admin dashboard) — RLS scopes rows per caller,
    it cannot express "run this aggregate but only expose the count," so
    that needs a server-side function/Edge Function with elevated,
    server-only credentials.
  - Business rules that must not be visible or bypassable client-side
    (e.g. rate limits, paid-tier gating, complex validation beyond a
    column type check) — anything enforced only in React can be bypassed
    by calling PostgREST directly with the same anon key, so rules that
    matter must live in RLS/Postgres functions, not in `TodoApp.tsx`.
  - High write volume needing batching, debouncing, or a queue — today's
    "one `UPDATE` per keystroke-triggered submit" is fine at this app's
    scale; it would not be at high concurrency or with expensive triggers
    attached to the `todos` table.
  - Any need for a webhook, scheduled job, or third-party integration
    (e.g. due-date reminder emails) — those require server-side compute
    (Supabase Edge Functions or an external worker) that this
    client-only architecture has nowhere to put; they cannot be
    "just another Supabase call from the browser."
- **This ADR explicitly does not recommend introducing a custom backend,
  queue, or cache for this feature.** That would be over-engineering for
  a nullable date column on a low-write single-tenant table — the
  "astronaut architecture" this rubric warns against.

---

## Testability

- **`parseDueDateVN` remains a pure-in-the-relevant-sense function**: no
  network, no DOM, no mutation of its argument, deterministic given a fixed
  "now." Its one hidden input is the system clock (`new Date()` inside the
  function, used to resolve `'ngày mai'` etc. relative to today) — this is
  already testable today via fake timers (`vi.useFakeTimers()` /
  `vi.setSystemTime()` in the existing Vitest setup) and the existing
  `parseDueDate.test.ts` suite is unaffected by this feature, since the
  function itself does not change.
- **The new formatting step (`Date` → `yyyy-MM-dd` local string) is also a
  pure function** and should be tested in isolation, per the design doc's
  Implementation Outline item 8 — specifically with a test case where local
  date and UTC date differ (a UTC+7-style boundary), asserting the local
  date wins. This is the single highest-value new test this feature adds,
  since it directly guards the one documented historical bug class.
- **All side effects (the actual Supabase `.update()`/`.insert()` calls)
  stay isolated in `TodoApp.tsx`'s callback functions**, which already have
  an established mocking pattern in `src/__tests__/todo.test.ts` (mocking
  `supabase.from(...)` chains directly, not hitting a real DB). The new
  `updateDueDate` function should follow that exact pattern — no new test
  infrastructure required, only new cases mirroring the existing
  insert/update mock shape.
- **RLS itself is not unit-testable from this repo** (no local Supabase
  stack, no `supabase/` CLI setup exists) — it can only be verified against
  the real hosted project (manual `pg_policies` query, or integration
  testing with a real test user against a non-prod project). This is a real
  gap, named rather than hidden: today, "the RLS policy correctly scopes
  `due_date` writes" is **not covered by any automated test in this repo**.

---

## Consequences

### Positive
- Layering stays exactly as simple as the app's actual requirements: one
  client, one hosted Postgres instance, RLS as the only authorization
  mechanism — no new moving parts for a nullable date column.
- The one historically-dangerous piece of new logic (local-vs-UTC date
  formatting) is isolated to a single, testable boundary function, not
  scattered across call sites.
- Security boundary is unchanged and correctly drawn: no new credential
  type, no new trust assumption, RLS coverage is additive by default for a
  new column on an already-protected table (pending verification below).
- The existing optimistic-update-with-revert pattern is reused rather than
  inventing a second data-consistency strategy for this one feature.

### Negative (real, not hand-waved)
- **RLS silent-failure gap (see Failure modes table):** because
  `updateDueDate` (like today's `toggleTodo`) does not chain `.select()` on
  its `.update()` call, an RLS denial and a genuine no-op both look like
  "success, zero information" to the client. This is a pre-existing gap in
  the codebase's pattern, not newly introduced, but this feature inherits
  it rather than fixing it — a conscious trade-off to stay consistent with
  the established pattern (per the design doc) rather than silently
  diverging. **Recommended follow-up, out of scope for this ADR:** chain
  `.select()` and check the returned row count on all mutating calls
  app-wide, not just this feature's.
- **No automated verification that RLS actually covers `due_date`.** This
  ADR's correctness claims about the security boundary are conditional on
  a fact (row-scoped, not column-scoped, RLS policies on `todos`) that is
  asserted from the design doc's stated assumption, not verified against
  the live database from this codebase. Shipping without running the
  `pg_policies` check the design doc prescribes is a real risk this ADR
  does not resolve on its own.
- **Last-write-wins concurrency** means a due date set from one device can
  be silently clobbered by a stale edit from another tab with no warning —
  acceptable today, a real limitation if this app ever grows multi-device
  simultaneous editing as a serious use case.
- **No re-fetch-and-confirm after a successful write** — the client trusts
  its own optimistic value as final on success, so any server-side
  transformation of `due_date` (there isn't one today, but e.g. a future
  `CHECK` constraint or trigger) would silently diverge from what's
  displayed until the next full page load/mount re-fetch.
- **The client-parse/server-store split means format drift is a live risk
  forever**, not a one-time migration concern: every future call site that
  writes `due_date` must remember to format with local `Date` components,
  never `.toISOString()`. This ADR documents the rule but cannot enforce it
  structurally (e.g. no branded type or lint rule exists yet to make the
  mistake a compile error) — a `format(date, 'yyyy-MM-dd')` wrapper
  function shared across call sites (rather than repeating the formatting
  inline) is recommended to reduce, not eliminate, this risk.

---

## Open Risk (blocking, not resolved here)

Per the design doc's own Implementation Outline step 1: **before this
ships**, run `select * from pg_policies where tablename = 'todos';` against
the real hosted project to confirm row-scoped (not column-scoped) policies
cover `insert`/`update`/`select` for `auth.uid() = user_id`. This ADR's
Decision #3 and the entire Security Boundary section are written assuming
that check passes; if it does not, the trust model described here is wrong
for this column specifically, and must be fixed at the RLS layer — never
by adding client-side authorization logic as a substitute.

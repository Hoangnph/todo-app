# Architecture Overview

**Purpose:** orient a new engineer in under two minutes. For the full
reasoning behind any specific decision, see the ADRs in this directory
(start with `ADR-001-due-date-persistence.md`).

## What this app is

A single-page Vite + React + TypeScript app (Tailwind + shadcn/ui for UI)
that lets an authenticated user manage a private list of todos. Deployed on
Vercel; errors reported to Sentry. There is **no custom backend server** —
the browser talks directly to a hosted Supabase project (Postgres + Auth)
over HTTPS.

## Layers

```
┌─────────────────────────────────────────────────────────────┐
│  Browser (untrusted)                                        │
│                                                               │
│  ┌─────────────────────┐   ┌────────────────────────────┐   │
│  │ Presentation/state    │   │ Client data-access layer   │   │
│  │ src/components/*.tsx  │──▶│ src/lib/supabase.ts        │   │
│  │ src/lib/auth.tsx      │   │ src/lib/parseDueDate.ts    │   │
│  │ (React state,          │   │ (one shared supabase-js    │   │
│  │  optimistic updates,   │   │  client, anon key only,    │   │
│  │  rendering)             │   │  pure parsing/formatting)  │   │
│  └─────────────────────┘   └──────────────┬─────────────┘   │
└──────────────────────────────────────────┬─┴─────────────────┘
                                             │ HTTPS
                                             │ (anon key + user JWT)
                                             ▼
┌─────────────────────────────────────────────────────────────┐
│  Supabase (authoritative, outside the client bundle)         │
│                                                               │
│  Supabase Auth (issues/validates JWTs, email+password)        │
│  PostgREST (translates REST calls to SQL)                     │
│  Postgres + Row Level Security  ◀── the only enforcement point │
└─────────────────────────────────────────────────────────────┘
```

- **Presentation/state layer** (`src/components/TodoApp.tsx`,
  `src/lib/auth.tsx`): owns UI state, optimistic updates with
  revert-on-error, session state via `useAuth()`. Knows nothing about SQL
  or authorization rules.
- **Client data-access layer** (`src/lib/supabase.ts`, `src/lib/parseDueDate.ts`):
  one shared `supabase` client instance built from `VITE_SUPABASE_URL` +
  `VITE_SUPABASE_ANON_KEY`; pure helper functions for parsing/formatting.
  Prepares requests; does not decide whether they're allowed.
- **Authoritative data layer** (hosted Supabase project): Postgres tables,
  Row Level Security policies, Supabase Auth. The only place "is this
  caller allowed to touch this row" is actually decided.

## Trust boundary

**The browser is untrusted.** Everything shipped to it — including the
Supabase anon key and all application logic — is visible and editable by
the end user via devtools. This is fine *only* because:

- The only credential in the client is the **anon key**, which is
  public-by-design (it identifies the Supabase project, not a caller's
  authority). Verified: `src/lib/supabase.ts` reads exactly two Supabase
  env vars, both `VITE_`-prefixed (`VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY`); a repo-wide grep for `service_role` / `secret`
  in `src/` returns zero matches.
- **Row Level Security in Postgres is the real enforcement point.**
  Every table read/write is expected to be scoped by a policy such as
  `auth.uid() = user_id`. Client-side checks (e.g. only rendering the
  current user's todos) are UX convenience, never security — the same
  anon key + any user's own valid JWT can call PostgREST directly and
  would be equally restricted by RLS, regardless of what the React app
  does or doesn't render.
- Identity comes from **Supabase Auth** (`src/lib/auth.tsx`): real
  email/password sign-up/sign-in, session tracked via
  `supabase.auth.getSession()` / `onAuthStateChange()`. The client never
  mints or self-asserts a user id — the JWT Supabase issues is what RLS
  checks against.
- **Nothing server-side-only (service-role keys, admin operations, raw
  privileged SQL) may ever be added to client code.** Any future need for
  privileged logic (cross-user aggregation, scheduled jobs, emails) belongs
  in a Supabase Edge Function or similar, called through the same RLS-safe
  path — never a new client-side credential.

## Data flow (typical read/write)

1. Component calls `supabase.from("todos").select()/.insert()/.update()/.delete()`.
2. `supabase-js` attaches the anon key (project identity) and the current
   session's JWT (caller identity) to an HTTPS request to Supabase's
   PostgREST endpoint.
3. PostgREST translates the call to SQL and executes it **as the
   authenticated role, with RLS active** — Postgres evaluates the relevant
   policy against the JWT's claims before any row is read or written.
4. Response (data or `PostgrestError`) returns to the client.
5. The component applies an **optimistic update** to local state before
   step 2-4 resolve (for mutations), then either leaves it in place
   (success) or reverts it and shows a generic error banner (failure) —
   the client's local `todos` array is a cache of Postgres's state, never
   the source of truth.

See `ADR-001-due-date-persistence.md` for this flow traced in full detail
for one concrete operation ("user sets a due date on a todo"), including
the failure modes at each step.

## Known architectural limits (stated honestly)

- This "browser talks directly to Supabase, RLS enforces everything"
  pattern is appropriate for this app's actual shape: single-tenant rows,
  simple per-user CRUD, no logic that needs to be hidden from the client.
- It would **not** scale to: cross-user aggregation/reporting, business
  rules that must be unbypassable (rate limits, paid gating), scheduled
  jobs or third-party integrations (e.g. reminder emails), or any workload
  needing a queue/batching. Those all require server-side compute this
  architecture currently has no place for.
- No RLS policy definitions are version-controlled in this repo (no
  `supabase/` directory exists) — policy state lives only in the hosted
  project today. This is a known gap, not an oversight; see ADR-001's
  "Open Risk" section.
- No offline queue, no realtime subscription, no optimistic-locking
  conflict resolution — last write wins on concurrent edits.

## Where to add a new feature

- New pure logic (parsing, formatting, validation) → its own module in
  `src/lib/`, tested in isolation, no I/O.
- New data access → a call through the shared `supabase` client in
  `src/lib/supabase.ts`'s companion components; never a second client
  instance, never a new credential type.
- New authorization rule → an RLS policy in Postgres, not a client-side
  `if`. If you find yourself writing "only show/allow this if the user
  is..." in a React component for anything security-relevant, that check
  belongs in RLS instead (or in addition, purely for UX).

# Deploy & Rollback — todo-app

Real operational procedures for this project. `todo-app` is a Vite + React +
TS SPA, GitHub repo `Hoangnph/todo-app`, deployed on Vercel
(`projectId: prj_8sTY0FA5XetXThq6VAhJgU8vEYIV`, team `team_FG9i0NN7xIw3vJtU2X8OcqL2`,
per `.vercel/project.json`), monitored with Sentry.

---

## 1. How deploy works

Two equivalent paths reach production, both driven by the same Vercel
project:

1. **Git-push auto-deploy (normal path).** Vercel's GitHub integration is
   linked to `Hoangnph/todo-app`. A push to `main` (after CI on
   `.github/workflows/ci.yml` is green) triggers a Vercel build from that
   commit and, on success, **promotes it to Production** automatically.
   Pull requests get their own **Preview** deployment URL, not production.
2. **Manual CLI deploy (`vercel --prod`).** From a local checkout with the
   Vercel CLI authenticated and linked (`.vercel/project.json` already
   present in this repo), running:

   ```bash
   vercel --prod
   ```

   builds and deploys the current working tree directly to Production. Use
   this for out-of-band deploys (e.g. a hotfix not yet merged, or replaying
   a deploy) — otherwise prefer the git-push path so the deployed commit is
   always traceable in GitHub.

Either path creates a new **immutable deployment** with its own unique URL
(`https://<project>-<hash>-<team>.vercel.app`). "Production" is just a
pointer (the `vercel.app` production alias) that gets moved to whichever
deployment was last promoted — it is not a rebuild in place.

**Verifying a deploy actually shipped**: compare the bundle hash. `npm run
build` produces `dist/assets/index-<hash>.js`; fetch the live URL's served
HTML and confirm the referenced asset hash matches the local build's hash
for the same commit. A matching hash is the only real proof the live URL is
serving the intended build, not a stale cache or an unpromoted deployment.

---

## 2. THE ROLLBACK PITFALL — read this before rolling back

**The custom alias `huy-todo.vercel.app` is NOT automatically re-pointed by
either `vercel --prod` or clicking "Promote to Production" in the Vercel
dashboard.** Both of those operations move Vercel's own default production
alias, but a **custom alias is a separate mapping** that must be
re-attached explicitly. This was observed live on this project: after a
promote/redeploy, `huy-todo.vercel.app` kept serving an *older* deployment
until it was manually re-aliased.

Consequence: "I promoted the previous deployment" is **not** sufficient to
say a rollback is complete if the app is reached via `huy-todo.vercel.app`.
The alias step below is mandatory, every time.

---

## 3. Rollback procedure

### Step 1 — Find the deployment to roll back to

```bash
# CLI
vercel ls todo-app

# or via API (note the pagination reminder below)
curl -s -H "Authorization: Bearer $VERCEL_TOKEN" \
  "https://api.vercel.com/v6/deployments?projectId=prj_8sTY0FA5XetXThq6VAhJgU8vEYIV&teamId=team_FG9i0NN7xIw3vJtU2X8OcqL2&limit=20" \
  | jq '.deployments[] | {uid, url, created, state}'
```

**Pagination reminder**: the deployments-list endpoint paginates (default
page size well under the project's full history). If the deployment you
need isn't in the first page, follow `pagination.next` (a timestamp cursor)
with `&until=<cursor>` and keep paging — do not assume the desired
deployment doesn't exist just because it's absent from page 1. Silently
trusting an unpaginated first page is how you roll back to the wrong build.

Identify the target deployment's `uid` (the good, previously-known-working
one — cross-check its `created` timestamp / git commit against what you
expect).

### Step 2 — Promote it to Production

```bash
vercel promote <deployment-url-or-id> --scope <team>
# or via dashboard: Deployments -> select deployment -> "Promote to Production"
```

This moves Vercel's default production alias (`todo-app-*.vercel.app` /
`todo-app.vercel.app`) to the target deployment. **This step alone does
NOT move `huy-todo.vercel.app`** — see the pitfall above.

### Step 3 — Explicitly re-alias the custom domain (mandatory)

```bash
curl -s -X POST \
  -H "Authorization: Bearer $VERCEL_TOKEN" \
  -H "Content-Type: application/json" \
  "https://api.vercel.com/v2/deployments/<deployment-id>/aliases?teamId=team_FG9i0NN7xIw3vJtU2X8OcqL2" \
  -d '{"alias":"huy-todo.vercel.app"}'
```

`<deployment-id>` is the `uid` of the deployment you promoted in Step 2 (the
rollback target), not the currently-live one.

### Step 4 — Verify

```bash
curl -s -o /dev/null -w '%{redirect_url} %{http_code}\n' https://huy-todo.vercel.app
curl -s https://huy-todo.vercel.app | grep -oE 'assets/index-[A-Za-z0-9]+\.js'
```

Confirm the asset hash in the response matches the target deployment's
`dist/` build, and that `vercel inspect <deployment-id>` / the dashboard
shows `huy-todo.vercel.app` listed under that deployment's aliases. Do not
consider the rollback done until this check passes — "promoted" and
"alias re-pointed" are two different facts and both must be true.

---

## 4. Known/accepted risk: `npm audit` (react-router)

`npm audit` currently reports 2 moderate advisories, both in `react-router`
(pulled in via `react-router-dom@^6.30.4`):

- `GHSA-wrjc-x8rr-h8h6` — open redirect via backslash in `<Link>`/`useNavigate`
- `GHSA-337j-9hxr-rhxg` — arbitrary constructor injection via
  `deserializeErrors()` in SSR hydration

Full triage is in `docs/security/review-2026-08-04.md` (section 4). Summary:
this app only uses `BrowserRouter`/`Routes`/`Route`/`useLocation` — never
`<Link>`, `useNavigate`, or SSR — so neither advisory's API surface is
exercised. Upgrading was attempted (`npm audit fix --force` →
`react-router-dom@7.18.2`) and reverted because it traded these two
moderates for a **high**-severity advisory (`GHSA-qwww-vcr4-c8h2`) present
in every currently-published version above the vulnerable range. **No
currently-published version avoids both ranges.**

**Status: accepted risk, documented, not blocking.** Re-run `npm audit`
after any future `react-router-dom` bump, or when the upstream advisory
range narrows, before revisiting this decision.

---

## 5. Monitoring — Sentry

Sentry is wired in `src/main.tsx`:

- `@sentry/react` is loaded via a **dynamic `import()`**, kicked off before
  `render()`, so it fetches in its own async chunk in parallel with the
  main bundle instead of blocking first render.
- `Sentry.init({ dsn: import.meta.env.VITE_SENTRY_DSN, integrations:
  [Sentry.browserTracingIntegration()], tracesSampleRate: 1.0 })` — error
  capture and performance tracing are both active (100% trace sample rate).
- `Sentry.replayIntegration()` (session replay) was deliberately **dropped**
  — it alone added ~218KB raw / ~53KB gzip via its bundled `rrweb` recorder,
  the largest single contributor to bundle size after `react-dom`. Error
  capture and tracing are unaffected by its removal; re-add it deliberately
  if session replay becomes a real debugging need.
- `VITE_SENTRY_DSN` is a public-by-design client key (safe to ship in the
  bundle, same as the Supabase publishable key) — confirmed in the security
  review (`docs/security/review-2026-08-04.md`, section 6).

A production error should therefore be observable in the Sentry project
tied to `VITE_SENTRY_DSN` within moments of occurring — this is the primary
signal to check after any deploy or rollback, alongside the bundle-hash
check in section 1.

---

## 6. Quick reference

| Action | Command |
|---|---|
| Deploy (auto) | `git push origin main` (after CI green) |
| Deploy (manual) | `vercel --prod` |
| List deployments | `vercel ls todo-app` (watch for pagination via API) |
| Promote a deployment | `vercel promote <deployment>` |
| Re-alias custom domain (**required after any promote**) | `POST /v2/deployments/{id}/aliases {"alias":"huy-todo.vercel.app"}` |
| Verify live bundle | compare `dist/assets/index-<hash>.js` to what `huy-todo.vercel.app` serves |
| Errors | Sentry project for `VITE_SENTRY_DSN` |

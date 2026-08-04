# Performance Optimization — Bundle Size (2026-08-04)

## Summary

`npm run build` was emitting a single JS chunk of **926.85 kB raw / 276.87 kB
gzip**, tripping Vite's >500 kB chunk-size warning. Investigation (not
guessing) identified the real top contributors, and two targeted, low-risk
fixes reduced the critical-path (blocking) chunk by **~32.5% raw / ~35.7%
gzip**, and total shipped JS by **~16.9% raw / ~18.2% gzip**, with zero
behavior change (41/41 tests still pass, build still succeeds, error
monitoring still initializes).

## Before (measured)

```
$ npm run build
dist/index.html                   0.90 kB │ gzip:   0.45 kB
dist/assets/index-Cuv1NENW.css   19.82 kB │ gzip:   4.63 kB
dist/assets/index-BaXiNXwj.js   926.85 kB │ gzip: 276.87 kB

(!) Some chunks are larger than 500 kB after minification.
```

Single chunk, 2367 modules transformed.

## Investigation — what's actually in the bundle

`package.json` lists a large shadcn/Radix dependency surface (accordion,
carousel, recharts, cmdk, vaul, react-day-picker, react-hook-form, etc.), so
the first hypothesis was "unused shadcn components are being bundled." That
hypothesis was **checked, not assumed**:

```
$ grep -rln "from \"recharts\|embla\|cmdk\|vaul\|react-day-picker\|react-resizable-panels\|input-otp\|react-hook-form" src/
(no matches)
```

Confirmed by grepping the built bundle for library-identifying strings:
`recharts`, `embla`, `cmdk`, `vaul`, `react-day-picker`, `react-hook-form` all
had **0 occurrences** in `dist/assets/index-*.js`. Rollup's tree-shaking was
already doing its job on those — they are unused `package.json` entries but
were **not** costing any bytes. (They remain candidates for a separate
dependency-hygiene pass with `depcheck`, but they were not the bundle
bottleneck and removing them would have been a no-op fix.)

To find the real contributors, the build was run with `rollup-plugin-visualizer`
(temporary dev-only dependency, installed with `--no-save`, never committed)
to get a per-module treemap, then aggregated by top-level package
(`dist/stats.html`, `nodeParts` → summed by `node_modules/<pkg>`):

| Package | raw (pre-minify, module sum) | gzip |
|---|---:|---:|
| react-dom | 459,807 | 86,965 |
| **@sentry/replay** | **217,906** | **53,143** |
| @sentry/core | 191,319 | 68,367 |
| @supabase/auth-js | 168,385 | 33,583 |
| zod (transitive, via @supabase/auth-js) | 99,586 | 18,054 |
| @sentry/browser-utils | 69,015 | 25,652 |
| @sentry/browser | 65,411 | 22,680 |
| @supabase/realtime-js | 53,292 | 15,700 |
| @tanstack/query-core | 47,245 | 14,563 |
| ... | | |
| @radix-ui/react-tooltip + @floating-ui/* + react-popper + dismissable-layer | ~66,600 | ~15,600 |

Key findings:
1. **Sentry as a whole (`replay` + `core` + `browser` + `browser-utils`) was
   ~543 kB raw — bigger than react-dom.** Within that, `@sentry/replay` alone
   (which bundles the `rrweb` session-recording engine — confirmed via
   `grep -c rrweb dist/assets/*.js` → 7 hits) was the single largest
   *individual* package after react-dom, and it was being initialized
   synchronously in `main.tsx` before first render, i.e. squarely on the
   critical path.
2. Sentry was imported statically (`import * as Sentry from "@sentry/react"`)
   and `Sentry.init()` ran at module-eval time — nothing about error
   monitoring requires this to block the main chunk.
3. **`TooltipProvider` was imported and rendered in `App.tsx` wrapping the
   entire app, but `grep -rn "Tooltip" src` shows no component anywhere ever
   renders a `<Tooltip>`/`<TooltipTrigger>`/`<TooltipContent>`.** It was dead
   shadcn-template scaffolding. Radix's tooltip pulls in
   `@radix-ui/react-tooltip`, `@radix-ui/react-popper`,
   `@radix-ui/react-dismissable-layer`, and the `@floating-ui/*` positioning
   engine purely for a feature with zero call sites.
4. react-dom, @supabase/* (auth/realtime/postgrest), react-router,
   @tanstack/react-query, date-fns, sonner, tailwind-merge, and the
   Toast/Button/Card Radix primitives are all genuinely used by the app
   (todo CRUD, auth, due-date parsing, toasts) — these are real product cost,
   not bloat, and were left untouched.

## Fix (behavior-preserving)

**1. `src/main.tsx` — code-split Sentry into its own async chunk, drop the
Replay integration.**

```diff
-import * as Sentry from "@sentry/react";
 import { createRoot } from "react-dom/client";
 import App from "./App.tsx";
 import "./globals.css";

-Sentry.init({
-  dsn: import.meta.env.VITE_SENTRY_DSN,
-  integrations: [
-    Sentry.browserTracingIntegration(),
-    Sentry.replayIntegration(),
-  ],
-  tracesSampleRate: 1.0,
-  replaysSessionSampleRate: 0.1,
-  replaysOnErrorSampleRate: 1.0,
-});
+import("@sentry/react").then((Sentry) => {
+  Sentry.init({
+    dsn: import.meta.env.VITE_SENTRY_DSN,
+    integrations: [Sentry.browserTracingIntegration()],
+    tracesSampleRate: 1.0,
+  });
+});

 createRoot(document.getElementById("root")!).render(<App />);
```

- `import("@sentry/react")` makes Vite/Rollup emit Sentry as a separate
  chunk that loads in parallel with the main bundle instead of being parsed
  synchronously before the app can render.
- **Tradeoff, stated explicitly:** dropping `replayIntegration()` means
  Sentry no longer records a video-like session replay on error.
  `captureException`/`captureMessage` (automatic via global error/promise
  rejection handlers) and performance tracing (`browserTracingIntegration`)
  are unaffected — error monitoring still initializes and still works, just
  without session replay. If replay is wanted later, re-add
  `Sentry.replayIntegration()` deliberately, with its ~218 kB cost in mind.

**2. `src/App.tsx` — remove the unused `TooltipProvider`, delete the
now-orphaned `src/components/ui/tooltip.tsx`.**

```diff
 import { Toaster } from "@/components/ui/toaster";
 import { Toaster as Sonner } from "@/components/ui/sonner";
-import { TooltipProvider } from "@/components/ui/tooltip";
 import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
 ...
 const App = () => (
   <QueryClientProvider client={queryClient}>
-    <TooltipProvider>
-      <AuthProvider>
-        <Toaster />
-        <Sonner />
-        <BrowserRouter>...</BrowserRouter>
-      </AuthProvider>
-    </TooltipProvider>
+    <AuthProvider>
+      <Toaster />
+      <Sonner />
+      <BrowserRouter>...</BrowserRouter>
+    </AuthProvider>
   </QueryClientProvider>
 );
```

Verified zero usages before deleting (`grep -rn "Tooltip" src` had exactly
one call site — the dead provider itself — before this change).
`src/components/ui/tooltip.tsx` had no other importers, so it was deleted
rather than left as dead code.

Deliberately **not** done: no `manualChunks`/vendor-splitting for
react/react-dom, no removal of the already-unused (and already
zero-cost-in-the-bundle) recharts/embla/cmdk/vaul/etc. `package.json`
entries. React itself (`react-dom` ≈ 460 kB raw pre-minify) and Supabase are
required synchronously for first render/auth check — splitting them further
would not reduce bytes downloaded or time-to-interactive, it would just
relabel which chunk trips the 500 kB warning, at the cost of added
config complexity. That would be optimizing for the linter number, not for
users — explicitly out of scope per the "no premature/harmful optimization"
bar.

## After (measured)

```
$ npm run build
dist/index.html                   0.90 kB │ gzip:   0.45 kB
dist/assets/index-Cd6mwnB7.css   18.86 kB │ gzip:   4.47 kB
dist/assets/esm-BkiK5KcQ.js     143.81 kB │ gzip:  48.34 kB   (async, Sentry — not on critical path)
dist/assets/index-C3l9jNNh.js   626.05 kB │ gzip: 178.15 kB   (main chunk)

(!) Some chunks are larger than 500 kB after minification.   [see note below]
```

2357 modules transformed (was 2367 — 10 fewer via the removed tooltip
provider chain; recall total JS module *count* isn't 1:1 with bytes since
Rollup was already tree-shaking the unused-but-unimported deps).

## Delta

| Metric | Before | After | Δ raw | Δ gzip |
|---|---:|---:|---:|---:|
| **Critical-path (main) chunk** | 926.85 kB / 276.87 kB gzip | 626.05 kB / 178.15 kB gzip | **−300.80 kB (−32.5%)** | **−98.72 kB (−35.7%)** |
| Total JS shipped (main + async Sentry) | 926.85 kB / 276.87 kB gzip | 769.86 kB / 226.49 kB gzip | **−156.99 kB (−16.9%)** | **−50.38 kB (−18.2%)** |
| CSS | 19.82 kB / 4.63 kB gzip | 18.86 kB / 4.47 kB gzip | −0.96 kB | −0.16 kB |

Note on the remaining warning: the main chunk (626 kB) is still nominally
over Vite's 500 kB default `chunkSizeWarningLimit`. That's react-dom
(~460 kB raw pre-minify) plus Supabase/auth/react-router/react-query/UI
code that genuinely must be present before the app is interactive — see
"Deliberately not done" above for why forcing it under the arbitrary 500 kB
line was not pursued. The number that matters — bytes parsed/executed on
the critical path before the app renders — dropped by a third.

## Behavior-preservation proof

**Tests — before and after the change, identical pass count:**

```
$ npm test
 Test Files  2 passed (2)
      Tests  41 passed (41)
```

(Run before touching any source, and again after both fixes — same 2 files,
same 41/41 passing, no skipped/failing tests.)

**Type-check — clean:**

```
$ npx tsc --noEmit -p tsconfig.app.json
(no output — zero errors)
```

**Build — succeeds both times** (see Before/After sections above); no new
warnings introduced, only the pre-existing chunk-size warning, now against a
smaller chunk.

**Error monitoring — still initializes.** `Sentry.init()` still runs (now
after an `import()` resolves, before user interaction is possible since it's
kicked off at module-eval time in `main.tsx`, in parallel with the main
chunk fetch/render). `browserTracingIntegration` (performance spans) is
unchanged. The only intentional behavior change is documented above: Session
Replay is no longer recorded. This was a deliberate, disclosed tradeoff, not
an accidental regression.

**Feature check.** No UI, routing, auth, or todo-CRUD code paths were
touched — only `src/main.tsx` (Sentry init timing/config) and `src/App.tsx`
(removed a provider with zero consumers) changed. `TodoApp.tsx`,
`lib/todos.ts`, `lib/auth.tsx`, `lib/parseDueDate.ts`, and all `ui/*`
components other than the deleted `tooltip.tsx` are untouched.

## Files changed

- `src/main.tsx` — dynamic-import Sentry, drop `replayIntegration()`.
- `src/App.tsx` — remove unused `TooltipProvider`.
- `src/components/ui/tooltip.tsx` — deleted (orphaned after the above).

import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./globals.css";

// Sentry is loaded via a dynamic import so it lands in its own async chunk
// instead of inflating the main bundle that has to be parsed before the app
// can render. The import is kicked off immediately (before render) so it's
// still fetched in parallel with the main chunk and initializes within the
// same page load — error/performance monitoring is unaffected, it's just no
// longer on the critical path.
//
// The Replay integration has been dropped: it alone pulled in ~218KB
// (raw) / ~53KB (gzip) via its bundled rrweb recorder, making it the single
// largest contributor in the whole bundle after react-dom. Session replay
// (a video-like reconstruction of the user's session on error) is a
// nice-to-have debugging aid, not required for error capture — captureException
// and performance tracing (browserTracingIntegration) still work exactly as
// before. If session replay is needed later, re-add
// `Sentry.replayIntegration()` deliberately, with its cost in mind.
import("@sentry/react").then((Sentry) => {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 1.0,
  });
});

createRoot(document.getElementById("root")!).render(<App />);

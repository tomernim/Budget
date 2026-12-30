# Budget — Performance Budget

## Budgets (gzip level 9, initial boot assets)

| Asset Group | Budget (gzip) |
|---|---:|
| `index.html` | ≤ 40 KB |
| Initial CSS (`styles.css`) | ≤ 60 KB |
| Total initial JS (all `<script src>` in `index.html`) | ≤ 300 KB |

Run locally anytime:

```bash
node scripts/perf-budget.mjs
```

The same check runs automatically in CI (`.github/workflows/ci.yml`).

## Loading Strategy

- **Deferred app scripts:** Every app script in `index.html` uses `defer`, preventing render-blocking before first paint.
- **Instant cached shell:** `sw.js` precaches the versioned app shell for instant repeat loads and offline launch.
- **Lazy SDKs:**
  - Firebase compat SDKs (`app`, `auth`, `firestore`) are loaded asynchronously in `js/sync.js` rather than blocking `<head>`.
  - Firebase AI Logic + App Check modular SDKs (`firebase-app.js`, `firebase-ai.js`, `firebase-app-check.js`) are dynamically imported on first AI call inside `js/ai-logic.js`.
- **Why app modules (`charts.js`, `js/insights.js`, `js/simulator.js`) are not dynamically split yet:** This is a zero-bundler static site where boot-time wiring (`app.js`) calls module renderers directly; splitting them via dynamic script injection would risk boot race conditions for minimal gain while total initial JS gzip remains comfortably under the 300 KB budget.
- **Images:** Avatar `<img>` tags specify explicit `width`/`height` attributes and `loading="lazy"` to prevent CLS.

## Measuring With Lighthouse

1. Serve the site locally (e.g., `npx serve .` or `python3 -m http.server 8080`).
2. Open Chrome DevTools → **Lighthouse** tab.
3. Choose **Mobile**, check **Performance**, **Accessibility**, **Best Practices**, and **PWA** (if available in your Chrome version).
4. Click **Analyze page load** and verify:
   - LCP < 2.5s
   - CLS < 0.1
   - INP < 200ms
   - Accessibility ≥ 95

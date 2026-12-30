# Budget — Security & Hardening Guide

Last audited: 2026-12-30 (Stage 4)

## 1. Firestore Security Rules Audit (`firestore.rules`)

All collections were audited and verified:

| Path | Read | Write | Validation |
|---|---|---|---|
| `/users/{userId}/budget/main` | `get`: `isOwner(userId)` (`list`: `false`) | `create/update`: `isOwner(userId)` + (`isValidMetaDoc` or `isValidBudgetDoc`); `delete`: `false` | Strict `hasAll`/`hasOnly`, type/size bounds, `schemaVersion` 2 or 3, integer agorot enforced on v3, `aiSettings.apiKey` must be absent or `''`. |
| `/users/{userId}/months/{docId}` | `get/list`: `isOwner(userId)` | `create/update`: `isOwner(userId)` + `isValidMonthRecord`; `delete`: `isOwner(userId)` | Shared record envelope (`id == docId`, `rev`, `updatedAt`, `deviceId`, `deletedAt`, `sortIndex`), `hasOnly`, integer agorot on v3. |
| `/users/{userId}/loans/{docId}` | `get/list`: `isOwner(userId)` | `create/update`: `isOwner(userId)` + `isValidLoanRecord`; `delete`: `isOwner(userId)` | Direction enum (`lent`/`borrowed`), non-negative money, installments 1..24. |
| `/users/{userId}/notes/{docId}` | `get/list`: `isOwner(userId)` | `create/update`: `isOwner(userId)` + `isValidNoteRecord`; `delete`: `isOwner(userId)` | Kind enum (`note`/`income`/`expense`), non-negative money or `''`. |
| `/users/{userId}/recurring/{docId}` | `get/list`: `isOwner(userId)` | `create/update`: `isOwner(userId)` + `isValidRecurringRecord`; `delete`: `isOwner(userId)` | Integer `amountAgorot >= 0`, frequency/day/month/weeks bounds. |
| `/users/{userId}/recurringInstances/{docId}` | `get/list`: `isOwner(userId)` | `create/update`: `isOwner(userId)` + `isValidRecurringInstanceRecord`; `delete`: `isOwner(userId)` | Status enum (`pending`/`paid`/`skipped`), nullable integer `amountAgorot >= 0`. |
| `/users/{userId}/backups/{backupId}` | `get/list`: `isOwner(userId)` | `create`: `isOwner(userId)` + `isValidBackupDoc`; `update/delete`: `false` | Immutable pre-migration backups capped at 950 KB. |
| `/{document=**}` | `false` | `false` | Default deny everywhere else. |

`isOwner(userId)` checks ALL of:
- `request.auth != null`
- `request.auth.uid == userId`
- `request.auth.token.email_verified == true`
- `request.auth.token.email == '148tomer@gmail.com'`

No `request.auth != null`-only rule exists anywhere in `firestore.rules`.

---

## 2. Manual Firebase Console Steps for Tomer (Cannot Be Automated From Code/CLI)

> **IMPORTANT:** App Check enforcement for **Firestore** is **NOT** turned on yet. Do **NOT** flip Firestore Enforcement ON until completing prerequisite step 2.1 below.

### 2.1 App Check — Monitor → Enforce (Firestore & AI Logic)
1. **Code prerequisite before enforcing Firestore:** Currently `js/ai-logic.js` initializes App Check (`reCAPTCHA Enterprise`) only on the modular `'budget-ai'` app instance. Before enabling Firestore App Check enforcement, also initialize compat App Check (`firebase.appCheck().activate(...)`) on the default compat app in `js/sync.js` (loading `firebase-app-check-compat.js`), so Firestore requests carry valid App Check tokens.
2. Open **Firebase Console → Build → App Check → Apps**.
3. Confirm the Web app is registered with **reCAPTCHA Enterprise** matching `window.BUDGET_APPCHECK_SITE_KEY` in `firebase-config.js`.
4. Open **App Check → APIs**:
   - **Firebase AI Logic**: verify traffic shows >95% verified requests, then keep/set **Enforce**.
   - **Cloud Firestore**: click **Monitor** first (at least 3–7 days after compat App Check is deployed). Confirm verified requests are near 100% from both desktop and phone, then click **Enforce**.

### 2.2 Disable Unused Authentication Providers
1. Open **Firebase Console → Build → Authentication → Sign-in method**.
2. Keep **Google** enabled.
3. Disable every other unused provider (Email/Password, Anonymous, Phone, etc.).

### 2.3 Restrict Authorized Domains
1. Open **Firebase Console → Build → Authentication → Settings → Authorized domains**.
2. Keep only:
   - Your GitHub Pages domain (e.g., `<username>.github.io`)
   - `tomernimbudget.firebaseapp.com`
   - `localhost` (only if you test locally; remove if unnecessary).
3. Remove any stale preview/unused domains.

### 2.4 Restrict Firebase Browser API Key (Google Cloud Console)
1. Open **Google Cloud Console → APIs & Services → Credentials**.
2. Select the browser API key used in `firebase-config.js`.
3. Under **Application restrictions**, choose **Websites (HTTP referrers)** and allow only:
   - `https://<username>.github.io/*`
   - `https://tomernimbudget.firebaseapp.com/*`
   - (optional local dev) `http://localhost:*/*`
4. Under **API restrictions**, choose **Restrict key** and allow only the APIs this app uses:
   - Cloud Firestore API
   - Identity Toolkit API
   - Token Service API
   - Firebase Installations API
   - Firebase App Check API
   - Firebase AI Logic / Vertex AI in Firebase API
   - reCAPTCHA Enterprise API (if enabled on the key).

### 2.5 No Gemini API Key
- This repo uses **Firebase AI Logic** with App Check. Never add or sync a standalone Gemini API key in `firebase-config.js`, `localStorage`, or Firestore (`aiSettings.apiKey` is stripped and rejected unless empty).

---

## 3. Content Security Policy (CSP) & Subresource Integrity (SRI)

- `index.html` ships a strict `<meta http-equiv="Content-Security-Policy">` with:
  - `default-src 'self'`
  - `script-src 'self' https://www.gstatic.com https://apis.google.com https://www.google.com/recaptcha/` (**no** `'unsafe-inline'`, **no** `'unsafe-eval'`)
  - `object-src 'none'`
  - `base-uri 'self'`
  - `form-action 'self'`
  - `referrer` meta set to `strict-origin-when-cross-origin`.
- **SRI status:**
  - The 3 pinned Firebase compat SDK scripts (`13.4.0`) loaded in `js/sync.js` already include `sha384` `integrity` hashes and `crossOrigin="anonymous"`.
  - Dynamic ES `import()` modules in `js/ai-logic.js` (`firebase-app.js`, `firebase-ai.js`, `firebase-app-check.js`) are pinned to exact version `13.4.0`; browsers do not support `integrity` attributes on dynamic `import()` calls natively without import maps.
  - Google Fonts CSS (`fonts.googleapis.com`) varies dynamically per user-agent, so SRI hashes would break across browsers and are intentionally omitted.
- **XSS escaping:**
  - Shared pure module `js/escape.js` (`escapeHtml`, `escapeAttr`) is loaded before all other app scripts, precached in `sw.js`, and used via `BudgetApp.esc` / `BudgetEscape.escapeHtml`.
  - Static check `scripts/lint.mjs` fails CI on `document.write`, `insertAdjacentHTML`, `outerHTML`, `eval`, `new Function`, and unescaped interpolation of user/AI/cloud text fields.

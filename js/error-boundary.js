/*
 * Global error boundary & privacy-safe diagnostics ring buffer for Budget.
 * Never logs financial data (amounts, balances, notes, row names) or credentials.
 * Loadable both in browser (before js/core.js and app.js) and in Node via CommonJS for unit tests.
 */
(function (root) {
  'use strict';

  var APP_VERSION = 'v35';
  var DIAG_LOG_KEY = 'budget_v2_diag_log_v1';
  var MAX_LOG_ENTRIES = 100;
  var bannerShownFor = '';
  var lastRecordedError = '';

  function sanitizeDiagText(text) {
    if (text === null || text === undefined) return '';
    var out = String(text);

    // Credentials & tokens
    out = out.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]');
    out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g, '[JWT]');
    out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[API_KEY]');
    out = out.replace(/\b6L[0-9A-Za-z_-]{30,}\b/g, '[SITE_KEY]');
    out = out.replace(/\bya29\.[0-9A-Za-z_.-]+/g, '[TOKEN]');
    out = out.replace(/([?&])(api[_-]?key|key|access[_-]?token|id[_-]?token|app[_-]?check[_-]?token|refresh[_-]?token|token|secret|sig|signature)=([^&#\s"')\]]+)/gi, '$1$2=[REDACTED]');
    out = out.replace(/\b(api[_-]?key|access[_-]?token|id[_-]?token|app[_-]?check[_-]?token|refresh[_-]?token|x-firebase-appcheck|authorization|secret)(\s*["']?\s*[:=]\s*["']?)([^"'\s,;}\]]+)/gi, '$1$2[REDACTED]');

    // Emails
    out = out.replace(/[^\s@<>"'()]+@[^\s@<>"'()]+\.[^\s@<>"'()]+/g, '[EMAIL]');

    // Currency / shekel amounts
    out = out.replace(/[+\-\u2212]?\s*\d[\d,.\s]*\s*₪/g, '[AMOUNT]');
    out = out.replace(/₪\s*[+\-\u2212]?\s*\d[\d,.\s]*/g, '[AMOUNT]');

    // Normalize whitespace and cap length
    out = out.replace(/\s+/g, ' ').trim();
    if (out.length > 240) out = out.slice(0, 237) + '...';
    return out;
  }

  function safeStorageGet(k) {
    try {
      return (root && root.localStorage) ? root.localStorage.getItem(k) : null;
    } catch (e) {
      return null;
    }
  }

  function safeStorageSet(k, v) {
    try {
      if (root && root.localStorage) root.localStorage.setItem(k, v);
    } catch (e) {}
  }

  function getLog() {
    try {
      var raw = safeStorageGet(DIAG_LOG_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-MAX_LOG_ENTRIES) : [];
    } catch (e) {
      return [];
    }
  }

  function logEvent(type, msg) {
    var list = getLog();
    var entry = {
      ts: new Date().toISOString(),
      type: String(type || 'info').slice(0, 32),
      msg: sanitizeDiagText(msg)
    };
    list.push(entry);
    if (list.length > MAX_LOG_ENTRIES) {
      list = list.slice(list.length - MAX_LOG_ENTRIES);
    }
    try {
      safeStorageSet(DIAG_LOG_KEY, JSON.stringify(list));
    } catch (e) {}
    return entry;
  }

  function buildDiagnosticsReport(lastError) {
    var nav = (root && root.navigator) || {};
    var docEl = (root && root.document && root.document.documentElement) || {};
    var vw = (root && root.innerWidth) || docEl.clientWidth || 0;
    var vh = (root && root.innerHeight) || docEl.clientHeight || 0;
    var report = {
      appVersion: APP_VERSION,
      timestamp: new Date().toISOString(),
      userAgent: sanitizeDiagText(nav.userAgent || ''),
      viewport: vw + 'x' + vh,
      online: typeof nav.onLine === 'boolean' ? nav.onLine : null,
      lastError: sanitizeDiagText(lastError || lastRecordedError || ''),
      events: getLog()
    };
    return JSON.stringify(report, null, 2);
  }

  function formatTodayYmdFallback() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function triggerEmergencyExport() {
    try {
      if (root && root.BudgetApp && typeof root.BudgetApp.exportBackupJson === 'function') {
        root.BudgetApp.exportBackupJson();
        return true;
      }
    } catch (e) {}
    try {
      var raw = safeStorageGet('budget_v2_account_state_v2') || safeStorageGet('budget_v2_cloud_preview_cache');
      if (!raw) return false;
      var blob = new Blob([raw], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url;
      a.download = 'budget_emergency_backup_' + formatTodayYmdFallback() + '.json';
      root.document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch (e) {
      return false;
    }
  }

  function copyTextFallback(text, done) {
    try {
      var ta = root.document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      root.document.body.appendChild(ta);
      ta.select();
      var ok = root.document.execCommand('copy');
      ta.remove();
      done(!!ok);
    } catch (e) {
      done(false);
    }
  }

  function ensureRecoveryBannerEl() {
    if (!root || !root.document || !root.document.body) return null;
    var existing = root.document.getElementById('globalErrorBoundary');
    if (existing) return existing;

    var wrap = root.document.createElement('div');
    wrap.id = 'globalErrorBoundary';
    wrap.className = 'global-error-boundary';
    wrap.setAttribute('role', 'alert');
    wrap.setAttribute('aria-live', 'assertive');

    var card = root.document.createElement('div');
    card.className = 'global-error-card';

    var title = root.document.createElement('h2');
    title.className = 'global-error-title';
    title.textContent = 'אירעה תקלה בלתי צפויה';

    var desc = root.document.createElement('p');
    desc.className = 'global-error-desc';
    desc.textContent = 'הנתונים שלך שמורים. ניתן לייצא גיבוי או להעתיק פרטי אבחון (ללא נתונים פיננסיים).';

    var detail = root.document.createElement('div');
    detail.id = 'globalErrorDetail';
    detail.className = 'global-error-detail';
    detail.setAttribute('dir', 'ltr');

    var actions = root.document.createElement('div');
    actions.className = 'global-error-actions';

    var exportBtn = root.document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'btn btn-primary';
    exportBtn.textContent = 'ייצוא נתונים';
    exportBtn.addEventListener('click', function () {
      var ok = triggerEmergencyExport();
      if (!ok) exportBtn.textContent = 'אין גיבוי מקומי זמין';
    });

    var copyBtn = root.document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-outlined';
    copyBtn.textContent = 'העתקת אבחון';
    copyBtn.addEventListener('click', function () {
      var report = buildDiagnosticsReport(lastRecordedError);
      var nav = root.navigator;
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        nav.clipboard.writeText(report).then(function () {
          copyBtn.textContent = 'האבחון הועתק';
        }).catch(function () {
          copyTextFallback(report, function (ok) {
            copyBtn.textContent = ok ? 'האבחון הועתק' : 'העתקה נכשלה';
          });
        });
      } else {
        copyTextFallback(report, function (ok) {
          copyBtn.textContent = ok ? 'האבחון הועתק' : 'העתקה נכשלה';
        });
      }
    });

    var reloadBtn = root.document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'btn btn-outlined';
    reloadBtn.textContent = 'רענן דף';
    reloadBtn.addEventListener('click', function () {
      root.location.reload();
    });

    var closeBtn = root.document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-outlined';
    closeBtn.textContent = 'סגור';
    closeBtn.addEventListener('click', function () {
      wrap.classList.add('hidden');
      bannerShownFor = '';
    });

    actions.appendChild(exportBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(reloadBtn);
    actions.appendChild(closeBtn);

    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(detail);
    card.appendChild(actions);
    wrap.appendChild(card);
    root.document.body.appendChild(wrap);
    return wrap;
  }

  function showErrorRecoveryBanner(errSummary) {
    var clean = sanitizeDiagText(errSummary || 'Unknown error');
    lastRecordedError = clean;
    if (clean && bannerShownFor === clean) return;
    bannerShownFor = clean;

    var renderNow = function () {
      var el = ensureRecoveryBannerEl();
      if (!el) return;
      var detail = root.document.getElementById('globalErrorDetail');
      if (detail) detail.textContent = clean;
      el.classList.remove('hidden');
    };

    if (root && root.document) {
      if (root.document.body) renderNow();
      else if (root.document.addEventListener) {
        root.document.addEventListener('DOMContentLoaded', renderNow, { once: true });
      }
    }
  }

  function shouldIgnoreNoise(message) {
    if (!message) return false;
    var s = String(message);
    if (/ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i.test(s)) return true;
    return false;
  }

  if (root && typeof root.addEventListener === 'function') {
    logEvent('boot', 'App shell loaded (' + APP_VERSION + ')');

    root.addEventListener('error', function (event) {
      if (!event) return;
      var msg = event.message || (event.error && event.error.message) || '';
      // Skip opaque cross-origin "Script error." with no filename/line
      if (msg === 'Script error.' && !event.filename) return;
      if (shouldIgnoreNoise(msg)) return;
      var loc = event.filename ? (' @ ' + event.filename.split('/').pop() + ':' + (event.lineno || 0)) : '';
      var summary = (msg || 'Runtime error') + loc;
      logEvent('error', summary);
      showErrorRecoveryBanner(summary);
    });

    root.addEventListener('unhandledrejection', function (event) {
      if (!event) return;
      var reason = event.reason;
      var msg = '';
      if (reason instanceof Error) msg = reason.message || reason.name;
      else if (typeof reason === 'string') msg = reason;
      else if (reason && typeof reason.message === 'string') msg = reason.message;
      else msg = 'Unhandled promise rejection';
      if (shouldIgnoreNoise(msg)) return;
      logEvent('unhandledrejection', msg);
      showErrorRecoveryBanner(msg);
    });
  }

  var api = {
    APP_VERSION: APP_VERSION,
    DIAG_LOG_KEY: DIAG_LOG_KEY,
    MAX_LOG_ENTRIES: MAX_LOG_ENTRIES,
    sanitizeDiagText: sanitizeDiagText,
    logEvent: logEvent,
    getLog: getLog,
    buildDiagnosticsReport: buildDiagnosticsReport,
    triggerEmergencyExport: triggerEmergencyExport,
    showErrorRecoveryBanner: showErrorRecoveryBanner
  };

  if (root) {
    root.BudgetDiagnostics = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

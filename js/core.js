(function () {
  'use strict';

  var BudgetApp = window.BudgetApp = window.BudgetApp || {};

  // ==================== CONSTANTS ====================
  var CONSTANTS = {
    STORAGE_KEY: 'budget_v2_account_state_v2',
    FIREBASE_CFG_STORAGE_KEY: 'budget_v2_firebase_config',
    LOCAL_ONLY_KEY: 'budget_v2_local_only_mode',
    CLOUD_PREVIEW_CACHE_KEY: 'budget_v2_cloud_preview_cache',
    THEME_KEY: 'budget_v2_theme',
    PALETTE_KEY: 'budget_v2_palette',
    CHART_MODE_KEY: 'budget_v2_chart_mode',
    CLIENT_ID_KEY: 'budget_v2_client_id',
    RANGE_FILTER_MAIN_KEY: 'budget_v2_range_filter_main',
    RANGE_FILTER_SIM_KEY: 'budget_v2_range_filter_sim',
    GEMINI_KEY_STORAGE: 'budget_v2_gemini_key',
    GEMINI_MODEL_STORAGE: 'budget_v2_gemini_model',
    AI_INSIGHTS_CACHE_KEY: 'budget_v2_ai_insights_cache',
    PALETTES: [
      { id: 'pink', name: 'ורוד', colors: ['#C21872', '#FFD8EA', '#0E6E58'], themeLight: '#c21872', themeDark: '#181015' },
      { id: 'mediterranean', name: 'ים-תיכון', colors: ['#006B5E', '#8CF5E1', '#B34B24'], themeLight: '#006b5e', themeDark: '#0e1513' },
      { id: 'citrus', name: 'הדרים', colors: ['#8A5100', '#FFDCBE', '#3F6743'], themeLight: '#8a5100', themeDark: '#17130e' },
      { id: 'ocean', name: 'אוקיינוס', colors: ['#1858A8', '#D6E3FF', '#B14A38'], themeLight: '#1858a8', themeDark: '#10141c' },
      { id: 'pomegranate', name: 'רימון', colors: ['#9C2F4F', '#FFD9E1', '#37664E'], themeLight: '#9c2f4f', themeDark: '#191113' },
      { id: 'orchid', name: 'אורכידאה', colors: ['#8B2699', '#FBD7FF', '#006A60'], themeLight: '#8b2699', themeDark: '#161118' }
    ],
    HEBREW_MONTHS: [
      'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
      'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
    ],
    DEFAULT_ONGOING_PRESETS: [
      { label: 'בסיסי', amount: 1600 },
      { label: 'מורחב', amount: 3200 }
    ],
    DEFAULT_MAIN_DATA: {
      v2StartBalance: 5000,
      ongoingPresets: [
        { label: 'בסיסי', amount: 1600 },
        { label: 'מורחב', amount: 3200 }
      ],
      v2Rows: [
        { id: 'r1', month: 'ינואר', income: 8000, invest: 2400, investPct: 30, special: 500, ongoing: 3200, incomeComment: '', ongoingComment: '', specialComment: '' },
        { id: 'r2', month: 'פברואר', income: 8000, invest: 2400, investPct: 30, special: 500, ongoing: 3200, incomeComment: '', ongoingComment: '', specialComment: '' },
        { id: 'r3', month: 'מרץ', income: 8000, invest: 3200, investPct: 40, special: 500, ongoing: 3200, incomeComment: '', ongoingComment: '', specialComment: '' }
      ],
      v2Loans: [],
      v2LoansCollapsed: false,
      v2InsightsCollapsed: false,
      v2SafetyCushion: 0
    },
    NOTE_CATEGORIES: [
      { field: 'incomeComment', itemsField: 'incomeItems', valueField: 'income', label: 'הכנסות', short: 'הכנסות', dot: 'var(--c1)', placeholder: 'הערה חופשית להכנסות...', itemPlaceholder: 'לדוגמה: משכורת / אבטחה' },
      { field: 'ongoingComment', itemsField: 'ongoingItems', valueField: 'ongoing', label: 'הוצאות שוטפות', short: 'שוטפות', dot: 'var(--c4)', placeholder: 'הערה חופשית לשוטפות...', itemPlaceholder: 'לדוגמה: אוכל / בילויים' },
      { field: 'specialComment', itemsField: 'specialItems', valueField: 'special', label: 'הוצאות מיוחדות', short: 'מיוחדות', dot: 'var(--c3)', placeholder: 'הערה חופשית למיוחדות...', itemPlaceholder: 'לדוגמה: טיסה / סקי' }
    ],
    SPEND_CATEGORIES: [
      { key: 'food', label: 'אוכל', icon: '🛒', color: '#16a34a', hint: 'סופר ומכולת', discretionary: false },
      { key: 'casualFood', label: 'אוכל מזדמן', icon: '🍔', color: '#f97316', hint: 'מסעדות, וולט, קפה', discretionary: true },
      { key: 'general', label: 'כללי', icon: '📦', color: '#6366f1', hint: 'חשבונות ושונות', discretionary: false },
      { key: 'culture', label: 'תרבות', icon: '🎭', color: '#ec4899', hint: 'בילויים, סרטים, הופעות', discretionary: true },
      { key: 'shopping', label: 'קניות', icon: '🛍️', color: '#0ea5e9', hint: 'ביגוד, אונליין, ציוד', discretionary: true },
      { key: 'other', label: 'כל השאר', icon: '✨', color: '#94a3b8', hint: 'לא משויך (אוטומטי)', auto: true, discretionary: false }
    ]
  };

  // ==================== SAFE STORAGE & FORMAT HELPERS ====================
  function safeSessGet(k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } }
  function safeSessSet(k, v) { try { window.sessionStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function safeSessDel(k) { try { window.sessionStorage.removeItem(k); } catch (e) {} }
  function safeLocGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function safeLocSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function safeLocDel(k) { try { window.localStorage.removeItem(k); } catch (e) {} }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function isMobileViewport() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 767px)').matches);
  }

  function fmt(n) {
    var val = Math.round(Number(n) || 0);
    if (val < 0) return '\u200E-' + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪\u200E';
    return val.toLocaleString('he-IL') + '\u00A0₪';
  }

  function fmtSigned(n) {
    var val = Math.round(Number(n) || 0);
    return '<bdi dir="ltr" class="num nowrap">' + (val >= 0 ? '+' : '-') + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪</bdi>';
  }

  function fmtSignedPlain(n) {
    var val = Math.round(Number(n) || 0);
    return (val >= 0 ? '\u200E+' : '\u200E-') + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪\u200E';
  }

  function roundPct1(n) {
    var v = Number(n);
    if (!isFinite(v) || v <= 0) return 0;
    return Math.round(v * 10) / 10;
  }

  function roundSignedPct1(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    var r = Math.round(v * 10) / 10;
    return Object.is(r, -0) ? 0 : r;
  }

  function formatPct(n) {
    var v = roundPct1(n);
    return (v % 1 === 0 ? String(Math.round(v)) : v.toFixed(1)) + '%';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpsUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return '';
    try {
      var parsed = new URL(url.trim());
      return parsed.protocol === 'https:' ? parsed.href : '';
    } catch (e) {
      return '';
    }
  }

  function cssEscapeValue(str) {
    var s = String(str == null ? '' : str);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(s);
    }
    return s.replace(/([\\"\[\]])/g, '\\$1');
  }

  function highlightMatch(text, query) {
    var raw = String(text == null ? '' : text);
    var q = String(query || '').trim();
    if (!q) return esc(raw);
    var escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      var re = new RegExp(escapedQ, 'gi');
      var out = '';
      var lastIdx = 0;
      var m;
      while ((m = re.exec(raw)) !== null) {
        if (!m[0].length) break;
        out += esc(raw.slice(lastIdx, m.index));
        out += '<mark class="search-highlight">' + esc(m[0]) + '</mark>';
        lastIdx = m.index + m[0].length;
      }
      out += esc(raw.slice(lastIdx));
      return out;
    } catch (e) {
      return esc(raw);
    }
  }

  function loadSavedRangeFilter(key) {
    var val = safeLocGet(key);
    if (val === 'fromCurrent' || val === 'currentYear' || val === 'unlocked') return val;
    return 'all';
  }

  // ==================== SHARED RUNTIME STATE ====================
  var state = {
    appPayload: null,
    activeTab: 'main',
    undoStack: [],
    redoStack: [],
    expandedNotes: { main: {} },
    searchQueries: { main: '' },
    rangeFilters: {
      main: loadSavedRangeFilter(CONSTANTS.RANGE_FILTER_MAIN_KEY)
    },
    gnWhatIfEnabled: false,
    gnWhatIfExcluded: {},
    gnOpenScheduleId: null,
    lastMainEndBalance: 0,
    mainChartMode: safeLocGet(CONSTANTS.CHART_MODE_KEY) === 'stacked' ? 'stacked' : 'grouped',
    isEditingSafetyCushion: false,
    pendingMainPropagate: null,
    insightsCatMonthFilter: 'all',
    mainSliderUndoSnapshot: null,

    // Firebase Auth & Firestore state
    fbApp: null,
    fbAuth: null,
    fbDb: null,
    currentUser: null,
    firestoreUnsubscribe: null,
    cloudSaveTimer: null,
    isCloudRequestInFlight: false,
    cloudInFlightCount: 0,
    isCloudHydrated: false,
    lastLocalSentToken: '',
    localSentTokens: [],
    lastLocalSentRev: 0,
    appUnlocked: false,
    isBootSyncPending: false,
    bootSyncFallbackTimer: null,

    // Modals & Toast state
    pendingConfirmCallback: null,
    monthCloseState: { rowIdx: -1, timing: 'end', autoSwitchedToManual: false },
    toastTimer: null,
    toastActionCallback: null
  };

  window.onerror = function (msg) {
    var label = document.getElementById('saveStatusText');
    var dot = document.getElementById('saveStatusDot');
    if (label) label.textContent = 'שגיאה: ' + msg;
    if (dot) dot.style.background = 'var(--error)';
  };

  // ==================== M3 EXPRESSIVE ICONS & SHAPES ====================
  var ICONS = {
    dashboard: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 13h6c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v8c0 .55.45 1 1 1zm0 8h6c.55 0 1-.45 1-1v-4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1zm10 0h6c.55 0 1-.45 1-1v-8c0-.55-.45-1-1-1h-6c-.55 0-1 .45-1 1v8c0 .55.45 1 1 1zM13 4v4c0 .55.45 1 1 1h6c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1h-6c-.55 0-1 .45-1 1z"/></svg>',
    science: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.8 18.4L14 10.67V6.5l1.35-1.69c.26-.33.03-.81-.39-.81H9.04c-.42 0-.65.48-.39.81L10 6.5v4.17L4.2 18.4c-.49.66-.02 1.6.8 1.6h14c.82 0 1.29-.94.8-1.6z"/></svg>',
    bank: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 10v7h3v-7H4zm6 0v7h3v-7h-3zM2 22h19v-3H2v3zm14-12v7h3v-7h-3zm-4.5-9L2 6v2h19V6l-9.5-5z"/></svg>',
    notes: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8l6-6V5c0-1.1-.9-2-2-2zm-7 16v-4c0-.55.45-1 1-1h4l-5 5zm5-9H7V8h10v2zm-3 4H7v-2h7v2z"/></svg>',
    tune: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"/></svg>',
    add: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 13h-6v6c0 .55-.45 1-1 1s-1-.45-1-1v-6H5c-.55 0-1-.45-1-1s.45-1 1-1h6V5c0-.55.45-1 1-1s1 .45 1 1v6h6c.55 0 1 .45 1 1s-.45 1-1 1z"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.49 2 2 6.49 2 12s4.49 10 10 10c1.38 0 2.5-1.12 2.5-2.5 0-.61-.23-1.2-.64-1.67a.528.528 0 0 1-.13-.33c0-.28.22-.5.5-.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 8 6.5 8 8 8.67 8 9.5 7.33 11 6.5 11zm3-4C8.67 7 8 6.33 8 5.5S8.67 4 9.5 4s1.5.67 1.5 1.5S10.33 7 9.5 7zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 4 14.5 4s1.5.67 1.5 1.5S15.33 7 14.5 7zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 8 17.5 8s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg>',
    redo: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.3 5.71a.996.996 0 0 0-1.41 0L12 10.59 7.11 5.7A.996.996 0 1 0 5.7 7.11L10.59 12 5.7 16.89a.996.996 0 1 0 1.41 1.41L12 13.41l4.89 4.89a.996.996 0 1 0 1.41-1.41L13.41 12l4.89-4.89c.38-.38.38-1.02 0-1.4z"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2zm7 14l1.1 3.1L23 20l-2.9.9L19 24l-1.1-3.1L15 20l2.9-.9L19 16z"/></svg>',
    firebase: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.5 17.5L7.6 3.9c.15-.65 1.05-.72 1.3-.1l2.8 6.4 2.9-3.6c.4-.5 1.18-.3 1.3.33L19.5 17.5 12 22l-7.5-4.5z"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.49 2 2 6.49 2 12s4.49 10 10 10 10-4.49 10-10S17.51 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm3-8c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>'
  };

  var M3_SHAPES = {
    softBurst: '<svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M50 2 C55 2 57 10 62 12 C67 14 74 8 78 12 C82 16 79 24 83 28 C87 32 95 31 96 36 C97 41 90 46 90 50 C90 54 97 59 96 64 C95 69 87 68 83 72 C79 76 82 84 78 88 C74 92 67 86 62 88 C57 90 55 98 50 98 C45 98 43 90 38 88 C33 86 26 92 22 88 C18 84 21 76 17 72 C13 68 5 69 4 64 C3 59 10 54 10 50 C10 46 3 41 4 36 C5 31 13 32 17 28 C21 24 18 16 22 12 C26 8 33 14 38 12 C43 10 45 2 50 2 Z"/></svg>',
    clover: '<svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true"><path d="M50 8 C66 8 74 16 74 28 C74 34 71 39 67 42 C72 41 78 40 83 43 C93 48 95 62 86 72 C78 81 66 81 58 75 C59 81 58 88 53 92 C46 98 34 95 28 86 C23 79 24 68 30 62 C24 64 16 63 11 58 C4 50 6 36 16 29 C24 24 34 25 40 31 C38 22 40 8 50 8 Z"/></svg>'
  };

  // ==================== THEME & DYNAMIC PALETTE ENGINE ====================
  function getEffectiveTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  }

  function findPaletteObj(id) {
    var list = CONSTANTS.PALETTES || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return list[0] || { id: 'pink', name: 'ורוד', themeLight: '#c21872', themeDark: '#181015' };
  }

  function getEffectivePalette() {
    var attr = document.documentElement.getAttribute('data-palette');
    if (attr && CONSTANTS.PALETTES.some(function (p) { return p.id === attr; })) return attr;
    var saved = safeLocGet(CONSTANTS.PALETTE_KEY);
    if (saved && CONSTANTS.PALETTES.some(function (p) { return p.id === saved; })) return saved;
    return 'pink';
  }

  function syncThemeMetaAndControls() {
    var effectiveTheme = getEffectiveTheme();
    var pal = findPaletteObj(getEffectivePalette());
    var meta = document.getElementById('themeColorMeta');
    if (meta) {
      meta.setAttribute('content', effectiveTheme === 'dark' ? pal.themeDark : pal.themeLight);
    }

    var iconSvg = effectiveTheme === 'dark' ? ICONS.sun : ICONS.moon;
    var labelTxt = effectiveTheme === 'dark' ? 'עבור למצב בהיר' : 'עבור למצב כהה';
    ['themeToggleBtn', 'railThemeToggleBtn'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (!btn) return;
      btn.innerHTML = '<span class="icon">' + iconSvg + '</span>';
      btn.title = labelTxt;
      btn.setAttribute('aria-label', labelTxt);
    });

    var sw = document.getElementById('modalThemeSwitch');
    if (sw) {
      sw.setAttribute('aria-checked', effectiveTheme === 'dark' ? 'true' : 'false');
    }
    renderPalettePickerInModal();
  }

  function applyTheme(theme) {
    var next = (theme === 'dark' || theme === 'light') ? theme : getEffectiveTheme();
    document.documentElement.setAttribute('data-theme', next);
    if (theme === 'dark' || theme === 'light') {
      safeLocSet(CONSTANTS.THEME_KEY, next);
    }
    if (!document.documentElement.getAttribute('data-palette')) {
      document.documentElement.setAttribute('data-palette', getEffectivePalette());
    }
    syncThemeMetaAndControls();
  }

  function applyPalette(paletteId, announce, persist) {
    var pal = findPaletteObj(paletteId);
    document.documentElement.setAttribute('data-palette', pal.id);
    if (persist !== false) {
      safeLocSet(CONSTANTS.PALETTE_KEY, pal.id);
    }
    if (!document.documentElement.getAttribute('data-theme')) {
      document.documentElement.setAttribute('data-theme', getEffectiveTheme());
    }
    syncThemeMetaAndControls();
    if (announce) {
      showToast('ערכת צבעים: ' + pal.name + ' ✨');
    }
  }

  function cyclePalette() {
    var cur = getEffectivePalette();
    var list = CONSTANTS.PALETTES;
    var idx = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === cur) { idx = i; break; }
    }
    var next = list[(idx + 1) % list.length];
    applyPalette(next.id, true);
  }

  function renderPalettePickerInModal() {
    var grid = document.getElementById('palettePickerGrid');
    if (!grid) return;
    var cur = getEffectivePalette();
    grid.innerHTML = CONSTANTS.PALETTES.map(function (p) {
      var isAct = p.id === cur;
      var dots = p.colors.map(function (c) {
        return '<span class="palette-dot" style="background:' + c + '"></span>';
      }).join('');
      return '<button type="button" class="palette-option' + (isAct ? ' active' : '') + '" data-select-palette="' + p.id + '" aria-pressed="' + (isAct ? 'true' : 'false') + '">' +
        '<span class="palette-dots">' + dots + '</span>' +
        '<span>' + esc(p.name) + '</span>' +
      '</button>';
    }).join('');
  }

  // ==================== TOAST / SNACKBAR ====================
  function hideToast() {
    var bar = document.getElementById('toastBar');
    if (bar) bar.classList.add('hidden');
    state.toastActionCallback = null;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
  }

  function showToast(message, actionLabel, onAction, durationMs) {
    var bar = document.getElementById('toastBar');
    var msgEl = document.getElementById('toastMessage');
    var btnEl = document.getElementById('toastActionBtn');
    if (!bar || !msgEl || !btnEl) return;

    if (state.toastTimer) clearTimeout(state.toastTimer);
    msgEl.textContent = message;
    if (actionLabel && typeof onAction === 'function') {
      btnEl.textContent = actionLabel;
      btnEl.classList.remove('hidden');
      state.toastActionCallback = onAction;
    } else {
      btnEl.classList.add('hidden');
      state.toastActionCallback = null;
    }
    bar.classList.remove('hidden');
    state.toastTimer = setTimeout(hideToast, durationMs || (actionLabel ? 6000 : 3200));
  }

  // ==================== ACCESSIBLE MODAL MANAGER (FOCUS TRAP + SCROLL LOCK) ====================
  var modalFocusStack = [];
  var FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function getOpenModals() {
    var ids = ['confirmModal', 'monthCloseModal', 'cloudModal'];
    var open = [];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.classList.contains('hidden')) open.push(el);
    }
    return open;
  }

  function hasOpenModal() {
    return getOpenModals().length > 0;
  }

  function getFocusableIn(container) {
    if (!container || !container.querySelectorAll) return [];
    return Array.prototype.slice.call(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(function (el) {
      if (el.offsetParent === null && window.getComputedStyle) {
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      }
      return true;
    });
  }

  function handleModalTabTrap(e) {
    if (e.key !== 'Tab') return;
    var open = getOpenModals();
    if (!open.length) return;
    var topModal = open[0]; // priority: confirmModal > monthCloseModal > cloudModal
    var items = getFocusableIn(topModal);
    if (!items.length) return;
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !topModal.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (active === last || !topModal.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', handleModalTabTrap, true);
  }

  function syncBackgroundModalInert() {
    var anyOpen = hasOpenModal();
    if (document.body && document.body.classList) {
      document.body.classList.toggle('modal-open', anyOpen);
    }
    var shell = document.getElementById('appShell');
    if (shell) {
      if (anyOpen) {
        shell.setAttribute('aria-hidden', 'true');
        if ('inert' in shell) shell.inert = true;
      } else {
        shell.removeAttribute('aria-hidden');
        if ('inert' in shell) shell.inert = false;
      }
    }
  }

  function openModalA11y(modalEl, initialFocusEl) {
    if (!modalEl) return;
    var prevActive = document.activeElement;
    var existingIdx = -1;
    for (var i = 0; i < modalFocusStack.length; i++) {
      if (modalFocusStack[i].id === modalEl.id) { existingIdx = i; break; }
    }
    if (existingIdx < 0) {
      modalFocusStack.push({ id: modalEl.id, opener: prevActive });
    }
    modalEl.classList.remove('hidden');
    syncBackgroundModalInert();
    setTimeout(function () {
      if (modalEl.classList.contains('hidden')) return;
      var target = initialFocusEl;
      if (!target || target.disabled || target.offsetParent === null) {
        var focusables = getFocusableIn(modalEl);
        target = focusables.length ? focusables[0] : null;
      }
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }, 20);
  }

  function closeModalA11y(modalEl) {
    if (!modalEl) return;
    modalEl.classList.add('hidden');
    var opener = null;
    for (var i = modalFocusStack.length - 1; i >= 0; i--) {
      if (modalFocusStack[i].id === modalEl.id) {
        opener = modalFocusStack[i].opener;
        modalFocusStack.splice(i, 1);
        break;
      }
    }
    syncBackgroundModalInert();
    if (opener && typeof opener.focus === 'function' && document.contains && document.contains(opener)) {
      try { opener.focus(); } catch (e) {}
    }
  }

  // ==================== CONFIRM MODAL ====================
  function openConfirmModal(title, bodyText, okLabel, onConfirm, options) {
    var opts = options || {};
    var modal = document.getElementById('confirmModal');
    var titleEl = document.getElementById('confirmModalTitle');
    var bodyEl = document.getElementById('confirmModalBody');
    var okBtn = document.getElementById('confirmOkBtn');
    var cancelBtn = document.getElementById('confirmCancelBtn');
    if (titleEl) titleEl.textContent = title || 'אישור פעולה';
    if (bodyEl) {
      if (opts.isHtml) bodyEl.innerHTML = bodyText || '';
      else bodyEl.textContent = bodyText || '';
    }
    if (okBtn) {
      okBtn.textContent = okLabel || 'מחק';
      okBtn.classList.toggle('btn-primary', opts.tone === 'primary');
      okBtn.classList.toggle('btn-danger', opts.tone !== 'primary');
    }
    state.pendingConfirmCallback = onConfirm;
    openModalA11y(modal, opts.tone === 'primary' ? okBtn : cancelBtn);
  }

  function closeConfirmModal() {
    var modal = document.getElementById('confirmModal');
    state.pendingConfirmCallback = null;
    closeModalA11y(modal);
  }

  // ==================== DATA NORMALIZATION ====================
  function getRowInvestPct(row) {
    if (row && typeof row.investPct === 'number' && !isNaN(row.investPct)) {
      return Math.min(100, Math.max(0, Math.round(row.investPct)));
    }
    var inc = Number(row && row.income) || 0;
    var inv = Number(row && row.invest) || 0;
    if (inc <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((inv / inc) * 100)));
  }

  function getOngoingPresets(mainData) {
    var m = mainData || (state.appPayload && state.appPayload.mainData);
    var src = m && Array.isArray(m.ongoingPresets) && m.ongoingPresets.length >= 2
      ? m.ongoingPresets
      : CONSTANTS.DEFAULT_ONGOING_PRESETS;
    return [
      { label: String(src[0].label || CONSTANTS.DEFAULT_ONGOING_PRESETS[0].label), amount: Math.max(0, Number(src[0].amount) || 0) },
      { label: String(src[1].label || CONSTANTS.DEFAULT_ONGOING_PRESETS[1].label), amount: Math.max(0, Number(src[1].amount) || 0) }
    ];
  }

  function normalizeLoansList(loans) {
    if (!Array.isArray(loans)) return [];
    return loans.filter(function (l) { return l && typeof l === 'object'; }).map(function (l, idx) {
      if (!l.id) l.id = 'loan-' + idx + '-' + Date.now();
      l.direction = l.direction === 'borrowed' ? 'borrowed' : 'lent';
      l.installments = Math.min(24, Math.max(1, Math.round(Number(l.installments) || 1)));
      l.repaid = !!l.repaid;
      l.amount = Math.max(0, Math.round(Number(l.amount) || 0));
      if (typeof l.note !== 'string') l.note = '';
      if (typeof l.giveMonthId !== 'string') l.giveMonthId = '';
      if (typeof l.returnMonthId !== 'string') l.returnMonthId = '';
      return l;
    });
  }

  function ensureMainSettings(mainData) {
    if (!mainData || typeof mainData !== 'object') return mainData;
    if ('v2Goals' in mainData) delete mainData.v2Goals;
    if ('v2GoalsCollapsed' in mainData) delete mainData.v2GoalsCollapsed;
    if ('_syncToken' in mainData) delete mainData._syncToken;
    if (!Array.isArray(mainData.v2Rows)) mainData.v2Rows = [];
    mainData.v2Rows = mainData.v2Rows.filter(function (r) { return r && typeof r === 'object'; }).slice(0, 600);
    mainData.v2Rows.forEach(function (r, idx) {
      if (!r.id) r.id = 'r-' + idx + '-' + Date.now();
      r.investPct = getRowInvestPct(r);
    });
    mainData.v2Loans = normalizeLoansList(mainData.v2Loans).slice(0, 500);
    if (typeof mainData.v2LoansCollapsed !== 'boolean') mainData.v2LoansCollapsed = false;
    if (typeof mainData.v2InsightsCollapsed !== 'boolean') mainData.v2InsightsCollapsed = false;
    mainData.v2SafetyCushion = Math.max(0, Math.round(Number(mainData.v2SafetyCushion) || 0));
    if (!Array.isArray(mainData.ongoingPresets) || mainData.ongoingPresets.length < 2) {
      mainData.ongoingPresets = clone(CONSTANTS.DEFAULT_ONGOING_PRESETS);
    } else if (mainData.ongoingPresets.length > 20) {
      mainData.ongoingPresets = mainData.ongoingPresets.slice(0, 20);
    }
    return mainData;
  }

  function createDefaultGeneralNotes() {
    return { collapsed: false, freeText: '', items: [] };
  }

  function ensurePayloadIntegrity(payload) {
    if (!payload || typeof payload !== 'object') return createDefaultPayload();
    if (!payload.mainData || !Array.isArray(payload.mainData.v2Rows)) {
      payload.mainData = clone(CONSTANTS.DEFAULT_MAIN_DATA);
    }
    ensureMainSettings(payload.mainData);

    // Strip removed legacy v2 spreadsheet simulator blobs so Firestore & localStorage stay lean
    if ('simulatorData' in payload) delete payload.simulatorData;
    if ('simulatorScenarios' in payload) delete payload.simulatorScenarios;
    if ('activeScenarioId' in payload) delete payload.activeScenarioId;

    if (!payload.generalNotes || typeof payload.generalNotes !== 'object') {
      payload.generalNotes = createDefaultGeneralNotes();
    }
    if (typeof payload.generalNotes.freeText !== 'string') payload.generalNotes.freeText = '';
    else if (payload.generalNotes.freeText.length > 50000) payload.generalNotes.freeText = payload.generalNotes.freeText.slice(0, 50000);
    if (!Array.isArray(payload.generalNotes.items)) payload.generalNotes.items = [];
    else if (payload.generalNotes.items.length > 500) payload.generalNotes.items = payload.generalNotes.items.slice(0, 500);
    if (typeof payload.generalNotes.collapsed !== 'boolean') payload.generalNotes.collapsed = false;

    if (!payload.aiSettings || typeof payload.aiSettings !== 'object') {
      payload.aiSettings = { apiKey: '', model: 'gemini-helium' };
    } else {
      if (typeof payload.aiSettings.apiKey !== 'string') payload.aiSettings.apiKey = '';
      if (typeof payload.aiSettings.model !== 'string' || !payload.aiSettings.model.trim()) {
        payload.aiSettings.model = 'gemini-helium';
      }
    }
    if (!Array.isArray(payload.aiGoalHistory)) payload.aiGoalHistory = [];
    else if (payload.aiGoalHistory.length > 50) payload.aiGoalHistory = payload.aiGoalHistory.slice(0, 50);
    if (payload.aiInsightsCache !== null && typeof payload.aiInsightsCache !== 'object') {
      payload.aiInsightsCache = null;
    }
    return payload;
  }

  function sanitizeImportedPayload(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!raw.mainData || typeof raw.mainData !== 'object' || !Array.isArray(raw.mainData.v2Rows)) return null;

    var srcMain = raw.mainData;
    var cleanMain = {
      v2StartBalance: isFinite(Number(srcMain.v2StartBalance)) ? Number(srcMain.v2StartBalance) : CONSTANTS.DEFAULT_MAIN_DATA.v2StartBalance,
      ongoingPresets: Array.isArray(srcMain.ongoingPresets) ? clone(srcMain.ongoingPresets.slice(0, 20)) : clone(CONSTANTS.DEFAULT_ONGOING_PRESETS),
      v2Rows: clone(srcMain.v2Rows.filter(function (r) { return r && typeof r === 'object' && !Array.isArray(r); }).slice(0, 600)),
      v2Loans: Array.isArray(srcMain.v2Loans) ? clone(srcMain.v2Loans.slice(0, 500)) : [],
      v2LoansCollapsed: !!srcMain.v2LoansCollapsed,
      v2InsightsCollapsed: !!srcMain.v2InsightsCollapsed,
      v2SafetyCushion: Math.max(0, Math.round(Number(srcMain.v2SafetyCushion) || 0)),
      v2NovRoundingAdj: srcMain.v2NovRoundingAdj == null ? 0 : (isFinite(Number(srcMain.v2NovRoundingAdj)) ? Number(srcMain.v2NovRoundingAdj) : 0),
      lastModifiedAt: typeof srcMain.lastModifiedAt === 'string' ? srcMain.lastModifiedAt.slice(0, 64) : new Date().toISOString()
    };

    var srcGn = (raw.generalNotes && typeof raw.generalNotes === 'object' && !Array.isArray(raw.generalNotes))
      ? raw.generalNotes
      : createDefaultGeneralNotes();
    var cleanGnItems = Array.isArray(srcGn.items)
      ? srcGn.items
          .filter(function (it) { return it && typeof it === 'object' && !Array.isArray(it); })
          .slice(0, 500)
          .map(function (it, idx) {
            return {
              id: typeof it.id === 'string' && it.id ? it.id.slice(0, 80) : ('gn-' + idx + '-' + Date.now()),
              kind: (it.kind === 'income' || it.kind === 'expense') ? it.kind : 'note',
              text: typeof it.text === 'string' ? it.text.slice(0, 1000) : '',
              amount: (it.amount === '' || it.amount == null) ? '' : Math.max(0, Math.round(Number(it.amount) || 0))
            };
          })
      : [];

    var cleanPayload = {
      version: (typeof raw.version === 'number' && isFinite(raw.version) && raw.version >= 0 && raw.version <= 100) ? Math.round(raw.version) : 3,
      updatedAt: new Date().toISOString(),
      mainData: cleanMain,
      generalNotes: {
        collapsed: !!srcGn.collapsed,
        freeText: typeof srcGn.freeText === 'string' ? srcGn.freeText.slice(0, 50000) : '',
        items: cleanGnItems
      },
      // Never import apiKey from an untrusted backup JSON file
      aiSettings: {
        apiKey: '',
        model: (raw.aiSettings && typeof raw.aiSettings.model === 'string' && raw.aiSettings.model.trim())
          ? raw.aiSettings.model.trim().slice(0, 100)
          : 'gemini-helium'
      },
      aiGoalHistory: Array.isArray(raw.aiGoalHistory) ? clone(raw.aiGoalHistory.slice(0, 50)) : [],
      aiInsightsCache: null
    };

    return ensurePayloadIntegrity(cleanPayload);
  }

  function createDefaultPayload() {
    var mainCopy = clone(CONSTANTS.DEFAULT_MAIN_DATA);
    var now = new Date().toISOString();
    mainCopy.lastModifiedAt = now;
    return {
      version: 3,
      updatedAt: now,
      mainData: mainCopy,
      generalNotes: createDefaultGeneralNotes(),
      aiSettings: { apiKey: '', model: 'gemini-helium' },
      aiGoalHistory: [],
      aiInsightsCache: null
    };
  }

  function loadLocalPayload() {
    try {
      var raw = safeLocGet(CONSTANTS.STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows)) {
          return ensurePayloadIntegrity(parsed);
        }
      }
    } catch (e) {}
    return createDefaultPayload();
  }

  state.appPayload = createDefaultPayload();

  function onMainDataChanged() {
    var payload = state.appPayload;
    if (payload && payload.mainData) {
      payload.mainData.lastModifiedAt = new Date().toISOString();
    }
  }

  // ==================== UNIFIED UNDO / REDO HISTORY ====================
  function makeHistorySnapshot(scope, label) {
    var payload = state.appPayload;
    return {
      snapshot: clone(payload.mainData),
      generalNotes: clone(payload.generalNotes),
      label: label || 'פעולה'
    };
  }

  function pushUndo(scope, label) {
    state.undoStack.push(makeHistorySnapshot(scope, label));
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack = [];
    updateHistoryButtons();
  }

  function pushPreCapturedUndo(scope, entry) {
    if (!entry) return;
    state.undoStack.push(entry);
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack = [];
    updateHistoryButtons();
  }

  function clearHistory() {
    state.undoStack = [];
    state.redoStack = [];
    state.mainSliderUndoSnapshot = null;
    state.pendingMainPropagate = null;
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    var uStack = state.undoStack;
    var rStack = state.redoStack;
    var uBtn = document.getElementById('undoBtn');
    var uBadge = document.getElementById('undoCountBadge');
    var rBtn = document.getElementById('redoBtn');
    var rBadge = document.getElementById('redoCountBadge');

    if (uBtn && uBadge) {
      uBtn.disabled = uStack.length === 0;
      if (uStack.length > 0) {
        uBadge.textContent = uStack.length;
        uBadge.classList.remove('hidden');
        uBtn.title = 'ביטול: ' + (uStack[uStack.length - 1].label || 'פעולה') + ' (Ctrl+Z)';
      } else {
        uBadge.classList.add('hidden');
        uBtn.title = 'אין פעולות לביטול';
      }
    }

    if (rBtn && rBadge) {
      rBtn.disabled = rStack.length === 0;
      if (rStack.length > 0) {
        rBadge.textContent = rStack.length;
        rBadge.classList.remove('hidden');
        rBtn.title = 'בצע מחדש: ' + (rStack[rStack.length - 1].label || 'פעולה') + ' (Ctrl+Shift+Z)';
      } else {
        rBadge.classList.add('hidden');
        rBtn.title = 'אין פעולות לביצוע מחדש';
      }
    }
  }

  function performUndo() {
    if (!state.undoStack.length) return;
    var entry = state.undoStack.pop();
    state.redoStack.push(makeHistorySnapshot('main', entry.label));
    if (state.redoStack.length > 50) state.redoStack.shift();

    state.appPayload.mainData = entry.snapshot;
    if (entry.generalNotes) state.appPayload.generalNotes = entry.generalNotes;
    state.pendingMainPropagate = null;
    state.mainSliderUndoSnapshot = null;
    onMainDataChanged();

    updateHistoryButtons();
    if (BudgetApp.renderAll) BudgetApp.renderAll();
    if (BudgetApp.persistState) BudgetApp.persistState();
    showToast('בוטל: ' + (entry.label || 'פעולה'), '↷ בצע מחדש', performRedo, 4000);
  }

  function performRedo() {
    if (!state.redoStack.length) return;
    var entry = state.redoStack.pop();
    state.undoStack.push(makeHistorySnapshot('main', entry.label));
    if (state.undoStack.length > 50) state.undoStack.shift();

    state.appPayload.mainData = entry.snapshot;
    if (entry.generalNotes) state.appPayload.generalNotes = entry.generalNotes;
    state.pendingMainPropagate = null;
    state.mainSliderUndoSnapshot = null;
    onMainDataChanged();

    updateHistoryButtons();
    if (BudgetApp.renderAll) BudgetApp.renderAll();
    if (BudgetApp.persistState) BudgetApp.persistState();
    showToast('בוצע מחדש: ' + (entry.label || 'פעולה'));
  }

  // ==================== INLINE MATH EVALUATOR & SUB-ITEMS ====================
  function parseMathAmount(raw, opts) {
    var str = String(raw == null ? '' : raw).trim();
    if (!str) return null;
    var decimals = opts && typeof opts.decimals === 'number' ? Math.max(0, Math.round(opts.decimals)) : 0;
    var commaAsDecimal = !!(opts && opts.commaAsDecimal);
    var cleaned = str
      .replace(/₪/g, '')
      .replace(/%/g, '')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/\s+/g, '');
    if (commaAsDecimal) {
      cleaned = cleaned.replace(/,/g, '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
    if (!cleaned) return null;
    if (!/^[0-9+\-*/().]+$/.test(cleaned)) {
      return null;
    }

    var hasOperator = /[+\-*/]/.test(cleaned.slice(1));
    var pos = 0;

    function parseExpr() {
      var left = parseTerm();
      while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
        var op = cleaned[pos++];
        var right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      var left = parseFactor();
      while (pos < cleaned.length && (cleaned[pos] === '*' || cleaned[pos] === '/')) {
        var op = cleaned[pos++];
        var right = parseFactor();
        if (op === '*') left *= right;
        else {
          if (right === 0) return NaN;
          left = left / right;
        }
      }
      return left;
    }

    function parseFactor() {
      if (cleaned[pos] === '+') { pos++; return parseFactor(); }
      if (cleaned[pos] === '-') { pos++; return -parseFactor(); }
      if (cleaned[pos] === '(') {
        pos++;
        var val = parseExpr();
        if (cleaned[pos] !== ')') return NaN;
        pos++;
        return val;
      }
      var start = pos;
      var dotCount = 0;
      while (pos < cleaned.length && ((cleaned[pos] >= '0' && cleaned[pos] <= '9') || cleaned[pos] === '.')) {
        if (cleaned[pos] === '.') {
          dotCount++;
          if (dotCount > 1) return NaN;
        }
        pos++;
      }
      if (start === pos) return NaN;
      var token = cleaned.slice(start, pos);
      if (token === '.') return NaN;
      return parseFloat(token);
    }

    var result = parseExpr();
    if (pos !== cleaned.length || !isFinite(result) || isNaN(result)) return null;
    var factor = decimals > 0 ? Math.pow(10, decimals) : 1;
    var rounded = Math.round(result * factor) / factor;
    if (Object.is(rounded, -0)) rounded = 0;
    return { value: rounded, wasExpression: hasOperator, raw: str };
  }

  function getCategoryByValueField(valueField) {
    for (var i = 0; i < CONSTANTS.NOTE_CATEGORIES.length; i++) {
      if (CONSTANTS.NOTE_CATEGORIES[i].valueField === valueField) return CONSTANTS.NOTE_CATEGORIES[i];
    }
    return null;
  }

  function getRowSubItems(row, itemsField) {
    if (!row || !Array.isArray(row[itemsField])) return [];
    return row[itemsField];
  }

  // Safely sets a category value on a row even when itemized *Items exist (since computeSeries prioritizes sumSubItems).
  function applyCategoryTargetToRow(row, catValueField, targetValue, tagLabel, systemTag) {
    var cat = getCategoryByValueField(catValueField);
    var safeTarget = Math.max(0, Math.round(Number(targetValue) || 0));
    if (!row || !cat) return;
    var items = getRowSubItems(row, cat.itemsField);
    if (!items.length) {
      row[cat.valueField] = safeTarget;
      return;
    }

    // If a previous tagged adjustment item exists, update/remove it first before computing remainder
    if (systemTag) {
      row[cat.itemsField] = items.filter(function (it) { return !(it && it.systemTag === systemTag); });
      items = row[cat.itemsField];
    }

    var currentSum = 0;
    items.forEach(function (it) { currentSum += Math.max(0, Math.round(Number(it && it.amount) || 0)); });
    var diff = safeTarget - currentSum;

    if (diff > 0) {
      row[cat.itemsField].push({
        id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        label: tagLabel || 'התאמה',
        amount: diff,
        systemTag: systemTag || undefined
      });
    } else if (diff < 0) {
      if (safeTarget === 0) {
        row[cat.itemsField] = [];
      } else if (currentSum > 0) {
        // Proportionally scale itemized entries so their sum hits safeTarget without losing item names
        var ratio = safeTarget / currentSum;
        var scaledSum = 0;
        var maxIdx = 0;
        var maxVal = -1;
        row[cat.itemsField].forEach(function (it, idx) {
          var nextAmt = Math.max(0, Math.round((Number(it.amount) || 0) * ratio));
          it.amount = nextAmt;
          scaledSum += nextAmt;
          if (nextAmt > maxVal) { maxVal = nextAmt; maxIdx = idx; }
        });
        var rem = safeTarget - scaledSum;
        if (rem !== 0 && row[cat.itemsField][maxIdx]) {
          row[cat.itemsField][maxIdx].amount = Math.max(0, row[cat.itemsField][maxIdx].amount + rem);
        }
        row[cat.itemsField] = row[cat.itemsField].filter(function (it) { return (Number(it.amount) || 0) > 0; });
      }
    }
    row[cat.valueField] = row[cat.itemsField].length ? sumSubItems(row[cat.itemsField]) : safeTarget;
  }

  function sumSubItems(items) {
    var total = 0;
    (items || []).forEach(function (it) {
      total += Number(it && it.amount) || 0;
    });
    return Math.round(total);
  }

  function formatSubItemsSummary(items) {
    return (items || []).map(function (it) {
      var lbl = String(it && it.label || '').trim();
      var amt = Math.round(Number(it && it.amount) || 0);
      if (lbl) return lbl + ' (' + amt.toLocaleString('he-IL') + '\u00A0₪)';
      return amt.toLocaleString('he-IL') + '\u00A0₪';
    }).join(' · ');
  }

  function parseNoteIntoSubItems(text) {
    var raw = String(text || '').trim();
    if (!raw) return [];
    var parts = raw.split(/\s*[·+\n;]\s*|,(?!\d{3}\b)/).map(function (p) { return p.trim(); }).filter(Boolean);
    var parsed = [];
    parts.forEach(function (seg, i) {
      var numMatch = seg.match(/~?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:₪|ש["״']?ח)/);
      if (!numMatch) {
        numMatch = seg.match(/~?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/);
      }
      if (!numMatch) return;
      var amt = Math.round(parseFloat(numMatch[1].replace(/,/g, '')) || 0);
      if (amt <= 0) return;
      var label = seg.replace(numMatch[0], ' ')
        .replace(/[~₪:–—\-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      parsed.push({
        id: 'it-' + Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 5),
        label: label || 'פריט',
        amount: amt
      });
    });
    return parsed;
  }

  function canParseNoteToSubItems(text) {
    return parseNoteIntoSubItems(text).length > 0;
  }

  function syncRowCategoryFromSubItems(row, cat) {
    var items = getRowSubItems(row, cat.itemsField);
    var total = sumSubItems(items);
    row[cat.valueField] = total;
    if (cat.valueField === 'income') {
      row.investPct = getRowInvestPct(row);
      row.invest = Math.round(total * (row.investPct / 100));
    }
  }

  // ==================== LOANS & SERIES CALCULATIONS ====================
  function getLoanInstallmentSchedule(loan, rows) {
    var amt = Math.max(0, Math.round(Number(loan && loan.amount) || 0));
    var n = Math.min(24, Math.max(1, Math.round(Number(loan && loan.installments) || 1)));
    var list = Array.isArray(rows) ? rows : [];
    if (!loan || !loan.returnMonthId) {
      return { parts: [], totalCount: n, scheduledCount: 0, startIdx: -1 };
    }
    var startIdx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === loan.returnMonthId) { startIdx = i; break; }
    }
    if (startIdx < 0) {
      if (!list.length) {
        return {
          parts: [{ rowId: loan.returnMonthId, month: '', amount: amt, index: 1, total: 1, locked: false }],
          totalCount: 1,
          scheduledCount: 1,
          startIdx: 0
        };
      }
      return { parts: [], totalCount: n, scheduledCount: 0, startIdx: -1 };
    }
    var base = Math.floor(amt / n);
    var rem = amt - base * n;
    var parts = [];
    for (var k = 0; k < n; k++) {
      if (startIdx + k >= list.length) break;
      var r = list[startIdx + k];
      parts.push({
        rowId: r.id,
        month: r.month || '',
        amount: base + (k < rem ? 1 : 0),
        index: k + 1,
        total: n,
        locked: !!r.locked
      });
    }
    return { parts: parts, totalCount: n, scheduledCount: parts.length, startIdx: startIdx };
  }

  function buildLoanMaps(loans, rows) {
    var returnById = {}, givenById = {};
    var returnNotesById = {}, givenNotesById = {};
    (loans || []).forEach(function (loan) {
      var amt = Math.max(0, Math.round(Number(loan && loan.amount) || 0));
      if (amt <= 0) return;
      var isBorrowed = loan.direction === 'borrowed';
      var baseName = (loan.note && loan.note.trim()) ? loan.note.trim() : (isBorrowed ? 'הלוואה שלקחתי' : 'הלוואה שנתתי');

      if (loan.giveMonthId) {
        if (isBorrowed) {
          returnById[loan.giveMonthId] = (returnById[loan.giveMonthId] || 0) + amt;
          if (!returnNotesById[loan.giveMonthId]) returnNotesById[loan.giveMonthId] = [];
          returnNotesById[loan.giveMonthId].push('קבלה (' + baseName + '): +' + fmt(amt));
        } else {
          givenById[loan.giveMonthId] = (givenById[loan.giveMonthId] || 0) + amt;
          if (!givenNotesById[loan.giveMonthId]) givenNotesById[loan.giveMonthId] = [];
          givenNotesById[loan.giveMonthId].push('מתן (' + baseName + '): ' + fmt(amt));
        }
      }

      if (loan.returnMonthId) {
        var sched = getLoanInstallmentSchedule(loan, rows);
        sched.parts.forEach(function (part) {
          if (part.amount <= 0) return;
          var instSuffix = part.total > 1 ? ' (' + part.index + '/' + part.total + ')' : '';
          if (isBorrowed) {
            givenById[part.rowId] = (givenById[part.rowId] || 0) + part.amount;
            if (!givenNotesById[part.rowId]) givenNotesById[part.rowId] = [];
            givenNotesById[part.rowId].push('החזר שלי (' + baseName + instSuffix + '): ' + fmt(part.amount));
          } else {
            returnById[part.rowId] = (returnById[part.rowId] || 0) + part.amount;
            if (!returnNotesById[part.rowId]) returnNotesById[part.rowId] = [];
            returnNotesById[part.rowId].push('החזר אליי (' + baseName + instSuffix + '): +' + fmt(part.amount));
          }
        });
      }
    });
    return {
      returnById: returnById,
      givenById: givenById,
      returnNotesById: returnNotesById,
      givenNotesById: givenNotesById
    };
  }

  function computeSeries(startBalance, rows, novAdj, loans) {
    var balance = Number(startBalance) || 0;
    var loanMaps = buildLoanMaps(loans, rows);
    var totalIncome = 0, totalLoanReturn = 0, totalInvest = 0, totalSpecial = 0, totalOngoing = 0, totalLoanGiven = 0;

    var computedRows = (rows || []).map(function (row, idx) {
      var incomeItems = getRowSubItems(row, 'incomeItems');
      var ongoingItems = getRowSubItems(row, 'ongoingItems');
      var specialItems = getRowSubItems(row, 'specialItems');

      var inc = incomeItems.length > 0 ? sumSubItems(incomeItems) : (Number(row.income) || 0);
      var linkedRet = row.id ? (loanMaps.returnById[row.id] || 0) : 0;
      var linkedGive = row.id ? (loanMaps.givenById[row.id] || 0) : 0;
      var lRet = (Number(row.loanReturn) || 0) + linkedRet;
      var inv = Number(row.invest) || 0;
      var spec = specialItems.length > 0 ? sumSubItems(specialItems) : (Number(row.special) || 0);
      var ong = ongoingItems.length > 0 ? sumSubItems(ongoingItems) : (Number(row.ongoing) || 0);
      var lGive = (Number(row.loanGiven) || 0) + linkedGive;
      var net = inc + lRet - inv - spec - ong - lGive;

      // Keep legacy rounding adjustment compatibility if present in loaded cloud payload
      var adj = (novAdj && idx === 0 && Number(startBalance) === 5500 && inc === 360 && inv === 0 && spec === 0 && ong === 1000 && lRet === 0 && lGive === 0) ? novAdj : 0;
      var calcEndBalance = balance + net + adj;
      var hasManualEnd = row.manualEndBalance !== null && row.manualEndBalance !== undefined && row.manualEndBalance !== '' && !isNaN(Number(row.manualEndBalance));
      balance = hasManualEnd ? Number(row.manualEndBalance) : calcEndBalance;

      totalIncome += inc;
      totalLoanReturn += lRet;
      totalInvest += inv;
      totalSpecial += spec;
      totalOngoing += ong;
      totalLoanGiven += lGive;

      return {
        origIdx: idx,
        id: row.id,
        month: row.month,
        income: inc,
        incomeItems: incomeItems,
        loanReturn: lRet,
        linkedLoanReturn: linkedRet,
        loanReturnNotes: row.id ? (loanMaps.returnNotesById[row.id] || []) : [],
        invest: inv,
        investPct: getRowInvestPct(row),
        special: spec,
        specialItems: specialItems,
        ongoing: ong,
        ongoingItems: ongoingItems,
        loanGiven: lGive,
        linkedLoanGiven: linkedGive,
        loanGivenNotes: row.id ? (loanMaps.givenNotesById[row.id] || []) : [],
        incomeComment: row.incomeComment || '',
        ongoingComment: row.ongoingComment || '',
        specialComment: row.specialComment || '',
        net: net,
        netWithInvest: net + inv,
        endBalance: balance,
        calcEndBalance: calcEndBalance,
        isManualEndBalance: hasManualEnd,
        manualGap: hasManualEnd ? Math.round(balance - calcEndBalance) : 0,
        locked: !!row.locked,
        bankCloseMeta: row.bankCloseMeta || null
      };
    });

    var totalExpenses = totalSpecial + totalOngoing;
    var totalOutflows = totalInvest + totalExpenses + totalLoanGiven;
    var totalNet = totalIncome + totalLoanReturn - totalOutflows;
    return {
      rows: computedRows,
      periodStartBalance: Number(startBalance) || 0,
      isFiltered: false,
      totalRowCount: computedRows.length,
      totalIncome: totalIncome,
      totalLoanReturn: totalLoanReturn,
      totalInvest: totalInvest,
      totalSpecial: totalSpecial,
      totalOngoing: totalOngoing,
      totalLoanGiven: totalLoanGiven,
      totalExpenses: totalExpenses,
      totalOutflows: totalOutflows,
      totalNet: totalNet,
      totalNetWithInvest: totalNet + totalInvest,
      endBalance: balance,
      netGrowth: balance - (Number(startBalance) || 0)
    };
  }

  // ==================== SMART MONTH NAMING, YEAR INFERENCE & RANGE FILTERING ====================
  function parseMonthMeta(rawLabel) {
    var raw = String(rawLabel || '').trim();
    var monthIdx = -1;
    for (var i = 0; i < CONSTANTS.HEBREW_MONTHS.length; i++) {
      if (raw.indexOf(CONSTANTS.HEBREW_MONTHS[i]) !== -1) {
        monthIdx = i;
        break;
      }
    }
    var explicitYear = null;
    var yr4 = raw.match(/\b(20\d{2})\b/);
    if (yr4) {
      explicitYear = Number(yr4[1]);
    } else if (monthIdx >= 0) {
      // Only interpret 2-digit year when explicitly apostrophe-marked (e.g. "ינואר '26" / "מרץ ׳27")
      var yr2 = raw.match(/['׳](\d{2})(?:\s|$)/);
      if (yr2) explicitYear = 2000 + Number(yr2[1]);
    }
    return { monthIdx: monthIdx, explicitYear: explicitYear };
  }

  function inferRowYears(rows, currentMonthIdx) {
    var list = Array.isArray(rows) ? rows : [];
    var metas = list.map(function (r) { return parseMonthMeta(r && r.month); });
    var years = metas.map(function (m) { return m.explicitYear; });
    var nowYear = new Date().getFullYear();

    // Anchor at current month if known and missing explicit year
    if (currentMonthIdx >= 0 && currentMonthIdx < years.length && years[currentMonthIdx] === null) {
      years[currentMonthIdx] = nowYear;
    }

    // Find any anchor index (prefer currentMonthIdx, else first explicit year)
    var anchorIdx = currentMonthIdx >= 0 ? currentMonthIdx : -1;
    if (anchorIdx < 0) {
      for (var i = 0; i < years.length; i++) {
        if (years[i] !== null) { anchorIdx = i; break; }
      }
    }
    if (anchorIdx < 0 && currentMonthIdx !== -2 && list.length > 0) {
      // Fallback: anchor first recognizable month in current year
      for (var k = 0; k < metas.length; k++) {
        if (metas[k].monthIdx >= 0) {
          years[k] = nowYear;
          anchorIdx = k;
          break;
        }
      }
    }

    if (anchorIdx >= 0) {
      // Walk forward, remembering last recognized month index across custom/unrecognized labels
      var lastKnownM = metas[anchorIdx].monthIdx;
      var lastKnownY = years[anchorIdx];
      for (var f = anchorIdx + 1; f < list.length; f++) {
        var curM = metas[f].monthIdx;
        if (years[f] !== null) {
          lastKnownY = years[f];
          if (curM >= 0) lastKnownM = curM;
          continue;
        }
        if (lastKnownY === null) continue;
        if (lastKnownM >= 0 && curM >= 0 && curM < lastKnownM) {
          lastKnownY = lastKnownY + 1;
        }
        years[f] = lastKnownY;
        if (curM >= 0) lastKnownM = curM;
      }
      // Walk backward, remembering next recognized month index across custom/unrecognized labels
      var nextKnownM = metas[anchorIdx].monthIdx;
      var nextKnownY = years[anchorIdx];
      for (var b = anchorIdx - 1; b >= 0; b--) {
        var curMb = metas[b].monthIdx;
        if (years[b] !== null) {
          nextKnownY = years[b];
          if (curMb >= 0) nextKnownM = curMb;
          continue;
        }
        if (nextKnownY === null) continue;
        if (nextKnownM >= 0 && curMb >= 0 && curMb > nextKnownM) {
          nextKnownY = nextKnownY - 1;
        }
        years[b] = nextKnownY;
        if (curMb >= 0) nextKnownM = curMb;
      }
    }
    return years;
  }

  function findCurrentMonthIndex(rows) {
    if (!Array.isArray(rows) || !rows.length) return -1;
    var now = new Date();
    var curMonthIdx = now.getMonth();
    var curYear = now.getFullYear();
    // Infer years strictly from explicit-year neighbors (without anchoring to row 0)
    var explicitInferred = inferRowYears(rows, -2);
    var matches = [];
    rows.forEach(function (r, idx) {
      var meta = parseMonthMeta(r && r.month);
      if (meta.monthIdx !== curMonthIdx) return;
      var knownYear = meta.explicitYear !== null ? meta.explicitYear : explicitInferred[idx];
      if (knownYear !== null && knownYear !== curYear) return;
      matches.push({ idx: idx, locked: !!r.locked, exactYear: knownYear === curYear });
    });
    if (!matches.length) return -1;
    for (var e = 0; e < matches.length; e++) {
      if (matches[e].exactYear && !matches[e].locked) return matches[e].idx;
    }
    for (var e2 = 0; e2 < matches.length; e2++) {
      if (matches[e2].exactYear) return matches[e2].idx;
    }
    // For multi-year tables without explicit years, avoid jumping a full year ahead when this year's current month was just locked
    if (matches.length > 1) {
      for (var m = 0; m < matches.length; m++) {
        var mIdx = matches[m].idx;
        if (!matches[m].locked) return mIdx;
        var nextRow = rows[mIdx + 1];
        if (nextRow && !nextRow.locked) return mIdx;
      }
    }
    for (var i = 0; i < matches.length; i++) {
      if (!matches[i].locked) return matches[i].idx;
    }
    return matches[matches.length - 1].idx;
  }

  function filterComputedSeriesByRange(fullSeries, rangeMode, currentMonthIdx) {
    var mode = rangeMode || 'all';
    var allRows = fullSeries.rows || [];
    if (mode === 'all' || !allRows.length) {
      return {
        series: fullSeries,
        mode: 'all',
        fallbackNote: '',
        currentMonthViewIdx: currentMonthIdx
      };
    }

    var selected = [];
    var fallbackNote = '';
    var nowYear = new Date().getFullYear();

    if (mode === 'fromCurrent') {
      if (currentMonthIdx >= 0) {
        selected = allRows.slice(currentMonthIdx);
      } else {
        selected = allRows.filter(function (r) { return !r.locked; });
        if (!selected.length) selected = allRows.slice();
        fallbackNote = 'החודש הנוכחי לא זוהה — מוצגים חודשים פתוחים';
      }
    } else if (mode === 'currentYear') {
      var years = inferRowYears(allRows, currentMonthIdx);
      selected = allRows.filter(function (r, idx) { return years[idx] === nowYear; });
      if (!selected.length) {
        selected = allRows.slice();
        fallbackNote = 'לא נמצאו חודשים לשנת ' + nowYear + ' — מוצגים כל החודשים';
      }
    } else if (mode === 'unlocked') {
      selected = allRows.filter(function (r) { return !r.locked; });
      if (!selected.length) {
        selected = allRows.slice();
        fallbackNote = 'כל החודשים נעולים — מוצגים כל החודשים';
      }
    } else {
      selected = allRows.slice();
    }

    var firstOrigIdx = selected.length ? selected[0].origIdx : 0;
    var periodStartBalance = firstOrigIdx > 0
      ? allRows[firstOrigIdx - 1].endBalance
      : fullSeries.periodStartBalance;

    var isContiguous = true;
    for (var c = 1; c < selected.length; c++) {
      if (selected[c].origIdx !== selected[c - 1].origIdx + 1) {
        isContiguous = false;
        break;
      }
    }

    var totalIncome = 0, totalLoanReturn = 0, totalInvest = 0, totalSpecial = 0, totalOngoing = 0, totalLoanGiven = 0;
    selected.forEach(function (r) {
      totalIncome += r.income;
      totalLoanReturn += r.loanReturn;
      totalInvest += r.invest;
      totalSpecial += r.special;
      totalOngoing += r.ongoing;
      totalLoanGiven += r.loanGiven;
    });
    var totalExpenses = totalSpecial + totalOngoing;
    var totalOutflows = totalInvest + totalExpenses + totalLoanGiven;
    var totalNet = totalIncome + totalLoanReturn - totalOutflows;
    var endBalance = selected.length ? selected[selected.length - 1].endBalance : periodStartBalance;
    var netGrowth = isContiguous ? (endBalance - periodStartBalance) : totalNet;

    var viewCurIdx = -1;
    for (var i = 0; i < selected.length; i++) {
      if (selected[i].origIdx === currentMonthIdx) {
        viewCurIdx = i;
        break;
      }
    }

    return {
      series: {
        rows: selected,
        periodStartBalance: periodStartBalance,
        isFiltered: selected.length !== allRows.length,
        isContiguous: isContiguous,
        filterMode: mode,
        totalRowCount: allRows.length,
        totalIncome: totalIncome,
        totalLoanReturn: totalLoanReturn,
        totalInvest: totalInvest,
        totalSpecial: totalSpecial,
        totalOngoing: totalOngoing,
        totalLoanGiven: totalLoanGiven,
        totalExpenses: totalExpenses,
        totalOutflows: totalOutflows,
        totalNet: totalNet,
        totalNetWithInvest: totalNet + totalInvest,
        endBalance: endBalance,
        netGrowth: netGrowth
      },
      mode: mode,
      fallbackNote: fallbackNote,
      currentMonthViewIdx: viewCurIdx
    };
  }

  function suggestNextMonthName(rows) {
    if (!rows || !rows.length) {
      return CONSTANTS.HEBREW_MONTHS[new Date().getMonth()];
    }
    var lastMonth = String(rows[rows.length - 1].month || '').trim();
    var lastMeta = parseMonthMeta(lastMonth);
    if (lastMeta.monthIdx >= 0) {
      var nextIdx = (lastMeta.monthIdx + 1) % 12;
      var nextName = CONSTANTS.HEBREW_MONTHS[nextIdx];
      if (lastMeta.explicitYear !== null) {
        var nextYr = lastMeta.monthIdx === 11 ? (lastMeta.explicitYear + 1) : lastMeta.explicitYear;
        return nextName + ' ' + nextYr;
      }
      // If rolling into a month name that already exists in the table, disambiguate with inferred year
      var dupExists = rows.some(function (r) { return parseMonthMeta(r && r.month).monthIdx === nextIdx; });
      if (dupExists) {
        var curIdx = findCurrentMonthIndex(rows);
        var years = inferRowYears(rows, curIdx);
        var prevYr = years[rows.length - 1] != null ? years[rows.length - 1] : new Date().getFullYear();
        var disambigYr = lastMeta.monthIdx === 11 ? (prevYr + 1) : prevYr;
        return nextName + ' ' + disambigYr;
      }
      return nextName;
    }
    return 'חודש ' + (rows.length + 1);
  }

  function buildNewRowFromPrevious(rows, idPrefix, fallbackInvestPct) {
    var prev = rows && rows.length ? rows[rows.length - 1] : null;
    var presets = getOngoingPresets();
    var income = (prev && prev.income != null && isFinite(Number(prev.income)))
      ? Math.max(0, Math.round(Number(prev.income)))
      : 8000;
    var investPct = prev ? getRowInvestPct(prev) : (fallbackInvestPct != null ? fallbackInvestPct : 40);
    var invest = Math.round(income * (investPct / 100));
    // Never duplicate a one-off special expense from the previous row into new or extrapolated months
    var special = prev ? 0 : 500;
    var ongoing = (prev && prev.ongoing != null && isFinite(Number(prev.ongoing)))
      ? Math.max(0, Math.round(Number(prev.ongoing)))
      : presets[1].amount;
    return {
      id: idPrefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      month: suggestNextMonthName(rows),
      income: income,
      invest: invest,
      investPct: investPct,
      special: special,
      ongoing: ongoing,
      incomeComment: '',
      ongoingComment: '',
      specialComment: ''
    };
  }

  function rowMatchesSearch(r, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var subLabels = [];
    CONSTANTS.NOTE_CATEGORIES.forEach(function (cat) {
      getRowSubItems(r, cat.itemsField).forEach(function (it) {
        if (it && it.label) subLabels.push(it.label);
      });
    });
    var haystack = [
      r.month,
      r.incomeComment,
      r.ongoingComment,
      r.specialComment,
      subLabels.join(' '),
      (r.loanReturnNotes || []).join(' '),
      (r.loanGivenNotes || []).join(' ')
    ].join(' ').toLowerCase();
    return haystack.indexOf(q) !== -1;
  }

  function isRowNonEmpty(r, loans) {
    if (!r) return false;
    var hasLinkedLoan = Array.isArray(loans) && loans.some(function (l) {
      return l && (l.giveMonthId === r.id || l.returnMonthId === r.id);
    });
    return (
      (Number(r.income) || 0) > 0 ||
      (Number(r.invest) || 0) > 0 ||
      (Number(r.special) || 0) > 0 ||
      (Number(r.ongoing) || 0) > 0 ||
      (Number(r.loanReturn) || 0) > 0 ||
      (Number(r.loanGiven) || 0) > 0 ||
      r.manualEndBalance != null ||
      !!r.bankCloseMeta ||
      hasLinkedLoan ||
      getRowSubItems(r, 'incomeItems').length > 0 ||
      getRowSubItems(r, 'ongoingItems').length > 0 ||
      getRowSubItems(r, 'specialItems').length > 0 ||
      !!(r.incomeComment && r.incomeComment.trim()) ||
      !!(r.ongoingComment && r.ongoingComment.trim()) ||
      !!(r.specialComment && r.specialComment.trim())
    );
  }

  // ==================== SHARED UI & NOTES / SUB-ITEMS HELPERS ====================
  function kpiCard(label, value, sub, color, isHero, topBadgeHtml, extraBodyHtml, toneClass) {
    var cls = 'kpi-card' + (isHero ? ' kpi-hero' : '') + (toneClass ? (' ' + toneClass) : '');
    var valColor = isHero ? 'var(--md-on-primary-container)' : (color || 'var(--md-on-surface)');
    return '<div class="' + cls + '">' +
      '<div class="kpi-top">' +
        '<span class="kpi-label">' + label + '</span>' +
        (topBadgeHtml || '') +
      '</div>' +
      '<div class="num kpi-val" style="color:' + valColor + '">' + value + '</div>' +
      (extraBodyHtml || '') +
      '<div class="kpi-sub kpi-sub-chips">' + sub + '</div></div>';
  }

  function getRowKey(r, idx) {
    return r && r.id ? String(r.id) : ('idx-' + idx);
  }

  function isRowNotesExpanded(scope, r, idx) {
    return !!state.expandedNotes[scope][getRowKey(r, idx)];
  }

  function areAllNotesExpanded(scope, rows) {
    return rows.length > 0 && rows.every(function (r, idx) {
      var origIdx = typeof r.origIdx === 'number' ? r.origIdx : idx;
      return isRowNotesExpanded(scope, r, origIdx);
    });
  }

  function updateToggleAllNotesBtn(scope, rows) {
    var btn = document.getElementById('toggleAllMainNotesBtn');
    if (!btn) return;
    btn.textContent = areAllNotesExpanded(scope, rows) ? '📝 סגור כל הפירוטים' : '📝 הצג כל הפירוטים';
  }

  function toggleAllNotesForScope(scope, rows) {
    var openAll = !areAllNotesExpanded(scope, rows);
    state.expandedNotes[scope] = {};
    if (openAll) {
      rows.forEach(function (r, idx) {
        var origIdx = typeof r.origIdx === 'number' ? r.origIdx : idx;
        state.expandedNotes[scope][getRowKey(r, origIdx)] = true;
      });
    }
  }

  function isCommentField(field) {
    return field === 'incomeComment' || field === 'ongoingComment' || field === 'specialComment';
  }

  function getCategoryPreviewText(r, cat) {
    var items = getRowSubItems(r, cat.itemsField);
    var itemsText = items.length ? formatSubItemsSummary(items) : '';
    var commentText = String(r[cat.field] || '').trim();
    if (itemsText && commentText) return itemsText + ' · ' + commentText;
    return itemsText || commentText;
  }

  function countRowDetails(r) {
    var count = 0;
    CONSTANTS.NOTE_CATEGORIES.forEach(function (cat) {
      var items = getRowSubItems(r, cat.itemsField);
      if (items.length) count += items.length;
      else if (r[cat.field] && String(r[cat.field]).trim()) count += 1;
    });
    return count;
  }

  function getRowCategoryBreakdown(row) {
    if (!row || !row.bankCloseMeta || !row.bankCloseMeta.categoryBreakdown) return null;
    var cb = row.bankCloseMeta.categoryBreakdown;
    if (typeof cb !== 'object') return null;

    var editableCats = CONSTANTS.SPEND_CATEGORIES.filter(function (c) { return !c.auto; });
    var pcts = {};
    var assignedSum = 0;
    editableCats.forEach(function (c) {
      var val = roundPct1(cb[c.key]);
      pcts[c.key] = val;
      assignedSum += val;
    });
    assignedSum = roundPct1(assignedSum);
    if (assignedSum <= 0) return null;

    // Safeguard if legacy/edited data slightly exceeds 100
    if (assignedSum > 100) {
      var scale = 100 / assignedSum;
      assignedSum = 0;
      editableCats.forEach(function (c) {
        pcts[c.key] = roundPct1(pcts[c.key] * scale);
        assignedSum += pcts[c.key];
      });
      assignedSum = roundPct1(assignedSum);
    }

    var otherPct = roundPct1(Math.max(0, 100 - assignedSum));
    pcts.other = otherPct;

    var baseAmount = Number(cb.baseAmount);
    if (!isFinite(baseAmount) || baseAmount <= 0) {
      baseAmount = Number(row.bankCloseMeta.actualTotalExpenses);
    }
    if (!isFinite(baseAmount) || baseAmount <= 0) {
      baseAmount = (Number(row.ongoing) || 0) + (Number(row.special) || 0);
    }
    baseAmount = Math.max(0, Math.round(baseAmount));

    var amounts = {};
    CONSTANTS.SPEND_CATEGORIES.forEach(function (c) {
      amounts[c.key] = Math.round(baseAmount * (pcts[c.key] / 100));
    });

    return {
      pcts: pcts,
      amounts: amounts,
      baseAmount: baseAmount,
      assignedSum: assignedSum
    };
  }

  function renderCategoryMiniSummaryHtml(r) {
    var bd = getRowCategoryBreakdown(r);
    if (!bd) return '';

    var items = CONSTANTS.SPEND_CATEGORIES.map(function (c) {
      return {
        cat: c,
        pct: bd.pcts[c.key],
        amount: bd.amounts[c.key]
      };
    }).filter(function (x) { return x.pct > 0; });

    if (!items.length) return '';

    var segsHtml = items.map(function (x) {
      return '<span class="cat-mini-seg" style="width:' + x.pct + '%;background:' + x.cat.color + ';"></span>';
    }).join('');

    var sortedTop = items.slice().sort(function (a, b) { return b.pct - a.pct; });
    var topText = sortedTop.slice(0, 2).map(function (x) {
      return x.cat.icon + ' ' + x.cat.label + ' ' + formatPct(x.pct);
    }).join(' · ');
    if (sortedTop.length > 2) topText += ' +' + (sortedTop.length - 2);

    var tooltipText = 'פילוח הוצאות (' + fmt(bd.baseAmount) + '): ' + sortedTop.map(function (x) {
      return x.cat.label + ' ' + formatPct(x.pct) + ' (' + fmt(x.amount) + ')';
    }).join(' · ');

    return '<div class="cat-mini-summary" title="' + esc(tooltipText) + '">' +
      '<div class="cat-mini-bar">' + segsHtml + '</div>' +
      '<div class="cat-mini-label">' + esc(topText) + '</div>' +
    '</div>';
  }

  function renderNotesPreviewCell(scope, r, idx, isOpen) {
    var key = getRowKey(r, idx);
    var query = state.searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var lines = CONSTANTS.NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(r, cat);
      if (!val) return '';
      return '<div class="note-chip-line" ' + attrToggle + ' data-focus-subcat="' + cat.valueField + '" data-row-idx="' + idx + '">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');

    var catMiniHtml = scope === 'main' ? renderCategoryMiniSummaryHtml(r) : '';

    if (r.locked) {
      if (!lines && !catMiniHtml) return '<span class="muted" style="font-size:12px;">—</span>';
      return '<div class="notes-cell-wrap">' +
        (lines ? '<div class="notes-preview-list">' + lines + '</div>' : '') +
        catMiniHtml +
        (isOpen ? '<button type="button" class="btn btn-outlined notes-toggle-btn" ' + attrToggle + '>סגור ▴</button>' : '') +
      '</div>';
    }

    var btnLabel = isOpen ? 'סגור פירוט ▴' : (lines ? 'עריכת פירוט ▾' : '+ פירוט / שורות');
    return '<div class="notes-cell-wrap">' +
      (lines ? '<div class="notes-preview-list">' + lines + '</div>' : '') +
      catMiniHtml +
      '<button type="button" class="btn btn-outlined notes-toggle-btn" ' + attrToggle + '>' + btnLabel + '</button>' +
    '</div>';
  }

  function renderLockedNotesChips(r, scope) {
    var query = scope ? state.searchQueries[scope] : '';
    var lines = CONSTANTS.NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(r, cat);
      if (!val) return '';
      return '<div class="note-chip-line">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');
    var catMiniHtml = scope === 'main' ? renderCategoryMiniSummaryHtml(r) : '';
    if (!lines && !catMiniHtml) return '';
    return '<div class="m-locked-notes">' + lines + catMiniHtml + '</div>';
  }

  function renderNotesEditors(scope, r, idx) {
    var idxAttr = scope === 'main' ? 'data-idx' : 'data-sim-idx';
    var fieldAttr = scope === 'main' ? 'data-field' : 'data-sim-field';
    var disAttr = r.locked ? ' disabled' : '';

    return CONSTANTS.NOTE_CATEGORIES.map(function (cat) {
      var val = r[cat.field] || '';
      var items = getRowSubItems(r, cat.itemsField);
      var subTotal = sumSubItems(items);
      var canParse = !r.locked && items.length === 0 && canParseNoteToSubItems(val);

      var itemsHtml = items.length
        ? '<div class="subitems-list">' + items.map(function (it, itIdx) {
            return '<div class="subitem-row">' +
              '<input class="subitem-input" type="text" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" data-subitem-prop="label" value="' + esc(it.label || '') + '" placeholder="תיאור"' + disAttr + '/>' +
              '<input class="subitem-input num" dir="ltr" type="text" inputmode="decimal" data-math-cell="1" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" data-subitem-prop="amount" value="' + (Number(it.amount) || 0) + '" placeholder="₪"' + disAttr + '/>' +
              (r.locked ? '' : '<button type="button" class="btn subitem-btn" data-subitem-del="1" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" aria-label="מחק פריט">✕</button>') +
            '</div>';
          }).join('') + '</div>'
        : '';

      var addRowHtml = r.locked ? '' :
        '<div class="subitem-add-row">' +
          '<input class="subitem-input" type="text" data-subadd-label="1" data-subadd-scope="' + scope + '" data-subadd-row="' + idx + '" data-subadd-cat="' + cat.valueField + '" placeholder="' + esc(cat.itemPlaceholder) + '"/>' +
          '<input class="subitem-input num" dir="ltr" type="text" inputmode="decimal" data-math-cell="1" data-subadd-amount="1" data-subadd-scope="' + scope + '" data-subadd-row="' + idx + '" data-subadd-cat="' + cat.valueField + '" placeholder="₪ / חישוב"/>' +
          '<button type="button" class="btn btn-primary subitem-btn" data-subadd-btn="1" data-subadd-scope="' + scope + '" data-subadd-row="' + idx + '" data-subadd-cat="' + cat.valueField + '" title="הוסף שורה לחישוב אוטומטי">+</button>' +
        '</div>';

      var parseBtnHtml = canParse
        ? '<button type="button" class="btn btn-outlined parse-note-btn" data-parse-note="1" data-parse-scope="' + scope + '" data-parse-row="' + idx + '" data-parse-cat="' + cat.valueField + '">✨ פצל הערה לפריטים אוטומטיים</button>'
        : '';

      return '<div class="note-editor-card">' +
        '<div class="note-editor-head">' +
          '<span class="note-editor-head-title">' +
            '<span class="dot" style="background:' + cat.dot + ';"></span>' +
            '<span>' + cat.label + '</span>' +
          '</span>' +
          (items.length > 0 ? '<span class="note-tag num" style="color:var(--primary);">∑ ' + fmt(subTotal) + '</span>' : '') +
        '</div>' +
        itemsHtml +
        addRowHtml +
        parseBtnHtml +
        '<textarea class="note-textarea" rows="1" ' + idxAttr + '="' + idx + '" ' + fieldAttr + '="' + cat.field + '" placeholder="' + cat.placeholder + '"' + disAttr + '>' + esc(val) + '</textarea>' +
      '</div>';
    }).join('');
  }

  function renderMobileNotesBox(scope, r, idx, isOpen) {
    var key = getRowKey(r, idx);
    var query = state.searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var detailCount = countRowDetails(r);
    var badgeText = detailCount > 0 ? (detailCount + ' פריטים/הערות') : 'ללא פירוט';
    var previewLines = !isOpen ? CONSTANTS.NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(r, cat);
      if (!val) return '';
      return '<div class="note-chip-line" ' + attrToggle + ' data-focus-subcat="' + cat.valueField + '" data-row-idx="' + idx + '">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('') : '';

    return '<div class="m-notes-box">' +
      '<div class="between">' +
        '<div class="row" style="gap:6px;">' +
          '<span class="m-field-label" style="font-size:12px;">פירוט שורות והערות</span>' +
          '<span class="note-tag">' + badgeText + '</span>' +
        '</div>' +
        '<button type="button" class="btn btn-outlined notes-toggle-btn" ' + attrToggle + '>' + (isOpen ? 'סגור ▴' : 'פירוט נפרד ▾') + '</button>' +
      '</div>' +
      previewLines +
      (isOpen ? '<div class="m-notes-editors">' + renderNotesEditors(scope, r, idx) + '</div>' : '') +
    '</div>';
  }

  function refreshNotesPreviewInPlace(scope, row, idx) {
    var key = getRowKey(row, idx);
    var query = state.searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var linesHtml = CONSTANTS.NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(row, cat);
      if (!val) return '';
      return '<div class="note-chip-line" ' + attrToggle + ' data-focus-subcat="' + cat.valueField + '" data-row-idx="' + idx + '">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');

    var escapedKey = cssEscapeValue(key);
    var tbody = document.getElementById('mainTableBody');
    if (tbody) {
      var toggleBtn = tbody.querySelector('button[data-toggle-notes="' + scope + '"][data-row-key="' + escapedKey + '"]');
      if (toggleBtn && toggleBtn.parentElement) {
        var wrap = toggleBtn.parentElement;
        var existingList = wrap.querySelector('.notes-preview-list');
        if (linesHtml) {
          if (!existingList) {
            existingList = document.createElement('div');
            existingList.className = 'notes-preview-list';
            wrap.insertBefore(existingList, toggleBtn);
          }
          existingList.innerHTML = linesHtml;
        } else if (existingList) {
          existingList.remove();
        }
      }
    }

    var mobile = document.getElementById('mainMobileList');
    if (mobile) {
      var mBtn = mobile.querySelector('button[data-toggle-notes="' + scope + '"][data-row-key="' + escapedKey + '"]');
      var box = mBtn && mBtn.closest ? mBtn.closest('.m-notes-box') : null;
      if (box) {
        var detailCount = countRowDetails(row);
        var badge = box.querySelector('.note-tag');
        if (badge) badge.textContent = detailCount > 0 ? (detailCount + ' פריטים/הערות') : 'ללא פירוט';
      }
    }
  }

  function captureFocusedField() {
    var el = document.activeElement;
    if (!el || !el.dataset) return null;
    var container = el.closest ? el.closest('#mainTableBody, #mainMobileList') : null;
    if (!container) return null;
    var selStart = null;
    var selEnd = null;
    try {
      if (typeof el.selectionStart === 'number') selStart = el.selectionStart;
      if (typeof el.selectionEnd === 'number') selEnd = el.selectionEnd;
    } catch (e) {}
    if (el.dataset.field != null) {
      return {
        kind: 'cell',
        containerId: container.id,
        idx: el.dataset.idx,
        field: el.dataset.field,
        selStart: selStart,
        selEnd: selEnd
      };
    }
    if (el.dataset.subitemProp != null) {
      return {
        kind: 'subitem',
        containerId: container.id,
        scope: el.dataset.subitemScope,
        row: el.dataset.subitemRow,
        cat: el.dataset.subitemCat,
        itemIdx: el.dataset.subitemIdx,
        prop: el.dataset.subitemProp,
        selStart: selStart,
        selEnd: selEnd
      };
    }
    return null;
  }

  function restoreFocusedField(meta) {
    if (!meta) return;
    var container = document.getElementById(meta.containerId);
    if (!container) return;
    var selector = meta.kind === 'subitem'
      ? '[data-subitem-scope="' + meta.scope + '"][data-subitem-row="' + meta.row + '"][data-subitem-cat="' + meta.cat + '"][data-subitem-idx="' + meta.itemIdx + '"][data-subitem-prop="' + meta.prop + '"]'
      : '[data-idx="' + meta.idx + '"][data-field="' + meta.field + '"]';
    var target = container.querySelector(selector);
    if (target && typeof target.focus === 'function') {
      target.focus();
      if (meta.selStart != null && typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(meta.selStart, meta.selEnd != null ? meta.selEnd : meta.selStart); } catch (e) {}
      }
    }
  }

  function renderDesktopCatCell(scope, r, idx, valueField, itemsField, extraRightHtml) {
    var items = getRowSubItems(r, itemsField);
    var key = getRowKey(r, idx);
    if (items.length > 0) {
      var title = 'מחושב אוטומטית מ-' + items.length + ' פריטים — לחץ לעריכת הפירוט';
      return '<div>' +
        '<input class="cell-input cell-input-auto" dir="ltr" type="text" readonly data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '" value="' + (Number(r[valueField]) || 0) + '" title="' + esc(title) + '"/>' +
        '<button type="button" class="subitems-pill-btn" data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '">∑ ' + items.length + ' פריטים</button>' +
      '</div>';
    }
    var inp = '<input class="cell-input" dir="ltr" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="' + valueField + '" value="' + (Number(r[valueField]) || 0) + '" title="ניתן להקליד גם חישוב (למשל 1200+500)"/>';
    if (extraRightHtml) {
      return '<div class="row" style="flex-wrap:nowrap;">' + inp + extraRightHtml + '</div>';
    }
    return inp;
  }

  function renderMobileCatField(scope, r, idx, label, valueField, itemsField) {
    var items = getRowSubItems(r, itemsField);
    var key = getRowKey(r, idx);
    if (items.length > 0) {
      return '<div class="m-field">' +
        '<div class="between" style="gap:4px;"><label class="m-field-label">' + label + '</label>' +
          '<button type="button" class="subitems-pill-btn" style="margin-top:0;" data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '">∑ ' + items.length + ' פריטים</button>' +
        '</div>' +
        '<input class="m-field-input m-field-input-auto" dir="ltr" type="text" readonly data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '" value="' + (Number(r[valueField]) || 0) + '"/>' +
      '</div>';
    }
    return '<div class="m-field"><label class="m-field-label">' + label + '</label>' +
      '<input class="m-field-input" dir="ltr" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="' + valueField + '" value="' + (Number(r[valueField]) || 0) + '"/>' +
    '</div>';
  }

  function renderEndBalanceMetaHtml(scope, r, idx, safetyCushion) {
    var tags = [];
    if (r.endBalance < 0) {
      tags.push('<span class="end-alert-pill is-danger">🔴 מינוס</span>');
    } else if (safetyCushion > 0 && r.endBalance < safetyCushion) {
      tags.push('<span class="end-alert-pill is-warn" title="נמוך ב-' + esc(fmt(safetyCushion - r.endBalance)) + ' מכרית הביטחון">🛡️ מתחת לכרית</span>');
    }
    if (r.isManualEndBalance && r.manualGap !== 0) {
      var isNeg = r.manualGap < 0;
      var cls = isNeg ? 'is-neg' : 'is-pos';
      var diffAbs = fmt(Math.abs(r.manualGap));
      var tip = isNeg
        ? ('יתרה ידנית נמוכה ב-' + diffAbs + ' מהחישוב (' + fmt(r.calcEndBalance) + ') — כנראה הוצאה שלא נרשמה')
        : ('יתרה ידנית גבוהה ב-' + diffAbs + ' מהחישוב (' + fmt(r.calcEndBalance) + ') — כנראה הכנסה שלא נרשמה');
      if (r.locked) {
        tags.push('<span class="gap-pill ' + cls + '" title="' + esc(tip) + '">פער: ' + fmtSigned(r.manualGap) + '</span>');
      } else {
        tags.push('<button type="button" class="gap-pill ' + cls + '" data-reconcile-gap="' + scope + '" data-gap-idx="' + idx + '" title="' + esc(tip + ' · לחץ להשלמת הפער אוטומטית') + '">פער: ' + fmtSigned(r.manualGap) + '</button>');
      }
    }
    return tags.length ? '<div class="end-meta-row">' + tags.join('') + '</div>' : '';
  }

  function reconcileManualGap(scope, idx) {
    var payload = state.appPayload;
    var rows = payload.mainData.v2Rows;
    var loans = payload.mainData.v2Loans;
    var startBal = payload.mainData.v2StartBalance;
    var novAdj = payload.mainData.v2NovRoundingAdj != null ? Number(payload.mainData.v2NovRoundingAdj) : 0;
    var row = rows[idx];
    if (!row || row.locked) return;

    var series = computeSeries(startBal, rows, novAdj, loans);
    var comp = series.rows[idx];
    if (!comp || !comp.isManualEndBalance || comp.manualGap === 0) return;

    var targetRowId = row.id;
    var gap = comp.manualGap;
    var absGap = Math.abs(gap);
    var isNeg = gap < 0;
    var targetCat = isNeg ? getCategoryByValueField('special') : getCategoryByValueField('income');
    if (!targetCat) return;

    var desc = isNeg
      ? ('נוסיף ' + fmt(absGap) + ' ל"הוצאות מיוחדות" (כפריט "השלמת פער") ונחזיר את היתרה לחישוב אוטומטי — יתרת סוף ' + (row.month || 'החודש') + ' תישאר בדיוק ' + fmt(comp.endBalance) + '.')
      : ('נוסיף ' + fmt(absGap) + ' ל"הכנסות צפויות" (כפריט "השלמת פער", בלי לשנות את סכום ההשקעה) ונחזיר את היתרה לחישוב אוטומטי — יתרת סוף ' + (row.month || 'החודש') + ' תישאר בדיוק ' + fmt(comp.endBalance) + '.');

    openConfirmModal('השלמת פער לא מוסבר (' + fmtSignedPlain(gap) + ')', desc, 'השלם פער', function () {
      // Re-lookup live row by immutable ID in case a realtime Firestore snapshot arrived while modal was open
      var liveMain = state.appPayload && state.appPayload.mainData;
      var liveRows = (liveMain && liveMain.v2Rows) || [];
      var liveIdx = -1;
      for (var li = 0; li < liveRows.length; li++) {
        if (liveRows[li] && liveRows[li].id === targetRowId) { liveIdx = li; break; }
      }
      var liveRow = liveIdx >= 0 ? liveRows[liveIdx] : null;
      if (!liveRow || liveRow.locked) return;

      var liveNovAdj = liveMain.v2NovRoundingAdj != null ? Number(liveMain.v2NovRoundingAdj) : 0;
      var liveSeries = computeSeries(liveMain.v2StartBalance, liveRows, liveNovAdj, liveMain.v2Loans);
      var liveComp = liveSeries.rows[liveIdx];
      if (!liveComp || !liveComp.isManualEndBalance || liveComp.manualGap === 0) return;
      var liveGap = liveComp.manualGap;
      var liveAbsGap = Math.abs(liveGap);
      var liveCat = liveGap < 0 ? getCategoryByValueField('special') : getCategoryByValueField('income');
      if (!liveCat) return;

      pushUndo('main', 'השלמת פער ב-' + (liveRow.month || 'חודש'));
      var existingItems = getRowSubItems(liveRow, liveCat.itemsField);
      var existingVal = Math.max(0, Math.round(Number(liveRow[liveCat.valueField]) || 0));
      var prevInvest = Number(liveRow.invest) || 0;

      if (existingItems.length > 0 || existingVal === 0) {
        if (!Array.isArray(liveRow[liveCat.itemsField])) liveRow[liveCat.itemsField] = [];
        liveRow[liveCat.itemsField].push({
          id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          label: 'השלמת פער',
          amount: liveAbsGap
        });
      } else {
        var existingComment = String(liveRow[liveCat.field] || '').trim();
        var existingLbl = existingComment && existingComment.length <= 42
          ? existingComment
          : (liveCat.valueField === 'income' ? 'הכנסה קיימת' : 'סכום קודם');
        if (existingComment && existingComment.length <= 42) liveRow[liveCat.field] = '';
        liveRow[liveCat.itemsField] = [
          { id: 'it-' + Date.now() + '-a-' + Math.random().toString(36).slice(2, 5), label: existingLbl, amount: existingVal },
          { id: 'it-' + Date.now() + '-b-' + Math.random().toString(36).slice(2, 5), label: 'השלמת פער', amount: liveAbsGap }
        ];
      }

      var newTotal = sumSubItems(liveRow[liveCat.itemsField]);
      liveRow[liveCat.valueField] = newTotal;
      if (liveCat.valueField === 'income') {
        liveRow.invest = prevInvest;
        liveRow.investPct = newTotal > 0 ? Math.min(100, Math.max(0, Math.round((prevInvest / newTotal) * 100))) : 0;
      }

      delete liveRow.manualEndBalance;
      state.expandedNotes.main[getRowKey(liveRow, liveIdx)] = true;

      onMainDataChanged();
      if (BudgetApp.renderMain) BudgetApp.renderMain();
      if (BudgetApp.persistState) BudgetApp.persistState();
      showToast('הפער הושלם ב-' + (liveRow.month || 'חודש') + ' ✓', '↶ בטל', performUndo);
    }, { tone: 'primary' });
  }

  function getOngoingModeLabel(ongoingVal) {
    var presets = getOngoingPresets();
    if (Number(ongoingVal) === presets[0].amount) return presets[0].label;
    if (Number(ongoingVal) === presets[1].amount) return presets[1].label;
    return 'מותאם';
  }

  function updateSearchStatusBar(scope, shownCount, totalCount) {
    var q = String(state.searchQueries[scope] || '').trim();
    var bar = document.getElementById('mainSearchStatus');
    var clr = document.getElementById('mainSearchClear');
    if (clr) clr.classList.toggle('hidden', !q);
    if (!bar) return;
    if (!q) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = '<span>מציג <strong>' + shownCount + '</strong> מתוך <strong>' + totalCount + '</strong> חודשים עבור "' + esc(q) + '"</span>' +
      '<button type="button" class="btn btn-outlined" style="padding:3px 10px;min-height:0;font-size:11px;" data-clear-search="' + scope + '">נקה סינון</button>';
  }

  // ==================== SHARED SUB-ITEMS INTERACTION HELPERS ====================
  function getScopeRows() {
    return state.appPayload.mainData.v2Rows;
  }

  function commitScopeMutation() {
    onMainDataChanged();
    if (BudgetApp.renderMain) BudgetApp.renderMain();
    if (BudgetApp.persistState) BudgetApp.persistState();
  }

  function openSubItemsDrawerFor(scope, rowKey, rowIdx, catValueField, sourceEl) {
    // Capture container ID BEFORE renderMain() detaches sourceEl from the DOM (fixes mobile focus!)
    var containerId = (sourceEl && sourceEl.closest && sourceEl.closest('#mainMobileList'))
      ? 'mainMobileList'
      : 'mainTableBody';
    state.expandedNotes.main[rowKey] = true;
    if (BudgetApp.renderMain) BudgetApp.renderMain();
    var container = document.getElementById(containerId);
    if (!container) return;
    var target = container.querySelector('[data-subadd-label="1"][data-subadd-scope="' + scope + '"][data-subadd-row="' + rowIdx + '"][data-subadd-cat="' + catValueField + '"]');
    if (target && typeof target.focus === 'function') target.focus();
  }

  function addSubItemFromDrawer(scope, rowIdx, catValueField, triggerEl) {
    var rows = getScopeRows(scope);
    var row = rows[rowIdx];
    var cat = getCategoryByValueField(catValueField);
    if (!row || row.locked || !cat) return;

    var addRowEl = triggerEl && triggerEl.closest ? triggerEl.closest('.subitem-add-row') : null;
    if (!addRowEl) return;
    var labelEl = addRowEl.querySelector('[data-subadd-label="1"]');
    var amtEl = addRowEl.querySelector('[data-subadd-amount="1"]');
    var label = labelEl ? labelEl.value.trim() : '';
    var rawAmt = amtEl ? amtEl.value.trim() : '';
    var parsedAmt = rawAmt !== '' ? parseMathAmount(rawAmt) : null;
    if (rawAmt !== '' && !parsedAmt) {
      showToast('סכום או ביטוי לא תקין — הזן מספר או חישוב (למשל 120+80)');
      if (amtEl) amtEl.focus();
      return;
    }
    var amount = parsedAmt ? Math.max(0, parsedAmt.value) : 0;

    if (!label && amount <= 0) {
      if (labelEl) labelEl.focus();
      return;
    }

    pushUndo(scope, 'הוספת פריט ל' + cat.label);
    if (!Array.isArray(row[cat.itemsField])) row[cat.itemsField] = [];
    row[cat.itemsField].push({
      id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      label: label || 'פריט',
      amount: amount
    });
    syncRowCategoryFromSubItems(row, cat);

    var container = addRowEl.closest('#mainTableBody, #mainMobileList');
    var containerId = container ? container.id : 'mainTableBody';
    commitScopeMutation(scope);

    var afterContainer = document.getElementById(containerId);
    var nextLabelEl = afterContainer && afterContainer.querySelector('[data-subadd-label="1"][data-subadd-scope="' + scope + '"][data-subadd-row="' + rowIdx + '"][data-subadd-cat="' + catValueField + '"]');
    if (nextLabelEl && typeof nextLabelEl.focus === 'function') nextLabelEl.focus();

    if (parsedAmt && parsedAmt.wasExpression) {
      showToast(parsedAmt.raw + ' = ' + fmt(parsedAmt.value));
    }
  }

  function handleSharedSubItemChange(e) {
    var el = e.target;
    if (!el || !el.dataset || el.dataset.subitemProp == null) return false;
    var scope = el.dataset.subitemScope;
    var rowIdx = Number(el.dataset.subitemRow);
    var catValueField = el.dataset.subitemCat;
    var itemIdx = Number(el.dataset.subitemIdx);
    var prop = el.dataset.subitemProp;
    var rows = getScopeRows(scope);
    var row = rows[rowIdx];
    var cat = getCategoryByValueField(catValueField);
    if (!row || row.locked || !cat) return true;
    var items = getRowSubItems(row, cat.itemsField);
    var item = items[itemIdx];
    if (!item) return true;

    if (prop === 'amount') {
      var rawAmt = String(el.value || '').trim();
      var parsed = rawAmt === '' ? { value: 0, wasExpression: false, raw: '' } : parseMathAmount(rawAmt);
      if (!parsed) {
        el.value = String(Number(item.amount) || 0);
        showToast('סכום לא תקין — הערך הקודם נשמר');
        return true;
      }
      pushUndo(scope, 'עריכת פריט ב' + cat.label);
      var amt = Math.max(0, parsed.value);
      item.amount = amt;
      if (parsed.wasExpression) {
        showToast(parsed.raw + ' = ' + fmt(amt));
      }
    } else if (prop === 'label') {
      pushUndo(scope, 'עריכת פריט ב' + cat.label);
      item.label = el.value;
    }
    syncRowCategoryFromSubItems(row, cat);
    commitScopeMutation(scope);
    return true;
  }

  function handleSharedSubItemClick(e) {
    var openEl = e.target.closest ? e.target.closest('[data-open-subitems]') : null;
    if (openEl) {
      openSubItemsDrawerFor(
        openEl.dataset.openSubitems,
        openEl.dataset.rowKey,
        Number(openEl.dataset.rowIdx),
        openEl.dataset.subcat,
        openEl
      );
      return true;
    }

    var addBtn = e.target.closest ? e.target.closest('[data-subadd-btn="1"]') : null;
    if (addBtn) {
      addSubItemFromDrawer(
        addBtn.dataset.subaddScope,
        Number(addBtn.dataset.subaddRow),
        addBtn.dataset.subaddCat,
        addBtn
      );
      return true;
    }

    var delBtn = e.target.closest ? e.target.closest('[data-subitem-del="1"]') : null;
    if (delBtn) {
      var scope = delBtn.dataset.subitemScope;
      var rowIdx = Number(delBtn.dataset.subitemRow);
      var catValueField = delBtn.dataset.subitemCat;
      var itemIdx = Number(delBtn.dataset.subitemIdx);
      var rows = getScopeRows(scope);
      var row = rows[rowIdx];
      var cat = getCategoryByValueField(catValueField);
      if (!row || row.locked || !cat) return true;
      var items = getRowSubItems(row, cat.itemsField);
      if (!items[itemIdx]) return true;
      pushUndo(scope, 'מחיקת פריט מ' + cat.label);
      items.splice(itemIdx, 1);
      syncRowCategoryFromSubItems(row, cat, scope, rowIdx);
      commitScopeMutation(scope);
      showToast('הפריט נמחק', '↶ בטל', performUndo);
      return true;
    }

    var parseBtn = e.target.closest ? e.target.closest('[data-parse-note="1"]') : null;
    if (parseBtn) {
      var pScope = parseBtn.dataset.parseScope;
      var pRowIdx = Number(parseBtn.dataset.parseRow);
      var pCatField = parseBtn.dataset.parseCat;
      var pRows = getScopeRows(pScope);
      var pRow = pRows[pRowIdx];
      var pCat = getCategoryByValueField(pCatField);
      if (!pRow || pRow.locked || !pCat) return true;
      var extracted = parseNoteIntoSubItems(pRow[pCat.field]);
      if (!extracted.length) return true;
      pushUndo(pScope, 'פיצול הערה לפריטים');
      pRow[pCat.itemsField] = extracted;
      pRow[pCat.field] = '';
      syncRowCategoryFromSubItems(pRow, pCat, pScope, pRowIdx);
      commitScopeMutation(pScope);
      showToast('נוצרו ' + extracted.length + ' פריטים (' + fmt(sumSubItems(extracted)) + ')', '↶ בטל', performUndo);
      return true;
    }

    return false;
  }

  function handleTableKeydown(e) {
    if (e.key !== 'Enter') return;
    var el = e.target;
    if (!el || !el.dataset) return;

    if (el.dataset.subaddLabel === '1' || el.dataset.subaddAmount === '1') {
      e.preventDefault();
      addSubItemFromDrawer(el.dataset.subaddScope, Number(el.dataset.subaddRow), el.dataset.subaddCat, el);
      return;
    }

    if (el.dataset.mathCell === '1') {
      e.preventDefault();
      el.blur();
    }
  }

  // ==================== EXPORT TO NAMESPACE ====================
  BudgetApp.CONSTANTS = CONSTANTS;
  BudgetApp.state = state;

  BudgetApp.safeSessGet = safeSessGet;
  BudgetApp.safeSessSet = safeSessSet;
  BudgetApp.safeSessDel = safeSessDel;
  BudgetApp.safeLocGet = safeLocGet;
  BudgetApp.safeLocSet = safeLocSet;
  BudgetApp.safeLocDel = safeLocDel;
  BudgetApp.clone = clone;
  BudgetApp.fmt = fmt;
  BudgetApp.fmtSigned = fmtSigned;
  BudgetApp.fmtSignedPlain = fmtSignedPlain;
  BudgetApp.esc = esc;
  BudgetApp.safeHttpsUrl = safeHttpsUrl;
  BudgetApp.cssEscapeValue = cssEscapeValue;
  BudgetApp.highlightMatch = highlightMatch;

  BudgetApp.ICONS = ICONS;
  BudgetApp.M3_SHAPES = M3_SHAPES;
  BudgetApp.getEffectiveTheme = getEffectiveTheme;
  BudgetApp.getEffectivePalette = getEffectivePalette;
  BudgetApp.applyTheme = applyTheme;
  BudgetApp.applyPalette = applyPalette;
  BudgetApp.cyclePalette = cyclePalette;
  BudgetApp.renderPalettePickerInModal = renderPalettePickerInModal;
  BudgetApp.hideToast = hideToast;
  BudgetApp.showToast = showToast;
  BudgetApp.openModalA11y = openModalA11y;
  BudgetApp.closeModalA11y = closeModalA11y;
  BudgetApp.hasOpenModal = hasOpenModal;
  BudgetApp.openConfirmModal = openConfirmModal;
  BudgetApp.closeConfirmModal = closeConfirmModal;

  BudgetApp.getRowInvestPct = getRowInvestPct;
  BudgetApp.getOngoingPresets = getOngoingPresets;
  BudgetApp.normalizeLoansList = normalizeLoansList;
  BudgetApp.ensureMainSettings = ensureMainSettings;
  BudgetApp.createDefaultGeneralNotes = createDefaultGeneralNotes;
  BudgetApp.ensurePayloadIntegrity = ensurePayloadIntegrity;
  BudgetApp.sanitizeImportedPayload = sanitizeImportedPayload;
  BudgetApp.createDefaultPayload = createDefaultPayload;
  BudgetApp.loadLocalPayload = loadLocalPayload;
  BudgetApp.onMainDataChanged = onMainDataChanged;

  BudgetApp.makeHistorySnapshot = makeHistorySnapshot;
  BudgetApp.pushUndo = pushUndo;
  BudgetApp.pushPreCapturedUndo = pushPreCapturedUndo;
  BudgetApp.clearHistory = clearHistory;
  BudgetApp.updateHistoryButtons = updateHistoryButtons;
  BudgetApp.performUndo = performUndo;
  BudgetApp.performRedo = performRedo;

  BudgetApp.parseMathAmount = parseMathAmount;
  BudgetApp.getCategoryByValueField = getCategoryByValueField;
  BudgetApp.getRowSubItems = getRowSubItems;
  BudgetApp.applyCategoryTargetToRow = applyCategoryTargetToRow;
  BudgetApp.sumSubItems = sumSubItems;
  BudgetApp.formatSubItemsSummary = formatSubItemsSummary;
  BudgetApp.parseNoteIntoSubItems = parseNoteIntoSubItems;
  BudgetApp.canParseNoteToSubItems = canParseNoteToSubItems;
  BudgetApp.syncRowCategoryFromSubItems = syncRowCategoryFromSubItems;

  BudgetApp.getLoanInstallmentSchedule = getLoanInstallmentSchedule;
  BudgetApp.buildLoanMaps = buildLoanMaps;
  BudgetApp.computeSeries = computeSeries;
  BudgetApp.parseMonthMeta = parseMonthMeta;
  BudgetApp.findCurrentMonthIndex = findCurrentMonthIndex;
  BudgetApp.inferRowYears = inferRowYears;
  BudgetApp.filterComputedSeriesByRange = filterComputedSeriesByRange;
  BudgetApp.suggestNextMonthName = suggestNextMonthName;
  BudgetApp.buildNewRowFromPrevious = buildNewRowFromPrevious;
  BudgetApp.rowMatchesSearch = rowMatchesSearch;
  BudgetApp.isRowNonEmpty = isRowNonEmpty;

  BudgetApp.kpiCard = kpiCard;
  BudgetApp.getRowKey = getRowKey;
  BudgetApp.isRowNotesExpanded = isRowNotesExpanded;
  BudgetApp.areAllNotesExpanded = areAllNotesExpanded;
  BudgetApp.updateToggleAllNotesBtn = updateToggleAllNotesBtn;
  BudgetApp.toggleAllNotesForScope = toggleAllNotesForScope;
  BudgetApp.isCommentField = isCommentField;
  BudgetApp.getCategoryPreviewText = getCategoryPreviewText;
  BudgetApp.countRowDetails = countRowDetails;
  BudgetApp.renderNotesPreviewCell = renderNotesPreviewCell;
  BudgetApp.renderLockedNotesChips = renderLockedNotesChips;
  BudgetApp.renderNotesEditors = renderNotesEditors;
  BudgetApp.renderMobileNotesBox = renderMobileNotesBox;
  BudgetApp.refreshNotesPreviewInPlace = refreshNotesPreviewInPlace;
  BudgetApp.captureFocusedField = captureFocusedField;
  BudgetApp.restoreFocusedField = restoreFocusedField;
  BudgetApp.renderDesktopCatCell = renderDesktopCatCell;
  BudgetApp.renderMobileCatField = renderMobileCatField;
  BudgetApp.renderEndBalanceMetaHtml = renderEndBalanceMetaHtml;
  BudgetApp.reconcileManualGap = reconcileManualGap;
  BudgetApp.getOngoingModeLabel = getOngoingModeLabel;
  BudgetApp.updateSearchStatusBar = updateSearchStatusBar;

  BudgetApp.getScopeRows = getScopeRows;
  BudgetApp.commitScopeMutation = commitScopeMutation;
  BudgetApp.openSubItemsDrawerFor = openSubItemsDrawerFor;
  BudgetApp.addSubItemFromDrawer = addSubItemFromDrawer;
  BudgetApp.handleSharedSubItemChange = handleSharedSubItemChange;
  BudgetApp.handleSharedSubItemClick = handleSharedSubItemClick;
  BudgetApp.isMobileViewport = isMobileViewport;
  BudgetApp.roundPct1 = roundPct1;
  BudgetApp.roundSignedPct1 = roundSignedPct1;
  BudgetApp.formatPct = formatPct;
  BudgetApp.getRowCategoryBreakdown = getRowCategoryBreakdown;
  BudgetApp.renderCategoryMiniSummaryHtml = renderCategoryMiniSummaryHtml;
  BudgetApp.handleTableKeydown = handleTableKeydown;
})();

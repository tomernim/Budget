(function () {
  'use strict';

  var STORAGE_KEY = 'budget_v2_account_state_v2';
  var FIREBASE_CFG_STORAGE_KEY = 'budget_v2_firebase_config';
  var LOCAL_ONLY_KEY = 'budget_v2_local_only_mode';
  var THEME_KEY = 'budget_v2_theme';
  var CHART_MODE_KEY = 'budget_v2_chart_mode';
  var CLIENT_ID_KEY = 'budget_v2_client_id';

  var HEBREW_MONTHS = [
    'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
    'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
  ];

  var DEFAULT_ONGOING_PRESETS = [
    { label: 'בסיסי', amount: 1600 },
    { label: 'מורחב', amount: 3200 }
  ];

  var DEFAULT_MAIN_DATA = {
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
    v2Goals: [],
    v2GoalsCollapsed: false
  };

  var GOAL_ICONS = ['🎯', '✈️', '🎿', '🏖️', '🛡️', '🚗', '🏠', '💻', '🎓', '🎁'];

  var NOTE_CATEGORIES = [
    { field: 'incomeComment', itemsField: 'incomeItems', valueField: 'income', label: 'הכנסות', short: 'הכנסות', dot: 'var(--c1)', placeholder: 'הערה חופשית להכנסות...', itemPlaceholder: 'לדוגמה: משכורת / אבטחה' },
    { field: 'ongoingComment', itemsField: 'ongoingItems', valueField: 'ongoing', label: 'הוצאות שוטפות', short: 'שוטפות', dot: 'var(--c4)', placeholder: 'הערה חופשית לשוטפות...', itemPlaceholder: 'לדוגמה: אוכל / בילויים' },
    { field: 'specialComment', itemsField: 'specialItems', valueField: 'special', label: 'הוצאות מיוחדות', short: 'מיוחדות', dot: 'var(--c3)', placeholder: 'הערה חופשית למיוחדות...', itemPlaceholder: 'לדוגמה: טיסה / סקי' }
  ];

  // Safe storage helpers
  function safeSessGet(k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } }
  function safeSessSet(k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) {} }
  function safeSessDel(k) { try { window.sessionStorage.removeItem(k); } catch (e) {} }
  function safeLocGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function safeLocSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  function safeLocDel(k) { try { window.localStorage.removeItem(k); } catch (e) {} }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString('he-IL') + '\u00A0₪'; }

  function fmtSigned(n) {
    var val = Math.round(Number(n) || 0);
    return '<bdi dir="ltr" class="num nowrap">' + (val >= 0 ? '+' : '-') + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪</bdi>';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightMatch(text, query) {
    var safeText = esc(text);
    var q = String(query || '').trim();
    if (!q) return safeText;
    var escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safeText.replace(new RegExp('(' + escapedQ + ')', 'gi'), '<mark class="search-highlight">$1</mark>');
    } catch (e) {
      return safeText;
    }
  }

  // Runtime state
  var activeTab = 'main';
  var undoStacks = { main: [], simulator: [] };
  var redoStacks = { main: [], simulator: [] };
  var expandedNotes = { main: {}, simulator: {} };
  var expandedGoalItems = {};
  var searchQueries = { main: '', simulator: '' };
  var mainChartMode = safeLocGet(CHART_MODE_KEY) === 'stacked' ? 'stacked' : 'grouped';
  var isEditingStartBalance = false;
  var mainSliderUndoSnapshot = null;
  var simSliderUndoSnapshot = null;
  var simParamUndoSnapshot = null;

  // Firebase Auth & Firestore state
  var fbApp = null;
  var fbAuth = null;
  var fbDb = null;
  var currentUser = null;
  var firestoreUnsubscribe = null;
  var cloudSaveTimer = null;
  var isCloudRequestInFlight = false;
  var lastLocalSentToken = '';
  var pendingConfirmCallback = null;
  var toastTimer = null;
  var toastActionCallback = null;

  window.onerror = function (msg) {
    var label = document.getElementById('saveStatusText');
    var dot = document.getElementById('saveStatusDot');
    if (label) label.textContent = 'שגיאה: ' + msg;
    if (dot) dot.style.background = 'var(--error)';
  };

  // ==================== FIREBASE CONFIG & AUTH HELPERS ====================
  function isValidFirebaseConfig(cfg) {
    return !!(cfg && typeof cfg === 'object' && cfg.apiKey && cfg.authDomain && cfg.projectId);
  }

  function getFirebaseConfig() {
    if (isValidFirebaseConfig(window.FIREBASE_CONFIG)) {
      return window.FIREBASE_CONFIG;
    }
    try {
      var raw = safeLocGet(FIREBASE_CFG_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (isValidFirebaseConfig(parsed)) return parsed;
      }
    } catch (e) {}
    return null;
  }

  function parseFirebaseConfigInput(rawText) {
    var txt = String(rawText || '').trim();
    if (!txt) return null;
    try {
      var direct = JSON.parse(txt);
      if (isValidFirebaseConfig(direct)) return direct;
    } catch (e) {}

    // Support pasting JS snippet directly from Firebase Console (const firebaseConfig = { ... };)
    var keys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId'];
    var extracted = {};
    keys.forEach(function (k) {
      var m = txt.match(new RegExp('["\']?' + k + '["\']?\\s*:\\s*["\']([^"\']+)["\']'));
      if (m && m[1]) extracted[k] = m[1].trim();
    });
    return isValidFirebaseConfig(extracted) ? extracted : null;
  }

  function isLocalOnlyMode() {
    return safeLocGet(LOCAL_ONLY_KEY) === '1' || safeSessGet(LOCAL_ONLY_KEY) === '1';
  }

  function isCloudConfigured() {
    return !!(fbDb && currentUser);
  }

  function getClientId() {
    var cid = safeLocGet(CLIENT_ID_KEY);
    if (!cid) {
      cid = 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      safeLocSet(CLIENT_ID_KEY, cid);
    }
    return cid;
  }

  function updateHeaderConnectionSubtitle() {
    var sub = document.getElementById('headerSubtitle');
    var refreshBtn = document.getElementById('refreshCloudBtn');
    if (!sub) return;
    if (currentUser && fbDb) {
      var who = currentUser.displayName || currentUser.email || 'Google';
      sub.textContent = 'מסונכרן בזמן אמת ב-Firebase (' + who + ') · הסימולטור מבודד ואינו משנה את הדף הראשי';
      if (refreshBtn) refreshBtn.disabled = false;
    } else {
      sub.textContent = 'מצב מקומי בלבד (שמור בדפדפן) · ניתן להתחבר עם Google דרך ⚙️ הגדרות וגיבוי';
      if (refreshBtn) refreshBtn.disabled = true;
    }
  }

  // ==================== THEME TOGGLE ====================
  function getEffectiveTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  }

  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
      safeLocSet(THEME_KEY, theme);
    }
    var effective = getEffectiveTheme();
    var meta = document.getElementById('themeColorMeta');
    if (meta) meta.setAttribute('content', effective === 'dark' ? '#170b14' : '#b818c9');
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = effective === 'dark' ? '☀️' : '🌙';
      btn.title = effective === 'dark' ? 'עבור למצב בהיר' : 'עבור למצב כהה';
    }
  }

  // ==================== TOAST / SNACKBAR ====================
  function hideToast() {
    var bar = document.getElementById('toastBar');
    if (bar) bar.classList.add('hidden');
    toastActionCallback = null;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function showToast(message, actionLabel, onAction, durationMs) {
    var bar = document.getElementById('toastBar');
    var msgEl = document.getElementById('toastMessage');
    var btnEl = document.getElementById('toastActionBtn');
    if (!bar || !msgEl || !btnEl) return;

    if (toastTimer) clearTimeout(toastTimer);
    msgEl.textContent = message;
    if (actionLabel && typeof onAction === 'function') {
      btnEl.textContent = actionLabel;
      btnEl.classList.remove('hidden');
      toastActionCallback = onAction;
    } else {
      btnEl.classList.add('hidden');
      toastActionCallback = null;
    }
    bar.classList.remove('hidden');
    toastTimer = setTimeout(hideToast, durationMs || (actionLabel ? 6000 : 3200));
  }

  // ==================== CONFIRM MODAL ====================
  function openConfirmModal(title, bodyText, okLabel, onConfirm) {
    var modal = document.getElementById('confirmModal');
    document.getElementById('confirmModalTitle').textContent = title || 'אישור פעולה';
    document.getElementById('confirmModalBody').textContent = bodyText || '';
    document.getElementById('confirmOkBtn').textContent = okLabel || 'מחק';
    pendingConfirmCallback = onConfirm;
    modal.classList.remove('hidden');
  }

  function closeConfirmModal() {
    document.getElementById('confirmModal').classList.add('hidden');
    pendingConfirmCallback = null;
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
    var m = mainData || (appPayload && appPayload.mainData);
    var src = m && Array.isArray(m.ongoingPresets) && m.ongoingPresets.length >= 2 ? m.ongoingPresets : DEFAULT_ONGOING_PRESETS;
    return [
      { label: String(src[0].label || DEFAULT_ONGOING_PRESETS[0].label), amount: Math.max(0, Number(src[0].amount) || 0) },
      { label: String(src[1].label || DEFAULT_ONGOING_PRESETS[1].label), amount: Math.max(0, Number(src[1].amount) || 0) }
    ];
  }

  function ensureMainSettings(mainData) {
    if (!mainData || typeof mainData !== 'object') return mainData;
    (mainData.v2Rows || []).forEach(function (r, idx) {
      if (!r.id) r.id = 'r-' + idx + '-' + Date.now();
      r.investPct = getRowInvestPct(r);
    });
    if (!Array.isArray(mainData.v2Loans)) mainData.v2Loans = [];
    if (typeof mainData.v2LoansCollapsed !== 'boolean') mainData.v2LoansCollapsed = false;
    if (!Array.isArray(mainData.v2Goals)) mainData.v2Goals = [];
    if (typeof mainData.v2GoalsCollapsed !== 'boolean') mainData.v2GoalsCollapsed = false;
    mainData.v2Goals = mainData.v2Goals.filter(function (g) { return g && typeof g === 'object'; });
    mainData.v2Goals.forEach(function (g, idx) {
      if (!g.id) g.id = 'goal-' + idx + '-' + Date.now();
      if (!g.icon || typeof g.icon !== 'string') g.icon = '🎯';
      if (typeof g.name !== 'string') g.name = '';
      if (typeof g.note !== 'string') g.note = '';
      if (!Array.isArray(g.items)) g.items = [];
      g.items = g.items.filter(function (it) { return it && typeof it === 'object'; }).map(function (it, itIdx) {
        return {
          id: it.id || ('gi-' + idx + '-' + itIdx + '-' + Date.now()),
          label: typeof it.label === 'string' ? it.label : '',
          amount: Math.max(0, Math.round(Number(it.amount) || 0))
        };
      });
      g.target = Math.max(0, Math.round(Number(g.target) || 0));
      if (g.items.length > 0) {
        g.paid = Math.max(0, sumSubItems(g.items));
      } else {
        g.paid = Math.max(0, Math.round(Number(g.paid) || 0));
      }
    });
    if (!Array.isArray(mainData.ongoingPresets) || mainData.ongoingPresets.length < 2) {
      mainData.ongoingPresets = clone(DEFAULT_ONGOING_PRESETS);
    }
    return mainData;
  }

  function getFirstUnlockedRowId(rows) {
    if (!Array.isArray(rows) || !rows.length) return '';
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].locked) return rows[i].id || '';
    }
    return rows[0].id || '';
  }

  function getSimApplyStartIndex(simData) {
    var rows = (simData && simData.rows) || [];
    if (!rows.length) return 0;
    if (simData.applyFromRowId) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].id === simData.applyFromRowId) return i;
      }
    }
    for (var j = 0; j < rows.length; j++) {
      if (!rows[j].locked) return j;
    }
    return 0;
  }

  function createDefaultSimulatorFromMain(mainData) {
    ensureMainSettings(mainData);
    var rowsCopy = clone(mainData.v2Rows);
    return {
      startBalance: mainData.v2StartBalance,
      investPct: 40,
      autoSyncInvest: true,
      annualReturn: 7,
      horizonYears: 5,
      postJulyInvest: 3200,
      applyFromRowId: getFirstUnlockedRowId(rowsCopy),
      isCustomized: false,
      syncedFromMainAt: mainData.lastModifiedAt || new Date().toISOString(),
      rows: rowsCopy,
      loans: clone(mainData.v2Loans || []),
      loansCollapsed: !!mainData.v2LoansCollapsed
    };
  }

  function createDefaultGeneralNotes() {
    return { collapsed: false, freeText: '', items: [] };
  }

  function ensurePayloadIntegrity(payload) {
    if (!payload || typeof payload !== 'object') return createDefaultPayload();
    if (!payload.mainData || !Array.isArray(payload.mainData.v2Rows)) {
      payload.mainData = clone(DEFAULT_MAIN_DATA);
    }
    ensureMainSettings(payload.mainData);

    if (!payload.simulatorData || !Array.isArray(payload.simulatorData.rows)) {
      payload.simulatorData = createDefaultSimulatorFromMain(payload.mainData);
    } else {
      payload.simulatorData.rows.forEach(function (r, idx) {
        if (!r.id) r.id = 'sim-' + idx + '-' + Date.now();
        r.investPct = getRowInvestPct(r);
      });
      if (!Array.isArray(payload.simulatorData.loans)) {
        payload.simulatorData.loans = clone(payload.mainData.v2Loans || []);
      }
      if (typeof payload.simulatorData.loansCollapsed !== 'boolean') {
        payload.simulatorData.loansCollapsed = false;
      }
      if (!payload.simulatorData.applyFromRowId) {
        payload.simulatorData.applyFromRowId = getFirstUnlockedRowId(payload.simulatorData.rows);
      }
      if (typeof payload.simulatorData.isCustomized !== 'boolean') {
        payload.simulatorData.isCustomized = false;
      }
    }

    if (!payload.generalNotes || typeof payload.generalNotes !== 'object') {
      payload.generalNotes = createDefaultGeneralNotes();
    }
    if (typeof payload.generalNotes.freeText !== 'string') payload.generalNotes.freeText = '';
    if (!Array.isArray(payload.generalNotes.items)) payload.generalNotes.items = [];
    if (typeof payload.generalNotes.collapsed !== 'boolean') payload.generalNotes.collapsed = false;
    return payload;
  }

  function createDefaultPayload() {
    var mainCopy = clone(DEFAULT_MAIN_DATA);
    var now = new Date().toISOString();
    mainCopy.lastModifiedAt = now;
    return {
      version: 2,
      updatedAt: now,
      mainData: mainCopy,
      simulatorData: createDefaultSimulatorFromMain(mainCopy),
      generalNotes: createDefaultGeneralNotes()
    };
  }

  function loadLocalPayload() {
    try {
      var raw = safeLocGet(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows)) {
          return ensurePayloadIntegrity(parsed);
        }
      }
    } catch (e) {}
    return createDefaultPayload();
  }

  var appPayload = loadLocalPayload();

  // Sync simulator safely when main changes: keep synced only if user hasn't customized simulator
  function onMainDataChanged() {
    var now = new Date().toISOString();
    appPayload.mainData.lastModifiedAt = now;
    if (!appPayload.simulatorData || !appPayload.simulatorData.isCustomized) {
      appPayload.simulatorData = createDefaultSimulatorFromMain(appPayload.mainData);
    }
    updateSimulatorOutdatedIndicators();
  }

  function isSimulatorOutdated() {
    var s = appPayload.simulatorData;
    var m = appPayload.mainData;
    if (!s || !s.isCustomized || !m.lastModifiedAt) return false;
    if (!s.syncedFromMainAt) return true;
    return m.lastModifiedAt > s.syncedFromMainAt;
  }

  function updateSimulatorOutdatedIndicators() {
    var outdated = isSimulatorOutdated();
    var dot = document.getElementById('simOutdatedDot');
    var hint = document.getElementById('simOutdatedHint');
    if (dot) dot.classList.toggle('hidden', !outdated);
    if (hint) hint.classList.toggle('hidden', !outdated);
  }

  // ==================== FIREBASE AUTH & FIRESTORE REALTIME SYNC ====================
  function setSaveStatus(mode, text) {
    var dot = document.getElementById('saveStatusDot');
    var label = document.getElementById('saveStatusText');
    if (!dot || !label) return;
    if (mode === 'saving') {
      dot.style.background = 'var(--warning)';
      label.textContent = text || 'שומר ב-Firebase...';
    } else if (mode === 'saved') {
      dot.style.background = 'var(--success)';
      var t = new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
      label.textContent = text || (isCloudConfigured() ? ('נשמר ב-Firebase (' + t + ')') : ('נשמר מקומית (' + t + ')'));
    } else {
      dot.style.background = 'var(--error)';
      label.textContent = text || 'שגיאת סנכרון (נשמר מקומית)';
    }
  }

  function getUserBudgetDocRef(uid) {
    if (!fbDb || !uid) return null;
    return fbDb.collection('users').doc(uid).collection('budget').doc('main');
  }

  function detachFirestoreListener() {
    if (typeof firestoreUnsubscribe === 'function') {
      try { firestoreUnsubscribe(); } catch (e) {}
      firestoreUnsubscribe = null;
    }
  }

  function hasExistingLocalData() {
    try {
      var raw = safeLocGet(STORAGE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      return !!(parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows) && parsed.mainData.v2Rows.length > 0);
    } catch (e) {
      return false;
    }
  }

  function sanitizeForFirestore(payload) {
    // JSON round-trip strips undefined values (which Firestore rejects)
    return JSON.parse(JSON.stringify(payload));
  }

  function startFirestoreRealtimeSync(user) {
    detachFirestoreListener();
    var docRef = getUserBudgetDocRef(user.uid);
    if (!docRef) return;

    var isInitialSnapshot = true;
    setSaveStatus('saving', 'מתחבר ל-Firebase...');

    firestoreUnsubscribe = docRef.onSnapshot(
      function (snap) {
        if (!snap.exists) {
          isInitialSnapshot = false;
          // Auto-migrate existing browser data into Firestore on first sign-in!
          if (hasExistingLocalData()) {
            persistState();
            showToast('הנתונים הקיימים שלך הועברו אוטומטית ל-Firebase ✓');
          } else {
            persistState();
          }
          setSaveStatus('saved', 'מחובר ל-Firebase');
          return;
        }

        // Ignore local latency-compensated echoes while writing
        if (snap.metadata && snap.metadata.hasPendingWrites) {
          return;
        }

        var remote = snap.data();
        if (!remote || !remote.mainData || !Array.isArray(remote.mainData.v2Rows)) {
          isInitialSnapshot = false;
          setSaveStatus('saved', 'מחובר ל-Firebase');
          return;
        }

        var remoteToken = String(remote.syncToken || '');
        if (!isInitialSnapshot && remoteToken && remoteToken === lastLocalSentToken) {
          setSaveStatus('saved');
          return;
        }

        var refocus = captureFocusedField();
        appPayload = ensurePayloadIntegrity(remote);
        safeLocSet(STORAGE_KEY, JSON.stringify(appPayload));
        renderAll();
        restoreFocusedField(refocus);

        if (isInitialSnapshot) {
          isInitialSnapshot = false;
          setSaveStatus('saved', 'מסונכרן בזמן אמת');
        } else {
          setSaveStatus('saved', 'עודכן בזמן אמת');
          showToast('הנתונים עודכנו בזמן אמת ממכשיר אחר ✓');
        }
      },
      function (err) {
        var code = err && err.code ? err.code : '';
        if (code === 'permission-denied') {
          setSaveStatus('error', 'חסרה הרשאת Firestore (בדוק Security Rules)');
          showToast('שגיאת הרשאות ב-Firestore — ודא שפרסמת את ה-Security Rules');
        } else {
          setSaveStatus('error', 'שגיאת חיבור ל-Firebase (נשמר מקומית)');
        }
      }
    );
  }

  function persistState() {
    var cid = getClientId();
    var nextRev = (Number(appPayload.syncRev) || 0) + 1;
    var tok = cid + ':' + nextRev;
    appPayload.updatedAt = new Date().toISOString();
    appPayload.syncClientId = cid;
    appPayload.syncRev = nextRev;
    appPayload.syncToken = tok;
    safeLocSet(STORAGE_KEY, JSON.stringify(appPayload));

    if (!isCloudConfigured()) {
      setSaveStatus('saved');
      return;
    }

    lastLocalSentToken = tok;
    setSaveStatus('saving', 'שומר ב-Firebase...');
    if (cloudSaveTimer) clearTimeout(cloudSaveTimer);

    cloudSaveTimer = setTimeout(function () {
      cloudSaveTimer = null;
      var docRef = getUserBudgetDocRef(currentUser && currentUser.uid);
      if (!docRef) return;

      var snapshotToSend = sanitizeForFirestore(appPayload);
      isCloudRequestInFlight = true;
      docRef.set(snapshotToSend)
        .then(function () {
          isCloudRequestInFlight = false;
          setSaveStatus('saved');
        })
        .catch(function (err) {
          isCloudRequestInFlight = false;
          var code = err && err.code ? err.code : '';
          if (code === 'permission-denied') {
            setSaveStatus('error', 'חסרה הרשאת שמירה ב-Firestore');
          } else {
            setSaveStatus('error', 'שגיאת שמירה (נשמר מקומית)');
          }
        });
    }, 350);
  }

  function refreshFromFirebaseServer() {
    if (!isCloudConfigured()) {
      setSaveStatus('saved', 'מצב מקומי');
      return;
    }
    var docRef = getUserBudgetDocRef(currentUser.uid);
    if (!docRef) return;
    setSaveStatus('saving', 'מרענן מ-Firebase...');
    docRef.get({ source: 'server' })
      .then(function (snap) {
        if (snap.exists) {
          var remote = snap.data();
          if (remote && remote.mainData && Array.isArray(remote.mainData.v2Rows)) {
            appPayload = ensurePayloadIntegrity(remote);
            safeLocSet(STORAGE_KEY, JSON.stringify(appPayload));
            renderAll();
          }
        }
        setSaveStatus('saved', 'מסונכרן מול Firebase');
        showToast('הנתונים מסונכרנים מול Firebase ✓');
      })
      .catch(function () {
        setSaveStatus('saved', 'נטען מקומית (אין חיבור)');
        showToast('אין חיבור לשרת — מוצגים נתונים מקומיים');
      });
  }

  function mapFirebaseAuthError(err) {
    var code = err && err.code ? err.code : '';
    if (code === 'auth/popup-closed-by-user') return 'חלון ההתחברות נסגר לפני סיום ההזדהות.';
    if (code === 'auth/cancelled-popup-request') return 'בקשת התחברות קודמת בוטלה — נסה שוב.';
    if (code === 'auth/unauthorized-domain') return 'הדומיין הזה לא מאושר עדיין ב-Firebase. הוסף אותו תחת Authentication → Settings → Authorized domains.';
    if (code === 'auth/operation-not-allowed') return 'התחברות עם Google עדיין לא הופעלה ב-Firebase (Authentication → Sign-in method → Google).';
    if (code === 'auth/network-request-failed') return 'שגיאת רשת — בדוק את החיבור לאינטרנט ונסה שוב.';
    return 'שגיאה בהתחברות עם Google' + (code ? ' (' + code + ')' : '');
  }

  function triggerGoogleSignIn() {
    if (!fbAuth) {
      setLockError('Firebase עדיין לא מוגדר. הדבק את ה-firebaseConfig או פעל לפי ההוראות.');
      return;
    }
    setLockError('');
    var btn = document.getElementById('googleSignInBtn');
    if (btn) btn.disabled = true;

    var provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    fbAuth.signInWithPopup(provider)
      .then(function () {
        if (btn) btn.disabled = false;
        safeLocDel(LOCAL_ONLY_KEY);
        safeSessDel(LOCAL_ONLY_KEY);
      })
      .catch(function (err) {
        var code = err && err.code ? err.code : '';
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          fbAuth.signInWithRedirect(provider).catch(function (rErr) {
            if (btn) btn.disabled = false;
            setLockError(mapFirebaseAuthError(rErr));
          });
          return;
        }
        if (btn) btn.disabled = false;
        var msg = mapFirebaseAuthError(err);
        setLockError(msg);
        showToast(msg);
      });
  }

  function signOutFromFirebase() {
    detachFirestoreListener();
    currentUser = null;
    safeLocDel(LOCAL_ONLY_KEY);
    safeSessDel(LOCAL_ONLY_KEY);
    if (fbAuth && fbAuth.currentUser) {
      fbAuth.signOut().then(function () {
        showLockScreen();
        showToast('התנתקת מחשבון Google');
      }).catch(function () {
        showLockScreen();
      });
    } else {
      showLockScreen();
    }
  }

  function initFirebaseIfConfigured() {
    var cfg = getFirebaseConfig();
    if (!cfg || typeof window.firebase === 'undefined') {
      return false;
    }
    try {
      fbApp = window.firebase.apps && window.firebase.apps.length
        ? window.firebase.app()
        : window.firebase.initializeApp(cfg);
      fbAuth = window.firebase.auth();
      fbDb = window.firebase.firestore();
      fbDb.enablePersistence({ synchronizeTabs: true }).catch(function () {});

      fbAuth.getRedirectResult().catch(function (err) {
        if (err && err.code) setLockError(mapFirebaseAuthError(err));
      });

      fbAuth.onAuthStateChanged(function (user) {
        currentUser = user || null;
        if (user) {
          safeLocDel(LOCAL_ONLY_KEY);
          safeSessDel(LOCAL_ONLY_KEY);
          unlockAndStartApp();
          startFirestoreRealtimeSync(user);
          renderAccountProfileInModal();
        } else {
          detachFirestoreListener();
          renderAccountProfileInModal();
          if (isLocalOnlyMode()) {
            unlockAndStartApp();
          } else {
            showLockScreen();
          }
        }
      });
      return true;
    } catch (e) {
      setLockError('שגיאה באתחול Firebase: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  // Warn user if closing tab while Firestore write is pending
  window.addEventListener('beforeunload', function (e) {
    if (cloudSaveTimer !== null || isCloudRequestInFlight) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
  });

  // ==================== UNDO / REDO HISTORY ====================
  function makeHistorySnapshot(scope, label) {
    return {
      snapshot: scope === 'main' ? clone(appPayload.mainData) : clone(appPayload.simulatorData),
      generalNotes: clone(appPayload.generalNotes),
      label: label || 'פעולה'
    };
  }

  function pushUndo(scope, label) {
    var stack = undoStacks[scope];
    stack.push(makeHistorySnapshot(scope, label));
    if (stack.length > 50) stack.shift();
    redoStacks[scope] = [];
    updateHistoryButtons();
  }

  function pushPreCapturedUndo(scope, entry) {
    var stack = undoStacks[scope];
    stack.push(entry);
    if (stack.length > 50) stack.shift();
    redoStacks[scope] = [];
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    var uStack = undoStacks[activeTab];
    var rStack = redoStacks[activeTab];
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
    var uStack = undoStacks[activeTab];
    if (!uStack.length) return;
    var entry = uStack.pop();
    redoStacks[activeTab].push(makeHistorySnapshot(activeTab, entry.label));
    if (redoStacks[activeTab].length > 50) redoStacks[activeTab].shift();

    if (activeTab === 'main') {
      appPayload.mainData = entry.snapshot;
      onMainDataChanged();
    } else {
      appPayload.simulatorData = entry.snapshot;
    }
    if (entry.generalNotes) appPayload.generalNotes = entry.generalNotes;

    updateHistoryButtons();
    renderAll();
    persistState();
    showToast('בוטל: ' + (entry.label || 'פעולה'), '↷ בצע מחדש', performRedo, 4000);
  }

  function performRedo() {
    var rStack = redoStacks[activeTab];
    if (!rStack.length) return;
    var entry = rStack.pop();
    undoStacks[activeTab].push(makeHistorySnapshot(activeTab, entry.label));
    if (undoStacks[activeTab].length > 50) undoStacks[activeTab].shift();

    if (activeTab === 'main') {
      appPayload.mainData = entry.snapshot;
      onMainDataChanged();
    } else {
      appPayload.simulatorData = entry.snapshot;
    }
    if (entry.generalNotes) appPayload.generalNotes = entry.generalNotes;

    updateHistoryButtons();
    renderAll();
    persistState();
    showToast('בוצע מחדש: ' + (entry.label || 'פעולה'));
  }

  // ==================== CALCULATIONS ====================
  // ==================== INLINE MATH EVALUATOR & SUB-ITEMS ====================
  function parseMathAmount(raw) {
    var str = String(raw == null ? '' : raw).trim();
    if (!str) return null;
    var cleaned = str
      .replace(/₪/g, '')
      .replace(/,/g, '')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/\s+/g, '');
    if (!cleaned) return null;
    if (!/^[0-9+\-*/().]+$/.test(cleaned)) {
      var fallback = Number(cleaned);
      return isNaN(fallback) ? null : { value: Math.round(fallback), wasExpression: false, raw: str };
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
        else left = right === 0 ? 0 : left / right;
      }
      return left;
    }

    function parseFactor() {
      if (cleaned[pos] === '+') { pos++; return parseFactor(); }
      if (cleaned[pos] === '-') { pos++; return -parseFactor(); }
      if (cleaned[pos] === '(') {
        pos++;
        var val = parseExpr();
        if (cleaned[pos] === ')') pos++;
        return val;
      }
      var start = pos;
      while (pos < cleaned.length && ((cleaned[pos] >= '0' && cleaned[pos] <= '9') || cleaned[pos] === '.')) {
        pos++;
      }
      if (start === pos) return NaN;
      return parseFloat(cleaned.slice(start, pos));
    }

    var result = parseExpr();
    if (pos !== cleaned.length || !isFinite(result) || isNaN(result)) return null;
    return { value: Math.round(result), wasExpression: hasOperator, raw: str };
  }

  function getCategoryByValueField(valueField) {
    for (var i = 0; i < NOTE_CATEGORIES.length; i++) {
      if (NOTE_CATEGORIES[i].valueField === valueField) return NOTE_CATEGORIES[i];
    }
    return null;
  }

  function getRowSubItems(row, itemsField) {
    if (!row || !Array.isArray(row[itemsField])) return [];
    return row[itemsField];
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
    // Split on ·, +, newlines, semicolons, or commas not inside thousands numbers (e.g. 1,360)
    var parts = raw.split(/\s*[·+\n;]\s*|,(?!\d{3}\b)/).map(function (p) { return p.trim(); }).filter(Boolean);
    var parsed = [];
    parts.forEach(function (seg, i) {
      // Prefer a number explicitly tagged with ₪/ש"ח (handles labels like "כביש 90 250₪")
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

  function syncRowCategoryFromSubItems(row, cat, scope, rowIdx) {
    var items = getRowSubItems(row, cat.itemsField);
    var total = sumSubItems(items);
    row[cat.valueField] = total;
    if (cat.valueField === 'income') {
      if (scope === 'simulator') {
        var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
        if (appPayload.simulatorData.autoSyncInvest && rowIdx >= startIdx) {
          row.investPct = appPayload.simulatorData.investPct;
          row.invest = Math.round(total * (appPayload.simulatorData.investPct / 100));
        } else {
          row.investPct = getRowInvestPct(row);
          row.invest = Math.round(total * (row.investPct / 100));
        }
      } else {
        row.investPct = getRowInvestPct(row);
        row.invest = Math.round(total * (row.investPct / 100));
      }
    }
  }

  function buildLoanMaps(loans) {
    var returnById = {}, givenById = {};
    var returnNotesById = {}, givenNotesById = {};
    (loans || []).forEach(function (loan) {
      var amt = Number(loan && loan.amount) || 0;
      if (amt <= 0) return;
      var label = (loan.note && loan.note.trim()) ? (loan.note.trim() + ': ' + fmt(amt)) : fmt(amt);
      if (loan.returnMonthId) {
        returnById[loan.returnMonthId] = (returnById[loan.returnMonthId] || 0) + amt;
        if (!returnNotesById[loan.returnMonthId]) returnNotesById[loan.returnMonthId] = [];
        returnNotesById[loan.returnMonthId].push(label);
      }
      if (loan.giveMonthId) {
        givenById[loan.giveMonthId] = (givenById[loan.giveMonthId] || 0) + amt;
        if (!givenNotesById[loan.giveMonthId]) givenNotesById[loan.giveMonthId] = [];
        givenNotesById[loan.giveMonthId].push(label);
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
    var loanMaps = buildLoanMaps(loans);
    var totalIncome = 0, totalLoanReturn = 0, totalInvest = 0, totalSpecial = 0, totalOngoing = 0, totalLoanGiven = 0;

    var computedRows = rows.map(function (row, idx) {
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
        endBalance: balance,
        calcEndBalance: calcEndBalance,
        isManualEndBalance: hasManualEnd,
        locked: !!row.locked
      };
    });

    var totalExpenses = totalSpecial + totalOngoing;
    var totalOutflows = totalInvest + totalExpenses + totalLoanGiven;
    return {
      rows: computedRows,
      totalIncome: totalIncome,
      totalLoanReturn: totalLoanReturn,
      totalInvest: totalInvest,
      totalSpecial: totalSpecial,
      totalOngoing: totalOngoing,
      totalLoanGiven: totalLoanGiven,
      totalExpenses: totalExpenses,
      totalOutflows: totalOutflows,
      endBalance: balance,
      netGrowth: balance - (Number(startBalance) || 0)
    };
  }

  // ==================== SMART MONTH NAMING & SEARCH ====================
  function suggestNextMonthName(rows) {
    if (!rows || !rows.length) {
      return HEBREW_MONTHS[new Date().getMonth()];
    }
    var lastMonth = String(rows[rows.length - 1].month || '').trim();
    for (var i = 0; i < HEBREW_MONTHS.length; i++) {
      var mName = HEBREW_MONTHS[i];
      if (lastMonth.indexOf(mName) !== -1) {
        var nextIdx = (i + 1) % 12;
        var nextName = HEBREW_MONTHS[nextIdx];
        var yearMatch = lastMonth.match(/(\d{2,4})/);
        if (yearMatch) {
          var yr = Number(yearMatch[1]);
          if (i === 11) yr += 1;
          return nextName + ' ' + yr;
        }
        return nextName;
      }
    }
    return 'חודש ' + (rows.length + 1);
  }

  function buildNewRowFromPrevious(rows, idPrefix, fallbackInvestPct) {
    var prev = rows && rows.length ? rows[rows.length - 1] : null;
    var presets = getOngoingPresets();
    var income = prev ? (Number(prev.income) || 8000) : 8000;
    var investPct = prev ? getRowInvestPct(prev) : (fallbackInvestPct != null ? fallbackInvestPct : 40);
    var invest = Math.round(income * (investPct / 100));
    var special = prev ? (Number(prev.special) || 0) : 500;
    var ongoing = prev ? (Number(prev.ongoing) || presets[1].amount) : presets[1].amount;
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
    NOTE_CATEGORIES.forEach(function (cat) {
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

  function isRowNonEmpty(r) {
    return (
      (Number(r.income) || 0) > 0 ||
      (Number(r.invest) || 0) > 0 ||
      (Number(r.special) || 0) > 0 ||
      (Number(r.ongoing) || 0) > 0 ||
      (Number(r.loanReturn) || 0) > 0 ||
      (Number(r.loanGiven) || 0) > 0 ||
      getRowSubItems(r, 'incomeItems').length > 0 ||
      getRowSubItems(r, 'ongoingItems').length > 0 ||
      getRowSubItems(r, 'specialItems').length > 0 ||
      !!(r.incomeComment && r.incomeComment.trim()) ||
      !!(r.ongoingComment && r.ongoingComment.trim()) ||
      !!(r.specialComment && r.specialComment.trim())
    );
  }

  // ==================== NOTES & SUB-ITEMS RENDERING ====================
  function getRowKey(r, idx) {
    return r && r.id ? String(r.id) : ('idx-' + idx);
  }

  function isRowNotesExpanded(scope, r, idx) {
    return !!expandedNotes[scope][getRowKey(r, idx)];
  }

  function areAllNotesExpanded(scope, rows) {
    return rows.length > 0 && rows.every(function (r, idx) { return isRowNotesExpanded(scope, r, idx); });
  }

  function updateToggleAllNotesBtn(scope, rows) {
    var btn = document.getElementById(scope === 'main' ? 'toggleAllMainNotesBtn' : 'toggleAllSimNotesBtn');
    if (!btn) return;
    btn.textContent = areAllNotesExpanded(scope, rows) ? '📝 סגור כל הפירוטים' : '📝 הצג כל הפירוטים';
  }

  function toggleAllNotesForScope(scope, rows) {
    var openAll = !areAllNotesExpanded(scope, rows);
    expandedNotes[scope] = {};
    if (openAll) {
      rows.forEach(function (r, idx) { expandedNotes[scope][getRowKey(r, idx)] = true; });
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
    NOTE_CATEGORIES.forEach(function (cat) {
      var items = getRowSubItems(r, cat.itemsField);
      if (items.length) count += items.length;
      else if (r[cat.field] && String(r[cat.field]).trim()) count += 1;
    });
    return count;
  }

  function renderNotesPreviewCell(scope, r, idx, isOpen) {
    var key = getRowKey(r, idx);
    var query = searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var lines = NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(r, cat);
      if (!val) return '';
      return '<div class="note-chip-line" ' + attrToggle + ' data-focus-subcat="' + cat.valueField + '" data-row-idx="' + idx + '">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');

    if (r.locked) {
      if (!lines) return '<span class="muted" style="font-size:12px;">—</span>';
      return '<div class="notes-cell-wrap"><div class="notes-preview-list">' + lines + '</div>' +
        (isOpen ? '<button type="button" class="btn btn-outlined notes-toggle-btn" ' + attrToggle + '>סגור ▴</button>' : '') +
      '</div>';
    }

    var btnLabel = isOpen ? 'סגור פירוט ▴' : (lines ? 'עריכת פירוט ▾' : '+ פירוט / שורות');
    return '<div class="notes-cell-wrap">' +
      (lines ? '<div class="notes-preview-list">' + lines + '</div>' : '') +
      '<button type="button" class="btn btn-outlined notes-toggle-btn" ' + attrToggle + '>' + btnLabel + '</button>' +
    '</div>';
  }

  function renderLockedNotesChips(r, scope) {
    var query = scope ? searchQueries[scope] : '';
    var lines = NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(r, cat);
      if (!val) return '';
      return '<div class="note-chip-line">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');
    return lines ? ('<div class="m-locked-notes">' + lines + '</div>') : '';
  }

  function renderNotesEditors(scope, r, idx) {
    var idxAttr = scope === 'main' ? 'data-idx' : 'data-sim-idx';
    var fieldAttr = scope === 'main' ? 'data-field' : 'data-sim-field';
    var disAttr = r.locked ? ' disabled' : '';

    return NOTE_CATEGORIES.map(function (cat) {
      var val = r[cat.field] || '';
      var items = getRowSubItems(r, cat.itemsField);
      var subTotal = sumSubItems(items);
      var canParse = !r.locked && items.length === 0 && canParseNoteToSubItems(val);

      var itemsHtml = items.length
        ? '<div class="subitems-list">' + items.map(function (it, itIdx) {
            return '<div class="subitem-row">' +
              '<input class="subitem-input" type="text" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" data-subitem-prop="label" value="' + esc(it.label || '') + '" placeholder="תיאור"' + disAttr + '/>' +
              '<input class="subitem-input num" type="text" inputmode="decimal" data-math-cell="1" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" data-subitem-prop="amount" value="' + (Number(it.amount) || 0) + '" placeholder="₪"' + disAttr + '/>' +
              (r.locked ? '' : '<button type="button" class="btn subitem-btn" data-subitem-del="1" data-subitem-scope="' + scope + '" data-subitem-row="' + idx + '" data-subitem-cat="' + cat.valueField + '" data-subitem-idx="' + itIdx + '" aria-label="מחק פריט">✕</button>') +
            '</div>';
          }).join('') + '</div>'
        : '';

      var addRowHtml = r.locked ? '' :
        '<div class="subitem-add-row">' +
          '<input class="subitem-input" type="text" data-subadd-label="1" data-subadd-scope="' + scope + '" data-subadd-row="' + idx + '" data-subadd-cat="' + cat.valueField + '" placeholder="' + esc(cat.itemPlaceholder) + '"/>' +
          '<input class="subitem-input num" type="text" inputmode="decimal" data-math-cell="1" data-subadd-amount="1" data-subadd-scope="' + scope + '" data-subadd-row="' + idx + '" data-subadd-cat="' + cat.valueField + '" placeholder="₪ / חישוב"/>' +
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
    var query = searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var detailCount = countRowDetails(r);
    var badgeText = detailCount > 0 ? (detailCount + ' פריטים/הערות') : 'ללא פירוט';
    var previewLines = !isOpen ? NOTE_CATEGORIES.map(function (cat) {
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
    var query = searchQueries[scope];
    var attrToggle = 'data-toggle-notes="' + scope + '" data-row-key="' + esc(key) + '"';
    var linesHtml = NOTE_CATEGORIES.map(function (cat) {
      var val = getCategoryPreviewText(row, cat);
      if (!val) return '';
      return '<div class="note-chip-line" ' + attrToggle + ' data-focus-subcat="' + cat.valueField + '" data-row-idx="' + idx + '">' +
        '<span class="note-tag"><span class="dot" style="width:6px;height:6px;background:' + cat.dot + ';"></span>' + cat.short + '</span>' +
        '<span class="note-text-preview">' + highlightMatch(val, query) + '</span>' +
      '</div>';
    }).filter(Boolean).join('');

    var tbody = document.getElementById(scope === 'main' ? 'mainTableBody' : 'simTableBody');
    if (tbody) {
      var toggleBtn = tbody.querySelector('button[data-toggle-notes="' + scope + '"][data-row-key="' + key.replace(/"/g, '\\"') + '"]');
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

    var mobile = document.getElementById(scope === 'main' ? 'mainMobileList' : 'simMobileList');
    if (mobile) {
      var mBtn = mobile.querySelector('button[data-toggle-notes="' + scope + '"][data-row-key="' + key.replace(/"/g, '\\"') + '"]');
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
    if (el.dataset.field == null && el.dataset.simField == null) return null;
    var container = el.closest ? el.closest('#mainTableBody, #mainMobileList, #simTableBody, #simMobileList') : null;
    if (!container) return null;
    return {
      containerId: container.id,
      idx: el.dataset.idx,
      field: el.dataset.field,
      simIdx: el.dataset.simIdx,
      simField: el.dataset.simField
    };
  }

  function restoreFocusedField(meta) {
    if (!meta) return;
    var container = document.getElementById(meta.containerId);
    if (!container) return;
    var selector = meta.field != null
      ? '[data-idx="' + meta.idx + '"][data-field="' + meta.field + '"]'
      : '[data-sim-idx="' + meta.simIdx + '"][data-sim-field="' + meta.simField + '"]';
    var target = container.querySelector(selector);
    if (target && typeof target.focus === 'function') target.focus();
  }

  // ==================== KPI & MAIN RENDERING ====================
  function kpiCard(label, value, sub, color, isHero, topBadgeHtml, extraBodyHtml) {
    return '<div class="card kpi-card' + (isHero ? ' kpi-hero' : '') + '">' +
      '<div class="kpi-top">' +
        '<span class="muted">' + label + '</span>' +
        (topBadgeHtml || '') +
      '</div>' +
      '<div class="num kpi-val" style="font-size:21px;font-weight:800;margin:2px 0;color:' + (isHero ? 'var(--on-primary-container)' : (color || 'var(--text)')) + '">' + value + '</div>' +
      (extraBodyHtml || '') +
      '<div class="kpi-sub kpi-sub-chips">' + sub + '</div></div>';
  }

  function updateChartModeButtons() {
    var gBtn = document.getElementById('mainChartModeGrouped');
    var sBtn = document.getElementById('mainChartModeStacked');
    if (gBtn) gBtn.setAttribute('aria-pressed', mainChartMode === 'grouped' ? 'true' : 'false');
    if (sBtn) sBtn.setAttribute('aria-pressed', mainChartMode === 'stacked' ? 'true' : 'false');
  }

  function renderMainSummaryVisuals(data) {
    var count = Math.max(1, data.rows.length);
    var invPct = data.totalIncome > 0 ? Math.round((data.totalInvest / data.totalIncome) * 100) : 0;
    var avgInc = Math.round(data.totalIncome / count);
    var avgInv = Math.round(data.totalInvest / count);
    var avgExp = Math.round(data.totalExpenses / count);

    var incSub = '<span class="kpi-chip">ממוצע ' + fmt(avgInc) + '/ח׳</span>' +
      (data.totalLoanReturn > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-in);">החזר הלוואה ' + fmt(data.totalLoanReturn) + '</span>' : '');
    var invSub = '<span class="kpi-chip">ממוצע ' + fmt(avgInv) + '/ח׳</span>' +
      '<span class="kpi-chip">מתוך הכנסות צפויות</span>';
    var expSub = '<span class="kpi-chip">שוטפות ' + fmt(data.totalOngoing) + '</span>' +
      '<span class="kpi-chip">מיוחדות ' + fmt(data.totalSpecial) + '</span>' +
      (data.totalLoanGiven > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-out);">הלוואות ' + fmt(data.totalLoanGiven) + '</span>' : '');

    var startBal = Number(appPayload.mainData.v2StartBalance) || 0;
    var endSub = '<span class="kpi-chip">' + (data.netGrowth >= 0 ? 'עלייה מהפתיחה: ' : 'ירידה מהפתיחה: ') + fmt(Math.abs(data.netGrowth)) + '</span>';
    var goalsStats = computeGoalsStats(appPayload.mainData.v2Goals);
    if (goalsStats.count > 0 && goalsStats.totalRemaining > 0) {
      var freeAfterGoals = Math.round(data.endBalance - goalsStats.totalRemaining);
      var freeCls = freeAfterGoals < 0 ? 'kpi-chip kpi-chip-btn kpi-chip-danger num' : 'kpi-chip kpi-chip-btn num';
      endSub += '<button type="button" class="' + freeCls + '" data-jump-goals="1" title="יתרה בסוף התקופה פחות יתרת היעדים (' + fmt(goalsStats.totalRemaining) + ') — לחץ לקפיצה ליעדים">🎯 פנוי אחרי יעדים: ' + fmt(freeAfterGoals) + '</button>';
    }

    var startTopBadge = '<button type="button" class="kpi-chip kpi-chip-btn num" data-edit-start-balance title="לחץ לעריכת יתרת הפתיחה">פתיחה ' + fmt(startBal) + ' ✎</button>';
    var startInlineEditor = isEditingStartBalance
      ? '<div class="start-bal-inline">' +
          '<input id="mainStartBalanceInput" type="number" inputmode="numeric" step="100" class="input num" value="' + startBal + '" aria-label="יתרת פתיחה בשקלים" />' +
          '<button type="button" class="btn btn-primary" data-save-start-balance title="שמור">✓</button>' +
          '<button type="button" class="btn btn-outlined" data-cancel-start-balance title="ביטול">✕</button>' +
        '</div>'
      : '';

    document.getElementById('mainKpis').innerHTML =
      kpiCard('סה״כ הכנסות צפויות', fmt(data.totalIncome), incSub, 'var(--c1)', false, '<span class="kpi-chip num">' + data.rows.length + ' חוד׳</span>') +
      kpiCard('סה״כ הפרשה להשקעה', fmt(data.totalInvest), invSub, 'var(--c2)', false, '<span class="kpi-chip num">' + invPct + '%</span>') +
      kpiCard('סה״כ הוצאות', fmt(data.totalExpenses), expSub, 'var(--c3)', false, '<span class="kpi-chip num">ממוצע ' + fmt(avgExp) + '/ח׳</span>') +
      kpiCard('כסף בחשבון בסוף התקופה', fmt(data.endBalance), endSub, data.endBalance >= 0 ? 'var(--success)' : 'var(--error)', true, startTopBadge, startInlineEditor);

    if (isEditingStartBalance) {
      var inp = document.getElementById('mainStartBalanceInput');
      if (inp) {
        inp.focus();
        inp.select();
      }
    }

    updateChartModeButtons();
    if (window.BudgetCharts) {
      window.BudgetCharts.renderMainChart(data.rows, { mode: mainChartMode });
    }
    renderMainAllocation(data);
  }

  function renderMainAllocation(data) {
    var denom = Math.max(1, data.totalOutflows + Math.max(0, data.netGrowth));
    var items = [
      { label: 'הפרשה להשקעה', val: data.totalInvest, col: 'var(--c2)' },
      { label: 'הוצאות שוטפות', val: data.totalOngoing, col: 'var(--c4)' },
      { label: 'הוצאות מיוחדות', val: data.totalSpecial, col: 'var(--c3)' }
    ];
    if (data.totalLoanGiven > 0) {
      items.push({ label: 'מתן הלוואה', val: data.totalLoanGiven, col: 'var(--c-loan-out)' });
    }
    items.push({ label: 'עודף שנשאר בעו״ש', val: Math.max(0, data.netGrowth), col: 'var(--success)' });

    var html = items.map(function (it) {
      var pct = Math.round((it.val / denom) * 100);
      return '<div><div class="between" style="font-size:12px;margin-bottom:4px;"><span>' + it.label + '</span><strong class="num">' + fmt(it.val) + ' (' + pct + '%)</strong></div>' +
        '<div class="bar-bg"><div class="bar-fill" style="width:' + pct + '%;background:' + it.col + '"></div></div></div>';
    }).join('');

    if (data.totalLoanReturn > 0) {
      html += '<div class="between" style="padding-top:6px;border-top:1px solid var(--border);font-size:12px;"><span style="color:var(--c-loan-in);font-weight:700;">החזר הלוואות בתקופה</span><strong class="num" style="color:var(--c-loan-in);">+' + fmt(data.totalLoanReturn) + '</strong></div>';
    }
    document.getElementById('mainAllocationBreakdown').innerHTML = html;
  }

  function getOngoingModeLabel(ongoingVal) {
    var presets = getOngoingPresets();
    if (Number(ongoingVal) === presets[0].amount) return presets[0].label;
    if (Number(ongoingVal) === presets[1].amount) return presets[1].label;
    return 'מותאם';
  }

  function updateSearchStatusBar(scope, shownCount, totalCount) {
    var q = String(searchQueries[scope] || '').trim();
    var bar = document.getElementById(scope === 'main' ? 'mainSearchStatus' : 'simSearchStatus');
    var clr = document.getElementById(scope === 'main' ? 'mainSearchClear' : 'simSearchClear');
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

  function renderMain() {
    var m = ensureMainSettings(appPayload.mainData);
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var data = computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    renderMainSummaryVisuals(data);
    renderLoansSection('main');
    renderMainGoals(data.endBalance);
    renderMainTable(data);
    updateSimulatorOutdatedIndicators();
  }

  function renderDesktopCatCell(scope, r, idx, valueField, itemsField, extraRightHtml) {
    var items = getRowSubItems(r, itemsField);
    var idxAttr = scope === 'main' ? 'data-idx' : 'data-sim-idx';
    var fieldAttr = scope === 'main' ? 'data-field' : 'data-sim-field';
    var key = getRowKey(r, idx);
    if (items.length > 0) {
      var title = 'מחושב אוטומטית מ-' + items.length + ' פריטים — לחץ לעריכת הפירוט';
      return '<div>' +
        '<input class="cell-input cell-input-auto" type="text" readonly data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '" value="' + (Number(r[valueField]) || 0) + '" title="' + esc(title) + '"/>' +
        '<button type="button" class="subitems-pill-btn" data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '">∑ ' + items.length + ' פריטים</button>' +
      '</div>';
    }
    var inp = '<input class="cell-input" type="text" inputmode="decimal" data-math-cell="1" ' + idxAttr + '="' + idx + '" ' + fieldAttr + '="' + valueField + '" value="' + (Number(r[valueField]) || 0) + '" title="ניתן להקליד גם חישוב (למשל 1200+500)"/>';
    if (extraRightHtml) {
      return '<div class="row" style="flex-wrap:nowrap;">' + inp + extraRightHtml + '</div>';
    }
    return inp;
  }

  function renderMobileCatField(scope, r, idx, label, valueField, itemsField) {
    var items = getRowSubItems(r, itemsField);
    var idxAttr = scope === 'main' ? 'data-idx' : 'data-sim-idx';
    var fieldAttr = scope === 'main' ? 'data-field' : 'data-sim-field';
    var key = getRowKey(r, idx);
    if (items.length > 0) {
      return '<div class="m-field">' +
        '<div class="between" style="gap:4px;"><label class="m-field-label">' + label + '</label>' +
          '<button type="button" class="subitems-pill-btn" style="margin-top:0;" data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '">∑ ' + items.length + ' פריטים</button>' +
        '</div>' +
        '<input class="m-field-input m-field-input-auto" type="text" readonly data-open-subitems="' + scope + '" data-row-key="' + esc(key) + '" data-subcat="' + valueField + '" data-row-idx="' + idx + '" value="' + (Number(r[valueField]) || 0) + '"/>' +
      '</div>';
    }
    return '<div class="m-field"><label class="m-field-label">' + label + '</label>' +
      '<input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" ' + idxAttr + '="' + idx + '" ' + fieldAttr + '="' + valueField + '" value="' + (Number(r[valueField]) || 0) + '"/>' +
    '</div>';
  }

  function renderMainTable(data) {
    updateToggleAllNotesBtn('main', data.rows);
    var q = searchQueries.main;
    var filtered = [];
    data.rows.forEach(function (r, idx) {
      if (rowMatchesSearch(r, q)) filtered.push({ r: r, idx: idx });
    });
    updateSearchStatusBar('main', filtered.length, data.rows.length);

    var tbody = document.getElementById('mainTableBody');
    var totalNet = data.totalIncome + data.totalLoanReturn - data.totalOutflows;
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;padding:24px;" class="muted">לא נמצאו חודשים התואמים לחיפוש "' + esc(q) + '"</td></tr>';
    } else {
      tbody.innerHTML = filtered.map(function (entry) {
        var r = entry.r;
        var idx = entry.idx;
        var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        var modeLbl = getOngoingModeLabel(r.ongoing);
        var isOpen = isRowNotesExpanded('main', r, idx);
        var canMoveUp = idx > 0 && !data.rows[idx - 1].locked;
        var canMoveDown = idx < data.rows.length - 1 && !data.rows[idx + 1].locked;
        var endTitle = r.isManualEndBalance
          ? ('יתרה ידנית (חישוב אוטומטי: ' + fmt(r.calcEndBalance) + ')')
          : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב כמו 5000+200)';
        var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('החזר הלוואה: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
        var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('מתן הלוואה: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

        var rowHtml;
        if (r.locked) {
          rowHtml = '<tr class="row-locked">' +
            '<td class="nowrap" style="font-weight:700;">' + highlightMatch(r.month, q) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.income) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + fmt(r.loanReturn) : fmt(0)) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.special) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.ongoing) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + fmt(r.loanGiven) + '</td>' +
            '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td class="locked-cell-val" style="font-weight:700;">' + fmt(r.endBalance) + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</td>' +
            '<td>' + renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
          '</tr>';
        } else {
          var modeBtnHtml = '<button type="button" class="btn" style="padding:3px 7px;" data-main-mode="' + idx + '">' + esc(modeLbl) + '</button>';
          rowHtml = '<tr>' +
            '<td><input class="cell-input" style="text-align:right;font-weight:600;" type="text" data-idx="' + idx + '" data-field="month" value="' + esc(r.month) + '"/></td>' +
            '<td>' + renderDesktopCatCell('main', r, idx, 'income', 'incomeItems') + '</td>' +
            '<td><div><input class="cell-input" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '" title="' + esc(retTitle) + '"/>' +
              (r.linkedLoanReturn > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') +
            '</div></td>' +
            '<td><div class="invest-cell-wrap">' +
              '<input class="cell-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '" title="ניתן להקליד גם חישוב"/>' +
              '<div class="invest-slider-row">' +
                '<input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + esc(r.month) + '"/>' +
                '<span class="muted num invest-pct-pill" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span>' +
              '</div>' +
            '</div></td>' +
            '<td>' + renderDesktopCatCell('main', r, idx, 'special', 'specialItems') + '</td>' +
            '<td>' + renderDesktopCatCell('main', r, idx, 'ongoing', 'ongoingItems', modeBtnHtml) + '</td>' +
            '<td><div><input class="cell-input" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '" title="' + esc(giveTitle) + '"/>' +
              (r.linkedLoanGiven > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') +
            '</div></td>' +
            '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + '" style="font-weight:700;min-width:70px;" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '" title="' + esc(endTitle) + '"/>' +
              (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + esc(fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
            '</div></td>' +
            '<td>' + renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><div class="row-actions-cell">' +
              '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="-1" title="הזז למעלה" aria-label="הזז חודש למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="1" title="הזז למטה" aria-label="הזז חודש למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" data-main-lock="' + idx + '" title="נעל עריכת חודש" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:3px 7px;" data-main-del="' + idx + '" title="מחק חודש" aria-label="מחק חודש">✕</button>' +
            '</div></td>' +
          '</tr>';
        }
        if (isOpen) {
          rowHtml += '<tr class="notes-drawer-row' + (r.locked ? ' row-locked' : '') + '"><td colspan="11"><div class="notes-drawer-grid">' + renderNotesEditors('main', r, idx) + '</div></td></tr>';
        }
        return rowHtml;
      }).join('');
    }

    document.getElementById('mainTableFoot').innerHTML =
      '<tr><td>סה״כ</td><td class="num nowrap">' + fmt(data.totalIncome) + '</td>' +
      '<td class="num nowrap" style="color:var(--c-loan-in);">' + fmt(data.totalLoanReturn) + '</td>' +
      '<td class="num nowrap" data-main-foot-invest>' + fmt(data.totalInvest) + '</td>' +
      '<td class="num nowrap">' + fmt(data.totalSpecial) + '</td><td class="num nowrap">' + fmt(data.totalOngoing) + '</td>' +
      '<td class="num nowrap" style="color:var(--c-loan-out);">' + fmt(data.totalLoanGiven) + '</td>' +
      '<td class="num nowrap" data-main-foot-net style="color:' + totalNetCol + '">' + (totalNet >= 0 ? '+' : '') + fmt(totalNet) + '</td>' +
      '<td class="num nowrap" data-main-foot-end style="color:var(--success)">' + fmt(data.endBalance) + '</td><td colspan="2"></td></tr>';

    var mobileList = document.getElementById('mainMobileList');
    if (mobileList) {
      if (!filtered.length) {
        mobileList.innerHTML = '<div class="gn-empty">לא נמצאו חודשים התואמים לחיפוש "' + esc(q) + '"</div>';
      } else {
        mobileList.innerHTML = filtered.map(function (entry) {
          var r = entry.r;
          var idx = entry.idx;
          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var modeLbl = getOngoingModeLabel(r.ongoing);
          var isOpen = isRowNotesExpanded('main', r, idx);
          var canMoveUp = idx > 0 && !data.rows[idx - 1].locked;
          var canMoveDown = idx < data.rows.length - 1 && !data.rows[idx + 1].locked;
          var hasOngoingItems = getRowSubItems(r, 'ongoingItems').length > 0;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            return '<div class="m-row-card row-locked">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + highlightMatch(r.month, q) + '</strong><span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num">' + fmt(r.endBalance) + '</strong></div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>החזר הלוואה</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>מתן הלוואה</span><strong style="color:var(--c-loan-out)">' + fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              renderLockedNotesChips(r, 'main') +
            '</div>';
          }

          return '<div class="m-row-card">' +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-idx="' + idx + '" data-field="month" value="' + esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              (hasOngoingItems ? '' : '<button type="button" class="btn" style="padding:6px 10px;" data-main-mode="' + idx + '">' + esc(modeLbl) + '</button>') +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-main-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-main-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + '" style="padding:6px 8px;font-size:15px;" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div></div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              renderMobileCatField('main', r, idx, 'הכנסות צפויות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">החזר הלוואה</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">הפרשה להשקעה</label><span class="note-tag num" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + esc(r.month) + '"/></div>' +
              renderMobileCatField('main', r, idx, 'הוצאות מיוחדות', 'special', 'specialItems') +
              renderMobileCatField('main', r, idx, 'הוצאות שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">מתן הלוואה</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            renderMobileNotesBox('main', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>סה״כ</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + fmt(data.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">החזר הלוואה</span><strong class="num">' + fmt(data.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-main-foot-invest>' + fmt(data.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + fmt(data.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + fmt(data.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מתן הלוואה</span><strong class="num">' + fmt(data.totalLoanGiven) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-main-foot-net style="color:' + totalNetCol + '">' + (totalNet >= 0 ? '+' : '') + fmt(totalNet) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">יתרה סופית</span><strong class="num" data-main-foot-end style="color:var(--success)">' + fmt(data.endBalance) + '</strong></div>' +
          '</div>' +
        '</div>';
      }
    }
  }

  // ==================== SIMULATOR RENDERING ====================
  function computeSimulatorVisuals(m, s) {
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var mainRes = computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var simRes = computeSeries(s.startBalance, s.rows, novAdj, s.loans);

    var annualRate = (Number(s.annualReturn) || 0) / 100;
    var monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;
    var years = Number(s.horizonYears) || 5;
    var postMonthly = Number(s.postJulyInvest) || 0;
    var totalMonths = simRes.rows.length + years * 12;

    var portfolio = 0, principal = 0;
    var points = [{ lbl: 'התחלה', val: 0, prin: 0 }];
    for (var i = 0; i < totalMonths; i++) {
      var c = i < simRes.rows.length ? (Number(simRes.rows[i].invest) || 0) : postMonthly;
      principal += c;
      portfolio = (portfolio + c) * (1 + monthlyRate);
      if (i === simRes.rows.length - 1) {
        points.push({ lbl: 'סוף תקופה', val: portfolio, prin: principal });
      } else if (i >= simRes.rows.length && (i - simRes.rows.length + 1) % 12 === 0) {
        points.push({ lbl: '+' + Math.round((i - simRes.rows.length + 1) / 12) + 'ש׳', val: portfolio, prin: principal });
      }
    }

    var bDiff = simRes.endBalance - mainRes.endBalance;
    var iDiff = simRes.totalInvest - mainRes.totalInvest;
    var eDiff = simRes.totalExpenses - mainRes.totalExpenses;

    document.getElementById('simComparisonKpis').innerHTML =
      kpiCard('יתרה בסימולטור', fmt(simRes.endBalance), '<span class="kpi-chip">מול הראשי: ' + fmtSigned(bDiff) + '</span>', bDiff >= 0 ? 'var(--success)' : 'var(--warning)') +
      kpiCard('השקעה בסימולטור', fmt(simRes.totalInvest), '<span class="kpi-chip">מול הראשי: ' + fmtSigned(iDiff) + '</span>', 'var(--c2)') +
      kpiCard('הוצאות בסימולטור', fmt(simRes.totalExpenses), '<span class="kpi-chip">מול הראשי: ' + fmtSigned(eDiff) + '</span>', 'var(--c3)') +
      kpiCard('תיק בעוד ' + years + ' שנים', fmt(portfolio), '<span class="kpi-chip">רווח: ' + fmtSigned(portfolio - principal) + '</span>', 'var(--success)', true);

    if (window.BudgetCharts) {
      window.BudgetCharts.renderSimCompareChart(mainRes.rows, simRes.rows);
      window.BudgetCharts.renderSimPortfolioChart(points, years, portfolio);
    }
    return simRes;
  }

  function renderSimulator() {
    var m = ensureMainSettings(appPayload.mainData);
    var s = appPayload.simulatorData;
    updateSimulatorOutdatedIndicators();

    var startIdx = getSimApplyStartIndex(s);
    var startRow = s.rows[startIdx];
    var startMonthLabel = startRow ? startRow.month : 'החודש הראשון';
    var presets = getOngoingPresets(m);

    document.getElementById('simStartBalance').value = s.startBalance;
    var applySel = document.getElementById('simApplyFromRow');
    if (applySel) {
      applySel.innerHTML = s.rows.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (startRow && r.id === startRow.id ? ' selected' : '') + '>' + esc(r.month) + (r.locked ? ' (נעול)' : '') + '</option>';
      }).join('');
    }

    document.getElementById('simInvestPctTitle').textContent = 'אחוז השקעה מדומה (החל מ' + startMonthLabel + ')';
    document.getElementById('simAutoSyncLabel').textContent = 'סנכרן אחוז השקעה לחודשים פתוחים החל מ' + startMonthLabel;
    document.getElementById('simOngoingPresetsTitle').textContent = 'מפתח הוצאות שוטפות (החל מ' + startMonthLabel + ')';
    document.getElementById('simSoloBtn').textContent = presets[0].label + ': ' + fmt(presets[0].amount) + ' (' + Math.round(presets[0].amount / 4).toLocaleString('he-IL') + '/שבוע)';
    document.getElementById('simLironBtn').textContent = presets[1].label + ': ' + fmt(presets[1].amount) + ' (' + Math.round(presets[1].amount / 4).toLocaleString('he-IL') + '/שבוע)';

    document.getElementById('simInvestPct').value = s.investPct;
    document.getElementById('simInvestPctLabel').textContent = s.investPct + '%';
    document.getElementById('simAutoSyncInvest').checked = !!s.autoSyncInvest;
    document.getElementById('simAnnualReturn').value = s.annualReturn;
    document.getElementById('simAnnualReturnLabel').textContent = s.annualReturn + '%';
    document.getElementById('simHorizonYears').value = s.horizonYears;
    document.getElementById('simHorizonYearsLabel').textContent = s.horizonYears + ' שנים';
    document.getElementById('simPostJulyInvest').value = s.postJulyInvest;

    var simRes = computeSimulatorVisuals(m, s);
    renderLoansSection('simulator');
    renderSimTable(simRes);
  }

  function renderSimTable(simRes) {
    updateToggleAllNotesBtn('simulator', simRes.rows);
    var q = searchQueries.simulator;
    var filtered = [];
    simRes.rows.forEach(function (r, idx) {
      if (rowMatchesSearch(r, q)) filtered.push({ r: r, idx: idx });
    });
    updateSearchStatusBar('simulator', filtered.length, simRes.rows.length);

    var totalNet = simRes.totalIncome + simRes.totalLoanReturn - simRes.totalOutflows;
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';

    var tbody = document.getElementById('simTableBody');
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;padding:24px;" class="muted">לא נמצאו חודשים התואמים לחיפוש "' + esc(q) + '"</td></tr>';
    } else {
      tbody.innerHTML = filtered.map(function (entry) {
        var r = entry.r;
        var idx = entry.idx;
        var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        var isOpen = isRowNotesExpanded('simulator', r, idx);
        var canMoveUp = idx > 0 && !simRes.rows[idx - 1].locked;
        var canMoveDown = idx < simRes.rows.length - 1 && !simRes.rows[idx + 1].locked;
        var endTitle = r.isManualEndBalance
          ? ('יתרה ידנית (חישוב אוטומטי: ' + fmt(r.calcEndBalance) + ')')
          : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב)';
        var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('החזר הלוואה: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
        var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('מתן הלוואה: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

        var rowHtml;
        if (r.locked) {
          rowHtml = '<tr class="row-locked">' +
            '<td class="nowrap" style="font-weight:700;">' + highlightMatch(r.month, q) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.income) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + fmt(r.loanReturn) : fmt(0)) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.special) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.ongoing) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + fmt(r.loanGiven) + '</td>' +
            '<td class="num nowrap" data-sim-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td class="locked-cell-val" style="font-weight:700;color:var(--primary);">' + fmt(r.endBalance) + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</td>' +
            '<td>' + renderNotesPreviewCell('simulator', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
          '</tr>';
        } else {
          rowHtml = '<tr>' +
            '<td><input class="cell-input" style="text-align:right;font-weight:600;" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + esc(r.month) + '"/></td>' +
            '<td>' + renderDesktopCatCell('simulator', r, idx, 'income', 'incomeItems') + '</td>' +
            '<td><div><input class="cell-input" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanReturn" value="' + r.loanReturn + '" title="' + esc(retTitle) + '"/>' +
              (r.linkedLoanReturn > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') +
            '</div></td>' +
            '<td><div class="invest-cell-wrap">' +
              '<input class="cell-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="invest" value="' + r.invest + '" title="ניתן להקליד גם חישוב"/>' +
              '<div class="invest-slider-row">' +
                '<input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-sim-invest-slider="' + idx + '" aria-label="אחוז השקעה בסימולטור לחודש ' + esc(r.month) + '"/>' +
                '<span class="muted num invest-pct-pill" data-sim-invest-pct-label="' + idx + '">' + r.investPct + '%</span>' +
              '</div>' +
            '</div></td>' +
            '<td>' + renderDesktopCatCell('simulator', r, idx, 'special', 'specialItems') + '</td>' +
            '<td>' + renderDesktopCatCell('simulator', r, idx, 'ongoing', 'ongoingItems') + '</td>' +
            '<td><div><input class="cell-input" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanGiven" value="' + r.loanGiven + '" title="' + esc(giveTitle) + '"/>' +
              (r.linkedLoanGiven > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') +
            '</div></td>' +
            '<td class="num nowrap" data-sim-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + '" style="font-weight:700;color:var(--primary);min-width:70px;" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '" title="' + esc(endTitle) + '"/>' +
              (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + esc(fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
            '</div></td>' +
            '<td>' + renderNotesPreviewCell('simulator', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><div class="row-actions-cell">' +
              '<button type="button" class="btn btn-outlined move-btn" data-sim-move="' + idx + '" data-dir="-1" title="הזז למעלה" aria-label="הזז חודש למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined move-btn" data-sim-move="' + idx + '" data-dir="1" title="הזז למטה" aria-label="הזז חודש למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" data-sim-lock="' + idx + '" title="נעל עריכת חודש" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:3px 7px;" data-sim-del="' + idx + '" title="מחק חודש" aria-label="מחק חודש">✕</button>' +
            '</div></td>' +
          '</tr>';
        }
        if (isOpen) {
          rowHtml += '<tr class="notes-drawer-row' + (r.locked ? ' row-locked' : '') + '"><td colspan="11"><div class="notes-drawer-grid">' + renderNotesEditors('simulator', r, idx) + '</div></td></tr>';
        }
        return rowHtml;
      }).join('');
    }

    document.getElementById('simTableFoot').innerHTML =
      '<tr><td>סה״כ סימולטור</td><td class="num nowrap">' + fmt(simRes.totalIncome) + '</td>' +
      '<td class="num nowrap" style="color:var(--c-loan-in);">' + fmt(simRes.totalLoanReturn) + '</td>' +
      '<td class="num nowrap" data-sim-foot-invest>' + fmt(simRes.totalInvest) + '</td>' +
      '<td class="num nowrap">' + fmt(simRes.totalSpecial) + '</td><td class="num nowrap">' + fmt(simRes.totalOngoing) + '</td>' +
      '<td class="num nowrap" style="color:var(--c-loan-out);">' + fmt(simRes.totalLoanGiven) + '</td>' +
      '<td class="num nowrap" data-sim-foot-net style="color:' + totalNetCol + '">' + (totalNet >= 0 ? '+' : '') + fmt(totalNet) + '</td>' +
      '<td class="num nowrap" data-sim-foot-end style="color:var(--primary)">' + fmt(simRes.endBalance) + '</td><td colspan="2"></td></tr>';

    var simMobileList = document.getElementById('simMobileList');
    if (simMobileList) {
      if (!filtered.length) {
        simMobileList.innerHTML = '<div class="gn-empty">לא נמצאו חודשים התואמים לחיפוש "' + esc(q) + '"</div>';
      } else {
        simMobileList.innerHTML = filtered.map(function (entry) {
          var r = entry.r;
          var idx = entry.idx;
          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var isOpen = isRowNotesExpanded('simulator', r, idx);
          var canMoveUp = idx > 0 && !simRes.rows[idx - 1].locked;
          var canMoveDown = idx < simRes.rows.length - 1 && !simRes.rows[idx + 1].locked;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            return '<div class="m-row-card row-locked">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + highlightMatch(r.month, q) + '</strong><span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num" style="color:var(--primary)">' + fmt(r.endBalance) + '</strong></div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>החזר הלוואה</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>מתן הלוואה</span><strong style="color:var(--c-loan-out)">' + fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              renderLockedNotesChips(r, 'simulator') +
            '</div>';
          }

          return '<div class="m-row-card">' +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-sim-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-sim-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + '" style="padding:6px 8px;font-size:15px;color:var(--primary);" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div></div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              renderMobileCatField('simulator', r, idx, 'הכנסות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">החזר הלוואה</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">השקעה</label><span class="note-tag num" data-sim-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-sim-invest-slider="' + idx + '" aria-label="אחוז השקעה בסימולטור לחודש ' + esc(r.month) + '"/></div>' +
              renderMobileCatField('simulator', r, idx, 'מיוחדות', 'special', 'specialItems') +
              renderMobileCatField('simulator', r, idx, 'שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">מתן הלוואה</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            renderMobileNotesBox('simulator', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>סה״כ סימולטור</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + fmt(simRes.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">החזר הלוואה</span><strong class="num">' + fmt(simRes.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-sim-foot-invest>' + fmt(simRes.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + fmt(simRes.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + fmt(simRes.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מתן הלוואה</span><strong class="num">' + fmt(simRes.totalLoanGiven) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-foot-net style="color:' + totalNetCol + '">' + (totalNet >= 0 ? '+' : '') + fmt(totalNet) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">יתרה סופית</span><strong class="num" data-sim-foot-end style="color:var(--primary)">' + fmt(simRes.endBalance) + '</strong></div>' +
          '</div>' +
        '</div>';
      }
    }
  }

  // ==================== LOANS MANAGER (PER-SIDE SMART LOCKING) ====================
  function getLoanCtx(scope) {
    ensurePayloadIntegrity(appPayload);
    if (scope === 'main') {
      return {
        scope: 'main',
        prefix: 'main',
        rows: appPayload.mainData.v2Rows,
        loans: appPayload.mainData.v2Loans,
        isCollapsed: function () { return !!appPayload.mainData.v2LoansCollapsed; },
        setCollapsed: function (val) { appPayload.mainData.v2LoansCollapsed = !!val; }
      };
    }
    return {
      scope: 'simulator',
      prefix: 'sim',
      rows: appPayload.simulatorData.rows,
      loans: appPayload.simulatorData.loans,
      isCollapsed: function () { return !!appPayload.simulatorData.loansCollapsed; },
      setCollapsed: function (val) { appPayload.simulatorData.loansCollapsed = !!val; }
    };
  }

  function buildMonthOptionsHtml(rows, selectedId, includeNone, noneLabel, allowSelectedEvenIfLocked) {
    var html = '';
    if (includeNone) {
      html += '<option value=""' + (!selectedId ? ' selected' : '') + '>' + esc(noneLabel || 'ללא ניכוי מחודש') + '</option>';
    }
    rows.forEach(function (r) {
      var isSel = selectedId && r.id === selectedId;
      var dis = (r.locked && !(allowSelectedEvenIfLocked && isSel)) ? ' disabled' : '';
      html += '<option value="' + esc(r.id) + '"' + (isSel ? ' selected' : '') + dis + '>' + esc(r.month) + (r.locked ? ' (נעול)' : '') + '</option>';
    });
    return html;
  }

  function renderLoansSection(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var body = document.getElementById(p + 'LoansBody');
    var toggleBtn = document.getElementById(p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn');
    var summaryEl = document.getElementById(p + 'LoansSummary');
    var listEl = document.getElementById(p + 'LoansList');
    var giveSel = document.getElementById(p + 'LoanNewGiveMonth');
    var retSel = document.getElementById(p + 'LoanNewReturnMonth');
    if (!body || !toggleBtn || !summaryEl || !listEl || !giveSel || !retSel) return;

    var collapsed = ctx.isCollapsed();
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var totalAmt = 0;
    ctx.loans.forEach(function (it) { totalAmt += Math.max(0, Number(it.amount) || 0); });
    var pills = [];
    if (ctx.loans.length > 0) {
      pills.push('<span class="note-tag" style="color:var(--c-loan-in);">סה״כ החזרים צפויים: ' + fmt(totalAmt) + '</span>');
      pills.push('<span class="note-tag">' + ctx.loans.length + ' הלוואות</span>');
    }
    summaryEl.innerHTML = pills.join('');

    var rowMap = {};
    var unlockedRows = [];
    ctx.rows.forEach(function (r) {
      rowMap[r.id] = r;
      if (!r.locked) unlockedRows.push(r);
    });

    var curGive = giveSel.value;
    var giveValid = curGive === '' || (rowMap[curGive] && !rowMap[curGive].locked);
    if (!giveValid) curGive = '';
    giveSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curGive, true, 'ללא ניכוי מחודש (כבר ירד)', false);

    var curRet = retSel.value;
    var retValid = curRet && rowMap[curRet] && !rowMap[curRet].locked;
    if (!retValid) {
      curRet = unlockedRows.length ? unlockedRows[Math.min(1, unlockedRows.length - 1)].id : '';
    }
    retSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curRet, false, '', false);

    if (!ctx.loans.length) {
      listEl.innerHTML = '<div class="gn-empty">אין עדיין הלוואות. הזן סכום למעלה, בחר מתי תינתן ובאיזה חודש תחזור — וקטגוריית "החזר הלוואה" (ו"מתן הלוואה") תתעדכן אוטומטית.</div>';
      return;
    }

    listEl.innerHTML = ctx.loans.map(function (loan, idx) {
      var gRow = loan.giveMonthId ? rowMap[loan.giveMonthId] : null;
      var rRow = loan.returnMonthId ? rowMap[loan.returnMonthId] : null;
      var giveLocked = !!(gRow && gRow.locked);
      var retLocked = !!(rRow && rRow.locked);
      var anyLocked = giveLocked || retLocked;
      var allLocked = (loan.giveMonthId ? giveLocked : true) && (loan.returnMonthId ? retLocked : true) && anyLocked;

      var amtTitle = anyLocked ? 'לא ניתן לשנות סכום כשחודש מקושר נעול (בטל נעילת החודש כדי לערוך סכום)' : 'סכום הלוואה';
      var giveTitle = giveLocked ? 'חודש מתן ההלוואה נעול' : 'חודש מתן הלוואה';
      var retTitle = retLocked ? 'חודש החזר ההלוואה נעול' : 'חודש החזר הלוואה — ניתן לעדכן גם אם חודש המתן נעול';

      return '<div class="loan-item" data-loan-item="' + idx + '">' +
        '<span class="dot" style="background:' + (allLocked ? 'var(--muted)' : 'var(--c-loan-in)') + ';"></span>' +
        '<input class="input num" type="number" inputmode="numeric" step="50" min="0" data-loan-idx="' + idx + '" data-loan-field="amount" value="' + esc(loan.amount) + '" placeholder="סכום ₪" title="' + esc(amtTitle) + '"' + (anyLocked ? ' disabled' : '') + '/>' +
        '<input class="input loan-item-note" type="text" data-loan-idx="' + idx + '" data-loan-field="note" value="' + esc(loan.note || '') + '" placeholder="תיאור (למי / על מה)"' + (allLocked ? ' disabled' : '') + '/>' +
        '<select class="input loan-item-give" data-loan-idx="' + idx + '" data-loan-field="giveMonthId" aria-label="חודש מתן הלוואה" title="' + esc(giveTitle) + '"' + (giveLocked ? ' disabled' : '') + '>' +
          buildMonthOptionsHtml(ctx.rows, loan.giveMonthId || '', true, 'ללא ניכוי מחודש', true) +
        '</select>' +
        '<select class="input loan-item-return" data-loan-idx="' + idx + '" data-loan-field="returnMonthId" aria-label="חודש החזר הלוואה" title="' + esc(retTitle) + '"' + (retLocked ? ' disabled' : '') + '>' +
          buildMonthOptionsHtml(ctx.rows, loan.returnMonthId || '', !loan.returnMonthId || !rRow, 'בחר חודש החזרה...', true) +
        '</select>' +
        (anyLocked
          ? '<span class="note-tag" title="' + esc(giveLocked && !retLocked ? 'חודש המתן נעול — עדיין ניתן לעדכן תיאור וחודש החזרה' : 'אחד החודשים המקושרים נעול') + '">🔒 ' + (allLocked ? 'נעול' : 'חלקי') + '</span>'
          : '<button type="button" class="btn" style="padding:6px 10px;" data-loan-del="' + idx + '" aria-label="מחק הלוואה">✕</button>') +
      '</div>';
    }).join('');
  }

  function addLoanFromForm(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var amtEl = document.getElementById(p + 'LoanNewAmount');
    var noteEl = document.getElementById(p + 'LoanNewNote');
    var giveEl = document.getElementById(p + 'LoanNewGiveMonth');
    var retEl = document.getElementById(p + 'LoanNewReturnMonth');
    var amount = Number(amtEl.value) || 0;
    var returnMonthId = retEl.value;
    var giveMonthId = giveEl.value || '';
    if (amount <= 0) { amtEl.focus(); return; }
    if (!returnMonthId) { retEl.focus(); return; }

    var rowMap = {};
    ctx.rows.forEach(function (r) { rowMap[r.id] = r; });
    if ((giveMonthId && rowMap[giveMonthId] && rowMap[giveMonthId].locked) || (rowMap[returnMonthId] && rowMap[returnMonthId].locked)) {
      return;
    }

    pushUndo(scope, 'הוספת הלוואה');
    ctx.loans.push({
      id: 'loan-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      amount: amount,
      note: noteEl.value.trim(),
      giveMonthId: giveMonthId,
      returnMonthId: returnMonthId
    });
    amtEl.value = '';
    noteEl.value = '';
    if (scope === 'main') {
      onMainDataChanged();
      renderMain();
    } else {
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    }
    persistState();
    showToast('הלוואה נוספה ✓');
  }

  function setupLoanScopeHandlers(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var toggleBtnId = p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn';
    var addBtnId = p + 'LoanAddBtn';
    var amtEl = document.getElementById(p + 'LoanNewAmount');
    var noteEl = document.getElementById(p + 'LoanNewNote');
    var giveEl = document.getElementById(p + 'LoanNewGiveMonth');
    var retEl = document.getElementById(p + 'LoanNewReturnMonth');
    var listEl = document.getElementById(p + 'LoansList');

    document.getElementById(toggleBtnId).addEventListener('click', function () {
      var c = getLoanCtx(scope);
      c.setCollapsed(!c.isCollapsed());
      renderLoansSection(scope);
      persistState();
    });

    giveEl.addEventListener('change', function () {
      if (!giveEl.value) return;
      if (retEl.value === giveEl.value) {
        var c = getLoanCtx(scope);
        var gIdx = -1;
        for (var i = 0; i < c.rows.length; i++) {
          if (c.rows[i].id === giveEl.value) { gIdx = i; break; }
        }
        if (gIdx >= 0) {
          for (var j = gIdx + 1; j < c.rows.length; j++) {
            if (!c.rows[j].locked) { retEl.value = c.rows[j].id; break; }
          }
        }
      }
    });

    document.getElementById(addBtnId).addEventListener('click', function () { addLoanFromForm(scope); });
    amtEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(scope); } });
    noteEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(scope); } });

    listEl.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || el.dataset.loanField == null) return;
      var c = getLoanCtx(scope);
      var idx = Number(el.dataset.loanIdx);
      var field = el.dataset.loanField;
      var loan = c.loans[idx];
      if (!loan) return;

      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      var giveLocked = !!(loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked);
      var retLocked = !!(loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked);

      // Per-field smart lock check (e.g., allow editing returnMonthId & note even if giveMonthId is locked!)
      if (field === 'amount' && (giveLocked || retLocked)) { renderLoansSection(scope); return; }
      if (field === 'giveMonthId' && (giveLocked || (el.value && rowMap[el.value] && rowMap[el.value].locked))) { renderLoansSection(scope); return; }
      if (field === 'returnMonthId' && (retLocked || (el.value && rowMap[el.value] && rowMap[el.value].locked))) { renderLoansSection(scope); return; }
      if (field === 'note' && giveLocked && retLocked) { renderLoansSection(scope); return; }

      pushUndo(scope, 'עריכת הלוואה');
      if (field === 'amount') loan.amount = Math.max(0, Number(el.value) || 0);
      else if (field === 'note') loan.note = el.value;
      else if (field === 'giveMonthId') loan.giveMonthId = el.value || '';
      else if (field === 'returnMonthId') loan.returnMonthId = el.value || '';

      if (scope === 'main') {
        onMainDataChanged();
        renderMain();
      } else {
        appPayload.simulatorData.isCustomized = true;
        renderSimulator();
      }
      persistState();
    });

    listEl.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-loan-del]') : null;
      if (!btn) return;
      var c = getLoanCtx(scope);
      var idx = Number(btn.dataset.loanDel);
      var loan = c.loans[idx];
      if (!loan) return;
      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      if ((loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked) ||
          (loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked)) {
        return;
      }
      pushUndo(scope, 'מחיקת הלוואה');
      c.loans.splice(idx, 1);
      if (scope === 'main') {
        onMainDataChanged();
        renderMain();
      } else {
        appPayload.simulatorData.isCustomized = true;
        renderSimulator();
      }
      persistState();
      showToast('ההלוואה נמחקה', '↶ בטל', performUndo);
    });
  }

  // ==================== GOALS & TRIP BUDGETS ====================
  var lastMainEndBalance = 0;

  function computeGoalMetrics(g) {
    var items = Array.isArray(g && g.items) ? g.items : [];
    var target = Math.max(0, Math.round(Number(g && g.target) || 0));
    var effectivePaid = items.length > 0
      ? Math.max(0, sumSubItems(items))
      : Math.max(0, Math.round(Number(g && g.paid) || 0));
    var remaining = target > 0 ? Math.max(0, target - effectivePaid) : 0;
    var overBudget = target > 0 && effectivePaid > target ? (effectivePaid - target) : 0;
    var rawPct = target > 0 ? Math.round((effectivePaid / target) * 100) : (effectivePaid > 0 ? 100 : 0);
    var barPct = Math.min(100, Math.max(0, rawPct));
    return {
      target: target,
      effectivePaid: effectivePaid,
      remaining: remaining,
      overBudget: overBudget,
      rawPct: rawPct,
      barPct: barPct,
      isComplete: target > 0 && effectivePaid === target,
      isOver: overBudget > 0,
      hasItems: items.length > 0
    };
  }

  function computeGoalsStats(goals) {
    var list = Array.isArray(goals) ? goals : [];
    var totalTarget = 0, totalPaid = 0, totalRemaining = 0, totalOver = 0;
    list.forEach(function (g) {
      var m = computeGoalMetrics(g);
      totalTarget += m.target;
      totalPaid += m.effectivePaid;
      totalRemaining += m.remaining;
      totalOver += m.overBudget;
    });
    return {
      count: list.length,
      totalTarget: totalTarget,
      totalPaid: totalPaid,
      totalRemaining: totalRemaining,
      totalOver: totalOver
    };
  }

  function buildGoalIconOptionsHtml(selectedIcon) {
    var found = false;
    var opts = GOAL_ICONS.map(function (ic) {
      var sel = ic === selectedIcon ? ' selected' : '';
      if (sel) found = true;
      return '<option value="' + esc(ic) + '"' + sel + '>' + esc(ic) + '</option>';
    });
    if (!found && selectedIcon) {
      opts.unshift('<option value="' + esc(selectedIcon) + '" selected>' + esc(selectedIcon) + '</option>');
    }
    return opts.join('');
  }

  function renderMainGoals(endBalance) {
    if (typeof endBalance === 'number' && !isNaN(endBalance)) {
      lastMainEndBalance = endBalance;
    }
    var m = ensureMainSettings(appPayload.mainData);
    var body = document.getElementById('mainGoalsBody');
    var toggleBtn = document.getElementById('toggleMainGoalsBtn');
    var summaryEl = document.getElementById('mainGoalsSummary');
    var listEl = document.getElementById('mainGoalsList');
    if (!body || !toggleBtn || !summaryEl || !listEl) return;

    var collapsed = !!m.v2GoalsCollapsed;
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var goals = m.v2Goals || [];
    var stats = computeGoalsStats(goals);
    var pills = [];
    if (stats.count > 0) {
      if (stats.totalTarget > 0) {
        pills.push('<span class="note-tag num">סה״כ יעדים: ' + fmt(stats.totalTarget) + '</span>');
      }
      if (stats.totalPaid > 0) {
        pills.push('<span class="note-tag num">שולם/הוקצה: ' + fmt(stats.totalPaid) + '</span>');
      }
      if (stats.totalRemaining > 0) {
        pills.push('<span class="note-tag num" style="color:var(--primary);">נשאר ליעדים: ' + fmt(stats.totalRemaining) + '</span>');
        var freeBal = Math.round(lastMainEndBalance - stats.totalRemaining);
        var freeCol = freeBal >= 0 ? 'var(--net-pos)' : 'var(--error)';
        pills.push('<span class="note-tag num" style="color:' + freeCol + ';">פנוי בסוף התקופה: ' + fmt(freeBal) + '</span>');
      }
    }
    summaryEl.innerHTML = pills.join('');

    if (!goals.length) {
      listEl.innerHTML = '<div class="gn-empty">אין עדיין יעדים או תקציבי פרויקטים. הוסף למעלה יעד חיסכון (כמו אמריקה / כרית ביטחון) או תקציב טיסה/חופשה עם פירוט סעיפים — ונראה אוטומטית כמה כסף פנוי נשאר בחשבון.</div>';
      return;
    }

    listEl.innerHTML = goals.map(function (g, idx) {
      var gm = computeGoalMetrics(g);
      var isOpen = !!expandedGoalItems[g.id];
      var cardCls = 'goal-card' + (gm.isOver ? ' is-over' : (gm.isComplete ? ' is-complete' : ''));
      var barCls = 'goal-bar-fill' + (gm.isOver ? ' is-over' : (gm.isComplete ? ' is-complete' : ''));

      var badgeCls = 'goal-status-badge num';
      var badgeText = '';
      if (gm.isOver) {
        badgeCls += ' is-over';
        badgeText = '⚠️ חריגה ב-' + fmt(gm.overBudget);
      } else if (gm.isComplete) {
        badgeCls += ' is-complete';
        badgeText = '✓ הושלם';
      } else if (gm.target > 0) {
        badgeText = 'נשאר ' + fmt(gm.remaining);
      } else {
        badgeText = 'סה״כ ' + fmt(gm.effectivePaid);
      }

      var pctCol = gm.isOver ? 'var(--error)' : (gm.isComplete ? 'var(--net-pos)' : 'var(--primary)');
      var progressMeta = gm.target > 0
        ? '<span>שולם / הוקצה <strong class="num">' + fmt(gm.effectivePaid) + '</strong> מתוך <strong class="num">' + fmt(gm.target) + '</strong></span>' +
          '<strong class="num" style="color:' + pctCol + ';">' + gm.rawPct + '%</strong>'
        : '<span>שולם / הוקצה <strong class="num">' + fmt(gm.effectivePaid) + '</strong></span><span class="muted">ללא תקרת תקציב</span>';

      var paidFieldHtml;
      if (gm.hasItems) {
        paidFieldHtml = '<div class="loan-field">' +
          '<div class="between" style="gap:4px;"><span class="loan-field-label">שולם / הוקצה (₪)</span>' +
            '<button type="button" class="subitems-pill-btn" style="margin-top:0;" data-goal-toggle-items="' + esc(g.id) + '" title="לחץ לפתיחת פירוט הסעיפים">∑ ' + g.items.length + ' סעיפים</button>' +
          '</div>' +
          '<input class="input num cell-input-auto" type="text" readonly data-goal-toggle-items="' + esc(g.id) + '" value="' + gm.effectivePaid + '" title="מחושב אוטומטית מהסעיפים — לחץ לעריכה"/>' +
        '</div>';
      } else {
        paidFieldHtml = '<div class="loan-field">' +
          '<label class="loan-field-label">שולם / הוקצה (₪)</label>' +
          '<input class="input num" type="text" inputmode="decimal" data-goal-math="1" data-goal-idx="' + idx + '" data-goal-field="paid" value="' + gm.effectivePaid + '" title="ניתן להקליד גם חישוב (למשל 650+630)"/>' +
        '</div>';
      }

      var toggleLabel = gm.hasItems
        ? ('📋 פירוט סעיפים (' + g.items.length + ') ' + (isOpen ? '▴' : '▾'))
        : ('📋 פירוט סעיפים והערה ' + (isOpen ? '▴' : '▾'));

      var collapsedPreview = '';
      if (!isOpen) {
        var previewParts = [];
        if (gm.hasItems) previewParts.push(formatSubItemsSummary(g.items));
        if (g.note && g.note.trim()) previewParts.push(g.note.trim());
        if (previewParts.length) {
          collapsedPreview = '<div class="muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;" title="' + esc(previewParts.join(' · ')) + '">' + esc(previewParts.join(' · ')) + '</div>';
        }
      }

      var drawerHtml = '';
      if (isOpen) {
        var subRowsHtml = g.items.map(function (it, itIdx) {
          return '<div class="subitem-row">' +
            '<input class="subitem-input" type="text" data-goal-item-idx="' + idx + '" data-goal-sub-idx="' + itIdx + '" data-goal-item-prop="label" value="' + esc(it.label || '') + '" placeholder="שם סעיף (טיסה, לינה...)"/>' +
            '<input class="subitem-input num" type="text" inputmode="decimal" data-goal-math="1" data-goal-item-idx="' + idx + '" data-goal-sub-idx="' + itIdx + '" data-goal-item-prop="amount" value="' + (Number(it.amount) || 0) + '" placeholder="₪"/>' +
            '<button type="button" class="btn subitem-btn" data-goal-item-del="' + idx + '" data-goal-sub-del="' + itIdx + '" aria-label="מחק סעיף">✕</button>' +
          '</div>';
        }).join('');

        drawerHtml = '<div class="goal-items-box">' +
          (!gm.hasItems ? '<div class="goal-items-hint">הוסיפו סעיפים (למשל טיסה, לינה, סקיפאס) — סכום ה״שולם / הוקצה״ יחושב אוטומטית.</div>' : '') +
          (subRowsHtml ? '<div class="subitems-list">' + subRowsHtml + '</div>' : '') +
          '<div class="subitem-add-row">' +
            '<input class="subitem-input" type="text" data-goal-subadd-label="' + idx + '" placeholder="סעיף חדש (טיסה, מלון...)"/>' +
            '<input class="subitem-input num" type="text" inputmode="decimal" data-goal-subadd-amount="' + idx + '" placeholder="₪ / חישוב"/>' +
            '<button type="button" class="btn btn-primary subitem-btn" data-goal-subadd-btn="' + idx + '" aria-label="הוסף סעיף">+</button>' +
          '</div>' +
          '<input class="goal-note-input" type="text" data-goal-idx="' + idx + '" data-goal-field="note" value="' + esc(g.note || '') + '" placeholder="הערה קצרה (תאריכים, פרטים...)"/>' +
        '</div>';
      }

      return '<div class="' + cardCls + '" data-goal-card="' + idx + '">' +
        '<div class="goal-head">' +
          '<select class="input goal-icon-edit" data-goal-idx="' + idx + '" data-goal-field="icon" aria-label="סמל יעד">' + buildGoalIconOptionsHtml(g.icon) + '</select>' +
          '<input class="input goal-name-input" type="text" data-goal-idx="' + idx + '" data-goal-field="name" value="' + esc(g.name || '') + '" placeholder="שם היעד"/>' +
          '<span class="' + badgeCls + '">' + badgeText + '</span>' +
          '<button type="button" class="btn" style="padding:5px 9px;min-height:0;" data-goal-del="' + idx + '" aria-label="מחק יעד" title="מחק יעד">✕</button>' +
        '</div>' +
        '<div class="goal-progress-wrap">' +
          '<div class="goal-progress-meta">' + progressMeta + '</div>' +
          '<div class="goal-bar-bg"><div class="' + barCls + '" style="width:' + gm.barPct + '%;"></div></div>' +
        '</div>' +
        '<div class="goal-amounts-row">' +
          '<div class="loan-field">' +
            '<label class="loan-field-label">יעד / תקציב (₪)</label>' +
            '<input class="input num" type="text" inputmode="decimal" data-goal-math="1" data-goal-idx="' + idx + '" data-goal-field="target" value="' + gm.target + '" title="ניתן להקליד גם חישוב (למשל 5500+2000)"/>' +
          '</div>' +
          paidFieldHtml +
        '</div>' +
        '<div class="goal-foot">' +
          '<button type="button" class="btn btn-outlined notes-toggle-btn" data-goal-toggle-items="' + esc(g.id) + '">' + toggleLabel + '</button>' +
          collapsedPreview +
        '</div>' +
        drawerHtml +
      '</div>';
    }).join('');
  }

  function addGoalFromForm() {
    var iconEl = document.getElementById('mainGoalNewIcon');
    var nameEl = document.getElementById('mainGoalNewName');
    var targetEl = document.getElementById('mainGoalNewTarget');
    var paidEl = document.getElementById('mainGoalNewPaid');
    if (!nameEl || !targetEl || !paidEl) return;

    var name = nameEl.value.trim();
    if (!name) {
      nameEl.focus();
      showToast('נא להזין שם ליעד או לפרויקט');
      return;
    }

    var targetRaw = targetEl.value.trim();
    var target = 0;
    if (targetRaw !== '') {
      var pt = parseMathAmount(targetRaw);
      if (!pt || pt.value < 0) {
        targetEl.focus();
        showToast('סכום יעד לא תקין');
        return;
      }
      target = pt.value;
    }

    var paidRaw = paidEl.value.trim();
    var paid = 0;
    if (paidRaw !== '') {
      var pp = parseMathAmount(paidRaw);
      if (!pp || pp.value < 0) {
        paidEl.focus();
        showToast('סכום שכבר שולם/הוקצה לא תקין');
        return;
      }
      paid = pp.value;
    }

    var m = ensureMainSettings(appPayload.mainData);
    pushUndo('main', 'הוספת יעד: ' + name);
    m.v2Goals.push({
      id: 'goal-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      icon: (iconEl && iconEl.value) || '🎯',
      name: name,
      target: target,
      paid: paid,
      items: [],
      note: ''
    });

    nameEl.value = '';
    targetEl.value = '';
    paidEl.value = '';
    if (iconEl) iconEl.value = '🎯';
    renderMain();
    persistState();
    showToast('יעד "' + name + '" נוסף ✓');
  }

  function addGoalSubItem(goalIdx, triggerEl) {
    var m = ensureMainSettings(appPayload.mainData);
    var goal = m.v2Goals[goalIdx];
    if (!goal) return;
    var card = document.querySelector('[data-goal-card="' + goalIdx + '"]');
    if (!card) return;
    var labelEl = card.querySelector('[data-goal-subadd-label="' + goalIdx + '"]');
    var amtEl = card.querySelector('[data-goal-subadd-amount="' + goalIdx + '"]');
    if (!labelEl || !amtEl) return;

    var label = labelEl.value.trim();
    var amtRaw = amtEl.value.trim();

    // If user hit Enter on label while amount is still empty, move focus smoothly to amount
    if (triggerEl === labelEl && label && amtRaw === '') {
      amtEl.focus();
      return;
    }

    var parsed = amtRaw !== '' ? parseMathAmount(amtRaw) : null;
    if (amtRaw !== '' && (!parsed || parsed.value < 0)) {
      amtEl.focus();
      showToast('סכום סעיף לא תקין');
      return;
    }
    var amount = parsed ? parsed.value : 0;
    if (!label && amount <= 0) {
      labelEl.focus();
      return;
    }

    pushUndo('main', 'הוספת סעיף ליעד');
    if (!Array.isArray(goal.items)) goal.items = [];
    goal.items.push({
      id: 'gi-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      label: label || 'סעיף',
      amount: amount
    });
    goal.paid = Math.max(0, sumSubItems(goal.items));
    expandedGoalItems[goal.id] = true;
    renderMain();
    persistState();
    if (parsed && parsed.wasExpression) {
      showToast('חושב ונוסף: ' + fmt(amount));
    }

    var nextLabel = document.querySelector('[data-goal-subadd-label="' + goalIdx + '"]');
    if (nextLabel) nextLabel.focus();
  }

  function setupGoalsHandlers() {
    var toggleBtn = document.getElementById('toggleMainGoalsBtn');
    var addBtn = document.getElementById('mainGoalAddBtn');
    var nameEl = document.getElementById('mainGoalNewName');
    var targetEl = document.getElementById('mainGoalNewTarget');
    var paidEl = document.getElementById('mainGoalNewPaid');
    var listEl = document.getElementById('mainGoalsList');
    if (!toggleBtn || !addBtn || !listEl) return;

    toggleBtn.addEventListener('click', function () {
      var m = ensureMainSettings(appPayload.mainData);
      m.v2GoalsCollapsed = !m.v2GoalsCollapsed;
      renderMainGoals();
      persistState();
    });

    addBtn.addEventListener('click', addGoalFromForm);
    [nameEl, targetEl, paidEl].forEach(function (inp) {
      if (!inp) return;
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          addGoalFromForm();
        }
      });
    });

    listEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var el = e.target;
      if (!el || !el.dataset) return;
      if (el.dataset.goalSubaddLabel != null) {
        e.preventDefault();
        addGoalSubItem(Number(el.dataset.goalSubaddLabel), el);
        return;
      }
      if (el.dataset.goalSubaddAmount != null) {
        e.preventDefault();
        addGoalSubItem(Number(el.dataset.goalSubaddAmount), el);
        return;
      }
      if (el.dataset.goalMath === '1') {
        e.preventDefault();
        el.blur();
      }
    });

    listEl.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.dataset) return;
      var m = ensureMainSettings(appPayload.mainData);

      // Sub-item edit
      if (el.dataset.goalItemProp != null) {
        var gIdx = Number(el.dataset.goalItemIdx);
        var sIdx = Number(el.dataset.goalSubIdx);
        var prop = el.dataset.goalItemProp;
        var goal = m.v2Goals[gIdx];
        if (!goal || !Array.isArray(goal.items) || !goal.items[sIdx]) return;

        var mathToast = null;
        if (prop === 'amount') {
          var raw = el.value.trim();
          var parsed = raw === '' ? { value: 0, wasExpression: false } : parseMathAmount(raw);
          if (!parsed || parsed.value < 0) {
            renderMainGoals();
            showToast('סכום לא תקין');
            return;
          }
          pushUndo('main', 'עריכת סעיף ביעד');
          goal.items[sIdx].amount = parsed.value;
          goal.paid = Math.max(0, sumSubItems(goal.items));
          if (parsed.wasExpression) mathToast = 'חושב: ' + fmt(parsed.value);
        } else if (prop === 'label') {
          pushUndo('main', 'עריכת סעיף ביעד');
          goal.items[sIdx].label = el.value;
        }
        renderMain();
        persistState();
        if (mathToast) showToast(mathToast);
        return;
      }

      // Top-level goal field edit
      if (el.dataset.goalField == null) return;
      var idx = Number(el.dataset.goalIdx);
      var field = el.dataset.goalField;
      var g = m.v2Goals[idx];
      if (!g) return;

      var calcToast = null;
      if (field === 'target' || field === 'paid') {
        if (field === 'paid' && Array.isArray(g.items) && g.items.length > 0) {
          renderMainGoals();
          return;
        }
        var rawVal = el.value.trim();
        var res = rawVal === '' ? { value: 0, wasExpression: false } : parseMathAmount(rawVal);
        if (!res || res.value < 0) {
          renderMainGoals();
          showToast('סכום לא תקין');
          return;
        }
        pushUndo('main', 'עריכת יעד');
        g[field] = res.value;
        if (res.wasExpression) calcToast = 'חושב: ' + fmt(res.value);
      } else if (field === 'name' || field === 'icon' || field === 'note') {
        pushUndo('main', 'עריכת יעד');
        g[field] = el.value;
      } else {
        return;
      }

      renderMain();
      persistState();
      if (calcToast) showToast(calcToast);
    });

    listEl.addEventListener('click', function (e) {
      var m = ensureMainSettings(appPayload.mainData);

      var toggleEl = e.target.closest ? e.target.closest('[data-goal-toggle-items]') : null;
      if (toggleEl) {
        var gid = toggleEl.dataset.goalToggleItems;
        expandedGoalItems[gid] = !expandedGoalItems[gid];
        renderMainGoals();
        if (expandedGoalItems[gid]) {
          var goalIdx = m.v2Goals.findIndex(function (x) { return x.id === gid; });
          if (goalIdx >= 0) {
            var addLbl = document.querySelector('[data-goal-subadd-label="' + goalIdx + '"]');
            if (addLbl) addLbl.focus();
          }
        }
        return;
      }

      var addSubBtn = e.target.closest ? e.target.closest('[data-goal-subadd-btn]') : null;
      if (addSubBtn) {
        addGoalSubItem(Number(addSubBtn.dataset.goalSubaddBtn), addSubBtn);
        return;
      }

      var delSubBtn = e.target.closest ? e.target.closest('[data-goal-item-del]') : null;
      if (delSubBtn) {
        var gi = Number(delSubBtn.dataset.goalItemDel);
        var si = Number(delSubBtn.dataset.goalSubDel);
        var gl = m.v2Goals[gi];
        if (!gl || !Array.isArray(gl.items) || !gl.items[si]) return;
        pushUndo('main', 'מחיקת סעיף מיעד');
        gl.items.splice(si, 1);
        gl.paid = Math.max(0, sumSubItems(gl.items));
        renderMain();
        persistState();
        showToast('הסעיף נמחק', '↶ בטל', performUndo);
        return;
      }

      var delGoalBtn = e.target.closest ? e.target.closest('[data-goal-del]') : null;
      if (delGoalBtn) {
        var idx = Number(delGoalBtn.dataset.goalDel);
        var targetGoal = m.v2Goals[idx];
        if (!targetGoal) return;
        var doDelete = function () {
          pushUndo('main', 'מחיקת יעד');
          delete expandedGoalItems[targetGoal.id];
          m.v2Goals.splice(idx, 1);
          renderMain();
          persistState();
          showToast('היעד נמחק', '↶ בטל', performUndo);
        };
        var hasContent = (Number(targetGoal.target) || 0) > 0 ||
          (Number(targetGoal.paid) || 0) > 0 ||
          (Array.isArray(targetGoal.items) && targetGoal.items.length > 0) ||
          (targetGoal.note && targetGoal.note.trim());
        if (hasContent) {
          openConfirmModal('מחיקת יעד', 'למחוק את היעד "' + (targetGoal.name || 'ללא שם') + '"?', 'מחק', doDelete);
        } else {
          doDelete();
        }
      }
    });
  }

  // ==================== GENERAL NOTES ====================
  function getGeneralNoteDot(kind) {
    if (kind === 'income') return 'var(--c1)';
    if (kind === 'expense') return 'var(--c3)';
    return 'var(--primary)';
  }

  function renderGeneralNotesSummary() {
    ensurePayloadIntegrity(appPayload);
    var gn = appPayload.generalNotes;
    var summaryEl = document.getElementById('generalNotesSummary');
    if (!summaryEl) return;
    var pendingInc = 0, pendingExp = 0;
    gn.items.forEach(function (it) {
      var amt = Number(it.amount) || 0;
      if (amt > 0) {
        if (it.kind === 'income') pendingInc += amt;
        else if (it.kind === 'expense') pendingExp += amt;
      }
    });
    var pills = [];
    if (pendingInc > 0) {
      pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c1);"></span>הכנסות אפשריות: ~' + fmt(pendingInc) + '</span>');
    }
    if (pendingExp > 0) {
      pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c3);"></span>הוצאות אפשריות: ~' + fmt(pendingExp) + '</span>');
    }
    if (gn.items.length > 0) {
      pills.push('<span class="note-tag">' + gn.items.length + ' פריטים</span>');
    } else if (gn.freeText && gn.freeText.trim()) {
      pills.push('<span class="note-tag">יש הערה חופשית</span>');
    }
    summaryEl.innerHTML = pills.join('');
  }

  function renderGeneralNotes() {
    ensurePayloadIntegrity(appPayload);
    var gn = appPayload.generalNotes;
    var body = document.getElementById('generalNotesBody');
    var toggleBtn = document.getElementById('toggleGeneralNotesBtn');
    var freeEl = document.getElementById('generalNotesFreeText');
    var listEl = document.getElementById('generalNotesList');
    if (!body || !toggleBtn || !freeEl || !listEl) return;

    body.classList.toggle('hidden', !!gn.collapsed);
    toggleBtn.textContent = gn.collapsed ? 'הצג ▾' : 'הסתר ▴';
    if (document.activeElement !== freeEl) {
      freeEl.value = gn.freeText || '';
    }

    renderGeneralNotesSummary();

    if (!gn.items.length) {
      listEl.innerHTML = '<div class="gn-empty">אין עדיין פריטים ברשימה. אפשר להוסיף למעלה הכנסות או הוצאות שעדיין לא ידוע מתי יקרו (או אם בכלל), או לכתוב בהערות החופשיות למטה.</div>';
      return;
    }

    listEl.innerHTML = gn.items.map(function (it, idx) {
      var kind = it.kind || 'note';
      var amt = (it.amount !== '' && it.amount != null) ? it.amount : '';
      return '<div class="gn-item" data-gn-idx="' + idx + '">' +
        '<span class="dot gn-item-dot" style="background:' + getGeneralNoteDot(kind) + ';"></span>' +
        '<select class="input gn-item-kind" data-gn-idx="' + idx + '" data-gn-field="kind" aria-label="סוג">' +
          '<option value="note"' + (kind === 'note' ? ' selected' : '') + '>הערה כללית</option>' +
          '<option value="income"' + (kind === 'income' ? ' selected' : '') + '>הכנסה אפשרית</option>' +
          '<option value="expense"' + (kind === 'expense' ? ' selected' : '') + '>הוצאה אפשרית</option>' +
        '</select>' +
        '<input class="input gn-item-text" type="text" data-gn-idx="' + idx + '" data-gn-field="text" value="' + esc(it.text || '') + '" placeholder="תיאור הפריט או ההערה..."/>' +
        '<input class="input num gn-item-amount" type="number" inputmode="numeric" step="50" data-gn-idx="' + idx + '" data-gn-field="amount" value="' + esc(amt) + '" placeholder="₪ אופציונלי"/>' +
        '<button type="button" class="btn gn-item-del" style="padding:6px 10px;" data-gn-del="' + idx + '" aria-label="מחק הערה">✕</button>' +
      '</div>';
    }).join('');
  }

  // ==================== TABS & MASTER RENDER ====================
  function renderAll() {
    if (window.BudgetCharts) window.BudgetCharts.hideTooltip();
    if (activeTab === 'main') renderMain();
    else renderSimulator();
    renderGeneralNotes();
    updateHistoryButtons();
    updateHeaderConnectionSubtitle();
  }

  function switchTab(name) {
    activeTab = name;
    document.getElementById('tabMainBtn').setAttribute('aria-selected', name === 'main' ? 'true' : 'false');
    document.getElementById('tabSimBtn').setAttribute('aria-selected', name === 'simulator' ? 'true' : 'false');
    document.getElementById('panel-main').classList.toggle('hidden', name !== 'main');
    document.getElementById('panel-simulator').classList.toggle('hidden', name !== 'simulator');
    renderAll();
  }

  // ==================== MAIN TABLE EVENTS ====================
  function updateMainInvestRowInPlace(idx, pct, activeSliderEl) {
    var m = ensureMainSettings(appPayload.mainData);
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var data = computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    renderMainSummaryVisuals(data);

    var row = data.rows[idx];
    [document.getElementById('mainTableBody'), document.getElementById('mainMobileList')].forEach(function (c) {
      if (!c) return;
      if (row) {
        var invInp = c.querySelector('[data-idx="' + idx + '"][data-field="invest"]');
        if (invInp) invInp.value = row.invest;
        var pctLbl = c.querySelector('[data-invest-pct-label="' + idx + '"]');
        if (pctLbl) pctLbl.textContent = pct + '%';
        var otherSlider = c.querySelector('[data-main-invest-slider="' + idx + '"]');
        if (otherSlider && otherSlider !== activeSliderEl) otherSlider.value = pct;
      }
      data.rows.forEach(function (r, rIdx) {
        var netCell = c.querySelector('[data-net-cell="' + rIdx + '"]');
        if (netCell) {
          netCell.textContent = (r.net >= 0 ? '+' : '') + fmt(r.net);
          netCell.style.color = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var endInp = c.querySelector('[data-idx="' + rIdx + '"][data-field="endBalance"]');
        if (endInp) endInp.value = r.endBalance;
      });
    });

    var totalNet = data.totalIncome + data.totalLoanReturn - data.totalOutflows;
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    document.querySelectorAll('[data-main-foot-invest]').forEach(function (el) { el.textContent = fmt(data.totalInvest); });
    document.querySelectorAll('[data-main-foot-net]').forEach(function (el) {
      el.textContent = (totalNet >= 0 ? '+' : '') + fmt(totalNet);
      el.style.color = totalNetCol;
    });
    document.querySelectorAll('[data-main-foot-end]').forEach(function (el) { el.textContent = fmt(data.endBalance); });
  }

  function handleMainInput(e) {
    var el = e.target;
    if (!el || el.dataset.mainInvestSlider == null) return;
    var idx = Number(el.dataset.mainInvestSlider);
    var row = appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    if (!mainSliderUndoSnapshot) {
      mainSliderUndoSnapshot = makeHistorySnapshot('main', 'אחוז הפרשה להשקעה');
    }
    var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
    row.investPct = pct;
    row.invest = Math.round((Number(row.income) || 0) * (pct / 100));
    updateMainInvestRowInPlace(idx, pct, el);
  }

  // ==================== SUB-ITEMS & MATH INTERACTION HELPERS ====================
  function getScopeRows(scope) {
    return scope === 'main' ? appPayload.mainData.v2Rows : appPayload.simulatorData.rows;
  }

  function commitScopeMutation(scope) {
    if (scope === 'main') {
      onMainDataChanged();
      renderMain();
    } else {
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    }
    persistState();
  }

  function openSubItemsDrawerFor(scope, rowKey, rowIdx, catValueField, sourceEl) {
    expandedNotes[scope][rowKey] = true;
    if (scope === 'main') renderMain();
    else renderSimulator();
    var containerId = (sourceEl && sourceEl.closest && sourceEl.closest('#mainMobileList, #simMobileList'))
      ? (scope === 'main' ? 'mainMobileList' : 'simMobileList')
      : (scope === 'main' ? 'mainTableBody' : 'simTableBody');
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
    var parsedAmt = amtEl ? parseMathAmount(amtEl.value) : null;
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
    syncRowCategoryFromSubItems(row, cat, scope, rowIdx);

    var container = addRowEl.closest('#mainTableBody, #mainMobileList, #simTableBody, #simMobileList');
    var containerId = container ? container.id : (scope === 'main' ? 'mainTableBody' : 'simTableBody');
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

    pushUndo(scope, 'עריכת פריט ב' + cat.label);
    if (prop === 'label') {
      item.label = el.value;
    } else if (prop === 'amount') {
      var parsed = parseMathAmount(el.value);
      var amt = parsed ? Math.max(0, parsed.value) : 0;
      item.amount = amt;
      if (parsed && parsed.wasExpression) {
        showToast(parsed.raw + ' = ' + fmt(amt));
      }
    }
    syncRowCategoryFromSubItems(row, cat, scope, rowIdx);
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

  function handleMainChange(e) {
    if (handleSharedSubItemChange(e)) return;
    var el = e.target;
    if (!el) return;
    if (el.dataset.mainInvestSlider != null) {
      var sIdx = Number(el.dataset.mainInvestSlider);
      var sRow = appPayload.mainData.v2Rows[sIdx];
      if (!sRow || sRow.locked) return;
      var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
      if (mainSliderUndoSnapshot) {
        pushPreCapturedUndo('main', mainSliderUndoSnapshot);
        mainSliderUndoSnapshot = null;
      } else {
        pushUndo('main', 'אחוז הפרשה להשקעה');
        sRow.investPct = pct;
        sRow.invest = Math.round((Number(sRow.income) || 0) * (pct / 100));
      }
      onMainDataChanged();
      renderMain();
      persistState();
      return;
    }

    if (el.dataset.field == null) return;
    var idx = Number(el.dataset.idx);
    var field = el.dataset.field;
    var row = appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    ensureMainSettings(appPayload.mainData);
    pushUndo('main', 'עריכת ' + (row.month || 'חודש'));

    var mathToast = null;
    if (field === 'month') {
      row.month = el.value;
    } else if (isCommentField(field)) {
      row[field] = el.value;
      onMainDataChanged();
      refreshNotesPreviewInPlace('main', row, idx);
      // Re-render notes drawer quietly if parse-note button visibility changed
      renderMain();
      persistState();
      return;
    } else if (field === 'endBalance') {
      var rawEnd = String(el.value).trim();
      if (rawEnd === '') {
        delete row.manualEndBalance;
      } else {
        var parsedEnd = parseMathAmount(rawEnd);
        row.manualEndBalance = parsedEnd ? parsedEnd.value : 0;
        if (parsedEnd && parsedEnd.wasExpression) mathToast = parsedEnd.raw + ' = ' + fmt(parsedEnd.value);
      }
    } else if (field === 'loanReturn' || field === 'loanGiven') {
      var loanMaps = buildLoanMaps(appPayload.mainData.v2Loans);
      var linkedVal = row.id ? ((field === 'loanReturn' ? loanMaps.returnById[row.id] : loanMaps.givenById[row.id]) || 0) : 0;
      var parsedLoan = parseMathAmount(el.value);
      var loanVal = parsedLoan ? parsedLoan.value : 0;
      row[field] = loanVal - linkedVal;
      if (parsedLoan && parsedLoan.wasExpression) mathToast = parsedLoan.raw + ' = ' + fmt(loanVal);
    } else {
      var parsedNum = parseMathAmount(el.value);
      var numVal = parsedNum ? parsedNum.value : 0;
      row[field] = numVal;
      if (parsedNum && parsedNum.wasExpression) mathToast = parsedNum.raw + ' = ' + fmt(numVal);
      if (field === 'income') {
        row.investPct = getRowInvestPct(row);
        row.invest = Math.round(numVal * (row.investPct / 100));
      } else if (field === 'invest') {
        var inc = Number(row.income) || 0;
        row.investPct = inc > 0 ? Math.min(100, Math.max(0, Math.round((numVal / inc) * 100))) : 0;
      }
    }

    var refocus = captureFocusedField();
    onMainDataChanged();
    renderMain();
    restoreFocusedField(refocus);
    persistState();
    if (mathToast) showToast(mathToast);
  }

  function deleteMainRowAt(idx) {
    var row = appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    var monthName = row.month || 'חודש';
    pushUndo('main', 'מחיקת ' + monthName);
    var removed = appPayload.mainData.v2Rows.splice(idx, 1)[0];
    if (removed) {
      delete expandedNotes.main[getRowKey(removed, idx)];
      (appPayload.mainData.v2Loans || []).forEach(function (loan) {
        if (loan.giveMonthId === removed.id) loan.giveMonthId = '';
        if (loan.returnMonthId === removed.id) loan.returnMonthId = '';
      });
    }
    onMainDataChanged();
    renderMain();
    persistState();
    showToast('החודש "' + monthName + '" נמחק', '↶ בטל', performUndo);
  }

  function handleMainClick(e) {
    if (handleSharedSubItemClick(e)) return;

    var toggleEl = e.target.closest ? e.target.closest('[data-toggle-notes="main"]') : null;
    if (toggleEl) {
      var key = toggleEl.dataset.rowKey;
      var focusSubcat = toggleEl.dataset.focusSubcat;
      var rowIdx = toggleEl.dataset.rowIdx;
      if (focusSubcat) expandedNotes.main[key] = true;
      else expandedNotes.main[key] = !expandedNotes.main[key];
      renderMain();
      if (focusSubcat && rowIdx != null) {
        var container = toggleEl.closest('#mainTableBody, #mainMobileList') || document.getElementById('mainTableBody');
        var target = container && container.querySelector('[data-subadd-label="1"][data-subadd-scope="main"][data-subadd-row="' + rowIdx + '"][data-subadd-cat="' + focusSubcat + '"]');
        if (target && typeof target.focus === 'function') target.focus();
      }
      return;
    }

    var btn = e.target.closest ? e.target.closest('button') : e.target;
    if (!btn) return;

    if (btn.dataset.mainMove != null) {
      var mIdx = Number(btn.dataset.mainMove);
      var dir = Number(btn.dataset.dir);
      var targetIdx = mIdx + dir;
      var rows = appPayload.mainData.v2Rows;
      if (!rows[mIdx] || !rows[targetIdx] || rows[mIdx].locked || rows[targetIdx].locked) return;
      pushUndo('main', 'שינוי סדר חודשים');
      var tmp = rows[mIdx];
      rows[mIdx] = rows[targetIdx];
      rows[targetIdx] = tmp;
      onMainDataChanged();
      renderMain();
      persistState();
    } else if (btn.dataset.mainLock != null) {
      var lIdx = Number(btn.dataset.mainLock);
      var lRow = appPayload.mainData.v2Rows[lIdx];
      if (!lRow) return;
      pushUndo('main', lRow.locked ? 'ביטול נעילת חודש' : 'נעילת חודש');
      lRow.locked = !lRow.locked;
      onMainDataChanged();
      renderMain();
      persistState();
    } else if (btn.dataset.mainMode != null) {
      var i = Number(btn.dataset.mainMode);
      var r = appPayload.mainData.v2Rows[i];
      if (!r || r.locked || getRowSubItems(r, 'ongoingItems').length > 0) return;
      var presets = getOngoingPresets();
      pushUndo('main', 'שינוי מפתח שוטפות');
      r.ongoing = Number(r.ongoing) === presets[1].amount ? presets[0].amount : presets[1].amount;
      onMainDataChanged();
      renderMain();
      persistState();
    } else if (btn.dataset.mainResetEnd != null) {
      var rIdx = Number(btn.dataset.mainResetEnd);
      if (!appPayload.mainData.v2Rows[rIdx] || appPayload.mainData.v2Rows[rIdx].locked) return;
      pushUndo('main', 'איפוס יתרת סוף חודש לאוטומטי');
      delete appPayload.mainData.v2Rows[rIdx].manualEndBalance;
      onMainDataChanged();
      renderMain();
      persistState();
    } else if (btn.dataset.mainDel != null) {
      var d = Number(btn.dataset.mainDel);
      var rowToDel = appPayload.mainData.v2Rows[d];
      if (!rowToDel || rowToDel.locked) return;
      if (isRowNonEmpty(rowToDel)) {
        openConfirmModal(
          'מחיקת חודש "' + (rowToDel.month || 'ללא שם') + '"',
          'החודש מכיל נתונים או הערות. האם למחוק אותו? (ניתן לשחזר מיד בלחיצה על ביטול)',
          'מחק חודש',
          function () { deleteMainRowAt(d); }
        );
      } else {
        deleteMainRowAt(d);
      }
    }
  }

  // ==================== SIMULATOR TABLE & SLIDER EVENTS ====================
  function updateSimInvestRowInPlace(idx, pct, activeSliderEl) {
    var m = ensureMainSettings(appPayload.mainData);
    var s = appPayload.simulatorData;
    var simRes = computeSimulatorVisuals(m, s);
    var row = simRes.rows[idx];

    [document.getElementById('simTableBody'), document.getElementById('simMobileList')].forEach(function (c) {
      if (!c) return;
      if (row) {
        var invInp = c.querySelector('[data-sim-idx="' + idx + '"][data-sim-field="invest"]');
        if (invInp) invInp.value = row.invest;
        var pctLbl = c.querySelector('[data-sim-invest-pct-label="' + idx + '"]');
        if (pctLbl) pctLbl.textContent = pct + '%';
        var otherSlider = c.querySelector('[data-sim-invest-slider="' + idx + '"]');
        if (otherSlider && otherSlider !== activeSliderEl) otherSlider.value = pct;
      }
      simRes.rows.forEach(function (r, rIdx) {
        var netCell = c.querySelector('[data-sim-net-cell="' + rIdx + '"]');
        if (netCell) {
          netCell.textContent = (r.net >= 0 ? '+' : '') + fmt(r.net);
          netCell.style.color = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var endInp = c.querySelector('[data-sim-idx="' + rIdx + '"][data-sim-field="endBalance"]');
        if (endInp) endInp.value = r.endBalance;
      });
    });

    var totalNet = simRes.totalIncome + simRes.totalLoanReturn - simRes.totalOutflows;
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    document.querySelectorAll('[data-sim-foot-invest]').forEach(function (el) { el.textContent = fmt(simRes.totalInvest); });
    document.querySelectorAll('[data-sim-foot-net]').forEach(function (el) {
      el.textContent = (totalNet >= 0 ? '+' : '') + fmt(totalNet);
      el.style.color = totalNetCol;
    });
    document.querySelectorAll('[data-sim-foot-end]').forEach(function (el) { el.textContent = fmt(simRes.endBalance); });
  }

  function handleSimInput(e) {
    var el = e.target;
    if (!el || el.dataset.simInvestSlider == null) return;
    var idx = Number(el.dataset.simInvestSlider);
    var row = appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;
    if (!simSliderUndoSnapshot) {
      simSliderUndoSnapshot = makeHistorySnapshot('simulator', 'אחוז השקעה בסימולטור');
    }
    var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
    row.investPct = pct;
    row.invest = Math.round((Number(row.income) || 0) * (pct / 100));
    appPayload.simulatorData.isCustomized = true;
    updateSimInvestRowInPlace(idx, pct, el);
  }

  function handleSimChange(e) {
    if (handleSharedSubItemChange(e)) return;
    var el = e.target;
    if (!el) return;
    if (el.dataset.simInvestSlider != null) {
      var sIdx = Number(el.dataset.simInvestSlider);
      var sRow = appPayload.simulatorData.rows[sIdx];
      if (!sRow || sRow.locked) return;
      var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
      if (simSliderUndoSnapshot) {
        pushPreCapturedUndo('simulator', simSliderUndoSnapshot);
        simSliderUndoSnapshot = null;
      } else {
        pushUndo('simulator', 'אחוז השקעה בסימולטור');
        sRow.investPct = pct;
        sRow.invest = Math.round((Number(sRow.income) || 0) * (pct / 100));
      }
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      persistState();
      return;
    }

    if (el.dataset.simField == null) return;
    var idx = Number(el.dataset.simIdx);
    var field = el.dataset.simField;
    var row = appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;

    pushUndo('simulator', 'עריכה בסימולטור');
    appPayload.simulatorData.isCustomized = true;

    var mathToast = null;
    if (field === 'month') {
      row.month = el.value;
    } else if (isCommentField(field)) {
      row[field] = el.value;
      refreshNotesPreviewInPlace('simulator', row, idx);
      renderSimulator();
      persistState();
      return;
    } else if (field === 'endBalance') {
      var rawEnd = String(el.value).trim();
      if (rawEnd === '') {
        delete row.manualEndBalance;
      } else {
        var parsedEnd = parseMathAmount(rawEnd);
        row.manualEndBalance = parsedEnd ? parsedEnd.value : 0;
        if (parsedEnd && parsedEnd.wasExpression) mathToast = parsedEnd.raw + ' = ' + fmt(parsedEnd.value);
      }
    } else if (field === 'loanReturn' || field === 'loanGiven') {
      var loanMaps = buildLoanMaps(appPayload.simulatorData.loans);
      var linkedVal = row.id ? ((field === 'loanReturn' ? loanMaps.returnById[row.id] : loanMaps.givenById[row.id]) || 0) : 0;
      var parsedLoan = parseMathAmount(el.value);
      var loanVal = parsedLoan ? parsedLoan.value : 0;
      row[field] = loanVal - linkedVal;
      if (parsedLoan && parsedLoan.wasExpression) mathToast = parsedLoan.raw + ' = ' + fmt(loanVal);
    } else {
      var parsedNum = parseMathAmount(el.value);
      var v = parsedNum ? parsedNum.value : 0;
      row[field] = v;
      if (parsedNum && parsedNum.wasExpression) mathToast = parsedNum.raw + ' = ' + fmt(v);
      if (field === 'income') {
        var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
        if (appPayload.simulatorData.autoSyncInvest && idx >= startIdx) {
          row.investPct = appPayload.simulatorData.investPct;
          row.invest = Math.round(v * (appPayload.simulatorData.investPct / 100));
        } else {
          row.investPct = getRowInvestPct(row);
          row.invest = Math.round(v * (row.investPct / 100));
        }
      } else if (field === 'invest') {
        var inc = Number(row.income) || 0;
        row.investPct = inc > 0 ? Math.min(100, Math.max(0, Math.round((v / inc) * 100))) : 0;
      }
    }

    var refocus = captureFocusedField();
    renderSimulator();
    restoreFocusedField(refocus);
    persistState();
    if (mathToast) showToast(mathToast);
  }

  function deleteSimRowAt(idx) {
    var row = appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;
    var monthName = row.month || 'חודש';
    pushUndo('simulator', 'מחיקת ' + monthName + ' בסימולטור');
    appPayload.simulatorData.isCustomized = true;
    var removed = appPayload.simulatorData.rows.splice(idx, 1)[0];
    if (removed) {
      delete expandedNotes.simulator[getRowKey(removed, idx)];
      (appPayload.simulatorData.loans || []).forEach(function (loan) {
        if (loan.giveMonthId === removed.id) loan.giveMonthId = '';
        if (loan.returnMonthId === removed.id) loan.returnMonthId = '';
      });
    }
    renderSimulator();
    persistState();
    showToast('החודש "' + monthName + '" נמחק מהסימולטור', '↶ בטל', performUndo);
  }

  function handleSimClick(e) {
    if (handleSharedSubItemClick(e)) return;

    var toggleEl = e.target.closest ? e.target.closest('[data-toggle-notes="simulator"]') : null;
    if (toggleEl) {
      var key = toggleEl.dataset.rowKey;
      var focusSubcat = toggleEl.dataset.focusSubcat;
      var rowIdx = toggleEl.dataset.rowIdx;
      if (focusSubcat) expandedNotes.simulator[key] = true;
      else expandedNotes.simulator[key] = !expandedNotes.simulator[key];
      renderSimulator();
      if (focusSubcat && rowIdx != null) {
        var container = toggleEl.closest('#simTableBody, #simMobileList') || document.getElementById('simTableBody');
        var target = container && container.querySelector('[data-subadd-label="1"][data-subadd-scope="simulator"][data-subadd-row="' + rowIdx + '"][data-subadd-cat="' + focusSubcat + '"]');
        if (target && typeof target.focus === 'function') target.focus();
      }
      return;
    }

    var btn = e.target.closest ? e.target.closest('button') : e.target;
    if (!btn) return;

    if (btn.dataset.simMove != null) {
      var mIdx = Number(btn.dataset.simMove);
      var dir = Number(btn.dataset.dir);
      var targetIdx = mIdx + dir;
      var rows = appPayload.simulatorData.rows;
      if (!rows[mIdx] || !rows[targetIdx] || rows[mIdx].locked || rows[targetIdx].locked) return;
      pushUndo('simulator', 'שינוי סדר חודשים בסימולטור');
      appPayload.simulatorData.isCustomized = true;
      var tmp = rows[mIdx];
      rows[mIdx] = rows[targetIdx];
      rows[targetIdx] = tmp;
      renderSimulator();
      persistState();
      return;
    }
    if (btn.dataset.simLock != null) {
      var lIdx = Number(btn.dataset.simLock);
      var lRow = appPayload.simulatorData.rows[lIdx];
      if (!lRow) return;
      pushUndo('simulator', lRow.locked ? 'ביטול נעילת חודש בסימולטור' : 'נעילת חודש בסימולטור');
      appPayload.simulatorData.isCustomized = true;
      lRow.locked = !lRow.locked;
      renderSimulator();
      persistState();
      return;
    }
    if (btn.dataset.simResetEnd != null) {
      var rIdx = Number(btn.dataset.simResetEnd);
      if (!appPayload.simulatorData.rows[rIdx] || appPayload.simulatorData.rows[rIdx].locked) return;
      pushUndo('simulator', 'איפוס יתרה משוערת לאוטומטי');
      appPayload.simulatorData.isCustomized = true;
      delete appPayload.simulatorData.rows[rIdx].manualEndBalance;
      renderSimulator();
      persistState();
      return;
    }
    if (btn.dataset.simDel != null) {
      var dIdx = Number(btn.dataset.simDel);
      var rowToDel = appPayload.simulatorData.rows[dIdx];
      if (!rowToDel || rowToDel.locked) return;
      if (isRowNonEmpty(rowToDel)) {
        openConfirmModal(
          'מחיקת חודש "' + (rowToDel.month || 'ללא שם') + '" מהסימולטור',
          'החודש מכיל נתונים. למחוק אותו מהסימולטור?',
          'מחק חודש',
          function () { deleteSimRowAt(dIdx); }
        );
      } else {
        deleteSimRowAt(dIdx);
      }
    }
  }

  // ==================== SIGN-IN SCREEN & ACCOUNT UI ====================
  function renderAccountProfileInModal() {
    var box = document.getElementById('accountProfileBox');
    var signInBtn = document.getElementById('modalGoogleSignInBtn');
    var signOutBtn = document.getElementById('modalSignOutBtn');
    if (!box) return;

    if (currentUser) {
      var name = currentUser.displayName || 'משתמש Google';
      var email = currentUser.email || '';
      var avatarHtml = currentUser.photoURL
        ? '<img src="' + esc(currentUser.photoURL) + '" alt="" class="account-avatar" referrerpolicy="no-referrer" />'
        : '<span class="account-avatar">' + esc((name || email || 'G').charAt(0).toUpperCase()) + '</span>';
      box.innerHTML = avatarHtml +
        '<div class="account-meta"><strong>' + esc(name) + '</strong><span>' + esc(email) + ' · מסונכרן בזמן אמת</span></div>';
      if (signInBtn) signInBtn.classList.add('hidden');
      if (signOutBtn) signOutBtn.classList.remove('hidden');
    } else if (getFirebaseConfig()) {
      box.innerHTML = '<span class="account-avatar">G</span>' +
        '<div class="account-meta"><strong>מצב מקומי בלבד</strong><span>התחבר עם Google כדי לסנכרן בין מחשב לטלפון</span></div>';
      if (signInBtn) signInBtn.classList.remove('hidden');
      if (signOutBtn) signOutBtn.classList.add('hidden');
    } else {
      box.innerHTML = '<span class="account-avatar">⚙️</span>' +
        '<div class="account-meta"><strong>Firebase טרם הוגדר</strong><span>הוסף את הגדרות ה-Firebase ב-firebase-config.js או ממסך ההתחברות</span></div>';
      if (signInBtn) signInBtn.classList.add('hidden');
      if (signOutBtn) signOutBtn.classList.add('hidden');
    }
  }

  function showLockScreen(prefillError) {
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('lockScreen').classList.remove('hidden');

    var hasConfig = !!getFirebaseConfig();
    var authBlock = document.getElementById('firebaseAuthBlock');
    var setupBox = document.getElementById('firebaseSetupBox');
    var descEl = document.getElementById('lockScreenDesc');
    if (authBlock) authBlock.classList.toggle('hidden', !hasConfig);
    if (setupBox) setupBox.classList.toggle('hidden', hasConfig);
    if (descEl) {
      descEl.textContent = hasConfig
        ? 'התחבר עם חשבון ה-Google שלך לסנכרון מאובטח בזמן אמת בין המחשב לטלפון.'
        : 'כדי להפעיל התחברות עם Google וסנכרון בזמן אמת, הזן פעם אחת את ה-firebaseConfig של הפרויקט שלך.';
    }

    setLockError(prefillError || '');
  }

  function unlockAndStartApp() {
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    switchTab('main');
    if (!isCloudConfigured()) {
      setSaveStatus('saved', 'מצב מקומי');
    }
  }

  function setLockError(msg) {
    var errBox = document.getElementById('lockErrorBox');
    if (!errBox) return;
    if (!msg) {
      errBox.classList.add('hidden');
      errBox.textContent = '';
    } else {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    }
  }

  function setupEventListeners() {
    // Sign-In Screen events
    document.getElementById('googleSignInBtn').addEventListener('click', triggerGoogleSignIn);

    document.getElementById('saveLockFirebaseConfigBtn').addEventListener('click', function () {
      var raw = document.getElementById('lockFirebaseConfigInput').value;
      var parsed = parseFirebaseConfigInput(raw);
      if (!parsed) {
        setLockError('לא זוהה firebaseConfig תקין (חייב לכלול apiKey, authDomain ו-projectId).');
        return;
      }
      safeLocSet(FIREBASE_CFG_STORAGE_KEY, JSON.stringify(parsed));
      setLockError('');
      if (initFirebaseIfConfigured()) {
        showLockScreen();
        showToast('הגדרות Firebase נשמרו — לחץ התחבר עם Google ✓');
      }
    });

    document.getElementById('lockLocalOnlyBtn').addEventListener('click', function () {
      safeSessSet(LOCAL_ONLY_KEY, '1');
      safeLocSet(LOCAL_ONLY_KEY, '1');
      unlockAndStartApp();
      showToast('נפתח במצב מקומי בלבד');
    });

    // Header actions
    document.getElementById('undoBtn').addEventListener('click', performUndo);
    document.getElementById('redoBtn').addEventListener('click', performRedo);
    document.getElementById('refreshCloudBtn').addEventListener('click', refreshFromFirebaseServer);
    document.getElementById('themeToggleBtn').addEventListener('click', function () {
      var next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
    document.getElementById('lockNowBtn').addEventListener('click', signOutFromFirebase);

    // Tabs
    document.getElementById('tabMainBtn').addEventListener('click', function () { switchTab('main'); });
    document.getElementById('tabSimBtn').addEventListener('click', function () { switchTab('simulator'); });

    // Chart mode toggle
    document.getElementById('mainChartModeGrouped').addEventListener('click', function () {
      mainChartMode = 'grouped';
      safeLocSet(CHART_MODE_KEY, mainChartMode);
      renderMain();
    });
    document.getElementById('mainChartModeStacked').addEventListener('click', function () {
      mainChartMode = 'stacked';
      safeLocSet(CHART_MODE_KEY, mainChartMode);
      renderMain();
    });

    // Hero KPI inline opening balance editor
    document.getElementById('mainKpis').addEventListener('click', function (e) {
      var editBtn = e.target.closest ? e.target.closest('[data-edit-start-balance]') : null;
      if (editBtn) {
        isEditingStartBalance = !isEditingStartBalance;
        renderMain();
        return;
      }
      var saveBtn = e.target.closest ? e.target.closest('[data-save-start-balance]') : null;
      if (saveBtn) {
        var inp = document.getElementById('mainStartBalanceInput');
        if (inp) {
          pushUndo('main', 'עריכת יתרת פתיחה');
          appPayload.mainData.v2StartBalance = Number(inp.value) || 0;
          isEditingStartBalance = false;
          onMainDataChanged();
          renderMain();
          persistState();
          showToast('יתרת הפתיחה עודכנה ✓');
        }
        return;
      }
      var cancelBtn = e.target.closest ? e.target.closest('[data-cancel-start-balance]') : null;
      if (cancelBtn) {
        isEditingStartBalance = false;
        renderMain();
        return;
      }
      var jumpGoals = e.target.closest ? e.target.closest('[data-jump-goals]') : null;
      if (jumpGoals) {
        var m = ensureMainSettings(appPayload.mainData);
        if (m.v2GoalsCollapsed) {
          m.v2GoalsCollapsed = false;
          renderMainGoals();
          persistState();
        }
        var card = document.getElementById('mainGoalsCard');
        if (card && card.scrollIntoView) {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });

    document.getElementById('mainKpis').addEventListener('keydown', function (e) {
      if (!e.target || e.target.id !== 'mainStartBalanceInput') return;
      if (e.key === 'Enter') {
        e.preventDefault();
        pushUndo('main', 'עריכת יתרת פתיחה');
        appPayload.mainData.v2StartBalance = Number(e.target.value) || 0;
        isEditingStartBalance = false;
        onMainDataChanged();
        renderMain();
        persistState();
        showToast('יתרת הפתיחה עודכנה ✓');
      } else if (e.key === 'Escape') {
        isEditingStartBalance = false;
        renderMain();
      }
    });

    // Search inputs (Main + Simulator)
    function bindSearch(scope, inputId, clearId, statusId) {
      var input = document.getElementById(inputId);
      var clearBtn = document.getElementById(clearId);
      var statusBar = document.getElementById(statusId);
      if (input) {
        input.addEventListener('input', function (e) {
          searchQueries[scope] = e.target.value;
          if (scope === 'main') renderMain();
          else renderSimulator();
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          searchQueries[scope] = '';
          if (input) { input.value = ''; input.focus(); }
          if (scope === 'main') renderMain();
          else renderSimulator();
        });
      }
      if (statusBar) {
        statusBar.addEventListener('click', function (e) {
          if (e.target && e.target.dataset && e.target.dataset.clearSearch === scope) {
            searchQueries[scope] = '';
            if (input) input.value = '';
            if (scope === 'main') renderMain();
            else renderSimulator();
          }
        });
      }
    }
    bindSearch('main', 'mainSearchInput', 'mainSearchClear', 'mainSearchStatus');
    bindSearch('simulator', 'simSearchInput', 'simSearchClear', 'simSearchStatus');

    // Main Table Actions
    document.getElementById('addMainRowBtn').addEventListener('click', function () {
      ensureMainSettings(appPayload.mainData);
      pushUndo('main', 'הוספת חודש');
      var newRow = buildNewRowFromPrevious(appPayload.mainData.v2Rows, 'r', 40);
      appPayload.mainData.v2Rows.push(newRow);
      onMainDataChanged();
      renderMain();
      persistState();
      showToast('נוסף חודש "' + newRow.month + '"');
    });

    document.getElementById('toggleAllMainNotesBtn').addEventListener('click', function () {
      toggleAllNotesForScope('main', appPayload.mainData.v2Rows);
      renderMain();
    });

    document.getElementById('mainTableBody').addEventListener('input', handleMainInput);
    document.getElementById('mainTableBody').addEventListener('change', handleMainChange);
    document.getElementById('mainTableBody').addEventListener('click', handleMainClick);
    document.getElementById('mainTableBody').addEventListener('keydown', handleTableKeydown);
    document.getElementById('mainMobileList').addEventListener('input', handleMainInput);
    document.getElementById('mainMobileList').addEventListener('change', handleMainChange);
    document.getElementById('mainMobileList').addEventListener('click', handleMainClick);
    document.getElementById('mainMobileList').addEventListener('keydown', handleTableKeydown);

    // Simulator Controls (isolated + undo connected)
    document.getElementById('syncSimFromMainBtn').addEventListener('click', function () {
      pushUndo('simulator', 'איפוס לדף הראשי');
      appPayload.simulatorData = createDefaultSimulatorFromMain(appPayload.mainData);
      expandedNotes.simulator = {};
      renderSimulator();
      persistState();
      showToast('הסימולטור אופס לפי הדף הראשי ✓');
    });

    document.getElementById('simStartBalance').addEventListener('change', function (e) {
      pushUndo('simulator', 'יתרת פתיחה בסימולטור');
      appPayload.simulatorData.startBalance = Number(e.target.value) || 0;
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      persistState();
    });

    document.getElementById('simApplyFromRow').addEventListener('change', function (e) {
      pushUndo('simulator', 'שינוי חודש התחלה בסימולטור');
      appPayload.simulatorData.applyFromRowId = e.target.value;
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      persistState();
    });

    document.getElementById('simInvestPct').addEventListener('input', function (e) {
      if (!simParamUndoSnapshot) {
        simParamUndoSnapshot = makeHistorySnapshot('simulator', 'אחוז השקעה בסימולטור');
      }
      var pct = Number(e.target.value);
      appPayload.simulatorData.investPct = pct;
      appPayload.simulatorData.isCustomized = true;
      document.getElementById('simInvestPctLabel').textContent = pct + '%';
      if (appPayload.simulatorData.autoSyncInvest) {
        var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
        appPayload.simulatorData.rows.forEach(function (r, idx) {
          if (idx >= startIdx && !r.locked) {
            r.investPct = pct;
            r.invest = Math.round((Number(r.income) || 0) * (pct / 100));
          }
        });
        renderSimulator();
      }
    });
    document.getElementById('simInvestPct').addEventListener('change', function () {
      if (simParamUndoSnapshot) {
        pushPreCapturedUndo('simulator', simParamUndoSnapshot);
        simParamUndoSnapshot = null;
      }
      persistState();
    });

    document.getElementById('simAutoSyncInvest').addEventListener('change', function (e) {
      pushUndo('simulator', 'סנכרון השקעה בסימולטור');
      appPayload.simulatorData.autoSyncInvest = e.target.checked;
      appPayload.simulatorData.isCustomized = true;
      if (e.target.checked) {
        var pct = appPayload.simulatorData.investPct;
        var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
        appPayload.simulatorData.rows.forEach(function (r, idx) {
          if (idx >= startIdx && !r.locked) {
            r.investPct = pct;
            r.invest = Math.round((Number(r.income) || 0) * (pct / 100));
          }
        });
      }
      renderSimulator();
      persistState();
    });

    document.getElementById('simSoloBtn').addEventListener('click', function () {
      var presets = getOngoingPresets();
      var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
      pushUndo('simulator', 'מפתח ' + presets[0].label);
      appPayload.simulatorData.isCustomized = true;
      appPayload.simulatorData.rows.forEach(function (r, idx) {
        if (idx >= startIdx && !r.locked) r.ongoing = presets[0].amount;
      });
      renderSimulator();
      persistState();
    });

    document.getElementById('simLironBtn').addEventListener('click', function () {
      var presets = getOngoingPresets();
      var startIdx = getSimApplyStartIndex(appPayload.simulatorData);
      pushUndo('simulator', 'מפתח ' + presets[1].label);
      appPayload.simulatorData.isCustomized = true;
      appPayload.simulatorData.rows.forEach(function (r, idx) {
        if (idx >= startIdx && !r.locked) r.ongoing = presets[1].amount;
      });
      renderSimulator();
      persistState();
    });

    document.getElementById('simAnnualReturn').addEventListener('input', function (e) {
      if (!simParamUndoSnapshot) {
        simParamUndoSnapshot = makeHistorySnapshot('simulator', 'תשואה שנתית בסימולטור');
      }
      appPayload.simulatorData.annualReturn = Number(e.target.value);
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    });
    document.getElementById('simAnnualReturn').addEventListener('change', function () {
      if (simParamUndoSnapshot) {
        pushPreCapturedUndo('simulator', simParamUndoSnapshot);
        simParamUndoSnapshot = null;
      }
      persistState();
    });

    document.getElementById('simHorizonYears').addEventListener('input', function (e) {
      if (!simParamUndoSnapshot) {
        simParamUndoSnapshot = makeHistorySnapshot('simulator', 'טווח שנים בסימולטור');
      }
      appPayload.simulatorData.horizonYears = Number(e.target.value);
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    });
    document.getElementById('simHorizonYears').addEventListener('change', function () {
      if (simParamUndoSnapshot) {
        pushPreCapturedUndo('simulator', simParamUndoSnapshot);
        simParamUndoSnapshot = null;
      }
      persistState();
    });

    document.getElementById('simPostJulyInvest').addEventListener('change', function (e) {
      pushUndo('simulator', 'הפקדה חודשית לאחר הטבלה');
      appPayload.simulatorData.postJulyInvest = Number(e.target.value) || 0;
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      persistState();
    });

    document.getElementById('addSimRowBtn').addEventListener('click', function () {
      pushUndo('simulator', 'הוספת חודש לסימולטור');
      appPayload.simulatorData.isCustomized = true;
      var newRow = buildNewRowFromPrevious(appPayload.simulatorData.rows, 'sim', appPayload.simulatorData.investPct);
      appPayload.simulatorData.rows.push(newRow);
      renderSimulator();
      persistState();
      showToast('נוסף חודש "' + newRow.month + '" לסימולטור');
    });

    document.getElementById('toggleAllSimNotesBtn').addEventListener('click', function () {
      toggleAllNotesForScope('simulator', appPayload.simulatorData.rows);
      renderSimulator();
    });

    document.getElementById('simTableBody').addEventListener('input', handleSimInput);
    document.getElementById('simTableBody').addEventListener('change', handleSimChange);
    document.getElementById('simTableBody').addEventListener('click', handleSimClick);
    document.getElementById('simTableBody').addEventListener('keydown', handleTableKeydown);
    document.getElementById('simMobileList').addEventListener('input', handleSimInput);
    document.getElementById('simMobileList').addEventListener('change', handleSimChange);
    document.getElementById('simMobileList').addEventListener('click', handleSimClick);
    document.getElementById('simMobileList').addEventListener('keydown', handleTableKeydown);

    // Loans handlers
    setupLoanScopeHandlers('main');
    setupLoanScopeHandlers('simulator');
    setupGoalsHandlers();

    // General Notes
    document.getElementById('toggleGeneralNotesBtn').addEventListener('click', function () {
      ensurePayloadIntegrity(appPayload);
      appPayload.generalNotes.collapsed = !appPayload.generalNotes.collapsed;
      renderGeneralNotes();
      persistState();
    });

    function addGeneralNoteFromInputs() {
      ensurePayloadIntegrity(appPayload);
      var kindEl = document.getElementById('gnNewKind');
      var textEl = document.getElementById('gnNewText');
      var amountEl = document.getElementById('gnNewAmount');
      var text = textEl.value.trim();
      var rawAmt = amountEl.value.trim();
      if (!text && !rawAmt) { textEl.focus(); return; }
      pushUndo(activeTab, 'הוספת הערה כללית');
      appPayload.generalNotes.items.push({
        id: 'gn-' + Date.now(),
        kind: kindEl.value || 'note',
        text: text,
        amount: rawAmt === '' ? '' : (Number(rawAmt) || 0)
      });
      textEl.value = '';
      amountEl.value = '';
      renderGeneralNotes();
      persistState();
      textEl.focus();
    }

    document.getElementById('gnAddBtn').addEventListener('click', addGeneralNoteFromInputs);
    document.getElementById('gnNewText').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });
    document.getElementById('gnNewAmount').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });

    document.getElementById('generalNotesList').addEventListener('change', function (e) {
      var el = e.target;
      if (!el || el.dataset.gnField == null) return;
      ensurePayloadIntegrity(appPayload);
      var idx = Number(el.dataset.gnIdx);
      var field = el.dataset.gnField;
      var item = appPayload.generalNotes.items[idx];
      if (!item) return;
      pushUndo(activeTab, 'עריכת הערה כללית');
      if (field === 'kind') {
        item.kind = el.value;
        var rowEl = el.closest ? el.closest('.gn-item') : null;
        var dotEl = rowEl ? rowEl.querySelector('.gn-item-dot') : null;
        if (dotEl) dotEl.style.background = getGeneralNoteDot(item.kind);
      } else if (field === 'text') {
        item.text = el.value;
      } else if (field === 'amount') {
        var trimmed = String(el.value).trim();
        item.amount = trimmed === '' ? '' : (Number(trimmed) || 0);
      }
      renderGeneralNotesSummary();
      persistState();
    });

    document.getElementById('generalNotesList').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-gn-del]') : null;
      if (!btn) return;
      ensurePayloadIntegrity(appPayload);
      var idx = Number(btn.dataset.gnDel);
      pushUndo(activeTab, 'מחיקת הערה כללית');
      appPayload.generalNotes.items.splice(idx, 1);
      renderGeneralNotes();
      persistState();
      showToast('הפריט נמחק', '↶ בטל', performUndo);
    });

    document.getElementById('generalNotesFreeText').addEventListener('change', function (e) {
      ensurePayloadIntegrity(appPayload);
      pushUndo(activeTab, 'עריכת הערות חופשיות');
      appPayload.generalNotes.freeText = e.target.value;
      renderGeneralNotesSummary();
      persistState();
    });

    // Settings / Account / Backup Modal
    document.getElementById('cloudModalBtn').addEventListener('click', function () {
      renderAccountProfileInModal();
      var presets = getOngoingPresets();
      document.getElementById('preset1Label').value = presets[0].label;
      document.getElementById('preset1Amount').value = presets[0].amount;
      document.getElementById('preset2Label').value = presets[1].label;
      document.getElementById('preset2Amount').value = presets[1].amount;
      var legacyUrlInput = document.getElementById('legacyScriptUrlInput');
      if (legacyUrlInput && !legacyUrlInput.value) {
        legacyUrlInput.value = safeLocGet('budget_v2_cloud_endpoint') || '';
      }
      document.getElementById('cloudModal').classList.remove('hidden');
    });

    document.getElementById('closeCloudModalBtn').addEventListener('click', function () {
      document.getElementById('cloudModal').classList.add('hidden');
    });

    document.getElementById('cloudModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) document.getElementById('cloudModal').classList.add('hidden');
    });

    document.getElementById('modalGoogleSignInBtn').addEventListener('click', function () {
      document.getElementById('cloudModal').classList.add('hidden');
      triggerGoogleSignIn();
    });

    document.getElementById('modalSignOutBtn').addEventListener('click', function () {
      document.getElementById('cloudModal').classList.add('hidden');
      signOutFromFirebase();
    });

    document.getElementById('savePresetsBtn').addEventListener('click', function () {
      var p1Lbl = document.getElementById('preset1Label').value.trim() || DEFAULT_ONGOING_PRESETS[0].label;
      var p1Amt = Math.max(0, Number(document.getElementById('preset1Amount').value) || 0);
      var p2Lbl = document.getElementById('preset2Label').value.trim() || DEFAULT_ONGOING_PRESETS[1].label;
      var p2Amt = Math.max(0, Number(document.getElementById('preset2Amount').value) || 0);
      pushUndo('main', 'עדכון מפתחות הוצאות שוטפות');
      appPayload.mainData.ongoingPresets = [
        { label: p1Lbl, amount: p1Amt },
        { label: p2Lbl, amount: p2Amt }
      ];
      renderAll();
      persistState();
      showToast('מפתחות ההוצאות עודכנו ✓');
    });

    document.getElementById('importLegacyScriptBtn').addEventListener('click', function () {
      var urlVal = document.getElementById('legacyScriptUrlInput').value.trim();
      var passVal = document.getElementById('legacyScriptPassInput').value.trim();
      if (!urlVal || urlVal.indexOf('https://') !== 0) {
        showToast('הזן כתובת Apps Script תקינה (https://...)');
        return;
      }
      var btn = document.getElementById('importLegacyScriptBtn');
      btn.disabled = true;
      btn.textContent = 'מייבא...';
      fetch(urlVal + '?action=load&password=' + encodeURIComponent(passVal))
        .then(function (res) { return res.json(); })
        .then(function (json) {
          btn.disabled = false;
          btn.textContent = 'ייבא ל-Firebase';
          if (json && json.ok === false) {
            showToast(json.error || 'קוד גישה ישן שגוי');
            return;
          }
          var remote = json && (json.payload || (json.mainData ? json : null));
          if (remote && remote.mainData && Array.isArray(remote.mainData.v2Rows)) {
            pushUndo('main', 'ייבוא מ-Apps Script');
            appPayload = ensurePayloadIntegrity(remote);
            renderAll();
            persistState();
            document.getElementById('cloudModal').classList.add('hidden');
            showToast('הנתונים יובאו ונשמרו ב-Firebase ✓');
          } else {
            showToast('לא נמצאו נתונים בכתובת הזו');
          }
        })
        .catch(function () {
          btn.disabled = false;
          btn.textContent = 'ייבא ל-Firebase';
          showToast('שגיאה בחיבור ל-Apps Script הישן');
        });
    });

    document.getElementById('downloadBackupBtn').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(appPayload, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'budget_backup_' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('קובץ הגיבוי הורד ✓');
    });

    document.getElementById('uploadJsonBackupInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(reader.result);
          if (parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows)) {
            pushUndo('main', 'טעינת גיבוי JSON');
            appPayload = ensurePayloadIntegrity(parsed);
            renderAll();
            persistState();
            document.getElementById('cloudModal').classList.add('hidden');
            showToast('הגיבוי נטען בהצלחה ✓');
          } else {
            showToast('קובץ JSON לא תקין');
          }
        } catch (err) {
          showToast('שגיאה בקריאת קובץ JSON');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Confirm modal actions
    document.getElementById('confirmCancelBtn').addEventListener('click', closeConfirmModal);
    document.getElementById('confirmOkBtn').addEventListener('click', function () {
      var cb = pendingConfirmCallback;
      closeConfirmModal();
      if (typeof cb === 'function') cb();
    });
    document.getElementById('confirmModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeConfirmModal();
    });

    // Toast action button
    document.getElementById('toastActionBtn').addEventListener('click', function () {
      var cb = toastActionCallback;
      hideToast();
      if (typeof cb === 'function') cb();
    });

    // CSV Export
    document.getElementById('exportCsvBtn').addEventListener('click', function () {
      var m = appPayload.mainData;
      var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
      var d = computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
      var csv = '\uFEFFחודש,הכנסות צפויות,החזר הלוואה,הפרשה להשקעה,הוצאות מיוחדות,הוצאות שוטפות,מתן הלוואה,תזרים נטו,כסף בחשבון בסוף החודש,פירוט והערות הכנסות,פירוט והערות הוצאות שוטפות,פירוט והערות הוצאות מיוחדות\n';
      d.rows.forEach(function (r) {
        var incNote = getCategoryPreviewText(r, NOTE_CATEGORIES[0]).replace(/"/g, '""');
        var ongNote = getCategoryPreviewText(r, NOTE_CATEGORIES[1]).replace(/"/g, '""');
        var specNote = getCategoryPreviewText(r, NOTE_CATEGORIES[2]).replace(/"/g, '""');
        csv += '"' + String(r.month || '').replace(/"/g, '""') + '",' + r.income + ',' + r.loanReturn + ',' + r.invest + ',' + r.special + ',' + r.ongoing + ',' + r.loanGiven + ',' + r.net + ',' + r.endBalance + ',"' + incNote + '","' + ongNote + '","' + specNote + '"\n';
      });
      var loansList = m.v2Loans || [];
      if (loansList.length) {
        var rowNameById = {};
        m.v2Rows.forEach(function (r) { rowNameById[r.id] = r.month; });
        csv += '\nהלוואות,סכום,תיאור,חודש מתן,חודש החזר\n';
        loansList.forEach(function (loan) {
          var giveName = loan.giveMonthId ? (rowNameById[loan.giveMonthId] || '') : 'ללא ניכוי';
          var retName = loan.returnMonthId ? (rowNameById[loan.returnMonthId] || '') : '';
          csv += '"הלוואה",' + (Number(loan.amount) || 0) + ',"' + String(loan.note || '').replace(/"/g, '""') + '","' + String(giveName).replace(/"/g, '""') + '","' + String(retName).replace(/"/g, '""') + '"\n';
        });
      }
      var goalsList = m.v2Goals || [];
      if (goalsList.length) {
        csv += '\nיעדים ותקציבים,סמל,יעד,שולם/הוקצה,נשאר,פירוט והערות\n';
        goalsList.forEach(function (g) {
          var gm = computeGoalMetrics(g);
          var detailParts = [];
          if (gm.hasItems) detailParts.push(formatSubItemsSummary(g.items));
          if (g.note && g.note.trim()) detailParts.push(g.note.trim());
          csv += '"' + String(g.name || '').replace(/"/g, '""') + '","' + String(g.icon || '').replace(/"/g, '""') + '",' + gm.target + ',' + gm.effectivePaid + ',' + gm.remaining + ',"' + detailParts.join(' · ').replace(/"/g, '""') + '"\n';
        });
      }
      ensurePayloadIntegrity(appPayload);
      var gn = appPayload.generalNotes;
      if (gn.items.length || (gn.freeText && gn.freeText.trim())) {
        csv += '\nהערות כלליות,סוג,פירוט,סכום משוער\n';
        var kindLabels = { note: 'הערה כללית', income: 'הכנסה אפשרית', expense: 'הוצאה אפשרית' };
        gn.items.forEach(function (it) {
          var lbl = kindLabels[it.kind] || 'הערה כללית';
          var txt = String(it.text || '').replace(/"/g, '""');
          var amt = (it.amount !== '' && it.amount != null) ? it.amount : '';
          csv += '"פריט","' + lbl + '","' + txt + '",' + amt + '\n';
        });
        if (gn.freeText && gn.freeText.trim()) {
          csv += '"הערות חופשיות","כללי","' + gn.freeText.replace(/"/g, '""') + '",\n';
        }
      }
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'budget_' + new Date().toISOString().slice(0, 10) + '.csv';
      a.click();
      URL.revokeObjectURL(url);
      showToast('קובץ CSV יוצא ✓');
    });

    // Global Keyboard Shortcuts: Undo (Ctrl/Cmd+Z), Redo (Ctrl/Cmd+Shift+Z / Ctrl+Y), Escape modals
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!document.getElementById('confirmModal').classList.contains('hidden')) {
          closeConfirmModal();
          return;
        }
        if (!document.getElementById('cloudModal').classList.contains('hidden')) {
          document.getElementById('cloudModal').classList.add('hidden');
          return;
        }
      }

      var tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key) {
        var key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          performUndo();
        } else if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          performRedo();
        }
      }
    });
  }

  // ==================== BOOTSTRAP ====================
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
      });
    }
  }

  applyTheme(safeLocGet(THEME_KEY));
  setupEventListeners();
  registerServiceWorker();

  var fbReady = initFirebaseIfConfigured();
  if (!fbReady) {
    if (isLocalOnlyMode()) {
      unlockAndStartApp();
    } else {
      showLockScreen();
    }
  }
})();

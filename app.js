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
    v2SafetyCushion: 0
  };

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
  var searchQueries = { main: '', simulator: '' };
  var gnWhatIfEnabled = false;
  var gnWhatIfExcluded = {};
  var gnOpenScheduleId = null;
  var lastMainEndBalance = 0;
  var lastSimEndBalance = 0;
  var mainChartMode = safeLocGet(CHART_MODE_KEY) === 'stacked' ? 'stacked' : 'grouped';
  var isEditingStartBalance = false;
  var isEditingSafetyCushion = false;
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
  var monthCloseState = { rowIdx: -1, timing: 'end', autoSwitchedToManual: false };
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
    (mainData.v2Rows || []).forEach(function (r, idx) {
      if (!r.id) r.id = 'r-' + idx + '-' + Date.now();
      r.investPct = getRowInvestPct(r);
    });
    mainData.v2Loans = normalizeLoansList(mainData.v2Loans);
    if (typeof mainData.v2LoansCollapsed !== 'boolean') mainData.v2LoansCollapsed = false;
    mainData.v2SafetyCushion = Math.max(0, Math.round(Number(mainData.v2SafetyCushion) || 0));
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
      } else {
        payload.simulatorData.loans = normalizeLoansList(payload.simulatorData.loans);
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
        manualGap: hasManualEnd ? Math.round(balance - calcEndBalance) : 0,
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

  function findCurrentMonthIndex(rows) {
    if (!Array.isArray(rows) || !rows.length) return -1;
    var now = new Date();
    var curMonthHeb = HEBREW_MONTHS[now.getMonth()];
    var curYear = now.getFullYear();
    var curYear2 = curYear % 100;
    var matches = [];
    rows.forEach(function (r, idx) {
      var raw = String(r && r.month || '').trim();
      if (!raw || raw.indexOf(curMonthHeb) === -1) return;
      var yr4 = raw.match(/\b(20\d{2})\b/);
      if (yr4 && Number(yr4[1]) !== curYear) return;
      if (!yr4) {
        var yr2 = raw.match(/['׳\-/\s](\d{2})(?:\s|$)/);
        if (yr2 && Number(yr2[1]) !== curYear2) return;
      }
      matches.push({ idx: idx, locked: !!r.locked });
    });
    if (!matches.length) return -1;
    for (var i = 0; i < matches.length; i++) {
      if (!matches[i].locked) return matches[i].idx;
    }
    return matches[matches.length - 1].idx;
  }

  function renderMainCashflowAlerts(data, safetyCushion) {
    var container = document.getElementById('mainCashflowAlerts');
    if (!container) return;

    var negRows = [];
    var warnRows = [];
    var gapRows = [];
    (data.rows || []).forEach(function (r, idx) {
      if (r.endBalance < 0) {
        negRows.push({ r: r, idx: idx });
      } else if (safetyCushion > 0 && r.endBalance < safetyCushion) {
        warnRows.push({ r: r, idx: idx });
      }
      if (r.isManualEndBalance && r.manualGap !== 0) {
        gapRows.push({ r: r, idx: idx });
      }
    });

    if (!negRows.length && !warnRows.length && !gapRows.length) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    var banners = [];
    if (negRows.length) {
      var minNeg = negRows.reduce(function (best, cur) { return cur.r.endBalance < best.r.endBalance ? cur : best; }, negRows[0]);
      var negChips = negRows.map(function (entry) {
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '">' + esc(entry.r.month) + ': <bdi dir="ltr" style="color:var(--error);">' + fmt(entry.r.endBalance) + '</bdi></button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-danger">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🔴 התראת יתרה שלילית:</span>' +
            '<span>צפויה ירידה למינוס ' + (negRows.length === 1 ? 'בחודש אחד' : ('ב-' + negRows.length + ' חודשים')) + ' (שפל: <strong class="num" style="color:var(--error);"><bdi dir="ltr">' + fmt(minNeg.r.endBalance) + '</bdi></strong> ב' + esc(minNeg.r.month) + ')</span>' +
          '</div>' +
          '<div class="alert-chips">' + negChips + '</div>' +
        '</div>'
      );
    }

    if (warnRows.length) {
      var warnChips = warnRows.map(function (entry) {
        var shortBy = Math.round(safetyCushion - entry.r.endBalance);
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '" title="חסר ' + fmt(shortBy) + ' לכרית הביטחון">' + esc(entry.r.month) + ': ' + fmt(entry.r.endBalance) + '</button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-warn">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🛡️ מתחת לכרית הביטחון (' + fmt(safetyCushion) + '):</span>' +
            '<span>' + (warnRows.length === 1 ? 'בחודש אחד' : ('ב-' + warnRows.length + ' חודשים')) + ' היתרה יורדת מתחת לסף שהגדרת</span>' +
          '</div>' +
          '<div class="alert-chips">' + warnChips + '</div>' +
        '</div>'
      );
    }

    if (gapRows.length) {
      var totalGap = 0;
      gapRows.forEach(function (entry) { totalGap += entry.r.manualGap; });
      var gapChips = gapRows.map(function (entry) {
        var col = entry.r.manualGap < 0 ? 'var(--error)' : 'var(--c-loan-in)';
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '">' + esc(entry.r.month) + ': <span style="color:' + col + ';">' + fmtSigned(entry.r.manualGap) + '</span></button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-gap">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🔍 פער לא מוסבר ביתרה ידנית:</span>' +
            '<span>הפרש מצטבר של <strong>' + fmtSigned(totalGap) + '</strong> מול החישוב ' + (gapRows.length === 1 ? 'בחודש אחד' : ('ב-' + gapRows.length + ' חודשים')) + ' — ניתן ללחוץ על תגית הפער בטבלה להשלמה אוטומטית</span>' +
          '</div>' +
          '<div class="alert-chips">' + gapChips + '</div>' +
        '</div>'
      );
    }

    container.classList.remove('hidden');
    container.innerHTML = banners.join('');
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
    var rows = scope === 'main' ? appPayload.mainData.v2Rows : appPayload.simulatorData.rows;
    var loans = scope === 'main' ? appPayload.mainData.v2Loans : appPayload.simulatorData.loans;
    var startBal = scope === 'main' ? appPayload.mainData.v2StartBalance : appPayload.simulatorData.startBalance;
    var novAdj = scope === 'main' && appPayload.mainData.v2NovRoundingAdj != null ? Number(appPayload.mainData.v2NovRoundingAdj) : 0;
    var row = rows[idx];
    if (!row || row.locked) return;

    var series = computeSeries(startBal, rows, novAdj, loans);
    var comp = series.rows[idx];
    if (!comp || !comp.isManualEndBalance || comp.manualGap === 0) return;

    var gap = comp.manualGap;
    var absGap = Math.abs(gap);
    var isNeg = gap < 0;
    var targetCat = isNeg ? getCategoryByValueField('special') : getCategoryByValueField('income');
    if (!targetCat) return;

    var desc = isNeg
      ? ('נוסיף ' + fmt(absGap) + ' ל"הוצאות מיוחדות" (כפריט "השלמת פער") ונחזיר את היתרה לחישוב אוטומטי — יתרת סוף ' + (row.month || 'החודש') + ' תישאר בדיוק ' + fmt(comp.endBalance) + '.')
      : ('נוסיף ' + fmt(absGap) + ' ל"הכנסות צפויות" (כפריט "השלמת פער", בלי לשנות את סכום ההשקעה) ונחזיר את היתרה לחישוב אוטומטי — יתרת סוף ' + (row.month || 'החודש') + ' תישאר בדיוק ' + fmt(comp.endBalance) + '.');

    openConfirmModal('השלמת פער לא מוסבר (' + (gap > 0 ? '+' : '-') + fmt(absGap) + ')', desc, 'השלם פער', function () {
      pushUndo(scope, 'השלמת פער ב-' + (row.month || 'חודש'));
      var existingItems = getRowSubItems(row, targetCat.itemsField);
      var existingVal = Math.max(0, Math.round(Number(row[targetCat.valueField]) || 0));
      var prevInvest = Number(row.invest) || 0;

      if (existingItems.length > 0 || existingVal === 0) {
        if (!Array.isArray(row[targetCat.itemsField])) row[targetCat.itemsField] = [];
        row[targetCat.itemsField].push({
          id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          label: 'השלמת פער',
          amount: absGap
        });
      } else {
        var existingComment = String(row[targetCat.field] || '').trim();
        var existingLbl = existingComment && existingComment.length <= 42
          ? existingComment
          : (targetCat.valueField === 'income' ? 'הכנסה קיימת' : 'סכום קודם');
        if (existingComment && existingComment.length <= 42) row[targetCat.field] = '';
        row[targetCat.itemsField] = [
          { id: 'it-' + Date.now() + '-a-' + Math.random().toString(36).slice(2, 5), label: existingLbl, amount: existingVal },
          { id: 'it-' + Date.now() + '-b-' + Math.random().toString(36).slice(2, 5), label: 'השלמת פער', amount: absGap }
        ];
      }

      var newTotal = sumSubItems(row[targetCat.itemsField]);
      row[targetCat.valueField] = newTotal;
      if (targetCat.valueField === 'income') {
        // Keep exact investment amount so endBalance stays identical to the user's manual balance
        row.invest = prevInvest;
        row.investPct = newTotal > 0 ? Math.min(100, Math.max(0, Math.round((prevInvest / newTotal) * 100))) : 0;
      }

      delete row.manualEndBalance;
      expandedNotes[scope][getRowKey(row, idx)] = true;

      if (scope === 'main') {
        onMainDataChanged();
        renderMain();
      } else {
        appPayload.simulatorData.isCustomized = true;
        renderSimulator();
      }
      persistState();
      showToast('הפער הושלם ב-' + (row.month || 'חודש') + ' ✓', '↶ בטל', performUndo);
    });
  }

  // ==================== MONTH CLOSE / BANK RECONCILIATION ====================
  function getDefaultMonthCloseRowIdx(rows) {
    if (!Array.isArray(rows) || !rows.length) return -1;
    var curIdx = findCurrentMonthIndex(rows);
    var dayOfMonth = new Date().getDate();
    if (curIdx > 0 && dayOfMonth <= 10 && !rows[curIdx - 1].locked) {
      return curIdx - 1;
    }
    if (curIdx >= 0 && !rows[curIdx].locked) return curIdx;
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].locked) return i;
    }
    return -1;
  }

  function getSmartTimingForRow(rows, rowIdx) {
    var curIdx = findCurrentMonthIndex(rows);
    if (curIdx >= 0 && rowIdx < curIdx) return 'after';
    return 'end';
  }

  function setMonthCloseTiming(mode, preserveManualChecks) {
    var nextMode = mode === 'after' ? 'after' : 'end';
    monthCloseState.timing = nextMode;
    var endBtn = document.getElementById('mcTimingEndBtn');
    var afterBtn = document.getElementById('mcTimingAfterBtn');
    var ccHint = document.getElementById('mcPendingCcHint');
    var ccInp = document.getElementById('mcPendingCcInput');
    var salChk = document.getElementById('mcNextSalaryCheck');
    var salAmt = document.getElementById('mcNextSalaryAmount');
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');

    if (endBtn) endBtn.setAttribute('aria-pressed', nextMode === 'end' ? 'true' : 'false');
    if (afterBtn) afterBtn.setAttribute('aria-pressed', nextMode === 'after' ? 'true' : 'false');
    if (ccHint) {
      ccHint.textContent = nextMode === 'after'
        ? 'השאר 0 אם חיוב ה-2 לחודש כבר ירד מהעו״ש'
        : 'חיוב האשראי הקרוב שיירד ב-2 לחודש';
    }

    if (!preserveManualChecks) {
      if (nextMode === 'after') {
        if (salChk) salChk.checked = true;
        if (salAmt) salAmt.disabled = false;
        if (ccInp && !String(ccInp.value || '').trim()) ccInp.value = '0';
      } else {
        if (salChk) salChk.checked = false;
        if (salAmt) salAmt.disabled = true;
        if (invChk) invChk.checked = false;
        if (invAmt) invAmt.disabled = true;
      }
    }
  }

  function populateMonthCloseForRow(rowIdx, keepBankInput) {
    var m = ensureMainSettings(appPayload.mainData);
    var rows = m.v2Rows || [];
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var series = computeSeries(m.v2StartBalance, rows, novAdj, m.v2Loans);
    var row = rows[rowIdx];
    var comp = series.rows[rowIdx];
    if (!row || !comp) return;

    monthCloseState.rowIdx = rowIdx;
    monthCloseState.autoSwitchedToManual = false;

    var prevBal = rowIdx === 0 ? (Number(m.v2StartBalance) || 0) : series.rows[rowIdx - 1].endBalance;
    var chips = [
      '<span class="kpi-chip num">פתיחה: ' + fmt(prevBal) + '</span>',
      '<span class="kpi-chip num">הכנסות: ' + fmt(comp.income) + '</span>',
      '<span class="kpi-chip num">השקעה: ' + fmt(comp.invest) + '</span>',
      '<span class="kpi-chip num">שוטפות מתוכנן: ' + fmt(comp.ongoing) + '</span>'
    ];
    if (comp.special > 0) chips.push('<span class="kpi-chip num">מיוחדות: ' + fmt(comp.special) + '</span>');
    if (comp.loanReturn > 0) chips.push('<span class="kpi-chip num" style="color:var(--c-loan-in);">הלוואה נכנסת: +' + fmt(comp.loanReturn) + '</span>');
    if (comp.loanGiven > 0) chips.push('<span class="kpi-chip num" style="color:var(--c-loan-out);">הלוואה יוצאת: -' + fmt(comp.loanGiven) + '</span>');

    var chipsEl = document.getElementById('mcContextChips');
    if (chipsEl) chipsEl.innerHTML = chips.join('');

    var nextComp = series.rows[rowIdx + 1] || null;
    var defaultNextSalary = nextComp ? nextComp.income : comp.income;
    var defaultNextInvest = nextComp ? nextComp.invest : comp.invest;
    var nextMonthName = nextComp && nextComp.month ? nextComp.month : 'החודש הבא';

    var salLbl = document.getElementById('mcNextSalaryLabel');
    var invLbl = document.getElementById('mcNextInvestLabel');
    if (salLbl) {
      salLbl.textContent = nextComp
        ? ('משכורת ' + nextMonthName + ' כבר נכנסה בעו״ש (−)')
        : 'משכורת החודש הבא כבר נכנסה בעו״ש (−)';
    }
    if (invLbl) {
      invLbl.textContent = nextComp
        ? ('השקעת ' + nextMonthName + ' כבר ירדה מהעו״ש (+)')
        : 'השקעת החודש הבא כבר ירדה מהעו״ש (+)';
    }

    var bankInp = document.getElementById('mcBankBalanceInput');
    var ccInp = document.getElementById('mcPendingCcInput');
    var salChk = document.getElementById('mcNextSalaryCheck');
    var salAmt = document.getElementById('mcNextSalaryAmount');
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');
    var modeOngoing = document.getElementById('mcModeOngoing');

    var meta = row.bankCloseMeta;
    if (meta && typeof meta === 'object' && !keepBankInput) {
      if (bankInp) bankInp.value = meta.bankBalance != null ? String(meta.bankBalance) : '';
      if (ccInp) ccInp.value = meta.pendingCc != null ? String(meta.pendingCc) : '0';
      if (salChk) salChk.checked = !!meta.nextSalaryIncluded;
      if (salAmt) {
        salAmt.value = String(meta.nextSalaryAmount != null ? meta.nextSalaryAmount : defaultNextSalary);
        salAmt.disabled = !meta.nextSalaryIncluded;
      }
      if (invChk) invChk.checked = !!meta.nextInvestIncluded;
      if (invAmt) {
        invAmt.value = String(meta.nextInvestAmount != null ? meta.nextInvestAmount : defaultNextInvest);
        invAmt.disabled = !meta.nextInvestIncluded;
      }
      setMonthCloseTiming(meta.timing || (meta.nextSalaryIncluded ? 'after' : 'end'), true);
    } else {
      if (salAmt) salAmt.value = String(defaultNextSalary);
      if (invAmt) invAmt.value = String(defaultNextInvest);
      if (!keepBankInput) {
        if (bankInp) bankInp.value = '';
        if (ccInp) ccInp.value = '0';
        setMonthCloseTiming(getSmartTimingForRow(rows, rowIdx), false);
      } else {
        if (salAmt && salChk) salAmt.disabled = !salChk.checked;
        if (invAmt && invChk) invAmt.disabled = !invChk.checked;
      }
    }

    if (modeOngoing) modeOngoing.checked = true;
    renderMonthClosePreview();
  }

  function openMonthCloseModal(requestedRowIdx) {
    var m = ensureMainSettings(appPayload.mainData);
    var rows = m.v2Rows || [];
    var unlockedIndices = [];
    rows.forEach(function (r, i) {
      if (!r.locked) unlockedIndices.push(i);
    });
    if (!unlockedIndices.length) {
      showToast('כל החודשים נעולים — בטל נעילה של חודש בטבלה כדי לסגור אותו');
      return;
    }

    var targetIdx = (typeof requestedRowIdx === 'number' && rows[requestedRowIdx] && !rows[requestedRowIdx].locked)
      ? requestedRowIdx
      : getDefaultMonthCloseRowIdx(rows);
    if (targetIdx < 0) targetIdx = unlockedIndices[0];

    var sel = document.getElementById('mcMonthSelect');
    if (sel) {
      sel.innerHTML = unlockedIndices.map(function (i) {
        var r = rows[i];
        return '<option value="' + i + '"' + (i === targetIdx ? ' selected' : '') + '>' + esc(r.month || ('חודש ' + (i + 1))) + '</option>';
      }).join('');
    }

    var lockChk = document.getElementById('mcLockRowCheck');
    if (lockChk) lockChk.checked = true;

    populateMonthCloseForRow(targetIdx, false);

    var modal = document.getElementById('monthCloseModal');
    if (modal) modal.classList.remove('hidden');
    var bankInp = document.getElementById('mcBankBalanceInput');
    if (bankInp) {
      setTimeout(function () { bankInp.focus(); bankInp.select(); }, 30);
    }
  }

  function closeMonthCloseModal() {
    var modal = document.getElementById('monthCloseModal');
    if (modal) modal.classList.add('hidden');
  }

  function computeMonthCloseData() {
    var m = ensureMainSettings(appPayload.mainData);
    var rows = m.v2Rows || [];
    var idx = monthCloseState.rowIdx;
    var row = rows[idx];
    if (!row || row.locked) return null;

    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var series = computeSeries(m.v2StartBalance, rows, novAdj, m.v2Loans);
    var comp = series.rows[idx];
    if (!comp) return null;

    var prevBal = idx === 0 ? (Number(m.v2StartBalance) || 0) : series.rows[idx - 1].endBalance;
    var adj = (novAdj && idx === 0 && Number(m.v2StartBalance) === 5500 && comp.income === 360 && comp.invest === 0 && comp.special === 0 && comp.ongoing === 1000 && comp.loanReturn === 0 && comp.loanGiven === 0) ? novAdj : 0;

    var rawBank = String((document.getElementById('mcBankBalanceInput') || {}).value || '').trim();
    var parsedBank = rawBank !== '' ? parseMathAmount(rawBank) : null;
    var hasBankInput = !!(parsedBank && isFinite(parsedBank.value));
    var bankBalance = hasBankInput ? parsedBank.value : 0;

    var rawCc = String((document.getElementById('mcPendingCcInput') || {}).value || '').trim();
    var parsedCc = rawCc !== '' ? parseMathAmount(rawCc) : null;
    var pendingCc = parsedCc && isFinite(parsedCc.value) ? Math.max(0, parsedCc.value) : 0;

    var salChk = document.getElementById('mcNextSalaryCheck');
    var nextSalaryIncluded = !!(salChk && salChk.checked);
    var rawSal = String((document.getElementById('mcNextSalaryAmount') || {}).value || '').trim();
    var parsedSal = rawSal !== '' ? parseMathAmount(rawSal) : null;
    var nextSalaryAmount = parsedSal && isFinite(parsedSal.value) ? Math.max(0, parsedSal.value) : 0;
    var nextSalaryDeduct = nextSalaryIncluded ? nextSalaryAmount : 0;

    var invChk = document.getElementById('mcNextInvestCheck');
    var nextInvestIncluded = !!(invChk && invChk.checked);
    var rawInv = String((document.getElementById('mcNextInvestAmount') || {}).value || '').trim();
    var parsedInv = rawInv !== '' ? parseMathAmount(rawInv) : null;
    var nextInvestAmount = parsedInv && isFinite(parsedInv.value) ? Math.max(0, parsedInv.value) : 0;
    var nextInvestAdd = nextInvestIncluded ? nextInvestAmount : 0;

    var cleanEndBalance = Math.round(bankBalance - pendingCc - nextSalaryDeduct + nextInvestAdd);
    var actualTotalExpenses = Math.round(prevBal + comp.income + comp.loanReturn - comp.invest - comp.loanGiven + adj - cleanEndBalance);
    var actualOngoing = Math.round(actualTotalExpenses - comp.special);
    var plannedOngoing = comp.ongoing;
    var ongoingDelta = actualOngoing - plannedOngoing;
    var estDebitExpenses = (pendingCc > 0 && actualTotalExpenses >= pendingCc) ? (actualTotalExpenses - pendingCc) : null;
    var nextRow = rows[idx + 1] || null;

    return {
      idx: idx,
      row: row,
      comp: comp,
      nextRow: nextRow,
      prevBal: prevBal,
      hasBankInput: hasBankInput,
      bankBalance: bankBalance,
      pendingCc: pendingCc,
      nextSalaryIncluded: nextSalaryIncluded,
      nextSalaryAmount: nextSalaryAmount,
      nextSalaryDeduct: nextSalaryDeduct,
      nextInvestIncluded: nextInvestIncluded,
      nextInvestAmount: nextInvestAmount,
      nextInvestAdd: nextInvestAdd,
      cleanEndBalance: cleanEndBalance,
      actualTotalExpenses: actualTotalExpenses,
      actualOngoing: actualOngoing,
      plannedOngoing: plannedOngoing,
      ongoingDelta: ongoingDelta,
      estDebitExpenses: estDebitExpenses,
      isNegativeOngoing: actualOngoing < 0
    };
  }

  function syncMonthCloseModeCards() {
    var modeOngoing = document.getElementById('mcModeOngoing');
    var modeManual = document.getElementById('mcModeManual');
    var cardOngoing = document.getElementById('mcModeOngoingCard');
    var cardManual = document.getElementById('mcModeManualCard');
    if (cardOngoing && modeOngoing) {
      cardOngoing.classList.toggle('is-selected', !!modeOngoing.checked && !modeOngoing.disabled);
      cardOngoing.classList.toggle('is-disabled', !!modeOngoing.disabled);
    }
    if (cardManual && modeManual) {
      cardManual.classList.toggle('is-selected', !!modeManual.checked);
    }
  }

  function renderMonthClosePreview() {
    var box = document.getElementById('mcPreviewBox');
    var applyBtn = document.getElementById('mcApplyBtn');
    var modeOngoing = document.getElementById('mcModeOngoing');
    var modeManual = document.getElementById('mcModeManual');
    var ongoingDesc = document.getElementById('mcModeOngoingDesc');
    var d = computeMonthCloseData();

    if (!d || !d.hasBankInput) {
      if (box) {
        box.className = 'mc-preview-card is-empty';
        box.innerHTML = 'הזן את היתרה הנוכחית בעו״ש כדי לראות את היתרה הנקייה ואת ההוצאות בפועל';
      }
      if (modeOngoing) modeOngoing.disabled = false;
      if (ongoingDesc) ongoingDesc.textContent = 'יעדכן את השוטפות לפי כמה שבאמת הוצאת, וישאיר יתרה נקייה ללא פערים';
      syncMonthCloseModeCards();
      if (applyBtn) applyBtn.disabled = true;
      return;
    }

    var formulaParts = ['עו״ש ' + fmt(d.bankBalance)];
    if (d.pendingCc > 0) formulaParts.push('− אשראי ל-2 ' + fmt(d.pendingCc));
    if (d.nextSalaryDeduct > 0) {
      var nextName = d.nextRow && d.nextRow.month ? ('משכורת ' + d.nextRow.month) : 'משכורת הבאה';
      formulaParts.push('− ' + nextName + ' ' + fmt(d.nextSalaryDeduct));
    }
    if (d.nextInvestAdd > 0) formulaParts.push('+ השקעה הבאה ' + fmt(d.nextInvestAdd));

    var deltaHtml;
    if (d.ongoingDelta === 0) {
      deltaHtml = '<span style="color:var(--net-pos);">בול על התכנון ✓</span>';
    } else if (d.ongoingDelta < 0) {
      deltaHtml = '<span style="color:var(--net-pos);">חסכת ' + fmt(Math.abs(d.ongoingDelta)) + ' מהתכנון 🎉</span>';
    } else {
      deltaHtml = '<span style="color:var(--error);">' + fmt(d.ongoingDelta) + ' מעל התכנון</span>';
    }

    var splitHtml = d.estDebitExpenses !== null
      ? '<div class="mc-split-chip num">פירוק משוער: 💳 אשראי ' + fmt(d.pendingCc) + ' · 🏧 דביט/עו״ש ' + fmt(d.estDebitExpenses) + '</div>'
      : '';

    var warnHtml = '';
    if (d.isNegativeOngoing) {
      var excess = fmt(Math.abs(d.actualOngoing));
      var salHint = !d.nextSalaryIncluded
        ? ' אולי משכורת החודש הבא כבר נכנסה בעו״ש? (סמן את התיבה למעלה) או שנכנסה הכנסה/החזר שלא נרשמו.'
        : ' ייתכן שנכנסה הכנסה נוספת או החזר שלא נרשמו בשורת החודש.';
      warnHtml = '<div class="mc-warn-box">⚠️ היתרה הנקייה גבוהה ב-' + excess + ' מהסכום שאפשר להסביר רק מהוצאות.' + salHint + '</div>';
      if (modeOngoing && modeManual) {
        if (modeOngoing.checked) monthCloseState.autoSwitchedToManual = true;
        modeOngoing.disabled = true;
        modeManual.checked = true;
      }
      if (ongoingDesc) ongoingDesc.textContent = 'לא זמין כשהיתרה גבוהה מההכנסות (בדוק אם המשכורת הבאה כבר נכנסה)';
    } else {
      if (modeOngoing) {
        modeOngoing.disabled = false;
        if (monthCloseState.autoSwitchedToManual) {
          modeOngoing.checked = true;
          monthCloseState.autoSwitchedToManual = false;
        }
      }
      if (ongoingDesc) {
        var existingOngoingItems = getRowSubItems(d.row, 'ongoingItems');
        if (existingOngoingItems.length > 0) {
          var subSum = sumSubItems(existingOngoingItems);
          if (d.actualOngoing > subSum) {
            ongoingDesc.textContent = 'יוסיף פריט "דביט ושוטפות (סגירת חודש)" בסך ' + fmt(d.actualOngoing - subSum) + ' לסך כולל של ' + fmt(d.actualOngoing) + ' ללא פערים';
          } else {
            ongoingDesc.textContent = 'יעדכן את השוטפות ל-' + fmt(d.actualOngoing) + ' (במקום הפירוט המשוער) ללא פערים';
          }
        } else {
          ongoingDesc.textContent = 'יעדכן את "הוצאות שוטפות" מ-' + fmt(d.plannedOngoing) + ' ל-' + fmt(d.actualOngoing) + ' וישאיר יתרה נקייה ללא פערים';
        }
      }
    }

    var heroCol = d.cleanEndBalance < 0 ? 'color:var(--error);' : '';
    if (box) {
      box.className = 'mc-preview-card';
      box.innerHTML =
        '<div class="mc-preview-hero">' +
          '<span style="font-size:13px;font-weight:700;">יתרה נקייה לסוף ' + esc(d.row.month || 'החודש') + ':</span>' +
          '<strong class="mc-preview-hero-val num" style="' + heroCol + '"><bdi dir="ltr">' + fmt(d.cleanEndBalance) + '</bdi></strong>' +
        '</div>' +
        '<div class="mc-formula-line num">' + esc(formulaParts.join(' ')) + '</div>' +
        '<div class="mc-stats-grid">' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">סך הוצאות בפועל (דביט + אשראי)</span>' +
            '<strong class="mc-stat-val num"><bdi dir="ltr">' + fmt(d.actualTotalExpenses) + '</bdi></strong>' +
            '<span class="mc-stat-sub num">' + (d.comp.special > 0 ? ('מתוכן מיוחדות: ' + fmt(d.comp.special)) : 'ללא הוצאות מיוחדות') + '</span>' +
          '</div>' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">הוצאות שוטפות בפועל</span>' +
            '<strong class="mc-stat-val num"><bdi dir="ltr">' + fmt(d.actualOngoing) + '</bdi></strong>' +
            '<span class="mc-stat-sub">' + deltaHtml + '</span>' +
          '</div>' +
        '</div>' +
        splitHtml +
        warnHtml;
    }

    syncMonthCloseModeCards();
    if (applyBtn) applyBtn.disabled = false;
  }

  function applyMonthClose() {
    var d = computeMonthCloseData();
    if (!d || !d.hasBankInput) {
      showToast('הזן יתרה נוכחית בעו״ש');
      return;
    }

    var row = d.row;
    var modeOngoing = document.getElementById('mcModeOngoing');
    var useOngoing = !!(modeOngoing && modeOngoing.checked && !d.isNegativeOngoing);
    var lockChk = document.getElementById('mcLockRowCheck');
    var shouldLock = !!(lockChk && lockChk.checked);

    pushUndo('main', 'סגירת חודש ' + (row.month || ''));

    row.bankCloseMeta = {
      timing: monthCloseState.timing,
      bankBalance: d.bankBalance,
      pendingCc: d.pendingCc,
      nextSalaryIncluded: d.nextSalaryIncluded,
      nextSalaryAmount: d.nextSalaryAmount,
      nextInvestIncluded: d.nextInvestIncluded,
      nextInvestAmount: d.nextInvestAmount,
      cleanEndBalance: d.cleanEndBalance,
      updatedAt: new Date().toISOString()
    };

    if (useOngoing) {
      var existingItems = getRowSubItems(row, 'ongoingItems');
      if (existingItems.length > 0) {
        var subSum = sumSubItems(existingItems);
        if (d.actualOngoing > subSum) {
          row.ongoingItems.push({
            id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
            label: 'דביט ושוטפות (סגירת חודש)',
            amount: d.actualOngoing - subSum
          });
        } else if (d.actualOngoing < subSum) {
          row.ongoingItems = [];
        }
      }
      row.ongoing = d.actualOngoing;
      delete row.manualEndBalance;
    } else {
      row.manualEndBalance = d.cleanEndBalance;
    }

    if (shouldLock) row.locked = true;

    onMainDataChanged();
    renderMain();
    persistState();
    closeMonthCloseModal();

    var toastMsg = useOngoing
      ? ('חודש ' + (row.month || '') + ' נסגר · הוצאות בפועל: ' + fmt(d.actualTotalExpenses) + ' ✓')
      : ('יתרת סוף ' + (row.month || '') + ' עודכנה ל-' + fmt(d.cleanEndBalance) + ' ✓');
    showToast(toastMsg, '↶ בטל', performUndo);
  }

  function renderMainSummaryVisuals(data, currentMonthIdx, safetyCushion) {
    var count = Math.max(1, data.rows.length);
    var invPct = data.totalIncome > 0 ? Math.round((data.totalInvest / data.totalIncome) * 100) : 0;
    var avgInc = Math.round(data.totalIncome / count);
    var avgInv = Math.round(data.totalInvest / count);
    var avgExp = Math.round(data.totalExpenses / count);

    var incSub = '<span class="kpi-chip">ממוצע ' + fmt(avgInc) + '/ח׳</span>' +
      (data.totalLoanReturn > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-in);">הלוואה נכנסת ' + fmt(data.totalLoanReturn) + '</span>' : '');
    var invSub = '<span class="kpi-chip">ממוצע ' + fmt(avgInv) + '/ח׳</span>' +
      '<span class="kpi-chip">מתוך הכנסות צפויות</span>';
    var expSub = '<span class="kpi-chip">שוטפות ' + fmt(data.totalOngoing) + '</span>' +
      '<span class="kpi-chip">מיוחדות ' + fmt(data.totalSpecial) + '</span>' +
      (data.totalLoanGiven > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-out);">הלוואות ' + fmt(data.totalLoanGiven) + '</span>' : '');

    lastMainEndBalance = data.endBalance;
    var startBal = Number(appPayload.mainData.v2StartBalance) || 0;
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    var endSub = '<span class="kpi-chip">' + (data.netGrowth >= 0 ? 'עלייה מהפתיחה: ' : 'ירידה מהפתיחה: ') + fmt(Math.abs(data.netGrowth)) + '</span>';
    var cushionLabel = cushion > 0 ? ('🛡️ כרית: ' + fmt(cushion) + ' ✎') : '🛡️ כרית ביטחון ✎';
    endSub += '<button type="button" class="kpi-chip kpi-chip-btn num" data-edit-safety-cushion title="לחץ להגדרת סף כרית ביטחון להתראות">' + cushionLabel + '</button>';
    if (gnWhatIfEnabled) {
      var wi = computeGeneralNotesWhatIf();
      if (wi.pricedCount > 0 && wi.includedCount > 0) {
        var projBal = Math.round(data.endBalance + wi.netImpact);
        var wiCls = projBal < 0 ? 'kpi-chip kpi-chip-btn kpi-chip-danger num' : 'kpi-chip kpi-chip-btn num';
        endSub += '<button type="button" class="' + wiCls + '" data-jump-gn="1" title="תצוגת מה אם — כולל ' + wi.includedCount + ' פריטים ללא תאריך (' + fmtSigned(wi.netImpact).replace(/<[^>]+>/g, '') + ') — לחץ לקפיצה">🔮 כולל אפשריים: ' + fmt(projBal) + '</button>';
      }
    }

    var startTopBadge = '<button type="button" class="kpi-chip kpi-chip-btn num" data-edit-start-balance title="לחץ לעריכת יתרת הפתיחה">פתיחה ' + fmt(startBal) + ' ✎</button>';
    var heroInlineEditor = '';
    if (isEditingStartBalance) {
      heroInlineEditor = '<div class="start-bal-inline">' +
        '<input id="mainStartBalanceInput" type="number" inputmode="numeric" step="100" class="input num" value="' + startBal + '" aria-label="יתרת פתיחה בשקלים" />' +
        '<button type="button" class="btn btn-primary" data-save-start-balance title="שמור">✓</button>' +
        '<button type="button" class="btn btn-outlined" data-cancel-start-balance title="ביטול">✕</button>' +
      '</div>';
    } else if (isEditingSafetyCushion) {
      heroInlineEditor = '<div class="start-bal-inline">' +
        '<input id="mainSafetyCushionInput" type="number" inputmode="numeric" step="500" min="0" class="input num" value="' + cushion + '" placeholder="כרית ביטחון ₪" aria-label="כרית ביטחון בשקלים" />' +
        '<button type="button" class="btn btn-primary" data-save-safety-cushion title="שמור">✓</button>' +
        '<button type="button" class="btn btn-outlined" data-cancel-safety-cushion title="ביטול">✕</button>' +
      '</div>';
    }

    document.getElementById('mainKpis').innerHTML =
      kpiCard('סה״כ הכנסות צפויות', fmt(data.totalIncome), incSub, 'var(--c1)', false, '<span class="kpi-chip num">' + data.rows.length + ' חוד׳</span>') +
      kpiCard('סה״כ הפרשה להשקעה', fmt(data.totalInvest), invSub, 'var(--c2)', false, '<span class="kpi-chip num">' + invPct + '%</span>') +
      kpiCard('סה״כ הוצאות', fmt(data.totalExpenses), expSub, 'var(--c3)', false, '<span class="kpi-chip num">ממוצע ' + fmt(avgExp) + '/ח׳</span>') +
      kpiCard('כסף בחשבון בסוף התקופה', fmt(data.endBalance), endSub, data.endBalance >= 0 ? 'var(--success)' : 'var(--error)', true, startTopBadge, heroInlineEditor);

    if (isEditingStartBalance) {
      var inp = document.getElementById('mainStartBalanceInput');
      if (inp) { inp.focus(); inp.select(); }
    } else if (isEditingSafetyCushion) {
      var cInp = document.getElementById('mainSafetyCushionInput');
      if (cInp) { cInp.focus(); cInp.select(); }
    }

    renderMainCashflowAlerts(data, cushion);

    updateChartModeButtons();
    if (window.BudgetCharts) {
      window.BudgetCharts.renderMainChart(data.rows, {
        mode: mainChartMode,
        currentMonthIdx: currentMonthIdx,
        safetyCushion: cushion
      });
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
      items.push({ label: 'הלוואה יוצאת', val: data.totalLoanGiven, col: 'var(--c-loan-out)' });
    }
    items.push({ label: 'עודף שנשאר בעו״ש', val: Math.max(0, data.netGrowth), col: 'var(--success)' });

    var html = items.map(function (it) {
      var pct = Math.round((it.val / denom) * 100);
      return '<div><div class="between" style="font-size:12px;margin-bottom:4px;"><span>' + it.label + '</span><strong class="num">' + fmt(it.val) + ' (' + pct + '%)</strong></div>' +
        '<div class="bar-bg"><div class="bar-fill" style="width:' + pct + '%;background:' + it.col + '"></div></div></div>';
    }).join('');

    if (data.totalLoanReturn > 0) {
      html += '<div class="between" style="padding-top:6px;border-top:1px solid var(--border);font-size:12px;"><span style="color:var(--c-loan-in);font-weight:700;">הלוואות נכנסות בתקופה</span><strong class="num" style="color:var(--c-loan-in);">+' + fmt(data.totalLoanReturn) + '</strong></div>';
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
    var currentMonthIdx = findCurrentMonthIndex(data.rows);
    var safetyCushion = Math.max(0, Number(m.v2SafetyCushion) || 0);
    renderMainSummaryVisuals(data, currentMonthIdx, safetyCushion);
    renderLoansSection('main');
    renderMainTable(data, currentMonthIdx, safetyCushion);
    renderGeneralNotesWhatIfBanner();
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

  function renderMainTable(data, currentMonthIdx, safetyCushion) {
    var curIdx = typeof currentMonthIdx === 'number' ? currentMonthIdx : -1;
    var cushion = Math.max(0, Number(safetyCushion) || 0);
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
        var isCurrent = idx === curIdx;
        var isPast = curIdx >= 0 && idx < curIdx;
        var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
        var monthBadge = isCurrent
          ? '<div><span class="current-month-pill">● החודש</span></div>'
          : (isPast && !r.locked ? '<div><span class="past-month-pill">עבר</span></div>' : '');
        var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
        var endMetaHtml = renderEndBalanceMetaHtml('main', r, idx, cushion);

        var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        var modeLbl = getOngoingModeLabel(r.ongoing);
        var isOpen = isRowNotesExpanded('main', r, idx);
        var canMoveUp = idx > 0 && !data.rows[idx - 1].locked;
        var canMoveDown = idx < data.rows.length - 1 && !data.rows[idx + 1].locked;
        var endTitle = r.isManualEndBalance
          ? ('יתרה ידנית (חישוב אוטומטי: ' + fmt(r.calcEndBalance) + (r.manualGap !== 0 ? ' · פער: ' + (r.manualGap > 0 ? '+' : '-') + fmt(Math.abs(r.manualGap)) : '') + ')')
          : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב כמו 5000+200)';
        var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('הלוואה נכנסת: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
        var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('הלוואה יוצאת: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

        var rowHtml;
        if (r.locked) {
          var lockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
          rowHtml = '<tr class="row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
            '<td class="nowrap" style="font-weight:700;"><div>' + highlightMatch(r.month, q) + '</div>' + (isCurrent ? '<span class="current-month-pill">● החודש</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.income) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + fmt(r.loanReturn) : fmt(0)) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.special) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.ongoing) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + fmt(r.loanGiven) + '</td>' +
            '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td class="locked-cell-val" style="font-weight:700;' + lockedEndCol + '"><div>' + fmt(r.endBalance) + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</div>' + endMetaHtml + '</td>' +
            '<td>' + renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
          '</tr>';
        } else {
          var modeBtnHtml = '<button type="button" class="btn" style="padding:3px 7px;" data-main-mode="' + idx + '">' + esc(modeLbl) + '</button>';
          rowHtml = '<tr class="' + timeCls.trim() + '" data-main-row-idx="' + idx + '">' +
            '<td><div><input class="cell-input" style="text-align:right;font-weight:600;" type="text" data-idx="' + idx + '" data-field="month" value="' + esc(r.month) + '"/>' + monthBadge + '</div></td>' +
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
            '<td><div><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="font-weight:700;min-width:70px;" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '" title="' + esc(endTitle) + '"/>' +
              (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + esc(fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
            '</div>' + endMetaHtml + '</div></td>' +
            '<td>' + renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><div class="row-actions-cell">' +
              '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="-1" title="הזז למעלה" aria-label="הזז חודש למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="1" title="הזז למטה" aria-label="הזז חודש למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-close-btn" data-main-close-month="' + idx + '" title="סגירת חודש והתאמה לבנק" aria-label="סגירת חודש והתאמה לבנק">🏦</button>' +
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
          var isCurrent = idx === curIdx;
          var isPast = curIdx >= 0 && idx < curIdx;
          var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
          var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
          var endMetaHtml = renderEndBalanceMetaHtml('main', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var modeLbl = getOngoingModeLabel(r.ongoing);
          var isOpen = isRowNotesExpanded('main', r, idx);
          var canMoveUp = idx > 0 && !data.rows[idx - 1].locked;
          var canMoveDown = idx < data.rows.length - 1 && !data.rows[idx + 1].locked;
          var hasOngoingItems = getRowSubItems(r, 'ongoingItems').length > 0;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            var mLockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
            return '<div class="m-row-card row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + highlightMatch(r.month, q) + '</strong>' + (isCurrent ? '<span class="current-month-pill" style="margin-top:0;">● החודש</span>' : '') + '<span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num" style="' + mLockedEndCol + '">' + fmt(r.endBalance) + '</strong>' + endMetaHtml + '</div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>הלוואה נכנסת</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>הלוואה יוצאת</span><strong style="color:var(--c-loan-out)">' + fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              renderLockedNotesChips(r, 'main') +
            '</div>';
          }

          var mobileTimeBadge = isCurrent
            ? '<div class="row" style="gap:6px;"><span class="current-month-pill" style="margin-top:0;">● החודש הנוכחי</span></div>'
            : (isPast ? '<div class="row" style="gap:6px;"><span class="past-month-pill" style="margin-top:0;">חודש שעבר</span></div>' : '');

          return '<div class="m-row-card' + timeCls + '" data-main-row-idx="' + idx + '">' +
            mobileTimeBadge +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-idx="' + idx + '" data-field="month" value="' + esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              (hasOngoingItems ? '' : '<button type="button" class="btn" style="padding:6px 10px;" data-main-mode="' + idx + '">' + esc(modeLbl) + '</button>') +
              '<button type="button" class="btn btn-outlined" style="padding:6px 9px;" data-main-close-month="' + idx + '" title="סגירת חודש והתאמה לבנק" aria-label="סגירת חודש והתאמה לבנק">🏦</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-main-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-main-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="padding:6px 8px;font-size:15px;" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div>' + endMetaHtml + '</div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              renderMobileCatField('main', r, idx, 'הכנסות צפויות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">הלוואה נכנסת</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">הפרשה להשקעה</label><span class="note-tag num" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + esc(r.month) + '"/></div>' +
              renderMobileCatField('main', r, idx, 'הוצאות מיוחדות', 'special', 'specialItems') +
              renderMobileCatField('main', r, idx, 'הוצאות שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">הלוואה יוצאת</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            renderMobileNotesBox('main', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>סה״כ</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + fmt(data.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה נכנסת</span><strong class="num">' + fmt(data.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-main-foot-invest>' + fmt(data.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + fmt(data.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + fmt(data.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה יוצאת</span><strong class="num">' + fmt(data.totalLoanGiven) + '</strong></div>' +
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

    lastSimEndBalance = simRes.endBalance;
    var bDiff = simRes.endBalance - mainRes.endBalance;
    var iDiff = simRes.totalInvest - mainRes.totalInvest;
    var eDiff = simRes.totalExpenses - mainRes.totalExpenses;

    var simBalSub = '<span class="kpi-chip">מול הראשי: ' + fmtSigned(bDiff) + '</span>';
    if (gnWhatIfEnabled) {
      var wiSim = computeGeneralNotesWhatIf();
      if (wiSim.pricedCount > 0 && wiSim.includedCount > 0) {
        var simProj = Math.round(simRes.endBalance + wiSim.netImpact);
        var simWiStyle = simProj < 0 ? 'color:var(--error);border-color:var(--error);font-weight:700;' : 'color:var(--primary);font-weight:700;';
        simBalSub += '<button type="button" class="kpi-chip kpi-chip-btn num" style="' + simWiStyle + '" data-jump-gn="1" title="תצוגת מה אם — כולל ' + wiSim.includedCount + ' פריטים ללא תאריך">🔮 כולל אפשריים: ' + fmt(simProj) + '</button>';
      }
    }

    document.getElementById('simComparisonKpis').innerHTML =
      kpiCard('יתרה בסימולטור', fmt(simRes.endBalance), simBalSub, bDiff >= 0 ? 'var(--success)' : 'var(--warning)') +
      kpiCard('השקעה בסימולטור', fmt(simRes.totalInvest), '<span class="kpi-chip">מול הראשי: ' + fmtSigned(iDiff) + '</span>', 'var(--c2)') +
      kpiCard('הוצאות בסימולטור', fmt(simRes.totalExpenses), '<span class="kpi-chip">מול הראשי: ' + fmtSigned(eDiff) + '</span>', 'var(--c3)') +
      kpiCard('תיק בעוד ' + years + ' שנים', fmt(portfolio), '<span class="kpi-chip">רווח: ' + fmtSigned(portfolio - principal) + '</span>', 'var(--success)', true);

    if (window.BudgetCharts) {
      window.BudgetCharts.renderSimCompareChart(mainRes.rows, simRes.rows);
      window.BudgetCharts.renderSimPortfolioChart(points, years, portfolio);
    }
    renderGeneralNotesWhatIfBanner();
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
    var curIdx = findCurrentMonthIndex(simRes.rows);
    var cushion = Math.max(0, Number(appPayload.mainData && appPayload.mainData.v2SafetyCushion) || 0);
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
        var isCurrent = idx === curIdx;
        var isPast = curIdx >= 0 && idx < curIdx;
        var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
        var monthBadge = isCurrent
          ? '<div><span class="current-month-pill">● החודש</span></div>'
          : (isPast && !r.locked ? '<div><span class="past-month-pill">עבר</span></div>' : '');
        var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
        var endMetaHtml = renderEndBalanceMetaHtml('simulator', r, idx, cushion);

        var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        var isOpen = isRowNotesExpanded('simulator', r, idx);
        var canMoveUp = idx > 0 && !simRes.rows[idx - 1].locked;
        var canMoveDown = idx < simRes.rows.length - 1 && !simRes.rows[idx + 1].locked;
        var endTitle = r.isManualEndBalance
          ? ('יתרה ידנית (חישוב אוטומטי: ' + fmt(r.calcEndBalance) + (r.manualGap !== 0 ? ' · פער: ' + (r.manualGap > 0 ? '+' : '-') + fmt(Math.abs(r.manualGap)) : '') + ')')
          : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב)';
        var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('הלוואה נכנסת: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
        var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('הלוואה יוצאת: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

        var rowHtml;
        if (r.locked) {
          var lockedEndCol = r.endBalance < 0 ? 'var(--error)' : (cushion > 0 && r.endBalance < cushion ? 'var(--c-loan-out)' : 'var(--primary)');
          rowHtml = '<tr class="row-locked' + timeCls + '">' +
            '<td class="nowrap" style="font-weight:700;"><div>' + highlightMatch(r.month, q) + '</div>' + (isCurrent ? '<span class="current-month-pill">● החודש</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.income) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + fmt(r.loanReturn) : fmt(0)) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.special) + '</td>' +
            '<td class="locked-cell-val">' + fmt(r.ongoing) + '</td>' +
            '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + fmt(r.loanGiven) + '</td>' +
            '<td class="num nowrap" data-sim-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</td>' +
            '<td class="locked-cell-val" style="font-weight:700;color:' + lockedEndCol + ';"><div>' + fmt(r.endBalance) + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</div>' + endMetaHtml + '</td>' +
            '<td>' + renderNotesPreviewCell('simulator', r, idx, isOpen) + '</td>' +
            '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
          '</tr>';
        } else {
          rowHtml = '<tr class="' + timeCls.trim() + '">' +
            '<td><div><input class="cell-input" style="text-align:right;font-weight:600;" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + esc(r.month) + '"/>' + monthBadge + '</div></td>' +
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
            '<td><div><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="font-weight:700;color:var(--primary);min-width:70px;" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '" title="' + esc(endTitle) + '"/>' +
              (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + esc(fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
            '</div>' + endMetaHtml + '</div></td>' +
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
          var isCurrent = idx === curIdx;
          var isPast = curIdx >= 0 && idx < curIdx;
          var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
          var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
          var endMetaHtml = renderEndBalanceMetaHtml('simulator', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var isOpen = isRowNotesExpanded('simulator', r, idx);
          var canMoveUp = idx > 0 && !simRes.rows[idx - 1].locked;
          var canMoveDown = idx < simRes.rows.length - 1 && !simRes.rows[idx + 1].locked;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            var mLockedEndCol = r.endBalance < 0 ? 'var(--error)' : (cushion > 0 && r.endBalance < cushion ? 'var(--c-loan-out)' : 'var(--primary)');
            return '<div class="m-row-card row-locked' + timeCls + '">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + highlightMatch(r.month, q) + '</strong>' + (isCurrent ? '<span class="current-month-pill" style="margin-top:0;">● החודש</span>' : '') + '<span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num" style="color:' + mLockedEndCol + '">' + fmt(r.endBalance) + '</strong>' + endMetaHtml + '</div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>הלוואה נכנסת</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>הלוואה יוצאת</span><strong style="color:var(--c-loan-out)">' + fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              renderLockedNotesChips(r, 'simulator') +
            '</div>';
          }

          var simMobileTimeBadge = isCurrent
            ? '<div class="row" style="gap:6px;"><span class="current-month-pill" style="margin-top:0;">● החודש הנוכחי</span></div>'
            : (isPast ? '<div class="row" style="gap:6px;"><span class="past-month-pill" style="margin-top:0;">חודש שעבר</span></div>' : '');

          return '<div class="m-row-card' + timeCls + '">' +
            simMobileTimeBadge +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-sim-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-sim-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + (r.net >= 0 ? '+' : '') + fmt(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="padding:6px 8px;font-size:15px;color:var(--primary);" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div>' + endMetaHtml + '</div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              renderMobileCatField('simulator', r, idx, 'הכנסות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">הלוואה נכנסת</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">השקעה</label><span class="note-tag num" data-sim-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-sim-invest-slider="' + idx + '" aria-label="אחוז השקעה בסימולטור לחודש ' + esc(r.month) + '"/></div>' +
              renderMobileCatField('simulator', r, idx, 'מיוחדות', 'special', 'specialItems') +
              renderMobileCatField('simulator', r, idx, 'שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">הלוואה יוצאת</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            renderMobileNotesBox('simulator', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>סה״כ סימולטור</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + fmt(simRes.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה נכנסת</span><strong class="num">' + fmt(simRes.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-sim-foot-invest>' + fmt(simRes.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + fmt(simRes.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + fmt(simRes.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה יוצאת</span><strong class="num">' + fmt(simRes.totalLoanGiven) + '</strong></div>' +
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

  var LOAN_INSTALLMENT_OPTIONS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24];

  function buildInstallmentsOptionsHtml(selectedCount) {
    var val = Math.min(24, Math.max(1, Math.round(Number(selectedCount) || 1)));
    var opts = LOAN_INSTALLMENT_OPTIONS.slice();
    if (opts.indexOf(val) === -1) {
      opts.push(val);
      opts.sort(function (a, b) { return a - b; });
    }
    return opts.map(function (n) {
      var lbl = n === 1 ? 'תשלום 1 (מלא)' : (n + ' תשלומים');
      return '<option value="' + n + '"' + (n === val ? ' selected' : '') + '>' + lbl + '</option>';
    }).join('');
  }

  function updateLoanFormDirectionLabels(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var dirEl = document.getElementById(p + 'LoanNewDirection');
    var giveLbl = document.getElementById(p + 'LoanNewGiveLabel');
    var retLbl = document.getElementById(p + 'LoanNewReturnLabel');
    var giveSel = document.getElementById(p + 'LoanNewGiveMonth');
    var isBorrowed = dirEl && dirEl.value === 'borrowed';
    if (giveLbl) {
      giveLbl.textContent = isBorrowed ? 'חודש קבלת ההלוואה (מתווסף)' : 'חודש מתן ההלוואה (מנוכה)';
    }
    if (retLbl) {
      retLbl.textContent = isBorrowed ? 'חודש התחלת ההחזר שלי' : 'חודש התחלת ההחזר אליי';
    }
    if (giveSel && giveSel.options.length > 0 && giveSel.options[0].value === '') {
      giveSel.options[0].textContent = isBorrowed ? 'ללא הוספה לחודש (כבר נכנס)' : 'ללא ניכוי מחודש (כבר ירד)';
    }
  }

  function renderLoansSection(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var body = document.getElementById(p + 'LoansBody');
    var toggleBtn = document.getElementById(p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn');
    var summaryEl = document.getElementById(p + 'LoansSummary');
    var listEl = document.getElementById(p + 'LoansList');
    var dirSel = document.getElementById(p + 'LoanNewDirection');
    var giveSel = document.getElementById(p + 'LoanNewGiveMonth');
    var retSel = document.getElementById(p + 'LoanNewReturnMonth');
    if (!body || !toggleBtn || !summaryEl || !listEl || !giveSel || !retSel) return;

    var collapsed = ctx.isCollapsed();
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var openLent = 0, openBorrowed = 0, openCount = 0, repaidCount = 0;
    ctx.loans.forEach(function (it) {
      var amt = Math.max(0, Number(it.amount) || 0);
      if (it.repaid) {
        repaidCount++;
      } else {
        openCount++;
        if (it.direction === 'borrowed') openBorrowed += amt;
        else openLent += amt;
      }
    });
    var pills = [];
    if (ctx.loans.length > 0) {
      if (openLent > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-in);">ממתין להחזר אליי: ' + fmt(openLent) + '</span>');
      }
      if (openBorrowed > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-out);">נותר לי להחזיר: ' + fmt(openBorrowed) + '</span>');
      }
      if (openCount === 0 && repaidCount > 0) {
        pills.push('<span class="note-tag" style="color:var(--net-pos);">✓ הכל הוחזר (' + repaidCount + ')</span>');
      } else {
        var cntText = openCount + ' פתוחות' + (repaidCount > 0 ? ' · ' + repaidCount + ' הוחזרו' : '');
        pills.push('<span class="note-tag">' + cntText + '</span>');
      }
    }
    summaryEl.innerHTML = pills.join('');

    var rowMap = {};
    var unlockedRows = [];
    ctx.rows.forEach(function (r) {
      rowMap[r.id] = r;
      if (!r.locked) unlockedRows.push(r);
    });

    var isNewBorrowed = dirSel && dirSel.value === 'borrowed';
    var curGive = giveSel.value;
    var giveValid = curGive === '' || (rowMap[curGive] && !rowMap[curGive].locked);
    if (!giveValid) curGive = '';
    var noneGiveLbl = isNewBorrowed ? 'ללא הוספה לחודש (כבר נכנס)' : 'ללא ניכוי מחודש (כבר ירד)';
    giveSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curGive, true, noneGiveLbl, false);

    var curRet = retSel.value;
    var retValid = curRet && rowMap[curRet] && !rowMap[curRet].locked;
    if (!retValid) {
      curRet = unlockedRows.length ? unlockedRows[Math.min(1, unlockedRows.length - 1)].id : '';
    }
    retSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curRet, false, '', false);
    updateLoanFormDirectionLabels(scope);

    if (!ctx.loans.length) {
      listEl.innerHTML = '<div class="gn-empty">אין עדיין הלוואות. ניתן להוסיף הלוואה שנתת או הלוואה שלקחת, לפרוס החזר למספר תשלומים ולסמן כשהוחזרה.</div>';
      return;
    }

    listEl.innerHTML = ctx.loans.map(function (loan, idx) {
      var isBorrowed = loan.direction === 'borrowed';
      var isRepaid = !!loan.repaid;
      var instCount = Math.min(24, Math.max(1, Math.round(Number(loan.installments) || 1)));
      var sched = getLoanInstallmentSchedule(loan, ctx.rows);
      var gRow = loan.giveMonthId ? rowMap[loan.giveMonthId] : null;
      var rRow = loan.returnMonthId ? rowMap[loan.returnMonthId] : null;
      var giveLocked = !!(gRow && gRow.locked);
      var retLocked = sched.parts.some(function (part) { return part.locked; }) || !!(rRow && rRow.locked);
      var anyLocked = giveLocked || retLocked;
      var allLocked = (loan.giveMonthId ? giveLocked : true) && (loan.returnMonthId ? retLocked : true) && anyLocked;

      var amtTitle = anyLocked ? 'לא ניתן לשנות סכום כשחודש מקושר נעול (בטל נעילת החודש כדי לערוך)' : 'סכום הלוואה (ניתן להקליד גם חישוב)';
      var giveLabelText = isBorrowed ? 'חודש קבלה (+)' : 'חודש מתן (-)';
      var giveNoneText = isBorrowed ? 'ללא הוספה (כבר נכנס)' : 'ללא ניכוי (כבר ירד)';
      var retLabelText = isBorrowed ? (instCount > 1 ? 'החזר שלי החל מ-' : 'חודש החזר שלי (-)') : (instCount > 1 ? 'החזר אליי החל מ-' : 'חודש החזר אליי (+)');

      var repaidText = isRepaid
        ? (isBorrowed ? '✓ שולם' : '✓ הוחזר')
        : (isBorrowed ? 'סמן כשולם' : 'סמן כהוחזר');

      var metaPills = [];
      if (instCount > 1 && sched.parts.length > 0) {
        var firstM = sched.parts[0].month;
        var lastM = sched.parts[sched.parts.length - 1].month;
        var perMonthApprox = Math.round((Number(loan.amount) || 0) / instCount);
        var rangeTxt = sched.parts.length > 1 ? (firstM + ' ← ' + lastM) : firstM;
        metaPills.push('<span class="loan-schedule-pill num">📅 ' + instCount + ' תשלומים (~' + fmt(perMonthApprox) + '/ח׳) · ' + esc(rangeTxt) + '</span>');
        if (sched.scheduledCount < sched.totalCount) {
          var missing = sched.totalCount - sched.scheduledCount;
          var addMoreTxt = missing === 1 ? 'הוסף עוד חודש אחד בטבלה' : ('הוסף עוד ' + missing + ' חודשים בטבלה');
          metaPills.push('<span class="loan-schedule-pill is-warn">⚠️ נפרס על ' + sched.scheduledCount + ' מתוך ' + sched.totalCount + ' חודשים קיימים (' + addMoreTxt + ')</span>');
        }
      }

      var cardCls = 'loan-card' + (isBorrowed ? ' is-borrowed' : '') + (isRepaid ? ' is-repaid' : '');

      return '<div class="' + cardCls + '" data-loan-item="' + idx + '">' +
        '<div class="loan-card-top">' +
          '<select class="input loan-item-dir" data-loan-idx="' + idx + '" data-loan-field="direction" aria-label="סוג הלוואה" title="' + (anyLocked ? 'לא ניתן לשנות סוג הלוואה כשחודש מקושר נעול' : 'סוג הלוואה') + '"' + (anyLocked ? ' disabled' : '') + '>' +
            '<option value="lent"' + (!isBorrowed ? ' selected' : '') + '>📤 נתתי</option>' +
            '<option value="borrowed"' + (isBorrowed ? ' selected' : '') + '>📥 לקחתי</option>' +
          '</select>' +
          '<input class="input num loan-item-amount" type="text" inputmode="decimal" data-loan-math="1" data-loan-idx="' + idx + '" data-loan-field="amount" value="' + esc(loan.amount) + '" placeholder="סכום ₪" title="' + esc(amtTitle) + '"' + (anyLocked ? ' disabled' : '') + '/>' +
          '<input class="input loan-item-note" type="text" data-loan-idx="' + idx + '" data-loan-field="note" value="' + esc(loan.note || '') + '" placeholder="תיאור (למי / ממי / על מה)"' + (allLocked ? ' disabled' : '') + '/>' +
          '<button type="button" class="btn btn-outlined loan-repaid-btn' + (isRepaid ? ' is-repaid' : '') + '" data-loan-toggle-repaid="' + idx + '" aria-pressed="' + (isRepaid ? 'true' : 'false') + '" title="' + (isRepaid ? 'לחץ להחזרה לסטטוס פתוח' : 'סמן כהלוואה שהוחזרה (שומר על היסטוריית התזרים בטבלה)') + '">' + repaidText + '</button>' +
          (anyLocked
            ? '<span class="note-tag loan-item-end" title="' + esc(giveLocked && !retLocked ? 'חודש המתן/קבלה נעול — עדיין ניתן לעדכן תיאור, חודש החזר, תשלומים וסטטוס' : 'אחד החודשים המקושרים נעול') + '">🔒 ' + (allLocked ? 'נעול' : 'חלקי') + '</span>'
            : '<button type="button" class="btn loan-item-end" style="padding:6px 10px;" data-loan-del="' + idx + '" aria-label="מחק הלוואה" title="מחק הלוואה">✕</button>') +
        '</div>' +
        '<div class="loan-card-schedule">' +
          '<div class="loan-field loan-sched-give">' +
            '<label class="loan-field-label">' + giveLabelText + '</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="giveMonthId" aria-label="' + giveLabelText + '"' + (giveLocked ? ' disabled' : '') + '>' +
              buildMonthOptionsHtml(ctx.rows, loan.giveMonthId || '', true, giveNoneText, true) +
            '</select>' +
          '</div>' +
          '<div class="loan-field">' +
            '<label class="loan-field-label">' + retLabelText + '</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="returnMonthId" aria-label="' + retLabelText + '"' + (retLocked ? ' disabled' : '') + '>' +
              buildMonthOptionsHtml(ctx.rows, loan.returnMonthId || '', !loan.returnMonthId || !rRow, 'בחר חודש...', true) +
            '</select>' +
          '</div>' +
          '<div class="loan-field">' +
            '<label class="loan-field-label">פריסה לתשלומים</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="installments" aria-label="מספר תשלומים"' + (retLocked ? ' disabled' : '') + '>' +
              buildInstallmentsOptionsHtml(instCount) +
            '</select>' +
          '</div>' +
        '</div>' +
        (metaPills.length ? '<div class="loan-card-meta">' + metaPills.join('') + '</div>' : '') +
      '</div>';
    }).join('');
  }

  function addLoanFromForm(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var dirEl = document.getElementById(p + 'LoanNewDirection');
    var amtEl = document.getElementById(p + 'LoanNewAmount');
    var noteEl = document.getElementById(p + 'LoanNewNote');
    var giveEl = document.getElementById(p + 'LoanNewGiveMonth');
    var retEl = document.getElementById(p + 'LoanNewReturnMonth');
    var instEl = document.getElementById(p + 'LoanNewInstallments');

    var direction = (dirEl && dirEl.value === 'borrowed') ? 'borrowed' : 'lent';
    var parsedAmt = parseMathAmount(amtEl.value);
    var amount = parsedAmt ? parsedAmt.value : 0;
    var returnMonthId = retEl.value;
    var giveMonthId = giveEl.value || '';
    var installments = Math.min(24, Math.max(1, Math.round(Number(instEl && instEl.value) || 1)));

    if (amount <= 0) {
      amtEl.focus();
      showToast('נא להזין סכום הלוואה תקין');
      return;
    }
    if (!returnMonthId) { retEl.focus(); return; }

    var rowMap = {};
    ctx.rows.forEach(function (r) { rowMap[r.id] = r; });
    if (giveMonthId && rowMap[giveMonthId] && rowMap[giveMonthId].locked) {
      showToast('החודש שנבחר נעול — בטל נעילה או בחר חודש אחר');
      return;
    }
    var candidate = { amount: amount, returnMonthId: returnMonthId, installments: installments };
    var candSched = getLoanInstallmentSchedule(candidate, ctx.rows);
    if ((rowMap[returnMonthId] && rowMap[returnMonthId].locked) || candSched.parts.some(function (pt) { return pt.locked; })) {
      showToast('אחד החודשים בפריסת התשלומים נעול — בחר חודש התחלה אחר');
      return;
    }

    pushUndo(scope, direction === 'borrowed' ? 'הוספת הלוואה שנלקחה' : 'הוספת הלוואה');
    ctx.loans.push({
      id: 'loan-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      direction: direction,
      amount: amount,
      note: noteEl.value.trim(),
      giveMonthId: giveMonthId,
      returnMonthId: returnMonthId,
      installments: installments,
      repaid: false
    });
    amtEl.value = '';
    noteEl.value = '';
    if (instEl) instEl.value = '1';
    if (scope === 'main') {
      onMainDataChanged();
      renderMain();
    } else {
      appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    }
    persistState();
    var msg = direction === 'borrowed' ? 'הלוואה שנלקחה נוספה ✓' : 'הלוואה נוספה ✓';
    if (installments > 1) msg += ' (' + installments + ' תשלומים)';
    showToast(msg);
  }

  function setupLoanScopeHandlers(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var toggleBtnId = p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn';
    var addBtnId = p + 'LoanAddBtn';
    var dirEl = document.getElementById(p + 'LoanNewDirection');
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

    if (dirEl) {
      dirEl.addEventListener('change', function () {
        updateLoanFormDirectionLabels(scope);
      });
    }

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

    listEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.loanMath === '1') {
        e.preventDefault();
        e.target.blur();
      }
    });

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
      var curSched = getLoanInstallmentSchedule(loan, c.rows);
      var giveLocked = !!(loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked);
      var retLocked = curSched.parts.some(function (pt) { return pt.locked; }) || !!(loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked);

      // Per-field smart lock check
      if ((field === 'amount' || field === 'direction') && (giveLocked || retLocked)) { renderLoansSection(scope); return; }
      if (field === 'giveMonthId' && (giveLocked || (el.value && rowMap[el.value] && rowMap[el.value].locked))) { renderLoansSection(scope); return; }
      if (field === 'returnMonthId' || field === 'installments') {
        if (retLocked) { renderLoansSection(scope); return; }
        var nextRetId = field === 'returnMonthId' ? (el.value || '') : loan.returnMonthId;
        var nextInst = field === 'installments' ? Math.min(24, Math.max(1, Math.round(Number(el.value) || 1))) : (loan.installments || 1);
        var nextSched = getLoanInstallmentSchedule({ amount: loan.amount, returnMonthId: nextRetId, installments: nextInst }, c.rows);
        if ((nextRetId && rowMap[nextRetId] && rowMap[nextRetId].locked) || nextSched.parts.some(function (pt) { return pt.locked; })) {
          renderLoansSection(scope);
          showToast('אחד החודשים בפריסת התשלומים נעול');
          return;
        }
      }
      if (field === 'note' && giveLocked && retLocked) { renderLoansSection(scope); return; }

      var calcToast = null;
      if (field === 'amount') {
        var parsed = parseMathAmount(el.value);
        if (!parsed || parsed.value < 0) {
          renderLoansSection(scope);
          showToast('סכום הלוואה לא תקין');
          return;
        }
        pushUndo(scope, 'עריכת הלוואה');
        loan.amount = parsed.value;
        if (parsed.wasExpression) calcToast = 'חושב: ' + fmt(parsed.value);
      } else {
        pushUndo(scope, 'עריכת הלוואה');
        if (field === 'direction') loan.direction = el.value === 'borrowed' ? 'borrowed' : 'lent';
        else if (field === 'note') loan.note = el.value;
        else if (field === 'giveMonthId') loan.giveMonthId = el.value || '';
        else if (field === 'returnMonthId') loan.returnMonthId = el.value || '';
        else if (field === 'installments') loan.installments = Math.min(24, Math.max(1, Math.round(Number(el.value) || 1)));
      }

      if (scope === 'main') {
        onMainDataChanged();
        renderMain();
      } else {
        appPayload.simulatorData.isCustomized = true;
        renderSimulator();
      }
      persistState();
      if (calcToast) showToast(calcToast);
    });

    listEl.addEventListener('click', function (e) {
      var repaidBtn = e.target.closest ? e.target.closest('[data-loan-toggle-repaid]') : null;
      if (repaidBtn) {
        var cRep = getLoanCtx(scope);
        var rIdx = Number(repaidBtn.dataset.loanToggleRepaid);
        var rLoan = cRep.loans[rIdx];
        if (!rLoan) return;
        pushUndo(scope, rLoan.repaid ? 'החזרת הלוואה לסטטוס פתוח' : 'סימון הלוואה כהוחזרה');
        rLoan.repaid = !rLoan.repaid;
        renderLoansSection(scope);
        persistState();
        var doneLbl = rLoan.direction === 'borrowed' ? 'סומן כשולם ✓' : 'סומן כהוחזר ✓';
        showToast(rLoan.repaid ? doneLbl : 'הוחזר לסטטוס פתוח');
        return;
      }

      var btn = e.target.closest ? e.target.closest('[data-loan-del]') : null;
      if (!btn) return;
      var c = getLoanCtx(scope);
      var idx = Number(btn.dataset.loanDel);
      var loan = c.loans[idx];
      if (!loan) return;
      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      var sched = getLoanInstallmentSchedule(loan, c.rows);
      if ((loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked) ||
          (loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked) ||
          sched.parts.some(function (pt) { return pt.locked; })) {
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

  // ==================== GENERAL NOTES ====================
  function getGeneralNoteDot(kind) {
    if (kind === 'income') return 'var(--c1)';
    if (kind === 'expense') return 'var(--c3)';
    return 'var(--primary)';
  }

  function computeGeneralNotesWhatIf() {
    ensurePayloadIntegrity(appPayload);
    var gn = appPayload.generalNotes;
    var pricedCount = 0, includedCount = 0, incCount = 0, expCount = 0;
    var pendingInc = 0, pendingExp = 0, totalPendingInc = 0, totalPendingExp = 0;
    gn.items.forEach(function (it, idx) {
      if (!it.id) it.id = 'gn-' + idx + '-' + Date.now();
      var amt = Math.max(0, Math.round(Number(it.amount) || 0));
      if (amt > 0 && (it.kind === 'income' || it.kind === 'expense')) {
        pricedCount++;
        if (it.kind === 'income') totalPendingInc += amt;
        else totalPendingExp += amt;
        if (!gnWhatIfExcluded[it.id]) {
          includedCount++;
          if (it.kind === 'income') {
            pendingInc += amt;
            incCount++;
          } else {
            pendingExp += amt;
            expCount++;
          }
        }
      }
    });
    return {
      pricedCount: pricedCount,
      includedCount: includedCount,
      incCount: incCount,
      expCount: expCount,
      pendingInc: pendingInc,
      pendingExp: pendingExp,
      netImpact: pendingInc - pendingExp,
      totalPendingInc: totalPendingInc,
      totalPendingExp: totalPendingExp
    };
  }

  function renderGeneralNotesWhatIfBanner() {
    var banner = document.getElementById('gnWhatIfBanner');
    var toggleBtn = document.getElementById('gnWhatIfToggleBtn');
    if (!banner || !toggleBtn) return;

    var wi = computeGeneralNotesWhatIf();
    var hasPriced = wi.pricedCount > 0;
    toggleBtn.classList.toggle('hidden', !hasPriced);
    var active = gnWhatIfEnabled && hasPriced;
    toggleBtn.classList.toggle('is-active', active);
    toggleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    toggleBtn.textContent = active ? '🔮 מצב "מה אם" פעיל ✓' : '🔮 מה אם הכל יקרה?';

    if (!active) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    var isSim = activeTab === 'simulator';
    var curBal = isSim ? lastSimEndBalance : lastMainEndBalance;
    var tabLbl = isSim ? 'בסימולטור' : 'בחשבון העדכני';
    var projBal = Math.round(curBal + wi.netImpact);
    var projColor = projBal < 0 ? 'var(--error)' : 'var(--net-pos)';

    banner.classList.remove('hidden');
    banner.innerHTML =
      '<div class="gn-whatif-head">' +
        '<div>' +
          '<div class="gn-whatif-title">🔮 תצוגת "מה אם" — אם ' + (wi.includedCount === wi.pricedCount ? 'כל הפריטים האפשריים' : (wi.includedCount + ' מתוך ' + wi.pricedCount + ' פריטים')) + ' יקרו</div>' +
          '<div class="gn-whatif-sub">תצוגה מקדימה בלבד (לא משנה את הטבלה) · ניתן לסמן או לבטל סימון ליד כל פריט למטה כדי לבדוק צירופים שונים</div>' +
        '</div>' +
        '<button type="button" class="btn btn-outlined" style="padding:4px 10px;min-height:0;font-size:11px;" data-gn-whatif-close="1">כבה תצוגה ✕</button>' +
      '</div>' +
      '<div class="gn-whatif-grid">' +
        '<div class="gn-whatif-stat"><span>יתרה נוכחית (' + tabLbl + ')</span><strong class="num"><bdi dir="ltr">' + fmt(curBal) + '</bdi></strong></div>' +
        '<div class="gn-whatif-stat"><span>הכנסות אפשריות (' + wi.incCount + ')</span><strong class="num" style="color:var(--net-pos);">' + (wi.pendingInc > 0 ? fmtSigned(wi.pendingInc) : '<bdi dir="ltr">' + fmt(0) + '</bdi>') + '</strong></div>' +
        '<div class="gn-whatif-stat"><span>הוצאות אפשריות (' + wi.expCount + ')</span><strong class="num" style="color:var(--error);">' + (wi.pendingExp > 0 ? fmtSigned(-wi.pendingExp) : '<bdi dir="ltr">' + fmt(0) + '</bdi>') + '</strong></div>' +
        '<div class="gn-whatif-stat is-highlight"><span>יתרה משוערת בתרחיש זה</span><strong class="num" style="color:' + projColor + ';"><bdi dir="ltr">' + fmt(projBal) + '</bdi></strong><span style="font-size:10px;">שינוי נטו: ' + fmtSigned(wi.netImpact) + '</span></div>' +
      '</div>';
  }

  function renderGeneralNotesSummary() {
    ensurePayloadIntegrity(appPayload);
    var gn = appPayload.generalNotes;
    var summaryEl = document.getElementById('generalNotesSummary');
    if (!summaryEl) return;
    var wi = computeGeneralNotesWhatIf();
    var pills = [];
    if (wi.totalPendingInc > 0) {
      pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c1);"></span>הכנסות אפשריות: ~' + fmt(wi.totalPendingInc) + '</span>');
    }
    if (wi.totalPendingExp > 0) {
      pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c3);"></span>הוצאות אפשריות: ~' + fmt(wi.totalPendingExp) + '</span>');
    }
    if (gn.items.length > 0) {
      pills.push('<span class="note-tag">' + gn.items.length + ' פריטים</span>');
    } else if (gn.freeText && gn.freeText.trim()) {
      pills.push('<span class="note-tag">יש הערה חופשית</span>');
    }
    summaryEl.innerHTML = pills.join('');
    renderGeneralNotesWhatIfBanner();
  }

  function getActiveScopeRows() {
    ensurePayloadIntegrity(appPayload);
    return activeTab === 'simulator' ? (appPayload.simulatorData.rows || []) : (appPayload.mainData.v2Rows || []);
  }

  function scheduleGeneralNoteToMonth(idx, rowId, catField) {
    ensurePayloadIntegrity(appPayload);
    var gn = appPayload.generalNotes;
    var item = gn.items[idx];
    if (!item) return;

    var rows = getActiveScopeRows();
    var rowIdx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === rowId) { rowIdx = i; break; }
    }
    if (rowIdx < 0) return;
    var row = rows[rowIdx];
    if (row.locked) {
      showToast('החודש שנבחר נעול — בטל נעילה כדי לשבץ');
      return;
    }

    var cat = getCategoryByValueField(catField);
    if (!cat) return;

    var amt = Math.max(0, Math.round(Number(item.amount) || 0));
    var text = String(item.text || '').trim();
    if (!text && amt <= 0) return;

    pushUndo(activeTab, 'שיבוץ פריט לחודש ' + (row.month || ''));

    if (amt > 0) {
      var existingItems = getRowSubItems(row, cat.itemsField);
      var existingVal = Math.max(0, Math.round(Number(row[cat.valueField]) || 0));
      var newSubLabel = text || cat.short;

      if (existingItems.length > 0 || existingVal === 0) {
        if (!Array.isArray(row[cat.itemsField])) row[cat.itemsField] = [];
        row[cat.itemsField].push({
          id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          label: newSubLabel,
          amount: amt
        });
        syncRowCategoryFromSubItems(row, cat, activeTab, rowIdx);
      } else if (cat.valueField !== 'ongoing') {
        var existingComment = String(row[cat.field] || '').trim();
        var existingLabel = existingComment && existingComment.length <= 42
          ? existingComment
          : (cat.valueField === 'income' ? 'הכנסה קיימת' : 'סכום קודם');
        if (existingComment && existingComment.length <= 42) {
          row[cat.field] = '';
        }
        row[cat.itemsField] = [
          { id: 'it-' + Date.now() + '-a-' + Math.random().toString(36).slice(2, 5), label: existingLabel, amount: existingVal },
          { id: 'it-' + Date.now() + '-b-' + Math.random().toString(36).slice(2, 5), label: newSubLabel, amount: amt }
        ];
        syncRowCategoryFromSubItems(row, cat, activeTab, rowIdx);
      } else {
        // Ongoing category with existing value & no sub-items: add directly so preset buttons remain accessible
        row.ongoing = existingVal + amt;
        var chunk = newSubLabel + ' ' + amt.toLocaleString('he-IL') + '₪';
        var prevComment = String(row[cat.field] || '').trim();
        row[cat.field] = prevComment ? (prevComment + ' · ' + chunk) : chunk;
      }
    } else if (text) {
      var curComment = String(row[cat.field] || '').trim();
      row[cat.field] = curComment ? (curComment + ' · ' + text) : text;
    }

    if (item.id) delete gnWhatIfExcluded[item.id];
    gnOpenScheduleId = null;
    gn.items.splice(idx, 1);

    // Open target row's details drawer so user sees the scheduled item immediately
    expandedNotes[activeTab][getRowKey(row, rowIdx)] = true;

    if (activeTab === 'main') {
      onMainDataChanged();
    } else {
      appPayload.simulatorData.isCustomized = true;
    }
    renderAll();
    persistState();
    showToast('שובץ ב-' + (row.month || 'חודש') + ' (' + cat.label + ') ✓', '↶ בטל', performUndo);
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
      gnOpenScheduleId = null;
      listEl.innerHTML = '<div class="gn-empty">אין עדיין פריטים ברשימה. אפשר להוסיף למעלה הכנסות או הוצאות שעדיין לא ידוע מתי יקרו (או אם בכלל), או לכתוב בהערות החופשיות למטה.</div>';
      return;
    }

    var scopeRows = getActiveScopeRows();
    var unlockedRows = scopeRows.filter(function (r) { return !r.locked; });
    var tabLabel = activeTab === 'simulator' ? 'סימולטור' : 'חשבון העדכני';

    listEl.innerHTML = gn.items.map(function (it, idx) {
      if (!it.id) it.id = 'gn-' + idx + '-' + Date.now();
      var kind = it.kind || 'note';
      var amt = (it.amount !== '' && it.amount != null) ? it.amount : '';
      var amtNum = Math.max(0, Math.round(Number(amt) || 0));
      var isPriced = (kind === 'income' || kind === 'expense') && amtNum > 0;
      var isExcluded = gnWhatIfEnabled && isPriced && !!gnWhatIfExcluded[it.id];
      var isSchedOpen = gnOpenScheduleId === it.id;

      var leadHtml = '<span class="gn-lead">' +
        (gnWhatIfEnabled && isPriced
          ? '<input type="checkbox" class="gn-whatif-check" data-gn-whatif-id="' + esc(it.id) + '"' + (isExcluded ? '' : ' checked') + ' aria-label="כלול בתצוגת מה אם" title="כלול פריט זה בתצוגת מה אם"/>'
          : '') +
        '<span class="dot gn-item-dot" style="background:' + getGeneralNoteDot(kind) + ';"></span>' +
      '</span>';

      var schedulePanelHtml = '';
      if (isSchedOpen) {
        if (!unlockedRows.length) {
          schedulePanelHtml = '<div class="gn-schedule-panel">' +
            '<span class="gn-schedule-label">כל החודשים ב' + tabLabel + ' נעולים — בטל נעילה של חודש בטבלה כדי לשבץ.</span>' +
            '<div class="gn-schedule-actions"><button type="button" class="btn btn-outlined" style="padding:5px 10px;min-height:0;font-size:12px;" data-gn-sched-cancel="1">סגור</button></div>' +
          '</div>';
        } else {
          var monthOpts = unlockedRows.map(function (r) {
            return '<option value="' + esc(r.id) + '">' + esc(r.month) + '</option>';
          }).join('');
          var defaultCat = kind === 'income' ? 'income' : 'special';
          schedulePanelHtml = '<div class="gn-schedule-panel">' +
            '<span class="gn-schedule-label">שיבוץ ב' + tabLabel + ':</span>' +
            '<select class="input" data-gn-sched-month="' + idx + '" aria-label="בחר חודש לשיבוץ">' + monthOpts + '</select>' +
            '<select class="input" data-gn-sched-cat="' + idx + '" aria-label="בחר קטגוריה">' +
              '<option value="income"' + (defaultCat === 'income' ? ' selected' : '') + '>הכנסות צפויות</option>' +
              '<option value="special"' + (defaultCat === 'special' ? ' selected' : '') + '>הוצאות מיוחדות</option>' +
              '<option value="ongoing"' + (defaultCat === 'ongoing' ? ' selected' : '') + '>הוצאות שוטפות</option>' +
            '</select>' +
            '<div class="gn-schedule-actions">' +
              '<button type="button" class="btn btn-primary" style="padding:6px 12px;min-height:0;font-size:12px;" data-gn-sched-confirm="' + idx + '">✓ שבץ</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 10px;min-height:0;font-size:12px;" data-gn-sched-cancel="1">ביטול</button>' +
            '</div>' +
          '</div>';
        }
      }

      var wrapCls = 'gn-item-wrap' + (isSchedOpen ? ' is-scheduling' : '') + (isExcluded ? ' gn-item-excluded' : '');
      return '<div class="' + wrapCls + '" data-gn-wrap="' + idx + '">' +
        '<div class="gn-item" data-gn-idx="' + idx + '">' +
          leadHtml +
          '<select class="input gn-item-kind" data-gn-idx="' + idx + '" data-gn-field="kind" aria-label="סוג">' +
            '<option value="note"' + (kind === 'note' ? ' selected' : '') + '>הערה כללית</option>' +
            '<option value="income"' + (kind === 'income' ? ' selected' : '') + '>הכנסה אפשרית</option>' +
            '<option value="expense"' + (kind === 'expense' ? ' selected' : '') + '>הוצאה אפשרית</option>' +
          '</select>' +
          '<input class="input gn-item-text" type="text" data-gn-idx="' + idx + '" data-gn-field="text" value="' + esc(it.text || '') + '" placeholder="תיאור הפריט או ההערה..."/>' +
          '<input class="input num gn-item-amount" type="text" inputmode="decimal" data-gn-math="1" data-gn-idx="' + idx + '" data-gn-field="amount" value="' + esc(amt) + '" placeholder="₪ / חישוב" title="ניתן להקליד גם חישוב (למשל 650+630)"/>' +
          '<button type="button" class="btn btn-outlined gn-schedule-btn' + (isSchedOpen ? ' is-open' : '') + '" data-gn-schedule-toggle="' + esc(it.id) + '" title="שבץ פריט זה לחודש בטבלה">' + (isSchedOpen ? 'סגור ▴' : 'שבץ בחודש ⬅') + '</button>' +
          '<button type="button" class="btn gn-item-del" style="padding:6px 10px;" data-gn-del="' + idx + '" aria-label="מחק הערה">✕</button>' +
        '</div>' +
        schedulePanelHtml +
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
      var loanMaps = buildLoanMaps(appPayload.mainData.v2Loans, appPayload.mainData.v2Rows);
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

    var gapBtn = e.target.closest ? e.target.closest('[data-reconcile-gap]') : null;
    if (gapBtn) {
      reconcileManualGap(gapBtn.dataset.reconcileGap, Number(gapBtn.dataset.gapIdx));
      return;
    }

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
    } else if (btn.dataset.mainCloseMonth != null) {
      openMonthCloseModal(Number(btn.dataset.mainCloseMonth));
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
      var loanMaps = buildLoanMaps(appPayload.simulatorData.loans, appPayload.simulatorData.rows);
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

    var gapBtn = e.target.closest ? e.target.closest('[data-reconcile-gap]') : null;
    if (gapBtn) {
      reconcileManualGap(gapBtn.dataset.reconcileGap, Number(gapBtn.dataset.gapIdx));
      return;
    }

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

    // Hero KPI inline opening balance & safety cushion editors
    document.getElementById('mainKpis').addEventListener('click', function (e) {
      var editBtn = e.target.closest ? e.target.closest('[data-edit-start-balance]') : null;
      if (editBtn) {
        isEditingStartBalance = !isEditingStartBalance;
        if (isEditingStartBalance) isEditingSafetyCushion = false;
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
      var editCushion = e.target.closest ? e.target.closest('[data-edit-safety-cushion]') : null;
      if (editCushion) {
        isEditingSafetyCushion = !isEditingSafetyCushion;
        if (isEditingSafetyCushion) isEditingStartBalance = false;
        renderMain();
        return;
      }
      var saveCushion = e.target.closest ? e.target.closest('[data-save-safety-cushion]') : null;
      if (saveCushion) {
        var cInp = document.getElementById('mainSafetyCushionInput');
        if (cInp) {
          pushUndo('main', 'עדכון כרית ביטחון');
          appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(Number(cInp.value) || 0));
          isEditingSafetyCushion = false;
          renderMain();
          persistState();
          showToast(appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + fmt(appPayload.mainData.v2SafetyCushion) + ' ✓') : 'כרית הביטחון כובתה ✓');
        }
        return;
      }
      var cancelCushion = e.target.closest ? e.target.closest('[data-cancel-safety-cushion]') : null;
      if (cancelCushion) {
        isEditingSafetyCushion = false;
        renderMain();
        return;
      }
      var jumpGn = e.target.closest ? e.target.closest('[data-jump-gn]') : null;
      if (jumpGn) {
        ensurePayloadIntegrity(appPayload);
        if (appPayload.generalNotes.collapsed) {
          appPayload.generalNotes.collapsed = false;
          renderGeneralNotes();
          persistState();
        }
        var gnCard = document.getElementById('generalNotesCard');
        if (gnCard && gnCard.scrollIntoView) {
          gnCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });

    document.getElementById('mainCashflowAlerts').addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('[data-jump-row]') : null;
      if (!chip) return;
      var targetIdx = chip.dataset.jumpRow;
      if (searchQueries.main) {
        searchQueries.main = '';
        var sInp = document.getElementById('mainSearchInput');
        if (sInp) sInp.value = '';
        renderMain();
      }
      var isMobileView = window.matchMedia && window.matchMedia('(max-width: 767px)').matches;
      var sel = isMobileView
        ? ('#mainMobileList [data-main-row-idx="' + targetIdx + '"]')
        : ('#mainTableBody tr[data-main-row-idx="' + targetIdx + '"]');
      var rowEl = document.querySelector(sel) || document.querySelector('[data-main-row-idx="' + targetIdx + '"]');
      if (rowEl) {
        if (rowEl.scrollIntoView) rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        rowEl.classList.remove('row-spotlight');
        void rowEl.offsetWidth;
        rowEl.classList.add('row-spotlight');
      }
    });

    document.getElementById('simComparisonKpis').addEventListener('click', function (e) {
      var jumpGn = e.target.closest ? e.target.closest('[data-jump-gn]') : null;
      if (!jumpGn) return;
      ensurePayloadIntegrity(appPayload);
      if (appPayload.generalNotes.collapsed) {
        appPayload.generalNotes.collapsed = false;
        renderGeneralNotes();
        persistState();
      }
      var gnCard = document.getElementById('generalNotesCard');
      if (gnCard && gnCard.scrollIntoView) {
        gnCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    document.getElementById('mainKpis').addEventListener('keydown', function (e) {
      if (!e.target) return;
      if (e.target.id === 'mainStartBalanceInput') {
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
      } else if (e.target.id === 'mainSafetyCushionInput') {
        if (e.key === 'Enter') {
          e.preventDefault();
          pushUndo('main', 'עדכון כרית ביטחון');
          appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(Number(e.target.value) || 0));
          isEditingSafetyCushion = false;
          renderMain();
          persistState();
          showToast(appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + fmt(appPayload.mainData.v2SafetyCushion) + ' ✓') : 'כרית הביטחון כובתה ✓');
        } else if (e.key === 'Escape') {
          isEditingSafetyCushion = false;
          renderMain();
        }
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

    var openMcBtn = document.getElementById('openMonthCloseBtn');
    if (openMcBtn) {
      openMcBtn.addEventListener('click', function () {
        openMonthCloseModal();
      });
    }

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

    // General Notes
    document.getElementById('toggleGeneralNotesBtn').addEventListener('click', function () {
      ensurePayloadIntegrity(appPayload);
      appPayload.generalNotes.collapsed = !appPayload.generalNotes.collapsed;
      renderGeneralNotes();
      persistState();
    });

    document.getElementById('gnWhatIfToggleBtn').addEventListener('click', function () {
      ensurePayloadIntegrity(appPayload);
      gnWhatIfEnabled = !gnWhatIfEnabled;
      if (gnWhatIfEnabled && appPayload.generalNotes.collapsed) {
        appPayload.generalNotes.collapsed = false;
        persistState();
      }
      renderAll();
    });

    document.getElementById('gnWhatIfBanner').addEventListener('click', function (e) {
      var closeBtn = e.target.closest ? e.target.closest('[data-gn-whatif-close]') : null;
      if (!closeBtn) return;
      gnWhatIfEnabled = false;
      renderAll();
    });

    function addGeneralNoteFromInputs() {
      ensurePayloadIntegrity(appPayload);
      var kindEl = document.getElementById('gnNewKind');
      var textEl = document.getElementById('gnNewText');
      var amountEl = document.getElementById('gnNewAmount');
      var text = textEl.value.trim();
      var rawAmt = amountEl.value.trim();
      if (!text && !rawAmt) { textEl.focus(); return; }
      var parsedAmt = '';
      var calcToast = null;
      if (rawAmt !== '') {
        var res = parseMathAmount(rawAmt);
        if (!res || res.value < 0) {
          amountEl.focus();
          showToast('סכום לא תקין');
          return;
        }
        parsedAmt = res.value;
        if (res.wasExpression) calcToast = 'חושב ונוסף: ' + fmt(res.value);
      }
      pushUndo(activeTab, 'הוספת הערה כללית');
      appPayload.generalNotes.items.push({
        id: 'gn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        kind: kindEl.value || 'note',
        text: text,
        amount: parsedAmt
      });
      textEl.value = '';
      amountEl.value = '';
      if (gnWhatIfEnabled) renderAll();
      else renderGeneralNotes();
      persistState();
      if (calcToast) showToast(calcToast);
      textEl.focus();
    }

    document.getElementById('gnAddBtn').addEventListener('click', addGeneralNoteFromInputs);
    document.getElementById('gnNewText').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });
    document.getElementById('gnNewAmount').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });

    document.getElementById('generalNotesList').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.gnMath === '1') {
        e.preventDefault();
        e.target.blur();
      }
    });

    document.getElementById('generalNotesList').addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.dataset) return;

      if (el.dataset.gnWhatifId) {
        var wid = el.dataset.gnWhatifId;
        if (el.checked) delete gnWhatIfExcluded[wid];
        else gnWhatIfExcluded[wid] = true;
        renderAll();
        return;
      }

      if (el.dataset.gnField == null) return;
      ensurePayloadIntegrity(appPayload);
      var idx = Number(el.dataset.gnIdx);
      var field = el.dataset.gnField;
      var item = appPayload.generalNotes.items[idx];
      if (!item) return;

      var calcToast = null;
      if (field === 'amount') {
        var trimmed = String(el.value).trim();
        if (trimmed === '') {
          pushUndo(activeTab, 'עריכת הערה כללית');
          item.amount = '';
        } else {
          var res = parseMathAmount(trimmed);
          if (!res || res.value < 0) {
            renderGeneralNotes();
            showToast('סכום לא תקין');
            return;
          }
          pushUndo(activeTab, 'עריכת הערה כללית');
          item.amount = res.value;
          el.value = String(res.value);
          if (res.wasExpression) calcToast = 'חושב: ' + fmt(res.value);
        }
      } else if (field === 'kind') {
        pushUndo(activeTab, 'עריכת הערה כללית');
        item.kind = el.value;
      } else if (field === 'text') {
        pushUndo(activeTab, 'עריכת הערה כללית');
        item.text = el.value;
      } else {
        return;
      }

      if (gnWhatIfEnabled) {
        renderAll();
      } else if (field === 'kind') {
        renderGeneralNotes();
      } else {
        renderGeneralNotesSummary();
      }
      persistState();
      if (calcToast) showToast(calcToast);
    });

    document.getElementById('generalNotesList').addEventListener('click', function (e) {
      var toggleSched = e.target.closest ? e.target.closest('[data-gn-schedule-toggle]') : null;
      if (toggleSched) {
        var sid = toggleSched.dataset.gnScheduleToggle;
        gnOpenScheduleId = gnOpenScheduleId === sid ? null : sid;
        renderGeneralNotes();
        return;
      }

      var cancelSched = e.target.closest ? e.target.closest('[data-gn-sched-cancel]') : null;
      if (cancelSched) {
        gnOpenScheduleId = null;
        renderGeneralNotes();
        return;
      }

      var confirmSched = e.target.closest ? e.target.closest('[data-gn-sched-confirm]') : null;
      if (confirmSched) {
        var sIdx = Number(confirmSched.dataset.gnSchedConfirm);
        var wrap = confirmSched.closest ? confirmSched.closest('.gn-item-wrap') : null;
        var monthSel = wrap ? wrap.querySelector('[data-gn-sched-month]') : null;
        var catSel = wrap ? wrap.querySelector('[data-gn-sched-cat]') : null;
        if (monthSel && catSel) {
          scheduleGeneralNoteToMonth(sIdx, monthSel.value, catSel.value);
        }
        return;
      }

      var btn = e.target.closest ? e.target.closest('[data-gn-del]') : null;
      if (!btn) return;
      ensurePayloadIntegrity(appPayload);
      var idx = Number(btn.dataset.gnDel);
      var removed = appPayload.generalNotes.items[idx];
      pushUndo(activeTab, 'מחיקת הערה כללית');
      if (removed && removed.id) {
        if (gnOpenScheduleId === removed.id) gnOpenScheduleId = null;
        delete gnWhatIfExcluded[removed.id];
      }
      appPayload.generalNotes.items.splice(idx, 1);
      if (gnWhatIfEnabled) renderAll();
      else renderGeneralNotes();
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
      var cushionSettingEl = document.getElementById('safetyCushionSettingInput');
      if (cushionSettingEl) {
        cushionSettingEl.value = Math.max(0, Number(appPayload.mainData && appPayload.mainData.v2SafetyCushion) || 0);
      }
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

    document.getElementById('saveSafetyCushionBtn').addEventListener('click', function () {
      var inp = document.getElementById('safetyCushionSettingInput');
      if (!inp) return;
      var nextVal = Math.max(0, Math.round(Number(inp.value) || 0));
      pushUndo('main', 'עדכון כרית ביטחון');
      appPayload.mainData.v2SafetyCushion = nextVal;
      renderAll();
      persistState();
      showToast(nextVal > 0 ? ('כרית ביטחון עודכנה ל-' + fmt(nextVal) + ' ✓') : 'כרית הביטחון כובתה ✓');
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

    // Month Close / Bank Reconciliation modal actions
    var mcModalEl = document.getElementById('monthCloseModal');
    if (mcModalEl) {
      document.getElementById('closeMonthCloseModalBtn').addEventListener('click', closeMonthCloseModal);
      document.getElementById('mcCancelBtn').addEventListener('click', closeMonthCloseModal);
      mcModalEl.addEventListener('click', function (e) {
        if (e.target === e.currentTarget) closeMonthCloseModal();
      });

      document.getElementById('mcMonthSelect').addEventListener('change', function (e) {
        var nextIdx = Number(e.target.value);
        if (!isNaN(nextIdx)) populateMonthCloseForRow(nextIdx, false);
      });

      document.getElementById('mcTimingEndBtn').addEventListener('click', function () {
        setMonthCloseTiming('end', false);
        renderMonthClosePreview();
      });
      document.getElementById('mcTimingAfterBtn').addEventListener('click', function () {
        setMonthCloseTiming('after', false);
        renderMonthClosePreview();
      });

      ['mcBankBalanceInput', 'mcPendingCcInput', 'mcNextSalaryAmount', 'mcNextInvestAmount'].forEach(function (id) {
        var inp = document.getElementById(id);
        if (!inp) return;
        inp.addEventListener('input', renderMonthClosePreview);
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            var parsed = parseMathAmount(inp.value);
            if (parsed && isFinite(parsed.value)) {
              var val = id === 'mcBankBalanceInput' ? parsed.value : Math.max(0, parsed.value);
              inp.value = String(val);
            }
            renderMonthClosePreview();
          }
        });
      });

      document.getElementById('mcNextSalaryCheck').addEventListener('change', function (e) {
        var amtEl = document.getElementById('mcNextSalaryAmount');
        if (amtEl) amtEl.disabled = !e.target.checked;
        setMonthCloseTiming(e.target.checked ? 'after' : 'end', true);
        renderMonthClosePreview();
      });

      document.getElementById('mcNextInvestCheck').addEventListener('change', function (e) {
        var amtEl = document.getElementById('mcNextInvestAmount');
        if (amtEl) amtEl.disabled = !e.target.checked;
        renderMonthClosePreview();
      });

      document.getElementById('mcModeOngoing').addEventListener('change', function () {
        monthCloseState.autoSwitchedToManual = false;
        syncMonthCloseModeCards();
      });
      document.getElementById('mcModeManual').addEventListener('change', function () {
        monthCloseState.autoSwitchedToManual = false;
        syncMonthCloseModeCards();
      });

      document.getElementById('mcApplyBtn').addEventListener('click', applyMonthClose);
    }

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
      var csv = '\uFEFFחודש,הכנסות צפויות,הלוואה נכנסת,הפרשה להשקעה,הוצאות מיוחדות,הוצאות שוטפות,הלוואה יוצאת,תזרים נטו,כסף בחשבון בסוף החודש,פירוט והערות הכנסות,פירוט והערות הוצאות שוטפות,פירוט והערות הוצאות מיוחדות\n';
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
        csv += '\nהלוואות,סוג,סכום,תיאור,חודש מתן/קבלה,חודש תחילת החזר,תשלומים,סטטוס\n';
        loansList.forEach(function (loan) {
          var isBorrowed = loan.direction === 'borrowed';
          var dirLbl = isBorrowed ? 'לקחתי הלוואה' : 'נתתי הלוואה';
          var giveName = loan.giveMonthId ? (rowNameById[loan.giveMonthId] || '') : (isBorrowed ? 'כבר נכנס' : 'כבר ירד');
          var retName = loan.returnMonthId ? (rowNameById[loan.returnMonthId] || '') : '';
          var instCount = Math.min(24, Math.max(1, Math.round(Number(loan.installments) || 1)));
          var statusLbl = loan.repaid ? (isBorrowed ? 'שולם' : 'הוחזר') : 'פתוחה';
          csv += '"הלוואה","' + dirLbl + '",' + (Number(loan.amount) || 0) + ',"' + String(loan.note || '').replace(/"/g, '""') + '","' + String(giveName).replace(/"/g, '""') + '","' + String(retName).replace(/"/g, '""') + '",' + instCount + ',"' + statusLbl + '"\n';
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
        if (mcModalEl && !mcModalEl.classList.contains('hidden')) {
          closeMonthCloseModal();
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

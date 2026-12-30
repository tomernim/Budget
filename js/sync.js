(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  var RECORD_COLLECTIONS = ['months', 'loans', 'notes', 'recurring', 'recurringInstances'];
  var BATCH_CHUNK_LIMIT = 400;
  var CONFLICT_TOAST_THROTTLE_MS = 4000;

  function getSchema() {
    return window.BudgetSchema || (A && A.Schema) || null;
  }

  // ==================== FIREBASE CONFIG & AUTH HELPERS ====================
  function isValidFirebaseConfig(cfg) {
    return !!(cfg && typeof cfg === 'object' && cfg.apiKey && cfg.authDomain && cfg.projectId);
  }

  function getFirebaseConfig() {
    if (isValidFirebaseConfig(window.FIREBASE_CONFIG)) {
      return window.FIREBASE_CONFIG;
    }
    try {
      var raw = A.safeLocGet(C.FIREBASE_CFG_STORAGE_KEY);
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

    var keys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId'];
    var extracted = {};
    keys.forEach(function (k) {
      var m = txt.match(new RegExp('["\']?' + k + '["\']?\\s*:\\s*["\']([^"\']+)["\']'));
      if (m && m[1]) extracted[k] = m[1].trim();
    });
    return isValidFirebaseConfig(extracted) ? extracted : null;
  }

  function isLocalOnlyMode() {
    return A.safeLocGet(C.LOCAL_ONLY_KEY) === '1' || A.safeSessGet(C.LOCAL_ONLY_KEY) === '1';
  }

  function isCloudConfigured() {
    return !!(S.fbDb && S.currentUser);
  }

  var cachedClientId = '';
  function getClientId() {
    if (cachedClientId) return cachedClientId;
    var cid = A.safeLocGet(C.CLIENT_ID_KEY);
    if (!cid) {
      cid = 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      A.safeLocSet(C.CLIENT_ID_KEY, cid);
    }
    cachedClientId = cid;
    return cid;
  }

  // ==================== DATE & FORMAT HELPERS ====================
  function formatIsraelDateTimeKey(date) {
    var d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
    if (isNaN(d.getTime())) d = new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jerusalem',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).formatToParts(d);
      var m = {};
      for (var i = 0; i < parts.length; i++) {
        m[parts[i].type] = parts[i].value;
      }
      if (m.year && m.month && m.day && m.hour && m.minute && m.second) {
        var hh = m.hour === '24' ? '00' : m.hour;
        return m.year + '-' + m.month + '-' + m.day + '-' + hh + m.minute + m.second;
      }
    } catch (e) {}
    var y = d.getFullYear();
    var mo = String(d.getMonth() + 1).padStart(2, '0');
    var dy = String(d.getDate()).padStart(2, '0');
    var hr = String(d.getHours()).padStart(2, '0');
    var mi = String(d.getMinutes()).padStart(2, '0');
    var sc = String(d.getSeconds()).padStart(2, '0');
    return y + '-' + mo + '-' + dy + '-' + hr + mi + sc;
  }

  function formatTrashDate(iso) {
    if (!iso) return '';
    var dt = new Date(iso);
    if (isNaN(dt.getTime())) return String(iso);
    try {
      return new Intl.DateTimeFormat('he-IL', {
        timeZone: 'Asia/Jerusalem',
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(dt);
    } catch (e) {
      return A.formatIsraelDateYmd(dt);
    }
  }

  // ==================== ISOLATED READ-ONLY CLOUD PREVIEW CACHE ====================
  // Strictly separate from C.STORAGE_KEY (which belongs ONLY to explicit Local-Only mode).
  // Stores only the last verified Firestore payload for a specific uid for instant read-only display,
  // and is NEVER uploaded back to Firebase.
  function computePayloadSig(p) {
    if (!p || typeof p !== 'object') return '';
    var tok = String(p.syncToken || '');
    if (tok) return tok;
    var upd = String(p.updatedAt || '');
    if (upd) return upd;
    try { return JSON.stringify(p); } catch (e) { return ''; }
  }

  function getCloudPreviewCache() {
    try {
      var raw = A.safeLocGet(C.CLOUD_PREVIEW_CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.uid && parsed.payload && parsed.payload.mainData && Array.isArray(parsed.payload.mainData.v2Rows)) {
        var Schema = getSchema();
        if (Schema && typeof Schema.migratePayload === 'function') {
          var migrated = Schema.migratePayload(parsed.payload);
          if (migrated && migrated.payload) {
            parsed.payload = migrated.payload;
          }
        }
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function saveCloudPreviewCache(user, payload, sig) {
    if (!user || !user.uid || !payload || !payload.mainData || !Array.isArray(payload.mainData.v2Rows)) return;
    try {
      var Schema = getSchema();
      var safeToSave;
      if (Schema && typeof Schema.payloadToRecords === 'function' && typeof Schema.recordsToStoragePayload === 'function') {
        var bundle = Schema.payloadToRecords(sanitizeForFirestore(payload), { deviceId: getClientId() });
        safeToSave = Schema.recordsToStoragePayload(
          bundle.meta,
          bundle.months,
          bundle.loans,
          bundle.notes,
          bundle.recurring,
          bundle.recurringInstances
        );
      } else {
        safeToSave = A.clone(payload);
        safeToSave.schemaVersion = 3;
      }
      if (safeToSave && safeToSave.aiSettings && typeof safeToSave.aiSettings === 'object') {
        delete safeToSave.aiSettings.apiKey;
      }
      A.safeLocSet(C.CLOUD_PREVIEW_CACHE_KEY, JSON.stringify({
        uid: user.uid,
        displayName: user.displayName || '',
        email: user.email || '',
        sig: sig || computePayloadSig(payload),
        payload: safeToSave
      }));
    } catch (e) {}
  }

  function clearCloudPreviewCache() {
    A.safeLocDel(C.CLOUD_PREVIEW_CACHE_KEY);
  }

  function showBootLoader(msg) {
    var el = document.getElementById('bootLoader');
    var txt = document.getElementById('bootLoaderText');
    if (txt && msg) txt.textContent = msg;
    if (el) el.classList.remove('hidden');
  }

  function hideBootLoader() {
    var el = document.getElementById('bootLoader');
    if (el) el.classList.add('hidden');
  }

  function setBootSyncPending(isPending, statusText) {
    if (S.bootSyncFallbackTimer) {
      clearTimeout(S.bootSyncFallbackTimer);
      S.bootSyncFallbackTimer = null;
    }
    var shell = document.getElementById('appShell');

    S.isBootSyncPending = !!isPending;
    if (shell) shell.classList.toggle('is-boot-syncing', S.isBootSyncPending);

    if (S.isBootSyncPending) {
      setSaveStatus('saving', statusText || 'מסנכרן מהענן...');
      S.bootSyncFallbackTimer = setTimeout(function () {
        if (!S.isBootSyncPending) return;
        if (S.isCloudHydrated) {
          S.isBootSyncPending = false;
          if (shell) shell.classList.remove('is-boot-syncing');
          if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: false });
          updateAggregateSyncStatus();
        } else {
          if (!S.appUnlocked) {
            unlockAndStartApp({ optimisticCloud: true });
          }
          setSaveStatus('error', 'אין חיבור לענן (צפייה בלבד)');
        }
      }, 4500);
    }
  }

  function updateHeaderConnectionSubtitle() {
    var refreshBtn = document.getElementById('refreshCloudBtn');
    var chipAvatar = document.getElementById('authChipAvatar');
    var chipName = document.getElementById('authChipName');

    if (S.currentUser && S.fbDb) {
      var who = S.currentUser.displayName || (S.currentUser.email ? S.currentUser.email.split('@')[0] : '') || 'משתמש מחובר';
      if (refreshBtn) refreshBtn.disabled = false;
      if (chipName) chipName.textContent = who;
      if (chipAvatar) {
        var safeChipPhoto = A.safeHttpsUrl ? A.safeHttpsUrl(S.currentUser.photoURL) : '';
        if (safeChipPhoto) {
          chipAvatar.innerHTML = '<img src="' + A.esc(safeChipPhoto) + '" width="28" height="28" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer" />';
        } else {
          chipAvatar.textContent = who.charAt(0).toUpperCase();
        }
      }
    } else if (S.isBootSyncPending) {
      var cache = getCloudPreviewCache();
      var whoPreview = cache ? (cache.displayName || (cache.email ? cache.email.split('@')[0] : '') || 'חשבון') : 'חשבון';
      if (refreshBtn) refreshBtn.disabled = true;
      if (chipName) chipName.textContent = whoPreview;
      if (chipAvatar) chipAvatar.textContent = whoPreview.charAt(0).toUpperCase();
    } else {
      if (refreshBtn) refreshBtn.disabled = true;
      if (chipName) chipName.textContent = getFirebaseConfig() ? 'מצב מקומי' : 'הגדרות';
      if (chipAvatar && A.ICONS) {
        chipAvatar.innerHTML = '<span class="icon icon-sm">' + A.ICONS.firebase + '</span>';
      }
    }
  }

  // ==================== ASYNC FIREBASE SDK LOADER ====================
  var FIREBASE_SDK_SCRIPTS = [
    {
      url: 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
      integrity: 'sha384-vUeQRrZnYEGSJG28QTRheyEPzsOvJZ7eZtcwAXRYwqdXxbds3zzelpA5IkfJst4T'
    },
    {
      url: 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth-compat.js',
      integrity: 'sha384-8vGoPNF0eSBQDVwYPTtpMBKGLPlwt3i4Fcm0S2n/yBS9Hm/K73f8BEbq5QVm8LGu'
    },
    {
      url: 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore-compat.js',
      integrity: 'sha384-rX+cv4PoaSGY6KO8wZfVsz7XHAPPHA2DR1joMSeNnOyo+O9YN4Ed7x9W4A+9rZbM'
    }
  ];
  var firebaseSdkState = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
  var firebaseSdkCallbacks = [];
  var firebaseAuthInitialized = false;

  function isFirebaseSdkReady() {
    return !!(typeof window.firebase !== 'undefined' && window.firebase.auth && window.firebase.firestore);
  }

  function flushFirebaseSdkCallbacks(ok) {
    var list = firebaseSdkCallbacks.slice();
    firebaseSdkCallbacks = [];
    list.forEach(function (fn) {
      try { fn(ok); } catch (e) {}
    });
  }

  function loadFirebaseSdksAsync(cb) {
    if (isFirebaseSdkReady()) {
      firebaseSdkState = 'loaded';
      if (typeof cb === 'function') cb(true);
      return;
    }
    if (typeof cb === 'function') firebaseSdkCallbacks.push(cb);
    if (firebaseSdkState === 'loading') return;

    firebaseSdkState = 'loading';
    var failed = false;
    var loadedCount = 0;

    FIREBASE_SDK_SCRIPTS.forEach(function (entry) {
      var s = document.createElement('script');
      s.src = entry.url;
      s.integrity = entry.integrity;
      s.crossOrigin = 'anonymous';
      s.async = false;
      s.onload = function () {
        if (failed) return;
        loadedCount++;
        if (loadedCount === FIREBASE_SDK_SCRIPTS.length) {
          var ready = isFirebaseSdkReady();
          firebaseSdkState = ready ? 'loaded' : 'failed';
          flushFirebaseSdkCallbacks(ready);
        }
      };
      s.onerror = function () {
        if (failed) return;
        failed = true;
        firebaseSdkState = 'failed';
        flushFirebaseSdkCallbacks(false);
      };
      document.head.appendChild(s);
    });
  }

  // ==================== FIRESTORE PATH & BATCH HELPERS ====================
  function setSaveStatus(mode, text) {
    var dot = document.getElementById('saveStatusDot');
    var label = document.getElementById('saveStatusText');
    if (!dot || !label) return;
    if (mode === 'saving') {
      dot.style.background = 'var(--warning)';
      label.textContent = text || 'ממתין לסנכרון';
    } else if (mode === 'saved') {
      dot.style.background = 'var(--success)';
      label.textContent = text || (isCloudConfigured() ? 'מסונכרן בענן' : 'נשמר מקומית');
    } else {
      dot.style.background = 'var(--error)';
      label.textContent = text || 'שגיאת סנכרון בענן';
    }
  }

  function getUserBudgetDocRef(uid) {
    if (!S.fbDb || !uid) return null;
    return S.fbDb.collection('users').doc(uid).collection('budget').doc('main');
  }

  function getUserCollectionRef(uid, colName) {
    if (!S.fbDb || !uid || !colName) return null;
    return S.fbDb.collection('users').doc(uid).collection(colName);
  }

  function getUserBackupsRef(uid) {
    return getUserCollectionRef(uid, 'backups');
  }

  function commitBatchedOps(ops) {
    if (!S.fbDb || !Array.isArray(ops) || !ops.length) {
      return Promise.resolve();
    }
    var chunks = [];
    for (var i = 0; i < ops.length; i += BATCH_CHUNK_LIMIT) {
      chunks.push(ops.slice(i, i + BATCH_CHUNK_LIMIT));
    }
    var chain = Promise.resolve();
    chunks.forEach(function (chunk) {
      chain = chain.then(function () {
        var batch = S.fbDb.batch();
        for (var j = 0; j < chunk.length; j++) {
          var op = chunk[j];
          if (!op || !op.ref) continue;
          if (op.type === 'delete') {
            batch.delete(op.ref);
          } else {
            batch.set(op.ref, op.data, { merge: false });
          }
        }
        return batch.commit();
      });
    });
    return chain;
  }

  // ==================== BASELINE & TRASH HELPERS ====================
  function emptyBaseline() {
    return { meta: null, months: {}, loans: {}, notes: {}, recurring: {}, recurringInstances: {} };
  }

  function cloneBaseline(b) {
    if (!b) return emptyBaseline();
    return {
      meta: b.meta ? A.clone(b.meta) : null,
      months: b.months ? A.clone(b.months) : {},
      loans: b.loans ? A.clone(b.loans) : {},
      notes: b.notes ? A.clone(b.notes) : {},
      recurring: b.recurring ? A.clone(b.recurring) : {},
      recurringInstances: b.recurringInstances ? A.clone(b.recurringInstances) : {}
    };
  }

  function recordsArrayToMap(arr) {
    var map = {};
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        var r = arr[i];
        if (r && r.id) map[r.id] = r;
      }
    }
    return map;
  }

  function applyDiffToBaseline(baseline, diff) {
    var next = cloneBaseline(baseline);
    if (diff.metaChanged && diff.nextMeta) {
      next.meta = A.clone(diff.nextMeta);
    }
    RECORD_COLLECTIONS.forEach(function (col) {
      var colDiff = diff[col];
      if (!colDiff) return;
      (colDiff.upserts || []).forEach(function (r) {
        if (r && r.id) next[col][r.id] = A.clone(r);
      });
      (colDiff.tombstones || []).forEach(function (r) {
        if (r && r.id) next[col][r.id] = A.clone(r);
      });
    });
    return next;
  }

  function refreshTrashRecordsFromBaseline() {
    var Schema = getSchema();
    if (!Schema) {
      S.trashRecords = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [], all: [] };
      return;
    }
    var src = S.writeBaseline || S.confirmedBaseline || emptyBaseline();
    S.trashRecords = Schema.trashFromRecords(src.months, src.loans, src.notes, src.recurring, src.recurringInstances);
    if (isTrashModalOpen()) {
      renderTrashInModal();
    }
  }

  function isTrashModalOpen() {
    var modal = document.getElementById('cloudModal');
    return !!(modal && !modal.classList.contains('hidden'));
  }

  function ensureLocalBaselineSeeded() {
    var Schema = getSchema();
    if (!Schema) return;
    if (S.writeBaseline && S.writeBaseline.meta) return;
    var cid = getClientId();
    var bundle = Schema.payloadToRecords(sanitizeForFirestore(S.appPayload), { deviceId: cid });
    var base = {
      meta: bundle.meta,
      months: recordsArrayToMap(bundle.months),
      loans: recordsArrayToMap(bundle.loans),
      notes: recordsArrayToMap(bundle.notes),
      recurring: recordsArrayToMap(bundle.recurring),
      recurringInstances: recordsArrayToMap(bundle.recurringInstances)
    };
    if (S.localTrashSeed) {
      RECORD_COLLECTIONS.forEach(function (col) {
        var list = S.localTrashSeed[col];
        if (Array.isArray(list)) {
          list.forEach(function (t) {
            if (t && t.id && !base[col][t.id]) base[col][t.id] = A.clone(t);
          });
        }
      });
      S.localTrashSeed = null;
    }
    S.confirmedBaseline = cloneBaseline(base);
    S.writeBaseline = cloneBaseline(base);
    refreshTrashRecordsFromBaseline();
  }

  function recordSentRev(col, id, rev) {
    if (!S.localSentRecordRevs || typeof S.localSentRecordRevs !== 'object') {
      S.localSentRecordRevs = {};
    }
    var key = col + ':' + id;
    var prev = Number(S.localSentRecordRevs[key]) || 0;
    if (rev > prev) S.localSentRecordRevs[key] = rev;
  }

  function isOwnSentRecordEcho(col, rec) {
    if (!rec || !rec.id) return false;
    var myCid = getClientId();
    if (rec.deviceId !== myCid) return false;
    var key = col + ':' + rec.id;
    var sentRev = Number(S.localSentRecordRevs && S.localSentRecordRevs[key]) || 0;
    return sentRev > 0 && (Number(rec.rev) || 0) <= sentRev;
  }

  function sanitizeForFirestore(payload) {
    var copy = JSON.parse(JSON.stringify(payload || {}));
    if (copy && copy.aiSettings && typeof copy.aiSettings === 'object') {
      delete copy.aiSettings.apiKey;
    }
    if (copy && A.sanitizeAiUsage) {
      copy.aiUsage = A.sanitizeAiUsage(copy.aiUsage);
    }
    return copy;
  }

  function reconcilePayloadAiUsage(targetPayload, extraUsage, uid, remoteBaselineUsage) {
    if (!targetPayload || !A.mergeAiUsage || !A.sanitizeAiUsage) return false;
    var baseRemote = remoteBaselineUsage !== undefined ? remoteBaselineUsage : targetPayload.aiUsage;
    var cleanRemote = A.sanitizeAiUsage(baseRemote);
    var merged = A.mergeAiUsage(targetPayload.aiUsage, extraUsage);
    var localBackup = A.loadLocalAiUsageBackup ? A.loadLocalAiUsageBackup(uid) : null;
    if (localBackup) {
      merged = A.mergeAiUsage(merged, localBackup);
    }
    targetPayload.aiUsage = merged;
    if (A.saveLocalAiUsageBackup) {
      A.saveLocalAiUsageBackup(uid, merged);
    }
    if (A.renderGeminiUsageInModal) {
      A.renderGeminiUsageInModal();
    }
    return A.aiUsageHasMoreCounts ? A.aiUsageHasMoreCounts(merged, cleanRemote) : false;
  }

  // ==================== AGGREGATE SYNC STATUS ====================
  function createEmptyListenerState() {
    var ls = {};
    ['meta'].concat(RECORD_COLLECTIONS).forEach(function (k) {
      ls[k] = {
        ready: false,
        fromCache: true,
        hasPendingWrites: false,
        errorCode: ''
      };
    });
    return ls;
  }

  function updateSyncStatusBanner(stateType, message, showRetry) {
    var banner = document.getElementById('syncStatusBanner');
    var txtEl = document.getElementById('syncStatusBannerText');
    var retryBtn = document.getElementById('syncStatusRetryBtn');
    if (!banner || !txtEl) return;
    if (!stateType || !message) {
      banner.classList.add('hidden');
      banner.classList.remove('is-error', 'is-offline');
      txtEl.textContent = '';
      if (retryBtn) retryBtn.classList.add('hidden');
      return;
    }
    banner.setAttribute('role', stateType === 'error' ? 'alert' : 'status');
    banner.setAttribute('aria-live', stateType === 'error' ? 'assertive' : 'polite');
    banner.classList.toggle('is-error', stateType === 'error');
    banner.classList.toggle('is-offline', stateType === 'offline');
    txtEl.textContent = message;
    if (retryBtn) retryBtn.classList.toggle('hidden', !showRetry);
    banner.classList.remove('hidden');
  }

  function updateAggregateSyncStatus() {
    if (!isCloudConfigured()) {
      if (S.isBootSyncPending) {
        setSaveStatus('saving', 'מתחבר לענן...');
        updateSyncStatusBanner('', '', false);
      } else {
        var offlineLocal = typeof navigator !== 'undefined' && navigator.onLine === false;
        setSaveStatus('saved', offlineLocal ? 'מצב מקומי (לא מקוון)' : 'מצב מקומי');
        if (offlineLocal) {
          updateSyncStatusBanner('offline', 'מצב לא מקוון — השינויים נשמרים מקומית במכשיר.', false);
        } else {
          updateSyncStatusBanner('', '', false);
        }
      }
      return;
    }

    var isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    var ls = S.listenerState;
    var keys = ['meta'].concat(RECORD_COLLECTIONS);
    var anyError = '';
    var anyPending = false;
    var anyFromCache = false;
    var allReady = true;

    if (ls) {
      for (var i = 0; i < keys.length; i++) {
        var st = ls[keys[i]];
        if (!st) { allReady = false; continue; }
        if (!st.ready) allReady = false;
        if (st.errorCode && !anyError) anyError = st.errorCode;
        if (st.hasPendingWrites) anyPending = true;
        if (st.fromCache) anyFromCache = true;
      }
    } else {
      allReady = false;
    }

    var localQueued = S.cloudSaveTimer !== null || (S.cloudInFlightCount || 0) > 0 || !!S.hasPendingCloudWrites;
    S.hasPendingCloudWrites = anyPending || localQueued;

    if (anyError) {
      if (anyError === 'permission-denied') {
        setSaveStatus('error', 'אין הרשאת גישה לענן');
        updateSyncStatusBanner('error', 'אין הרשאת גישה לסנכרון בענן — בדוק את החשבון המחובר.', true);
      } else {
        setSaveStatus('error', 'שגיאת סנכרון בענן');
        updateSyncStatusBanner('error', 'שגיאה בסנכרון מול הענן — השינויים שלך שמורים מקומית.', true);
      }
      return;
    }

    if (isOfflineNow) {
      setSaveStatus('saving', (anyPending || localQueued) ? 'לא מקוון — ממתין לסנכרון' : 'לא מקוון');
      updateSyncStatusBanner('offline', 'מצב לא מקוון — השינויים נשמרים מקומית ויסתנכרנו כשהחיבור יחזור.', false);
      return;
    }

    updateSyncStatusBanner('', '', false);

    if (anyPending || localQueued) {
      setSaveStatus('saving', 'ממתין לסנכרון');
      return;
    }

    if (!allReady || anyFromCache || S.isBootSyncPending) {
      setSaveStatus('saving', 'מסנכרן מהענן...');
      return;
    }

    if (S.legacyFallbackMode) {
      setSaveStatus('saving', 'מצב תאימות — השדרוג ינוסה שוב');
      return;
    }

    if (S.persistenceState === 'unavailable') {
      setSaveStatus('saved', 'מסונכרן (ללא מטמון לא מקוון)');
      return;
    }

    setSaveStatus('saved', 'מסונכרן בענן');
  }

  function showThrottledConflictToast() {
    var now = Date.now();
    if (now - (S.lastConflictToastAt || 0) < CONFLICT_TOAST_THROTTLE_MS) return;
    S.lastConflictToastAt = now;
    A.showToast('רשומה עודכנה במכשיר אחר');
  }

  // ==================== SAFE LEGACY / V2 -> V3 MIGRATION & LATE OVERWRITE ====================
  function writePreMigrationBackups(uid, snapshotRaw, opts) {
    var o = opts || {};
    var now = new Date();
    var ymd = A.formatIsraelDateYmd(now);
    var tsKey = formatIsraelDateTimeKey(now);
    var jsonStr;
    try {
      var safeCopy = A.clone(snapshotRaw);
      if (safeCopy && safeCopy.aiSettings && typeof safeCopy.aiSettings === 'object') {
        delete safeCopy.aiSettings.apiKey;
      }
      jsonStr = JSON.stringify(safeCopy);
    } catch (e) {
      return Promise.reject(e);
    }

    var lsKey = 'budget_pre_migration_v3_backup_' + ymd;
    if (!A.safeLocGet(lsKey)) {
      var lsOk = A.safeLocSet(lsKey, jsonStr);
      if (!lsOk) {
        return Promise.reject(new Error('localStorage backup failed'));
      }
    }

    var backupsRef = getUserBackupsRef(uid);
    if (!backupsRef) {
      return Promise.reject(new Error('missing backups collection ref'));
    }

    var backupDoc = {
      createdAt: now.toISOString(),
      reason: o.reason || 'pre-migration-v3-from-v1',
      schemaVersion: typeof o.schemaVersion === 'number' ? o.schemaVersion : 1,
      payloadJson: jsonStr,
      monthsCount: typeof o.monthsCount === 'number' ? o.monthsCount : 0,
      loansCount: typeof o.loansCount === 'number' ? o.loansCount : 0,
      notesCount: typeof o.notesCount === 'number' ? o.notesCount : 0
    };
    if (typeof o.recurringCount === 'number') backupDoc.recurringCount = o.recurringCount;
    if (typeof o.recurringInstancesCount === 'number') backupDoc.recurringInstancesCount = o.recurringInstancesCount;

    return backupsRef.doc(tsKey).set(backupDoc).then(function () {
      return { backupAt: now.toISOString(), backupId: tsKey };
    });
  }

  function writeLegacyBackups(uid, legacyRaw) {
    var mData = (legacyRaw && legacyRaw.mainData) || {};
    var gnData = (legacyRaw && legacyRaw.generalNotes) || {};
    return writePreMigrationBackups(uid, legacyRaw, {
      reason: 'pre-migration-v3-from-v1',
      schemaVersion: 1,
      monthsCount: Array.isArray(mData.v2Rows) ? mData.v2Rows.length : 0,
      loansCount: Array.isArray(mData.v2Loans) ? mData.v2Loans.length : 0,
      notesCount: Array.isArray(gnData.items) ? gnData.items.length : 0
    });
  }

  function runSafeV2ToV3Migration(user, v2Bundle) {
    var Schema = getSchema();
    if (!Schema || !user || !user.uid || !v2Bundle || S.migrationInProgress) {
      return Promise.resolve(false);
    }

    S.migrationInProgress = true;
    var uid = user.uid;
    var myCid = getClientId();
    var docRef = getUserBudgetDocRef(uid);
    var v3Meta;
    var v3ByCol = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [] };

    var counts = {
      months: Object.keys(v2Bundle.months || {}).length,
      loans: Object.keys(v2Bundle.loans || {}).length,
      notes: Object.keys(v2Bundle.notes || {}).length,
      recurring: Object.keys(v2Bundle.recurring || {}).length,
      recurringInstances: Object.keys(v2Bundle.recurringInstances || {}).length
    };

    return writePreMigrationBackups(uid, v2Bundle, {
      reason: 'pre-migration-v3-from-v2',
      schemaVersion: 2,
      monthsCount: counts.months,
      loansCount: counts.loans,
      notesCount: counts.notes,
      recurringCount: counts.recurring,
      recurringInstancesCount: counts.recurringInstances
    })
      .then(function (info) {
        var nowIso = info.backupAt || new Date().toISOString();
        var prevMetaRev = Number(v2Bundle.meta && v2Bundle.meta.rev) || 1;
        v3Meta = Schema.normalizeMetaToV3(v2Bundle.meta || {}, {
          deviceId: myCid,
          updatedAt: nowIso,
          migratedAt: nowIso,
          legacyBackupAt: info.backupAt,
          rev: prevMetaRev + 1
        });
        var ops = [];
        RECORD_COLLECTIONS.forEach(function (col) {
          var colRef = getUserCollectionRef(uid, col);
          var map = v2Bundle[col] || {};
          Object.keys(map).forEach(function (id) {
            var oldRec = map[id];
            if (!oldRec) return;
            var prevRev = Number(oldRec.rev) || 1;
            var normRec = Schema.normalizeRecordToV3(col, oldRec, {
              deviceId: myCid,
              updatedAt: nowIso,
              rev: prevRev + 1
            });
            if (normRec) {
              v3ByCol[col].push(normRec);
              ops.push({ type: 'set', ref: colRef.doc(normRec.id), data: normRec });
            }
          });
        });
        return commitBatchedOps(ops);
      })
      .then(function () {
        return Promise.all(RECORD_COLLECTIONS.map(function (col) {
          return getUserCollectionRef(uid, col).get({ source: 'server' });
        }));
      })
      .then(function (snaps) {
        for (var i = 0; i < RECORD_COLLECTIONS.length; i++) {
          var col = RECORD_COLLECTIONS[i];
          if (snaps[i].size < v3ByCol[col].length) {
            throw new Error('v3 migration verification mismatch for ' + col);
          }
        }
        return writeMetaDocWithFallback(docRef, v3Meta);
      })
      .then(function () {
        if (!S.currentUser || S.currentUser.uid !== uid) return false;
        S.migrationInProgress = false;
        recordSentRev('meta', 'main', v3Meta.rev);
        var nextBase = {
          meta: v3Meta,
          months: recordsArrayToMap(v3ByCol.months),
          loans: recordsArrayToMap(v3ByCol.loans),
          notes: recordsArrayToMap(v3ByCol.notes),
          recurring: recordsArrayToMap(v3ByCol.recurring),
          recurringInstances: recordsArrayToMap(v3ByCol.recurringInstances)
        };
        RECORD_COLLECTIONS.forEach(function (col) {
          v3ByCol[col].forEach(function (r) { recordSentRev(col, r.id, r.rev); });
        });
        S.confirmedBaseline = cloneBaseline(nextBase);
        S.writeBaseline = cloneBaseline(nextBase);
        var rebuilt = Schema.recordsToPayload(nextBase.meta, nextBase.months, nextBase.loans, nextBase.notes, nextBase.recurring, nextBase.recurringInstances);
        S.appPayload = A.ensurePayloadIntegrity(rebuilt);
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        refreshTrashRecordsFromBaseline();
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
        if (A.renderAll) A.renderAll();
        updateAggregateSyncStatus();
        A.showToast('הנתונים שודרגו בהצלחה לפורמט אגורות (v3)');
        return true;
      })
      .catch(function () {
        S.migrationInProgress = false;
        updateAggregateSyncStatus();
        A.showToast('שדרוג נתונים ל-v3 ינוסה שוב בהמשך');
        return false;
      });
  }

  function writeMetaDocWithFallback(docRef, metaDoc) {
    var toWrite = A.clone(metaDoc);
    if (toWrite && toWrite.aiSettings && 'apiKey' in toWrite.aiSettings) {
      delete toWrite.aiSettings.apiKey;
    }
    if (S.cloudAiUsageUnsupportedByRules && 'aiUsage' in toWrite) {
      delete toWrite.aiUsage;
    }
    return docRef.set(toWrite).catch(function (err) {
      if (err && err.code === 'permission-denied' && 'aiUsage' in toWrite) {
        var stripped = A.clone(toWrite);
        delete stripped.aiUsage;
        return docRef.set(stripped).then(function () {
          S.cloudAiUsageUnsupportedByRules = true;
        });
      }
      throw err;
    });
  }

  function runSafeLegacyMigration(user, legacyRaw, onDone) {
    var Schema = getSchema();
    if (!Schema || !user || !user.uid || !legacyRaw || S.migrationInProgress) {
      if (typeof onDone === 'function') onDone(false);
      return Promise.resolve(false);
    }

    S.migrationInProgress = true;
    var uid = user.uid;
    var myCid = getClientId();
    var docRef = getUserBudgetDocRef(uid);
    var monthsRef = getUserCollectionRef(uid, 'months');
    var loansRef = getUserCollectionRef(uid, 'loans');
    var notesRef = getUserCollectionRef(uid, 'notes');

    var migrated;
    var backupInfo;

    return writeLegacyBackups(uid, legacyRaw)
      .then(function (info) {
        backupInfo = info;
        var nowIso = info.backupAt || new Date().toISOString();
        migrated = Schema.migratePayload(sanitizeForFirestore(legacyRaw), {
          deviceId: myCid,
          updatedAt: nowIso,
          migratedAt: nowIso,
          legacyBackupAt: info.backupAt
        });
        if (!migrated || !migrated.records) {
          throw new Error('migration conversion failed');
        }
        var ops = [];
        migrated.records.months.forEach(function (r) {
          ops.push({ type: 'set', ref: monthsRef.doc(r.id), data: r });
        });
        migrated.records.loans.forEach(function (r) {
          ops.push({ type: 'set', ref: loansRef.doc(r.id), data: r });
        });
        migrated.records.notes.forEach(function (r) {
          ops.push({ type: 'set', ref: notesRef.doc(r.id), data: r });
        });
        return commitBatchedOps(ops);
      })
      .then(function () {
        // Verify all 3 collection counts by reading back from the server before replacing budget/main
        return Promise.all([
          monthsRef.get({ source: 'server' }),
          loansRef.get({ source: 'server' }),
          notesRef.get({ source: 'server' })
        ]);
      })
      .then(function (snaps) {
        var expectedMonths = migrated.records.months.length;
        var expectedLoans = migrated.records.loans.length;
        var expectedNotes = migrated.records.notes.length;
        if (snaps[0].size !== expectedMonths || snaps[1].size !== expectedLoans || snaps[2].size !== expectedNotes) {
          throw new Error(
            'verification count mismatch: got ' +
            snaps[0].size + '/' + snaps[1].size + '/' + snaps[2].size +
            ' expected ' + expectedMonths + '/' + expectedLoans + '/' + expectedNotes
          );
        }
        return writeMetaDocWithFallback(docRef, migrated.records.meta);
      })
      .then(function () {
        if (!S.currentUser || S.currentUser.uid !== uid) return false;
        S.migrationInProgress = false;
        S.legacyFallbackMode = false;

        recordSentRev('meta', 'main', migrated.records.meta.rev);
        migrated.records.months.forEach(function (r) { recordSentRev('months', r.id, r.rev); });
        migrated.records.loans.forEach(function (r) { recordSentRev('loans', r.id, r.rev); });
        migrated.records.notes.forEach(function (r) { recordSentRev('notes', r.id, r.rev); });

        var base = {
          meta: migrated.records.meta,
          months: recordsArrayToMap(migrated.records.months),
          loans: recordsArrayToMap(migrated.records.loans),
          notes: recordsArrayToMap(migrated.records.notes),
          recurring: recordsArrayToMap(migrated.records.recurring),
          recurringInstances: recordsArrayToMap(migrated.records.recurringInstances)
        };
        S.confirmedBaseline = cloneBaseline(base);
        S.writeBaseline = cloneBaseline(base);
        S.appPayload = A.ensurePayloadIntegrity(migrated.payload);
        reconcilePayloadAiUsage(S.appPayload, legacyRaw.aiUsage, uid, migrated.records.meta.aiUsage);
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        refreshTrashRecordsFromBaseline();
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
        if (A.renderAll) A.renderAll();
        updateAggregateSyncStatus();
        A.showToast('הנתונים שודרגו בהצלחה לפורמט החדש');
        if (typeof onDone === 'function') onDone(true);
        return true;
      })
      .catch(function () {
        S.migrationInProgress = false;
        // Leave legacy budget/main untouched; keep app usable from legacy payload; do NOT loop-write
        S.legacyFallbackMode = true;
        updateAggregateSyncStatus();
        A.showToast('שדרוג מבנה הנתונים ינוסה שוב בהמשך');
        if (typeof onDone === 'function') onDone(false);
        return false;
      });
  }

  function reconcileLegacyOverwrite(user, legacyRaw) {
    var Schema = getSchema();
    if (!Schema || !user || !user.uid || !legacyRaw || S.migrationInProgress) {
      return Promise.resolve(false);
    }
    S.migrationInProgress = true;
    var uid = user.uid;
    var myCid = getClientId();
    var docRef = getUserBudgetDocRef(uid);
    var mergedResult;

    return writeLegacyBackups(uid, legacyRaw)
      .then(function (info) {
        mergedResult = Schema.mergeLegacyOverwrite(S.confirmedBaseline || emptyBaseline(), sanitizeForFirestore(legacyRaw), {
          now: info.backupAt,
          legacyBackupAt: info.backupAt,
          deviceId: myCid
        });
        var ops = [];
        RECORD_COLLECTIONS.forEach(function (col) {
          var colRef = getUserCollectionRef(uid, col);
          (mergedResult.upsertsByCol[col] || []).forEach(function (r) {
            ops.push({ type: 'set', ref: colRef.doc(r.id), data: r });
          });
          (mergedResult.conflictCopiesByCol[col] || []).forEach(function (r) {
            ops.push({ type: 'set', ref: colRef.doc(r.id), data: r });
          });
        });
        return commitBatchedOps(ops);
      })
      .then(function () {
        return writeMetaDocWithFallback(docRef, mergedResult.mergedMeta);
      })
      .then(function () {
        if (!S.currentUser || S.currentUser.uid !== uid) return false;
        S.migrationInProgress = false;
        S.legacyFallbackMode = false;

        var nextBase = cloneBaseline(S.confirmedBaseline || emptyBaseline());
        nextBase.meta = A.clone(mergedResult.mergedMeta);
        recordSentRev('meta', 'main', mergedResult.mergedMeta.rev);
        RECORD_COLLECTIONS.forEach(function (col) {
          (mergedResult.upsertsByCol[col] || []).forEach(function (r) {
            nextBase[col][r.id] = A.clone(r);
            recordSentRev(col, r.id, r.rev);
          });
          (mergedResult.conflictCopiesByCol[col] || []).forEach(function (r) {
            nextBase[col][r.id] = A.clone(r);
            recordSentRev(col, r.id, r.rev);
          });
        });
        S.confirmedBaseline = cloneBaseline(nextBase);
        S.writeBaseline = cloneBaseline(nextBase);

        var rebuilt = Schema.recordsToPayload(nextBase.meta, nextBase.months, nextBase.loans, nextBase.notes, nextBase.recurring, nextBase.recurringInstances);
        S.appPayload = A.ensurePayloadIntegrity(rebuilt);
        reconcilePayloadAiUsage(S.appPayload, legacyRaw.aiUsage, uid, nextBase.meta.aiUsage);
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        refreshTrashRecordsFromBaseline();
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
        if (A.renderAll) A.renderAll();
        updateAggregateSyncStatus();
        A.showToast('נתונים ישנים מוזגו בבטחה ממכשיר אחר');
        return true;
      })
      .catch(function () {
        S.migrationInProgress = false;
        updateAggregateSyncStatus();
        A.showToast('שדרוג מבנה הנתונים ינוסה שוב בהמשך');
        return false;
      });
  }

  // ==================== IN-PLACE SINGLE-RECORD PATCH HELPERS ====================
  function getActiveArrayForCollection(payload, col) {
    if (!payload) return null;
    if (col === 'months') return payload.mainData && payload.mainData.v2Rows;
    if (col === 'loans') return payload.mainData && payload.mainData.v2Loans;
    if (col === 'notes') return payload.generalNotes && payload.generalNotes.items;
    if (col === 'recurring') return payload.recurring;
    if (col === 'recurringInstances') return payload.recurringInstances;
    return null;
  }

  function stripRecordForPayload(col, rec) {
    var Schema = getSchema();
    if (!Schema || !rec) return null;
    if (col === 'months') return Schema.stripEnvelopeToMonth(rec);
    if (col === 'loans') return Schema.stripEnvelopeToLoan(rec);
    if (col === 'notes') return Schema.stripEnvelopeToNote(rec);
    if (col === 'recurring') return Schema.stripEnvelopeToRecurring(rec);
    return Schema.stripEnvelopeToRecurringInstance(rec);
  }

  function getLocalRecordFromPayload(col, id) {
    var Schema = getSchema();
    if (!Schema || !S.appPayload) return null;
    var arr = getActiveArrayForCollection(S.appPayload, col);
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] && arr[i].id === id) {
          var baselineRec = (S.writeBaseline && S.writeBaseline[col] && S.writeBaseline[col][id]) || null;
          var tmpPayload = {
            schemaVersion: 3,
            moneyUnit: 'shekels',
            mainData: {
              v2Rows: col === 'months' ? [arr[i]] : [],
              v2Loans: col === 'loans' ? [arr[i]] : []
            },
            generalNotes: {
              items: col === 'notes' ? [arr[i]] : []
            },
            recurring: col === 'recurring' ? [arr[i]] : [],
            recurringInstances: col === 'recurringInstances' ? [arr[i]] : []
          };
          var built = Schema.payloadToRecords(tmpPayload, {
            deviceId: getClientId(),
            updatedAt: (baselineRec && baselineRec.updatedAt) || S.appPayload.updatedAt,
            inputUnit: 'shekels'
          });
          var rec = built[col][0];
          if (rec) {
            rec.id = id;
            rec.sortIndex = i;
            if (baselineRec) {
              rec.rev = baselineRec.rev || 1;
            }
          }
          return rec || null;
        }
      }
    }
    // Check tombstone in baseline if not currently active in payload
    var baseT = (S.confirmedBaseline && S.confirmedBaseline[col] && S.confirmedBaseline[col][id]) || null;
    if (baseT && Schema.isTombstoned(baseT)) {
      return A.clone(baseT);
    }
    return null;
  }

  function applyWinnerToPayload(col, winnerRec, colBaselineMap) {
    var Schema = getSchema();
    if (!Schema || !S.appPayload) return;
    var arr = getActiveArrayForCollection(S.appPayload, col);
    if (!Array.isArray(arr)) return;

    var existingIdx = -1;
    if (winnerRec && winnerRec.id) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] && arr[i].id === winnerRec.id) { existingIdx = i; break; }
      }
    }

    if (!winnerRec || Schema.isTombstoned(winnerRec)) {
      if (existingIdx >= 0) arr.splice(existingIdx, 1);
      return;
    }

    var item = stripRecordForPayload(col, winnerRec);
    if (existingIdx >= 0) {
      arr[existingIdx] = item;
    } else {
      arr.push(item);
    }

    // Re-sort active items by sortIndex from baseline (fallback to current index)
    if (colBaselineMap) {
      var orderFallback = {};
      arr.forEach(function (entry, idx) {
        if (entry && entry.id) orderFallback[entry.id] = idx;
      });
      arr.sort(function (a, b) {
        var ra = a && a.id ? colBaselineMap[a.id] : null;
        var rb = b && b.id ? colBaselineMap[b.id] : null;
        var sa = (ra && typeof ra.sortIndex === 'number') ? ra.sortIndex : (a && a.id ? orderFallback[a.id] : 0);
        var sb = (rb && typeof rb.sortIndex === 'number') ? rb.sortIndex : (b && b.id ? orderFallback[b.id] : 0);
        if (sa !== sb) return sa - sb;
        var ia = a && a.id ? a.id : '';
        var ib = b && b.id ? b.id : '';
        return ia < ib ? -1 : (ia > ib ? 1 : 0);
      });
    }
  }

  function applyMetaFieldsToPayload(metaDoc, uid) {
    if (!metaDoc || !S.appPayload) return false;
    var Schema = getSchema();
    if (Schema && typeof Schema.applyMetaToPayload === 'function') {
      Schema.applyMetaToPayload(S.appPayload, metaDoc);
    }
    var remoteBaselineUsage = A.clone(metaDoc.aiUsage || null);
    var needsUsagePush = reconcilePayloadAiUsage(S.appPayload, remoteBaselineUsage, uid, remoteBaselineUsage);
    if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
    return needsUsagePush;
  }

  // ==================== FIRESTORE REALTIME SYNC (META + 3 COLLECTIONS) ====================
  function detachFirestoreListener() {
    if (S.cloudSaveTimer) {
      clearTimeout(S.cloudSaveTimer);
      S.cloudSaveTimer = null;
    }
    if (Array.isArray(S.firestoreUnsubscribes)) {
      S.firestoreUnsubscribes.forEach(function (unsub) {
        if (typeof unsub === 'function') {
          try { unsub(); } catch (e) {}
        }
      });
    }
    S.firestoreUnsubscribes = [];
    if (typeof S.firestoreUnsubscribe === 'function') {
      try { S.firestoreUnsubscribe(); } catch (e) {}
    }
    S.firestoreUnsubscribe = null;
    S.listenerState = null;
    S.isCloudHydrated = false;
    S.hasPendingCloudWrites = false;
    S.legacyFallbackMode = false;
    S.migrationInProgress = false;
  }

  function startFirestoreRealtimeSync(user, opts) {
    detachFirestoreListener();
    var Schema = getSchema();
    var docRef = getUserBudgetDocRef(user.uid);
    var monthsRef = getUserCollectionRef(user.uid, 'months');
    var loansRef = getUserCollectionRef(user.uid, 'loans');
    var notesRef = getUserCollectionRef(user.uid, 'notes');
    var recurringRef = getUserCollectionRef(user.uid, 'recurring');
    var recurringInstancesRef = getUserCollectionRef(user.uid, 'recurringInstances');
    if (!docRef || !monthsRef || !loansRef || !notesRef || !recurringRef || !recurringInstancesRef || !Schema) return;

    var uid = user.uid;
    var myCid = getClientId();
    var wasOptimisticBoot = !!(opts && opts.wasOptimisticBoot);
    var hydrated = false;
    var migrationAttemptedSig = '';
    var v3MigrationAttempted = false;
    var lastHandledLegacySig = '';
    var initialMetaExists = false;
    var initialMetaData = null;
    var initialDocs = { months: {}, loans: {}, notes: {}, recurring: {}, recurringInstances: {} };
    var ls = createEmptyListenerState();
    S.listenerState = ls;

    updateAggregateSyncStatus();

    function allListenersReady() {
      return ls.meta.ready && RECORD_COLLECTIONS.every(function (c) { return ls[c].ready; });
    }

    function allListenersServerConfirmed() {
      return !ls.meta.fromCache && RECORD_COLLECTIONS.every(function (c) { return !ls[c].fromCache; });
    }

    function hasAnyCollectionRecords() {
      return RECORD_COLLECTIONS.some(function (c) {
        return Object.keys(initialDocs[c]).length > 0;
      });
    }

    function newestRecordUpdatedAt() {
      var best = 0;
      RECORD_COLLECTIONS.forEach(function (col) {
        var map = initialDocs[col];
        Object.keys(map).forEach(function (id) {
          var t = Date.parse(map[id] && map[id].updatedAt) || 0;
          if (t > best) best = t;
        });
      });
      return best;
    }

    function finishHydration() {
      hydrated = true;
      S.isCloudHydrated = true;
      setBootSyncPending(false);
      updateAggregateSyncStatus();
    }

    function tryInitialHydration() {
      if (!allListenersReady()) {
        updateAggregateSyncStatus();
        return;
      }

      // If already hydrated from cache in legacy mode and now server confirmed, trigger migration once
      if (hydrated) {
        if (
          S.legacyFallbackMode &&
          !S.migrationInProgress &&
          allListenersServerConfirmed() &&
          initialMetaExists &&
          Schema.isLegacyBlobDoc(initialMetaData) &&
          !hasAnyCollectionRecords()
        ) {
          var retrySig = computePayloadSig(initialMetaData);
          if (retrySig && retrySig !== migrationAttemptedSig) {
            migrationAttemptedSig = retrySig;
            runSafeLegacyMigration(user, initialMetaData);
          }
        }
        updateAggregateSyncStatus();
        return;
      }

      var hasRecords = hasAnyCollectionRecords();
      var metaIsLegacy = initialMetaExists && Schema.isLegacyBlobDoc(initialMetaData);

      // CASE 1: Collections already have records -> collections are source of truth
      if (hasRecords) {
        var serverConfirmed = allListenersServerConfirmed();
        if (metaIsLegacy) {
          var legacyTs = Date.parse(
            (initialMetaData.mainData && initialMetaData.mainData.lastModifiedAt) ||
            initialMetaData.updatedAt || ''
          ) || 0;
          var latestRecTs = newestRecordUpdatedAt();
          var legacySig = computePayloadSig(initialMetaData);

          if (serverConfirmed && legacyTs > latestRecTs && legacySig !== lastHandledLegacySig) {
            lastHandledLegacySig = legacySig;
            S.confirmedBaseline = {
              meta: null,
              months: A.clone(initialDocs.months),
              loans: A.clone(initialDocs.loans),
              notes: A.clone(initialDocs.notes),
              recurring: A.clone(initialDocs.recurring),
              recurringInstances: A.clone(initialDocs.recurringInstances)
            };
            S.writeBaseline = cloneBaseline(S.confirmedBaseline);
            finishHydration();
            if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: false });
            reconcileLegacyOverwrite(user, initialMetaData);
            return;
          }
        }

        var metaObj = (initialMetaExists && !metaIsLegacy)
          ? A.clone(initialMetaData)
          : Schema.payloadToRecords(
              metaIsLegacy ? initialMetaData : A.createDefaultPayload(),
              { deviceId: myCid }
            ).meta;

        var rawBundle = {
          meta: metaObj,
          months: A.clone(initialDocs.months),
          loans: A.clone(initialDocs.loans),
          notes: A.clone(initialDocs.notes),
          recurring: A.clone(initialDocs.recurring),
          recurringInstances: A.clone(initialDocs.recurringInstances)
        };
        var needsV3 = Schema.needsV3Migration(metaObj, initialDocs);
        S.confirmedBaseline = cloneBaseline(rawBundle);
        S.writeBaseline = cloneBaseline(rawBundle);
        S.legacyFallbackMode = false;

        var prevUsage = S.appPayload && S.appPayload.aiUsage;
        var reconstructed = Schema.recordsToPayload(
          rawBundle.meta,
          rawBundle.months,
          rawBundle.loans,
          rawBundle.notes,
          rawBundle.recurring,
          rawBundle.recurringInstances
        );
        var refocus = A.captureFocusedField();
        S.appPayload = A.ensurePayloadIntegrity(reconstructed);
        var needsUsagePush = reconcilePayloadAiUsage(S.appPayload, prevUsage, uid, metaObj.aiUsage);
        S.pendingMainPropagate = null;
        S.mainSliderUndoSnapshot = null;
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        refreshTrashRecordsFromBaseline();
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));

        finishHydration();
        if (!S.appUnlocked) {
          unlockAndStartApp({ optimisticCloud: !serverConfirmed });
        } else if (A.renderAll) {
          A.renderAll();
        }
        A.restoreFocusedField(refocus);

        if (wasOptimisticBoot && serverConfirmed) {
          A.showToast('הנתונים עודכנו מהענן');
        }
        // Complete v2 -> v3 agorot migration with backup if needed
        if (needsV3 && serverConfirmed && !S.migrationInProgress && !v3MigrationAttempted) {
          v3MigrationAttempted = true;
          runSafeV2ToV3Migration(user, rawBundle);
        } else if (metaIsLegacy && serverConfirmed && !S.migrationInProgress) {
          writeMetaDocWithFallback(docRef, Schema.normalizeMetaToV3(metaObj)).catch(function () {});
        } else if (needsUsagePush && serverConfirmed && !S.cloudAiUsageUnsupportedByRules) {
          persistState();
        }
        return;
      }

      // CASE 2: Legacy blob in budget/main and all 5 collections are empty
      if (metaIsLegacy) {
        var prevLegacyUsage = S.appPayload && S.appPayload.aiUsage;
        var legacyPayload = A.ensurePayloadIntegrity(A.clone(initialMetaData));
        reconcilePayloadAiUsage(legacyPayload, prevLegacyUsage, uid, initialMetaData.aiUsage);
        S.appPayload = legacyPayload;
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(initialMetaData));
        S.legacyFallbackMode = true;

        if (!S.appUnlocked) {
          unlockAndStartApp({ optimisticCloud: !allListenersServerConfirmed() });
        } else if (A.renderAll) {
          A.renderAll();
        }
        finishHydration();

        if (allListenersServerConfirmed()) {
          var lSig = computePayloadSig(initialMetaData);
          if (lSig && lSig !== migrationAttemptedSig) {
            migrationAttemptedSig = lSig;
            runSafeLegacyMigration(user, initialMetaData);
          }
        }
        return;
      }

      // CASE 3: Meta exists in v2/v3 shape with empty collections (user deleted all rows/loans/notes/recurring)
      if (initialMetaExists && initialMetaData && (Number(initialMetaData.schemaVersion) === 2 || Number(initialMetaData.schemaVersion) === Schema.SCHEMA_VERSION)) {
        var emptyColBase = {
          meta: A.clone(initialMetaData),
          months: {},
          loans: {},
          notes: {},
          recurring: {},
          recurringInstances: {}
        };
        S.confirmedBaseline = cloneBaseline(emptyColBase);
        S.writeBaseline = cloneBaseline(emptyColBase);
        S.legacyFallbackMode = false;
        var v3EmptyPayload = Schema.recordsToPayload(emptyColBase.meta, {}, {}, {}, {}, {});
        S.appPayload = A.ensurePayloadIntegrity(v3EmptyPayload);
        reconcilePayloadAiUsage(S.appPayload, null, uid, initialMetaData.aiUsage);
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        refreshTrashRecordsFromBaseline();
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
        finishHydration();
        if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: !allListenersServerConfirmed() });
        else if (A.renderAll) A.renderAll();
        if (Number(initialMetaData.schemaVersion) === 2 && allListenersServerConfirmed() && !S.migrationInProgress && !v3MigrationAttempted) {
          v3MigrationAttempted = true;
          runSafeV2ToV3Migration(user, emptyColBase);
        }
        return;
      }

      // CASE 4: Brand new empty account — wait for server confirmation before creating default state
      if (!allListenersServerConfirmed()) {
        updateAggregateSyncStatus();
        return;
      }

      clearCloudPreviewCache();
      var prevEmptyUsage = S.appPayload && S.appPayload.aiUsage;
      S.appPayload = A.createDefaultPayload();
      var pushNewUsage = reconcilePayloadAiUsage(S.appPayload, prevEmptyUsage, uid, null);
      S.confirmedBaseline = emptyBaseline();
      S.writeBaseline = emptyBaseline();
      S.legacyFallbackMode = false;
      refreshTrashRecordsFromBaseline();
      finishHydration();
      if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: false });
      else if (A.renderAll) A.renderAll();
      if (pushNewUsage && !S.cloudAiUsageUnsupportedByRules) {
        persistState();
      }
    }

    function handleListenerError(key, err) {
      var code = (err && err.code) ? err.code : 'unknown';
      ls[key].errorCode = code;
      if (S.isCloudHydrated) setBootSyncPending(false);
      if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: !S.isCloudHydrated });
      updateAggregateSyncStatus();
      if (code === 'permission-denied') {
        setBootSyncPending(false);
        A.showToast('אין הרשאת גישה לסנכרון בענן — בדוק את הגדרות החשבון');
      }
    }

    // 1) Meta listener: users/{uid}/budget/main
    var unsubMeta = docRef.onSnapshot(
      { includeMetadataChanges: true },
      function (snap) {
        ls.meta.ready = true;
        ls.meta.errorCode = '';
        ls.meta.fromCache = !!(snap.metadata && snap.metadata.fromCache);
        ls.meta.hasPendingWrites = !!(snap.metadata && snap.metadata.hasPendingWrites);

        if (!hydrated) {
          initialMetaExists = !!snap.exists;
          initialMetaData = snap.exists ? snap.data() : null;
          tryInitialHydration();
          return;
        }

        if (ls.meta.hasPendingWrites || !snap.exists) {
          updateAggregateSyncStatus();
          return;
        }

        var remoteMeta = snap.data();
        if (!remoteMeta || typeof remoteMeta !== 'object') {
          updateAggregateSyncStatus();
          return;
        }

        // Detect late legacy-format overwrite from an old cached client
        if (Schema.isLegacyBlobDoc(remoteMeta)) {
          initialMetaExists = true;
          initialMetaData = remoteMeta;
          var legacyModTs = Date.parse(
            (remoteMeta.mainData && remoteMeta.mainData.lastModifiedAt) ||
            remoteMeta.updatedAt || ''
          ) || 0;
          var curMigratedTs = Date.parse((S.confirmedBaseline && S.confirmedBaseline.meta && S.confirmedBaseline.meta.migratedAt) || '') || 0;
          var lSig = computePayloadSig(remoteMeta);
          if (!ls.meta.fromCache && (curMigratedTs === 0 || legacyModTs > curMigratedTs) && lSig !== lastHandledLegacySig) {
            lastHandledLegacySig = lSig;
            if (hasAnyCollectionRecords() || (S.confirmedBaseline && Object.keys(S.confirmedBaseline.months).length > 0)) {
              reconcileLegacyOverwrite(user, remoteMeta);
            } else if (lSig !== migrationAttemptedSig) {
              migrationAttemptedSig = lSig;
              runSafeLegacyMigration(user, remoteMeta);
            }
          }
          updateAggregateSyncStatus();
          return;
        }

        // Echo suppression for our own meta writes
        if (remoteMeta.deviceId === myCid) {
          var sentMetaRev = Number(S.localSentRecordRevs && S.localSentRecordRevs['meta:main']) || 0;
          if (sentMetaRev > 0 && (Number(remoteMeta.rev) || 0) <= sentMetaRev) {
            if (S.confirmedBaseline) S.confirmedBaseline.meta = A.clone(remoteMeta);
            updateAggregateSyncStatus();
            return;
          }
        }

        var baselineMeta = (S.confirmedBaseline && S.confirmedBaseline.meta)
          ? Schema.normalizeMetaToV3(S.confirmedBaseline.meta)
          : null;
        var remoteMetaV3 = Schema.normalizeMetaToV3(remoteMeta) || remoteMeta;
        var localMetaBundle = Schema.payloadToRecords(sanitizeForFirestore(S.appPayload), {
          deviceId: myCid,
          updatedAt: (S.writeBaseline && S.writeBaseline.meta && S.writeBaseline.meta.updatedAt) || S.appPayload.updatedAt,
          rev: (S.writeBaseline && S.writeBaseline.meta && S.writeBaseline.meta.rev) || 1,
          inputUnit: 'shekels'
        }).meta;

        var metaMerge = Schema.mergeRemoteMeta(localMetaBundle, remoteMetaV3, baselineMeta, {
          deviceId: myCid,
          now: new Date().toISOString()
        });

        if (metaMerge.action === 'ignore') {
          updateAggregateSyncStatus();
          return;
        }

        if (S.confirmedBaseline) S.confirmedBaseline.meta = A.clone(remoteMetaV3);
        if (S.writeBaseline) S.writeBaseline.meta = A.clone(metaMerge.winner);

        var needsUsagePush = applyMetaFieldsToPayload(metaMerge.winner, uid);
        saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));

        if (metaMerge.conflict) {
          showThrottledConflictToast();
        }
        if (metaMerge.action === 'conflict_local_wins' || (needsUsagePush && !ls.meta.fromCache && !S.cloudAiUsageUnsupportedByRules)) {
          persistState();
        }
        if (A.renderAll) A.renderAll();
        updateAggregateSyncStatus();
      },
      function (err) { handleListenerError('meta', err); }
    );

    // 2) Collection listeners: months, loans, notes
    function attachCollectionListener(colName, colRef) {
      return colRef.onSnapshot(
        { includeMetadataChanges: true },
        function (snap) {
          ls[colName].ready = true;
          ls[colName].errorCode = '';
          ls[colName].fromCache = !!(snap.metadata && snap.metadata.fromCache);
          ls[colName].hasPendingWrites = !!(snap.metadata && snap.metadata.hasPendingWrites);

          if (!hydrated) {
            var nextMap = {};
            snap.forEach(function (doc) {
              var d = doc.data();
              if (d && typeof d === 'object') {
                if (!d.id) d.id = doc.id;
                nextMap[d.id] = d;
              }
            });
            initialDocs[colName] = nextMap;
            tryInitialHydration();
            return;
          }

          if (ls[colName].hasPendingWrites) {
            updateAggregateSyncStatus();
            return;
          }

          var changes = typeof snap.docChanges === 'function' ? snap.docChanges() : [];
          if (!changes.length) {
            updateAggregateSyncStatus();
            return;
          }

          var payloadChanged = false;
          var trashChanged = false;
          var sawConflict = false;
          var needPersistAfterLocalWin = false;
          var nowIso = new Date().toISOString();
          var conflictWriteOps = [];

          if (!S.confirmedBaseline) S.confirmedBaseline = emptyBaseline();
          if (!S.writeBaseline) S.writeBaseline = emptyBaseline();

          changes.forEach(function (change) {
            var docId = change.doc.id;
            if (change.type === 'removed') {
              var localForDel = getLocalRecordFromPayload(colName, docId);
              var baseForDel = S.confirmedBaseline[colName][docId] || null;
              var delRes = Schema.mergeRemoteRecord(localForDel, null, baseForDel, {
                deviceId: myCid,
                now: nowIso
              });
              delete S.confirmedBaseline[colName][docId];
              if (delRes.action === 'delete') {
                delete S.writeBaseline[colName][docId];
                applyWinnerToPayload(colName, null, S.writeBaseline[colName]);
                payloadChanged = true;
                trashChanged = true;
              }
              return;
            }

            var remoteRecRaw = change.doc.data();
            if (!remoteRecRaw || typeof remoteRecRaw !== 'object') return;
            if (!remoteRecRaw.id) remoteRecRaw.id = docId;
            var remoteRec = Schema.normalizeRecordToV3(colName, remoteRecRaw) || remoteRecRaw;

            if (isOwnSentRecordEcho(colName, remoteRec)) {
              S.confirmedBaseline[colName][remoteRec.id] = A.clone(remoteRec);
              var curWrite = S.writeBaseline[colName][remoteRec.id];
              if (!curWrite || (Number(remoteRec.rev) || 0) >= (Number(curWrite.rev) || 0)) {
                S.writeBaseline[colName][remoteRec.id] = A.clone(remoteRec);
              }
              if (Schema.isTombstoned(remoteRec)) trashChanged = true;
              return;
            }

            var localRec = getLocalRecordFromPayload(colName, remoteRec.id);
            var baselineRecRaw = S.confirmedBaseline[colName][remoteRec.id] || null;
            var baselineRec = baselineRecRaw ? (Schema.normalizeRecordToV3(colName, baselineRecRaw) || baselineRecRaw) : null;
            var res = Schema.mergeRemoteRecord(localRec, remoteRec, baselineRec, {
              deviceId: myCid,
              now: nowIso
            });

            if (res.action === 'ignore') return;

            // Advance confirmed baseline to the latest server record
            S.confirmedBaseline[colName][remoteRec.id] = A.clone(remoteRec);

            if (res.action === 'take_remote' || res.action === 'conflict_remote_wins') {
              S.writeBaseline[colName][remoteRec.id] = A.clone(res.winner);
              if (Schema.isTombstoned(res.winner)) {
                applyWinnerToPayload(colName, null, S.writeBaseline[colName]);
                trashChanged = true;
              } else {
                applyWinnerToPayload(colName, res.winner, S.writeBaseline[colName]);
              }
              payloadChanged = true;
            } else if (res.action === 'conflict_local_wins') {
              S.writeBaseline[colName][remoteRec.id] = A.clone(res.winner);
              applyWinnerToPayload(colName, res.winner, S.writeBaseline[colName]);
              needPersistAfterLocalWin = true;
              payloadChanged = true;
            }

            if (res.conflict) {
              sawConflict = true;
              if (res.conflictCopy && res.conflictCopy.id) {
                S.confirmedBaseline[colName][res.conflictCopy.id] = A.clone(res.conflictCopy);
                S.writeBaseline[colName][res.conflictCopy.id] = A.clone(res.conflictCopy);
                recordSentRev(colName, res.conflictCopy.id, res.conflictCopy.rev);
                conflictWriteOps.push({
                  type: 'set',
                  ref: colRef.doc(res.conflictCopy.id),
                  data: res.conflictCopy
                });
                trashChanged = true;
              }
            }
          });

          if (conflictWriteOps.length > 0) {
            commitBatchedOps(conflictWriteOps).catch(function () {});
          }

          if (trashChanged || payloadChanged) {
            refreshTrashRecordsFromBaseline();
          }

          if (payloadChanged) {
            var refocus = A.captureFocusedField();
            saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
            if (A.renderAll) A.renderAll();
            A.restoreFocusedField(refocus);
          }

          if (sawConflict) {
            showThrottledConflictToast();
          }
          if (needPersistAfterLocalWin) {
            persistState();
          }
          updateAggregateSyncStatus();
        },
        function (err) { handleListenerError(colName, err); }
      );
    }

    var unsubMonths = attachCollectionListener('months', monthsRef);
    var unsubLoans = attachCollectionListener('loans', loansRef);
    var unsubNotes = attachCollectionListener('notes', notesRef);
    var unsubRecurring = attachCollectionListener('recurring', recurringRef);
    var unsubRecurringInstances = attachCollectionListener('recurringInstances', recurringInstancesRef);

    S.firestoreUnsubscribes = [unsubMeta, unsubMonths, unsubLoans, unsubNotes, unsubRecurring, unsubRecurringInstances];
    S.firestoreUnsubscribe = detachFirestoreListener;
  }

  function clearUserSessionCaches() {
    if (A.clearHistory) A.clearHistory();
    A.safeLocDel(C.AI_INSIGHTS_CACHE_KEY);
    S.lastLocalSentToken = '';
    S.localSentTokens = [];
    S.lastLocalSentRev = 0;
    S.localSentRecordRevs = {};
    S.confirmedBaseline = null;
    S.writeBaseline = null;
    S.trashRecords = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [], all: [] };
    S.cloudInFlightCount = 0;
    S.isCloudRequestInFlight = false;
    S.hasPendingCloudWrites = false;
    S.legacyFallbackMode = false;
    S.migrationInProgress = false;
    S.cloudAiUsageUnsupportedByRules = false;
  }

  // ==================== PERSIST STATE (DIFF WRITES) ====================
  function writeLocalV3Payload(payload, baselineForTrash) {
    var Schema = getSchema();
    var trashSrc = baselineForTrash || S.writeBaseline || emptyBaseline();
    var localCopy;
    if (Schema && typeof Schema.payloadToRecords === 'function' && typeof Schema.recordsToStoragePayload === 'function') {
      var bundle = Schema.payloadToRecords(sanitizeForFirestore(payload), {
        deviceId: getClientId(),
        updatedAt: payload.updatedAt || new Date().toISOString(),
        inputUnit: 'shekels'
      });
      var trashObj = Schema.trashFromRecords(trashSrc.months, trashSrc.loans, trashSrc.notes, trashSrc.recurring, trashSrc.recurringInstances);
      localCopy = Schema.recordsToStoragePayload(
        bundle.meta,
        bundle.months,
        bundle.loans,
        bundle.notes,
        bundle.recurring,
        bundle.recurringInstances,
        {
          months: trashObj.months,
          loans: trashObj.loans,
          notes: trashObj.notes,
          recurring: trashObj.recurring,
          recurringInstances: trashObj.recurringInstances
        }
      );
    } else {
      localCopy = A.clone(payload);
      localCopy.schemaVersion = 3;
      localCopy.moneyUnit = 'agorot';
    }
    if (localCopy && localCopy.aiSettings && 'apiKey' in localCopy.aiSettings) {
      delete localCopy.aiSettings.apiKey;
    }
    if (A.saveLocalAiUsageBackup) {
      A.saveLocalAiUsageBackup('', localCopy.aiUsage);
    }
    return A.safeLocSet(C.STORAGE_KEY, JSON.stringify(localCopy));
  }

  function persistState() {
    if (S.isBootSyncPending) return;

    var Schema = getSchema();
    var payload = S.appPayload;
    var cid = getClientId();
    var nowIso = new Date().toISOString();
    var nextRev = Math.max(Number(payload.syncRev) || 0, S.lastLocalSentRev || 0) + 1;
    var tok = cid + ':' + nextRev;
    payload.schemaVersion = 3;
    payload.moneyUnit = 'shekels';
    payload.updatedAt = nowIso;
    payload.syncClientId = cid;
    payload.syncRev = nextRev;
    payload.syncToken = tok;

    // Local-Only Mode: diff vs local baseline so tombstones & trash work identically offline
    if (!isCloudConfigured()) {
      if (isLocalOnlyMode() || !getFirebaseConfig()) {
        if (Schema) {
          ensureLocalBaselineSeeded();
          var localBundle = Schema.payloadToRecords(sanitizeForFirestore(payload), {
            deviceId: cid,
            updatedAt: nowIso,
            inputUnit: 'shekels'
          });
          var localDiff = Schema.diffAllRecords(S.writeBaseline || emptyBaseline(), localBundle, {
            deviceId: cid,
            now: nowIso
          });
          var updatedLocalBase = applyDiffToBaseline(S.writeBaseline || emptyBaseline(), localDiff);
          S.confirmedBaseline = cloneBaseline(updatedLocalBase);
          S.writeBaseline = cloneBaseline(updatedLocalBase);
          refreshTrashRecordsFromBaseline();
        }
        var savedOk = writeLocalV3Payload(payload, S.writeBaseline);
        if (savedOk) {
          updateAggregateSyncStatus();
          setSaveStatus('saved', (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'מצב מקומי (לא מקוון)' : 'נשמר מקומית');
        } else {
          setSaveStatus('error', 'שמירה מקומית נכשלה — אחסון הדפדפן מלא');
          A.showToast('שמירה מקומית נכשלה — נקה נתונים או ייצא גיבוי');
        }
      }
      return;
    }

    if (!S.isCloudHydrated) {
      setSaveStatus('saving', 'טוען נתונים מהענן...');
      A.showToast('ממתין לסיום הטעינה מהענן לפני שמירה');
      return;
    }

    S.lastLocalSentToken = tok;
    S.lastLocalSentRev = nextRev;
    if (!Array.isArray(S.localSentTokens)) S.localSentTokens = [];
    S.localSentTokens.push(tok);
    if (S.localSentTokens.length > 25) S.localSentTokens.shift();

    setSaveStatus('saving', 'ממתין לסנכרון');
    if (S.cloudSaveTimer) clearTimeout(S.cloudSaveTimer);

    S.cloudSaveTimer = setTimeout(function () {
      S.cloudSaveTimer = null;
      var user = S.currentUser;
      var docRef = getUserBudgetDocRef(user && user.uid);
      if (!docRef || !S.isCloudHydrated) return;

      var sentUid = user.uid;
      var writeNow = new Date().toISOString();
      var cleanPayload = sanitizeForFirestore(S.appPayload);
      if (A.saveLocalAiUsageBackup) {
        A.saveLocalAiUsageBackup(sentUid, cleanPayload.aiUsage);
      }

      // Legacy fallback mode: keep writing legacy blob doc untouched until migration succeeds
      if (S.legacyFallbackMode || !Schema) {
        var legacyDoc = A.clone(cleanPayload);
        delete legacyDoc.schemaVersion;
        if (S.cloudAiUsageUnsupportedByRules && 'aiUsage' in legacyDoc) delete legacyDoc.aiUsage;
        S.cloudInFlightCount = (S.cloudInFlightCount || 0) + 1;
        S.isCloudRequestInFlight = true;
        docRef.set(legacyDoc)
          .then(function () {
            S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
            S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
            if (!S.currentUser || S.currentUser.uid !== sentUid) return;
            saveCloudPreviewCache(user, cleanPayload, computePayloadSig(cleanPayload));
            updateAggregateSyncStatus();
          })
          .catch(function (err) {
            S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
            S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
            if (!S.currentUser || S.currentUser.uid !== sentUid) return;
            var code = err && err.code ? err.code : '';
            setSaveStatus('error', code === 'permission-denied' ? 'אין הרשאת שמירה בענן' : 'שגיאת שמירה בענן');
          });
        return;
      }

      // Normal v3 per-record diff write
      var prevWriteBase = S.writeBaseline || emptyBaseline();
      var nextBundle = Schema.payloadToRecords(cleanPayload, {
        deviceId: cid,
        updatedAt: writeNow,
        migratedAt: prevWriteBase.meta ? prevWriteBase.meta.migratedAt : null,
        legacyBackupAt: prevWriteBase.meta ? prevWriteBase.meta.legacyBackupAt : null,
        inputUnit: 'shekels'
      });
      var diff = Schema.diffAllRecords(prevWriteBase, nextBundle, {
        deviceId: cid,
        now: writeNow
      });

      if (diff.totalOps === 0) {
        updateAggregateSyncStatus();
        return;
      }

      var ops = [];
      RECORD_COLLECTIONS.forEach(function (col) {
        var colRef = getUserCollectionRef(sentUid, col);
        (diff[col].upserts || []).forEach(function (r) {
          recordSentRev(col, r.id, r.rev);
          ops.push({ type: 'set', ref: colRef.doc(r.id), data: r });
        });
        (diff[col].tombstones || []).forEach(function (r) {
          recordSentRev(col, r.id, r.rev);
          ops.push({ type: 'set', ref: colRef.doc(r.id), data: r });
        });
      });

      var metaDocToSend = null;
      if (diff.metaChanged && diff.nextMeta) {
        metaDocToSend = A.clone(diff.nextMeta);
        if (metaDocToSend.aiSettings && 'apiKey' in metaDocToSend.aiSettings) {
          delete metaDocToSend.aiSettings.apiKey;
        }
        if (S.cloudAiUsageUnsupportedByRules && 'aiUsage' in metaDocToSend) {
          delete metaDocToSend.aiUsage;
        }
        recordSentRev('meta', 'main', metaDocToSend.rev);
        ops.push({ type: 'set', ref: docRef, data: metaDocToSend });
      }

      // Advance writeBaseline optimistically so subsequent debounced edits diff properly
      S.writeBaseline = applyDiffToBaseline(prevWriteBase, diff);
      refreshTrashRecordsFromBaseline();

      var sentSig = computePayloadSig(cleanPayload);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        saveCloudPreviewCache(user, cleanPayload, sentSig);
        S.hasPendingCloudWrites = true;
        updateAggregateSyncStatus();
      }

      S.cloudInFlightCount = (S.cloudInFlightCount || 0) + 1;
      S.isCloudRequestInFlight = true;
      commitBatchedOps(ops)
        .catch(function (err) {
          if (err && err.code === 'permission-denied' && metaDocToSend && 'aiUsage' in metaDocToSend) {
            var retryOps = ops.map(function (op) {
              if (op.ref === docRef) {
                var strippedMeta = A.clone(op.data);
                delete strippedMeta.aiUsage;
                return { type: 'set', ref: op.ref, data: strippedMeta };
              }
              return op;
            });
            return commitBatchedOps(retryOps).then(function () {
              S.cloudAiUsageUnsupportedByRules = true;
            });
          }
          throw err;
        })
        .then(function () {
          S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
          S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
          if (!S.currentUser || S.currentUser.uid !== sentUid) return;
          saveCloudPreviewCache(user, cleanPayload, sentSig);
          updateAggregateSyncStatus();
        })
        .catch(function (err) {
          S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
          S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
          if (!S.currentUser || S.currentUser.uid !== sentUid) return;
          // Roll back optimistic writeBaseline to last server-confirmed baseline
          if (S.confirmedBaseline) {
            S.writeBaseline = cloneBaseline(S.confirmedBaseline);
            refreshTrashRecordsFromBaseline();
          }
          var code = err && err.code ? err.code : '';
          setSaveStatus('error', code === 'permission-denied' ? 'אין הרשאת שמירה בענן' : 'שגיאת שמירה בענן');
        });
    }, 350);
  }

  function refreshFromFirebaseServer() {
    if (!isCloudConfigured()) {
      updateAggregateSyncStatus();
      return;
    }
    var Schema = getSchema();
    var user = S.currentUser;
    var uid = user.uid;
    var docRef = getUserBudgetDocRef(uid);
    var monthsRef = getUserCollectionRef(uid, 'months');
    var loansRef = getUserCollectionRef(uid, 'loans');
    var notesRef = getUserCollectionRef(uid, 'notes');
    var recurringRef = getUserCollectionRef(uid, 'recurring');
    var recurringInstancesRef = getUserCollectionRef(uid, 'recurringInstances');
    if (!docRef || !monthsRef || !loansRef || !notesRef || !recurringRef || !recurringInstancesRef || !Schema) return;

    if (S.cloudSaveTimer) {
      clearTimeout(S.cloudSaveTimer);
      S.cloudSaveTimer = null;
    }
    setSaveStatus('saving', 'מרענן מהענן...');
    Promise.all([
      docRef.get({ source: 'server' }),
      monthsRef.get({ source: 'server' }),
      loansRef.get({ source: 'server' }),
      notesRef.get({ source: 'server' }),
      recurringRef.get({ source: 'server' }),
      recurringInstancesRef.get({ source: 'server' })
    ])
      .then(function (snaps) {
        if (!S.currentUser || S.currentUser.uid !== uid) return;
        var metaSnap = snaps[0];
        var maps = { months: {}, loans: {}, notes: {}, recurring: {}, recurringInstances: {} };
        [snaps[1], snaps[2], snaps[3], snaps[4], snaps[5]].forEach(function (colSnap, idx) {
          var cname = RECORD_COLLECTIONS[idx];
          colSnap.forEach(function (d) {
            var data = d.data();
            if (data && typeof data === 'object') {
              if (!data.id) data.id = d.id;
              maps[cname][data.id] = data;
            }
          });
        });

        var hasAnyRec = RECORD_COLLECTIONS.some(function (c) { return Object.keys(maps[c]).length > 0; });
        var metaData = metaSnap.exists ? metaSnap.data() : null;

        if (!hasAnyRec && metaData && Schema.isLegacyBlobDoc(metaData)) {
          S.legacyFallbackMode = true;
          S.appPayload = A.ensurePayloadIntegrity(A.clone(metaData));
          reconcilePayloadAiUsage(S.appPayload, null, uid, metaData.aiUsage);
          if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
          saveCloudPreviewCache(user, S.appPayload, computePayloadSig(metaData));
          if (A.renderAll) A.renderAll();
        } else if (hasAnyRec || (metaData && (Number(metaData.schemaVersion) === 2 || Number(metaData.schemaVersion) === Schema.SCHEMA_VERSION))) {
          var metaObj = (metaData && (Number(metaData.schemaVersion) === 2 || Number(metaData.schemaVersion) === Schema.SCHEMA_VERSION))
            ? metaData
            : Schema.payloadToRecords(metaData || A.createDefaultPayload(), { deviceId: getClientId() }).meta;
          var base = {
            meta: metaObj,
            months: maps.months,
            loans: maps.loans,
            notes: maps.notes,
            recurring: maps.recurring,
            recurringInstances: maps.recurringInstances
          };
          S.confirmedBaseline = cloneBaseline(base);
          S.writeBaseline = cloneBaseline(base);
          S.legacyFallbackMode = false;
          var rebuilt = Schema.recordsToPayload(base.meta, base.months, base.loans, base.notes, base.recurring, base.recurringInstances);
          var prevUsage = S.appPayload && S.appPayload.aiUsage;
          S.appPayload = A.ensurePayloadIntegrity(rebuilt);
          var pushUsage = reconcilePayloadAiUsage(S.appPayload, prevUsage, uid, metaObj.aiUsage);
          if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
          refreshTrashRecordsFromBaseline();
          saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
          if (A.renderAll) A.renderAll();
          if (pushUsage && !S.cloudAiUsageUnsupportedByRules) persistState();
        } else {
          S.confirmedBaseline = emptyBaseline();
          S.writeBaseline = emptyBaseline();
          clearCloudPreviewCache();
          refreshTrashRecordsFromBaseline();
        }
        S.isCloudHydrated = true;
        setBootSyncPending(false);
        updateAggregateSyncStatus();
        A.showToast('הנתונים מסונכרנים מול הענן');
      })
      .catch(function () {
        setSaveStatus('error', 'אין חיבור לענן');
        A.showToast('אין חיבור לשרת — נסה שוב כשהרשת תחזור');
      });
  }

  // ==================== TRASH UI (RESTORE & PERMANENT DELETE) ====================
  function renderTrashInModal() {
    var container = document.getElementById('trashListContainer');
    var countBadge = document.getElementById('trashCountBadge');
    if (!container) return;

    if (!isCloudConfigured()) {
      ensureLocalBaselineSeeded();
    }
    var trash = S.trashRecords || { months: [], loans: [], notes: [], recurring: [], recurringInstances: [], all: [] };
    var items = Array.isArray(trash.all) ? trash.all : [];

    if (countBadge) {
      countBadge.textContent = items.length > 0 ? (items.length + ' פריטים') : '';
    }

    if (!items.length) {
      container.innerHTML = '<div class="trash-empty">סל המחזור ריק — פריטים שנמחקו יופיעו כאן וניתן לשחזר אותם.</div>';
      return;
    }

    var typeLabels = {
      months: 'חודש',
      loans: 'הלוואה',
      notes: 'הערה',
      recurring: 'תנועה קבועה',
      recurringInstances: 'מופע קבוע'
    };
    container.innerHTML = items.map(function (entry) {
      var typeLbl = typeLabels[entry.collection] || 'פריט';
      var conflictBadge = entry.conflictOf
        ? '<span class="trash-badge trash-badge-conflict">עותק התנגשות</span>'
        : '';
      var dateStr = formatTrashDate(entry.deletedAt);
      return '<div class="trash-item" data-trash-col="' + A.esc(entry.collection) + '" data-trash-id="' + A.esc(entry.id) + '">' +
        '<div class="trash-item-meta">' +
          '<div class="trash-item-title-row">' +
            '<span class="trash-badge">' + A.esc(typeLbl) + '</span>' +
            conflictBadge +
            '<span class="trash-item-title"><bdi>' + A.esc(entry.label) + '</bdi></span>' +
          '</div>' +
          (dateStr ? '<span class="trash-item-date">נמחק: ' + A.esc(dateStr) + '</span>' : '') +
        '</div>' +
        '<div class="trash-item-actions">' +
          '<button type="button" class="btn btn-outlined" data-trash-restore="1" data-trash-col="' + A.esc(entry.collection) + '" data-trash-id="' + A.esc(entry.id) + '">שחזר</button>' +
          '<button type="button" class="btn btn-danger-outline" data-trash-purge="1" data-trash-col="' + A.esc(entry.collection) + '" data-trash-id="' + A.esc(entry.id) + '">מחק לצמיתות</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function restoreTrashItem(col, id) {
    var Schema = getSchema();
    if (!Schema || !col || !id) return;
    if (S.isBootSyncPending) {
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
      return;
    }
    var base = S.writeBaseline || S.confirmedBaseline;
    var rec = base && base[col] && base[col][id];
    if (!rec) return;

    var arr = getActiveArrayForCollection(S.appPayload, col);
    if (!Array.isArray(arr)) return;

    A.pushUndo('main', 'שחזור פריט מסל המחזור');
    var restored = Schema.restoreTrashRecord(rec, {
      now: new Date().toISOString(),
      deviceId: getClientId()
    });
    if (restored.conflictOf) delete restored.conflictOf;
    if (restored.conflictAt) delete restored.conflictAt;

    // Avoid ID collision when restoring a conflict copy of an existing record
    var targetId = rec.id;
    var existingIdx = -1;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === targetId) { existingIdx = i; break; }
    }
    var payloadItem = stripRecordForPayload(col, restored);
    if (existingIdx >= 0) {
      arr[existingIdx] = payloadItem;
    } else {
      var insertIdx = (typeof restored.sortIndex === 'number' && restored.sortIndex >= 0 && restored.sortIndex <= arr.length)
        ? restored.sortIndex
        : arr.length;
      arr.splice(insertIdx, 0, payloadItem);
    }

    A.onMainDataChanged();
    if (A.renderAll) A.renderAll();
    persistState();
    renderTrashInModal();
    A.showToast('הפריט שוחזר בהצלחה', 'בטל', A.performUndo);
  }

  function purgeTrashItem(col, id) {
    if (!col || !id) return;
    var base = S.writeBaseline || S.confirmedBaseline;
    var rec = base && base[col] && base[col][id];
    if (!rec) return;
    var Schema = getSchema();
    var label = Schema ? Schema.formatTrashItemLabel(col, rec) : id;

    A.openConfirmModal(
      'מחיקה לצמיתות',
      'האם למחוק לצמיתות את "' + label + '"? פעולה זו לא ניתנת לביטול.',
      'מחק לצמיתות',
      function () {
        if (isCloudConfigured()) {
          var colRef = getUserCollectionRef(S.currentUser.uid, col);
          if (!colRef) return;
          colRef.doc(id).delete()
            .then(function () {
              if (S.confirmedBaseline && S.confirmedBaseline[col]) delete S.confirmedBaseline[col][id];
              if (S.writeBaseline && S.writeBaseline[col]) delete S.writeBaseline[col][id];
              refreshTrashRecordsFromBaseline();
              renderTrashInModal();
              A.showToast('הפריט נמחק לצמיתות');
            })
            .catch(function () {
              A.showToast('שגיאה במחיקת הפריט לצמיתות');
            });
        } else {
          if (S.confirmedBaseline && S.confirmedBaseline[col]) delete S.confirmedBaseline[col][id];
          if (S.writeBaseline && S.writeBaseline[col]) delete S.writeBaseline[col][id];
          refreshTrashRecordsFromBaseline();
          writeLocalV3Payload(S.appPayload, S.writeBaseline);
          renderTrashInModal();
          A.showToast('הפריט נמחק לצמיתות');
        }
      },
      { tone: 'danger' }
    );
  }

  // ==================== FIREBASE AUTH ====================
  function mapFirebaseAuthError(err) {
    var code = err && err.code ? err.code : '';
    if (code === 'auth/popup-closed-by-user') return 'חלון ההתחברות נסגר לפני סיום ההזדהות.';
    if (code === 'auth/cancelled-popup-request') return 'בקשת התחברות קודמת בוטלה — נסה שוב.';
    if (code === 'auth/unauthorized-domain') return 'הדומיין הזה לא מאושר עדיין בהגדרות ההתחברות בענן.';
    if (code === 'auth/operation-not-allowed') return 'התחברות עם Google עדיין לא הופעלה בהגדרות הענן.';
    if (code === 'auth/network-request-failed') return 'שגיאת רשת — בדוק את החיבור לאינטרנט ונסה שוב.';
    return 'שגיאה בהתחברות עם Google';
  }

  function triggerGoogleSignIn() {
    if (!S.fbAuth) {
      if (getFirebaseConfig()) {
        setLockError('ספריית ההתחברות עדיין נטענת — נסה שוב בעוד רגע.');
        loadFirebaseSdksAsync(function (ok) {
          if (ok && initFirebaseRuntime()) {
            triggerGoogleSignIn();
          }
        });
      } else {
        setLockError('סנכרון הענן עדיין לא מוגדר.');
      }
      return;
    }
    setLockError('');
    var btn = document.getElementById('googleSignInBtn');
    if (btn) btn.disabled = true;

    var provider = new window.firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    S.fbAuth.signInWithPopup(provider)
      .then(function () {
        if (btn) btn.disabled = false;
        A.safeLocDel(C.LOCAL_ONLY_KEY);
        A.safeSessDel(C.LOCAL_ONLY_KEY);
      })
      .catch(function (err) {
        var code = err && err.code ? err.code : '';
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          S.fbAuth.signInWithRedirect(provider).catch(function (rErr) {
            if (btn) btn.disabled = false;
            setLockError(mapFirebaseAuthError(rErr));
          });
          return;
        }
        if (btn) btn.disabled = false;
        var msg = mapFirebaseAuthError(err);
        setLockError(msg);
        A.showToast(msg);
      });
  }

  function signOutFromFirebase() {
    var signedOutUid = S.currentUser && S.currentUser.uid ? S.currentUser.uid : '';
    detachFirestoreListener();
    setBootSyncPending(false);
    clearCloudPreviewCache();
    if (signedOutUid && A.clearLocalAiUsageBackup) {
      A.clearLocalAiUsageBackup(signedOutUid);
    }
    clearUserSessionCaches();
    S.currentUser = null;
    S.appUnlocked = false;
    S.appPayload = A.createDefaultPayload();
    A.safeLocDel(C.LOCAL_ONLY_KEY);
    A.safeSessDel(C.LOCAL_ONLY_KEY);
    if (S.fbAuth && S.fbAuth.currentUser) {
      S.fbAuth.signOut().then(function () {
        showLockScreen();
        A.showToast('התנתקת מחשבון Google');
      }).catch(function () {
        showLockScreen();
      });
    } else {
      showLockScreen();
    }
  }

  function mapPersistenceErrorReason(err) {
    var code = err && err.code ? err.code : '';
    if (code === 'failed-precondition') return 'טאבים מרובים';
    if (code === 'unimplemented') return 'הדפדפן לא תומך';
    return 'שגיאת מטמון';
  }

  function initFirebaseRuntime(bootCtx) {
    var cfg = getFirebaseConfig();
    if (!cfg || !isFirebaseSdkReady()) {
      return false;
    }
    if (firebaseAuthInitialized) return true;

    try {
      S.fbApp = window.firebase.apps && window.firebase.apps.length
        ? window.firebase.app()
        : window.firebase.initializeApp(cfg);
      S.fbAuth = window.firebase.auth();
      S.fbDb = window.firebase.firestore();
      S.persistenceState = 'pending';
      S.fbDb.enablePersistence({ synchronizeTabs: true })
        .then(function () {
          S.persistenceState = 'enabled';
          S.persistenceReason = '';
          updateAggregateSyncStatus();
        })
        .catch(function (err) {
          S.persistenceState = 'unavailable';
          S.persistenceReason = mapPersistenceErrorReason(err);
          updateAggregateSyncStatus();
          if (!S.persistenceWarnShown) {
            S.persistenceWarnShown = true;
            A.showToast('מטמון לא מקוון לא זמין (' + S.persistenceReason + ') — האפליקציה ממשיכה לעבוד כרגיל');
          }
        });

      S.fbAuth.getRedirectResult().catch(function (err) {
        if (err && err.code) setLockError(mapFirebaseAuthError(err));
      });

      var bootPreviewUid = (bootCtx && bootCtx.previewUid) || '';
      var bootPreviewSig = (bootCtx && bootCtx.previewSig) || '';
      var wasOptimisticBoot = !!(bootCtx && bootCtx.optimisticBoot);
      firebaseAuthInitialized = true;

      S.fbAuth.onAuthStateChanged(function (user) {
        var prevUid = S.currentUser ? S.currentUser.uid : null;
        var nextUid = user ? user.uid : null;
        S.currentUser = user || null;

        if (user) {
          A.safeLocDel(C.LOCAL_ONLY_KEY);
          A.safeSessDel(C.LOCAL_ONLY_KEY);
          if (prevUid !== nextUid || !S.firestoreUnsubscribe) {
            detachFirestoreListener();
            if (prevUid && prevUid !== nextUid) {
              if (A.clearLocalAiUsageBackup) A.clearLocalAiUsageBackup(prevUid);
              clearUserSessionCaches();
            } else {
              S.lastLocalSentToken = '';
              S.localSentTokens = [];
              S.lastLocalSentRev = 0;
              S.localSentRecordRevs = {};
            }
            var matchedPreview = !!(wasOptimisticBoot && bootPreviewUid && user.uid === bootPreviewUid);
            if (!matchedPreview) {
              clearCloudPreviewCache();
              if (A.clearHistory) A.clearHistory();
              S.appPayload = A.createDefaultPayload();
              reconcilePayloadAiUsage(S.appPayload, null, user.uid, null);
              setBootSyncPending(true, 'טוען נתונים מהענן...');
              if (!S.appUnlocked) {
                document.getElementById('lockScreen').classList.add('hidden');
                showBootLoader('טוען נתונים מהענן...');
              } else {
                updateHeaderConnectionSubtitle();
              }
            } else {
              hideBootLoader();
              updateHeaderConnectionSubtitle();
            }
            startFirestoreRealtimeSync(user, {
              wasOptimisticBoot: matchedPreview,
              previewSig: matchedPreview ? bootPreviewSig : ''
            });
            wasOptimisticBoot = false;
            bootPreviewUid = '';
            bootPreviewSig = '';
          }
          renderAccountProfileInModal();
        } else {
          hideBootLoader();
          detachFirestoreListener();
          setBootSyncPending(false);
          clearCloudPreviewCache();
          if (prevUid || !isLocalOnlyMode()) {
            clearUserSessionCaches();
          }
          wasOptimisticBoot = false;
          bootPreviewUid = '';
          bootPreviewSig = '';
          renderAccountProfileInModal();
          if (isLocalOnlyMode()) {
            S.appPayload = A.loadLocalPayload();
            ensureLocalBaselineSeeded();
            writeLocalV3Payload(S.appPayload, S.writeBaseline);
            if (!S.appUnlocked) unlockAndStartApp({ optimisticCloud: false });
            else {
              updateHeaderConnectionSubtitle();
              if (A.renderAll) A.renderAll();
            }
          } else {
            S.appPayload = A.createDefaultPayload();
            S.appUnlocked = false;
            showLockScreen();
          }
        }
      });
      return true;
    } catch (e) {
      hideBootLoader();
      setBootSyncPending(false);
      setLockError('שגיאה באתחול סנכרון הענן');
      return false;
    }
  }

  function initFirebaseIfConfigured() {
    var cfg = getFirebaseConfig();
    if (!cfg) return false;
    if (isFirebaseSdkReady()) {
      return initFirebaseRuntime();
    }
    loadFirebaseSdksAsync(function (ok) {
      if (ok) initFirebaseRuntime();
    });
    return true;
  }

  var pendingOfflineBootCtx = null;

  function bootstrapStartup() {
    var cfg = getFirebaseConfig();

    if (isLocalOnlyMode()) {
      hideBootLoader();
      S.appPayload = A.loadLocalPayload();
      ensureLocalBaselineSeeded();
      writeLocalV3Payload(S.appPayload, S.writeBaseline);
      unlockAndStartApp({ optimisticCloud: false });
      return;
    }

    if (!cfg) {
      hideBootLoader();
      showLockScreen();
      return;
    }

    var preview = getCloudPreviewCache();
    if (preview) {
      hideBootLoader();
      S.appPayload = A.ensurePayloadIntegrity(preview.payload);
      reconcilePayloadAiUsage(S.appPayload, null, preview.uid, preview.payload && preview.payload.aiUsage);
      setBootSyncPending(true, 'מתחבר לענן...');
      unlockAndStartApp({ optimisticCloud: true });

      var bootCtx = {
        previewUid: preview.uid,
        previewSig: preview.sig || computePayloadSig(preview.payload),
        optimisticBoot: true
      };
      loadFirebaseSdksAsync(function (ok) {
        if (ok) {
          pendingOfflineBootCtx = null;
          initFirebaseRuntime(bootCtx);
        } else {
          pendingOfflineBootCtx = bootCtx;
          setSaveStatus('error', 'מצב לא מקוון (צפייה בלבד)');
        }
      });
      return;
    }

    showBootLoader('טוען נתונים...');
    loadFirebaseSdksAsync(function (ok) {
      if (ok) {
        if (!initFirebaseRuntime({ previewUid: '', previewSig: '', optimisticBoot: false })) {
          hideBootLoader();
          showLockScreen();
        }
      } else {
        hideBootLoader();
        showLockScreen('לא ניתן להתחבר לענן כרגע — ניתן להמשיך במצב מקומי בלבד.');
      }
    });
  }

  window.addEventListener('online', function () {
    if (pendingOfflineBootCtx && !firebaseAuthInitialized && !isLocalOnlyMode()) {
      var retryCtx = pendingOfflineBootCtx;
      setSaveStatus('saving', 'מתחבר מחדש לענן...');
      loadFirebaseSdksAsync(function (ok) {
        if (ok && initFirebaseRuntime(retryCtx)) {
          pendingOfflineBootCtx = null;
        }
      });
    } else {
      updateAggregateSyncStatus();
    }
  });

  window.addEventListener('offline', function () {
    if (S.isBootSyncPending && !isCloudConfigured()) {
      setSaveStatus('error', 'לא מקוון (צפייה בלבד)');
    } else {
      updateAggregateSyncStatus();
    }
  });

  window.addEventListener('beforeunload', function (e) {
    var isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!isOffline && (S.cloudSaveTimer !== null || S.isCloudRequestInFlight)) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
  });

  // ==================== SIGN-IN SCREEN & ACCOUNT UI ====================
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

  function renderAccountProfileInModal() {
    var box = document.getElementById('accountProfileBox');
    var signInBtn = document.getElementById('modalGoogleSignInBtn');
    var signOutBtn = document.getElementById('modalSignOutBtn');
    if (!box) return;

    if (S.currentUser) {
      var name = S.currentUser.displayName || 'משתמש Google';
      var email = S.currentUser.email || '';
      var safePhoto = A.safeHttpsUrl ? A.safeHttpsUrl(S.currentUser.photoURL) : '';
      var avatarHtml = safePhoto
        ? '<img src="' + A.esc(safePhoto) + '" width="40" height="40" loading="lazy" decoding="async" alt="" class="account-avatar" referrerpolicy="no-referrer" />'
        : '<span class="account-avatar">' + A.esc((name || email || 'G').charAt(0).toUpperCase()) + '</span>';
      box.innerHTML = avatarHtml +
        '<div class="account-meta"><strong><bdi>' + A.esc(name) + '</bdi></strong><span><bdi dir="ltr">' + A.esc(email) + '</bdi></span></div>';
      if (signInBtn) signInBtn.classList.add('hidden');
      if (signOutBtn) signOutBtn.classList.remove('hidden');
    } else if (getFirebaseConfig()) {
      var gIcon = A.ICONS && A.ICONS.google ? '<span class="icon icon-sm">' + A.ICONS.google + '</span>' : '';
      box.innerHTML = '<span class="account-avatar account-avatar-brand">' + gIcon + '</span>' +
        '<div class="account-meta"><strong>מצב מקומי בלבד</strong><span>התחבר לסנכרון אוטומטי בין מחשב לטלפון</span></div>';
      if (signInBtn) signInBtn.classList.remove('hidden');
      if (signOutBtn) signOutBtn.classList.add('hidden');
    } else {
      var tuneIcon = A.ICONS ? '<span class="icon icon-sm">' + A.ICONS.tune + '</span>' : '';
      box.innerHTML = '<span class="account-avatar">' + tuneIcon + '</span>' +
        '<div class="account-meta"><strong>סנכרון הענן לא מוגדר</strong><span>הוסף את הגדרות החיבור לענן ממסך ההתחברות</span></div>';
      if (signInBtn) signInBtn.classList.add('hidden');
      if (signOutBtn) signOutBtn.classList.add('hidden');
    }
  }

  function showLockScreen(prefillError) {
    hideBootLoader();
    S.appUnlocked = false;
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
        : 'כדי להפעיל התחברות וסנכרון בענן, הזן פעם אחת את הגדרות החיבור לענן.';
    }

    setLockError(prefillError || '');
  }

  function unlockAndStartApp(opts) {
    hideBootLoader();
    var wasUnlocked = !!S.appUnlocked;
    S.appUnlocked = true;
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    if (!wasUnlocked && A.switchTab) {
      A.switchTab(S.activeTab || 'main');
    } else {
      updateHeaderConnectionSubtitle();
    }
    if (!(opts && opts.optimisticCloud) && !isCloudConfigured() && !S.isBootSyncPending) {
      var isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      setSaveStatus('saved', isOfflineNow ? 'מצב מקומי (לא מקוון)' : 'מצב מקומי');
    }
    if (A.consumePendingLaunchAction) {
      setTimeout(A.consumePendingLaunchAction, 60);
    }
  }

  // ==================== CSV EXPORT (UNCHANGED) & SETTINGS/BACKUP HANDLERS ====================
  function csvSafeCell(val) {
    var raw = String(val == null ? '' : val);
    var neutralized = /^[=+\-@\t\r]/.test(raw.replace(/^[\u200B-\u200F\s]+/, '')) ? ("'" + raw) : raw;
    return '"' + neutralized.replace(/"/g, '""') + '"';
  }

  function exportBudgetCsv() {
    var m = S.appPayload.mainData;
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var d = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var csv = '\uFEFFחודש,הכנסות צפויות,הלוואה נכנסת,הפרשה להשקעה,הוצאות מיוחדות,הוצאות שוטפות,הלוואה יוצאת,תזרים נטו,תזרים נטו + השקעות,יתרה בסוף חודש,פירוט והערות הכנסות,פירוט והערות הוצאות שוטפות,פירוט והערות הוצאות מיוחדות\n';
    d.rows.forEach(function (r) {
      var incNote = csvSafeCell(A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[0]));
      var ongNote = csvSafeCell(A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[1]));
      var specNote = csvSafeCell(A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[2]));
      var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
      csv += csvSafeCell(r.month || '') + ',' + r.income + ',' + r.loanReturn + ',' + r.invest + ',' + r.special + ',' + r.ongoing + ',' + r.loanGiven + ',' + r.net + ',' + netWithInv + ',' + r.endBalance + ',' + incNote + ',' + ongNote + ',' + specNote + '\n';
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
        csv += '"הלוואה",' + csvSafeCell(dirLbl) + ',' + (Number(loan.amount) || 0) + ',' + csvSafeCell(loan.note || '') + ',' + csvSafeCell(giveName) + ',' + csvSafeCell(retName) + ',' + instCount + ',' + csvSafeCell(statusLbl) + '\n';
      });
    }
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
    if (gn.items.length || (gn.freeText && gn.freeText.trim())) {
      csv += '\nהערות כלליות,סוג,פירוט,סכום משוער\n';
      var kindLabels = { note: 'הערה כללית', income: 'הכנסה אפשרית', expense: 'הוצאה אפשרית' };
      gn.items.forEach(function (it) {
        var lbl = kindLabels[it.kind] || 'הערה כללית';
        var amt = (it.amount !== '' && it.amount != null) ? it.amount : '';
        csv += '"פריט",' + csvSafeCell(lbl) + ',' + csvSafeCell(it.text || '') + ',' + amt + '\n';
      });
      if (gn.freeText && gn.freeText.trim()) {
        csv += '"הערות חופשיות","כללי",' + csvSafeCell(gn.freeText) + ',\n';
      }
    }
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'budget_' + A.formatIsraelDateYmd() + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    A.showToast('קובץ CSV יוצא');
  }

  function setupSyncAndSettingsHandlers() {
    document.getElementById('googleSignInBtn').addEventListener('click', triggerGoogleSignIn);

    document.getElementById('saveLockFirebaseConfigBtn').addEventListener('click', function () {
      var raw = document.getElementById('lockFirebaseConfigInput').value;
      var parsed = parseFirebaseConfigInput(raw);
      if (!parsed) {
        setLockError('הגדרות החיבור לענן אינן תקינות.');
        return;
      }
      if (!A.safeLocSet(C.FIREBASE_CFG_STORAGE_KEY, JSON.stringify(parsed))) {
        setLockError('שמירת ההגדרות בדפדפן נכשלה — בדוק שאחסון הדפדפן אינו חסום או מלא.');
        return;
      }
      setLockError('');
      if (initFirebaseIfConfigured()) {
        showLockScreen();
        A.showToast('הגדרות הענן נשמרו — לחץ להתחברות');
      }
    });

    document.getElementById('lockLocalOnlyBtn').addEventListener('click', function () {
      setBootSyncPending(false);
      clearCloudPreviewCache();
      clearUserSessionCaches();
      A.safeSessSet(C.LOCAL_ONLY_KEY, '1');
      A.safeLocSet(C.LOCAL_ONLY_KEY, '1');
      S.appPayload = A.loadLocalPayload();
      ensureLocalBaselineSeeded();
      writeLocalV3Payload(S.appPayload, S.writeBaseline);
      if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
      unlockAndStartApp({ optimisticCloud: false });
      A.showToast('נפתח במצב מקומי בלבד');
    });

    document.getElementById('refreshCloudBtn').addEventListener('click', refreshFromFirebaseServer);
    var syncRetryBtn = document.getElementById('syncStatusRetryBtn');
    if (syncRetryBtn) {
      syncRetryBtn.addEventListener('click', function () {
        if (pendingOfflineBootCtx && !firebaseAuthInitialized) {
          var retryCtx = pendingOfflineBootCtx;
          loadFirebaseSdksAsync(function (ok) {
            if (ok && initFirebaseRuntime(retryCtx)) {
              pendingOfflineBootCtx = null;
              updateAggregateSyncStatus();
            }
          });
        } else {
          refreshFromFirebaseServer();
        }
      });
    }
    document.getElementById('lockNowBtn').addEventListener('click', signOutFromFirebase);
    document.getElementById('exportCsvBtn').addEventListener('click', exportBudgetCsv);

    function closeCloudModal() {
      var modal = document.getElementById('cloudModal');
      if (A.closeModalA11y) A.closeModalA11y(modal);
      else if (modal) modal.classList.add('hidden');
    }

    document.getElementById('cloudModalBtn').addEventListener('click', function () {
      renderAccountProfileInModal();
      if (A.renderPalettePickerInModal) A.renderPalettePickerInModal();
      if (A.renderGeminiSettingsInModal) A.renderGeminiSettingsInModal();
      var sw = document.getElementById('modalThemeSwitch');
      if (sw && A.getEffectiveTheme) {
        sw.setAttribute('aria-checked', A.getEffectiveTheme() === 'dark' ? 'true' : 'false');
      }
      var presets = A.getOngoingPresets();
      document.getElementById('preset1Label').value = presets[0].label;
      document.getElementById('preset1Amount').value = presets[0].amount;
      document.getElementById('preset2Label').value = presets[1].label;
      document.getElementById('preset2Amount').value = presets[1].amount;
      var cushionSettingEl = document.getElementById('safetyCushionSettingInput');
      if (cushionSettingEl) {
        cushionSettingEl.value = Math.max(0, Number(S.appPayload.mainData && S.appPayload.mainData.v2SafetyCushion) || 0);
      }
      var geminiFb = document.getElementById('geminiTestFeedback');
      if (geminiFb) geminiFb.classList.add('hidden');
      renderTrashInModal();
      var modal = document.getElementById('cloudModal');
      if (A.openModalA11y) A.openModalA11y(modal, document.getElementById('closeCloudModalBtn'));
      else if (modal) modal.classList.remove('hidden');
    });

    document.getElementById('closeCloudModalBtn').addEventListener('click', closeCloudModal);

    document.getElementById('cloudModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeCloudModal();
    });

    var trashContainer = document.getElementById('trashListContainer');
    if (trashContainer) {
      trashContainer.addEventListener('click', function (e) {
        var restoreBtn = e.target.closest ? e.target.closest('[data-trash-restore]') : null;
        if (restoreBtn) {
          restoreTrashItem(restoreBtn.dataset.trashCol, restoreBtn.dataset.trashId);
          return;
        }
        var purgeBtn = e.target.closest ? e.target.closest('[data-trash-purge]') : null;
        if (purgeBtn) {
          purgeTrashItem(purgeBtn.dataset.trashCol, purgeBtn.dataset.trashId);
        }
      });
    }

    document.getElementById('modalGoogleSignInBtn').addEventListener('click', function () {
      closeCloudModal();
      triggerGoogleSignIn();
    });

    document.getElementById('modalSignOutBtn').addEventListener('click', function () {
      closeCloudModal();
      signOutFromFirebase();
    });

    var presetsSaving = false;
    document.getElementById('savePresetsBtn').addEventListener('click', function (e) {
      if (presetsSaving) return;
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מהענן...');
        return;
      }
      var btn = e.currentTarget;
      var p1Raw = document.getElementById('preset1Amount').value;
      var p2Raw = document.getElementById('preset2Amount').value;
      var p1Parsed = A.parseMathAmount ? A.parseMathAmount(p1Raw) : null;
      var p2Parsed = A.parseMathAmount ? A.parseMathAmount(p2Raw) : null;
      var p1Lbl = document.getElementById('preset1Label').value.trim() || C.DEFAULT_ONGOING_PRESETS[0].label;
      var p1Amt = Math.max(0, p1Parsed ? p1Parsed.value : (Number(p1Raw) || 0));
      var p2Lbl = document.getElementById('preset2Label').value.trim() || C.DEFAULT_ONGOING_PRESETS[1].label;
      var p2Amt = Math.max(0, p2Parsed ? p2Parsed.value : (Number(p2Raw) || 0));
      presetsSaving = true;
      if (btn) btn.disabled = true;
      try {
        A.pushUndo('main', 'עדכון מפתחות הוצאות שוטפות');
        S.appPayload.mainData.ongoingPresets = [
          { label: p1Lbl, amount: p1Amt },
          { label: p2Lbl, amount: p2Amt }
        ];
        if (A.renderAll) A.renderAll();
        persistState();
        A.showToast('מפתחות ההוצאות עודכנו');
      } finally {
        setTimeout(function () {
          presetsSaving = false;
          if (btn) btn.disabled = false;
        }, 250);
      }
    });

    var cushionSaving = false;
    document.getElementById('saveSafetyCushionBtn').addEventListener('click', function (e) {
      if (cushionSaving) return;
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מהענן...');
        return;
      }
      var btn = e.currentTarget;
      var inp = document.getElementById('safetyCushionSettingInput');
      if (!inp) return;
      var parsed = A.parseMathAmount ? A.parseMathAmount(inp.value) : null;
      var nextVal = Math.max(0, Math.round(parsed ? parsed.value : (Number(inp.value) || 0)));
      cushionSaving = true;
      if (btn) btn.disabled = true;
      try {
        A.pushUndo('main', 'עדכון כרית ביטחון');
        S.appPayload.mainData.v2SafetyCushion = nextVal;
        if (A.renderAll) A.renderAll();
        persistState();
        A.showToast(nextVal > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(nextVal)) : 'כרית הביטחון כובתה');
      } finally {
        setTimeout(function () {
          cushionSaving = false;
          if (btn) btn.disabled = false;
        }, 250);
      }
    });

    // JSON Export v3 (integer agorot, includes schemaVersion: 3, moneyUnit: 'agorot', recurring, and trash for all 5 collections; never apiKey)
    function exportBackupJson() {
      if (!isCloudConfigured()) {
        ensureLocalBaselineSeeded();
      }
      var Schema = getSchema();
      var trash = S.trashRecords || { months: [], loans: [], notes: [], recurring: [], recurringInstances: [] };
      var safeExport;
      if (Schema && typeof Schema.payloadToRecords === 'function' && typeof Schema.recordsToStoragePayload === 'function') {
        var bundle = Schema.payloadToRecords(sanitizeForFirestore(S.appPayload), {
          deviceId: getClientId(),
          updatedAt: new Date().toISOString(),
          inputUnit: 'shekels'
        });
        safeExport = Schema.recordsToStoragePayload(
          bundle.meta,
          bundle.months,
          bundle.loans,
          bundle.notes,
          bundle.recurring,
          bundle.recurringInstances,
          {
            months: A.clone(trash.months || []),
            loans: A.clone(trash.loans || []),
            notes: A.clone(trash.notes || []),
            recurring: A.clone(trash.recurring || []),
            recurringInstances: A.clone(trash.recurringInstances || [])
          }
        );
      } else {
        safeExport = A.clone(S.appPayload);
        safeExport.schemaVersion = 3;
      }
      safeExport.exportedAt = new Date().toISOString();
      if (safeExport && safeExport.aiSettings && 'apiKey' in safeExport.aiSettings) {
        delete safeExport.aiSettings.apiKey;
      }
      var blob = new Blob([JSON.stringify(safeExport, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'budget_backup_' + A.formatIsraelDateYmd() + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      A.showToast('קובץ הגיבוי הורד');
    }
    A.exportBackupJson = exportBackupJson;

    document.getElementById('downloadBackupBtn').addEventListener('click', exportBackupJson);

    var uploadJsonBtn = document.getElementById('uploadJsonBackupBtn');
    var uploadJsonInp = document.getElementById('uploadJsonBackupInput');
    if (uploadJsonBtn && uploadJsonInp) {
      uploadJsonBtn.addEventListener('click', function () {
        uploadJsonInp.click();
      });
    }

    if (uploadJsonInp) {
      uploadJsonInp.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        if (S.isBootSyncPending) {
          A.showToast('ממתין להשלמת הסנכרון מהענן לפני ייבוא גיבוי');
          e.target.value = '';
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var parsed = JSON.parse(reader.result);
            var Schema = getSchema();
            var migrated = (Schema && typeof Schema.migratePayload === 'function')
              ? Schema.migratePayload(parsed, { deviceId: getClientId() })
              : null;
            var sanitized = A.sanitizeImportedPayload
              ? A.sanitizeImportedPayload(migrated ? migrated.payload : parsed)
              : null;
            if (!sanitized) {
              A.showToast('קובץ הגיבוי אינו תקין');
              return;
            }
            var importedTrash = (migrated && migrated.trash) ? migrated.trash : { months: [], loans: [], notes: [], recurring: [], recurringInstances: [], all: [] };
            var rowsCount = (sanitized.mainData && Array.isArray(sanitized.mainData.v2Rows)) ? sanitized.mainData.v2Rows.length : 0;
            var loansCount = (sanitized.mainData && Array.isArray(sanitized.mainData.v2Loans)) ? sanitized.mainData.v2Loans.length : 0;
            var gnItemsCount = (sanitized.generalNotes && Array.isArray(sanitized.generalNotes.items)) ? sanitized.generalNotes.items.length : 0;
            var recCount = Array.isArray(sanitized.recurring) ? sanitized.recurring.length : 0;
            var trashCount = Array.isArray(importedTrash.all) ? importedTrash.all.length : 0;
            var hasFreeText = !!(sanitized.generalNotes && typeof sanitized.generalNotes.freeText === 'string' && sanitized.generalNotes.freeText.trim());

            var curRowsCount = (S.appPayload && S.appPayload.mainData && Array.isArray(S.appPayload.mainData.v2Rows)) ? S.appPayload.mainData.v2Rows.length : 0;
            var curLoansCount = (S.appPayload && S.appPayload.mainData && Array.isArray(S.appPayload.mainData.v2Loans)) ? S.appPayload.mainData.v2Loans.length : 0;
            var curNotesCount = (S.appPayload && S.appPayload.generalNotes && Array.isArray(S.appPayload.generalNotes.items)) ? S.appPayload.generalNotes.items.length : 0;
            var curRecCount = Array.isArray(S.appPayload && S.appPayload.recurring) ? S.appPayload.recurring.length : 0;
            var countsDiffer = (rowsCount !== curRowsCount || loansCount !== curLoansCount || gnItemsCount !== curNotesCount || recCount !== curRecCount);

            var rawDate = (parsed && (parsed.exportedAt || parsed.updatedAt || (parsed.mainData && parsed.mainData.lastModifiedAt))) || '';
            var formattedDate = rawDate ? formatTrashDate(rawDate) : '';
            var notesLabel = gnItemsCount + (hasFreeText ? ' פריטים + טקסט חופשי' : ' פריטים');
            var previewHtml =
              '<div class="stack" style="gap:8px; text-align:right;">' +
                '<div>הקובץ <strong>' + A.esc(file.name || 'backup.json') + '</strong> מוכן לשחזור:</div>' +
                '<ul style="margin:0; padding-inline-start:18px; line-height:1.7;">' +
                  '<li>חודשים בטבלה: <strong>' + rowsCount + '</strong> (כיום: ' + curRowsCount + ')</li>' +
                  '<li>הלוואות: <strong>' + loansCount + '</strong> (כיום: ' + curLoansCount + ')</li>' +
                  '<li>הערות כלליות: <strong>' + A.esc(notesLabel) + '</strong> (כיום: ' + curNotesCount + ')</li>' +
                  '<li>תנועות קבועות: <strong>' + recCount + '</strong> (כיום: ' + curRecCount + ')</li>' +
                  '<li>פריטים בסל המחזור: <strong>' + trashCount + '</strong></li>' +
                  (formattedDate ? ('<li>תאריך גיבוי: <strong>' + A.esc(formattedDate) + '</strong></li>') : '') +
                '</ul>' +
                (countsDiffer ? '<div style="font-size:12px;">פריטים קיימים שאינם בגיבוי יועברו לסל המחזור ולא יימחקו לצמיתות.</div>' : '') +
                '<div style="font-size:12px;">ניתן לבטל את השחזור מיד עם כפתור "ביטול".</div>' +
              '</div>';

            A.openConfirmModal('אישור שחזור מגיבוי', previewHtml, 'שחזר גיבוי', function () {
              if (S.isBootSyncPending) {
                A.showToast('ממתין להשלמת הסנכרון מהענן לפני ייבוא גיבוי');
                return;
              }
              A.pushUndo('main', 'ייבוא גיבוי');
              if (A.mergeAiUsage) {
                sanitized.aiUsage = A.mergeAiUsage(S.appPayload && S.appPayload.aiUsage, sanitized.aiUsage);
              }
              var activeUid = (S.currentUser && S.currentUser.uid) ? S.currentUser.uid : '';
              if (A.saveLocalAiUsageBackup) {
                A.saveLocalAiUsageBackup(activeUid, sanitized.aiUsage);
              }
              S.appPayload = sanitized;
              if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);

              // Preserve any trash records included in the backup file as tombstones
              if (trashCount > 0) {
                if (!S.writeBaseline) S.writeBaseline = emptyBaseline();
                if (!S.confirmedBaseline) S.confirmedBaseline = emptyBaseline();
                var trashOps = [];
                RECORD_COLLECTIONS.forEach(function (col) {
                  var colList = importedTrash[col] || [];
                  colList.forEach(function (tr) {
                    if (!tr || !tr.id) return;
                    if (!S.writeBaseline[col][tr.id]) {
                      S.writeBaseline[col][tr.id] = A.clone(tr);
                      if (isCloudConfigured() && !S.legacyFallbackMode) {
                        var colRef = getUserCollectionRef(activeUid, col);
                        if (colRef) {
                          recordSentRev(col, tr.id, tr.rev || 1);
                          trashOps.push({ type: 'set', ref: colRef.doc(tr.id), data: tr });
                        }
                      }
                    }
                  });
                });
                if (trashOps.length > 0) {
                  commitBatchedOps(trashOps).catch(function () {});
                }
                refreshTrashRecordsFromBaseline();
              }

              if (A.renderAll) A.renderAll();
              persistState();
              closeCloudModal();
              A.showToast('הגיבוי יובא בהצלחה', 'בטל', A.performUndo, 5000);
            }, { isHtml: true, tone: 'danger' });
          } catch (err) {
            A.showToast('שגיאה בקריאת קובץ הגיבוי');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });
    }
  }

  A.isValidFirebaseConfig = isValidFirebaseConfig;
  A.getFirebaseConfig = getFirebaseConfig;
  A.parseFirebaseConfigInput = parseFirebaseConfigInput;
  A.isLocalOnlyMode = isLocalOnlyMode;
  A.isCloudConfigured = isCloudConfigured;
  A.getClientId = getClientId;
  A.updateHeaderConnectionSubtitle = updateHeaderConnectionSubtitle;
  A.updateAggregateSyncStatus = updateAggregateSyncStatus;
  A.setSaveStatus = setSaveStatus;
  A.persistState = persistState;
  A.refreshFromFirebaseServer = refreshFromFirebaseServer;
  A.renderTrashInModal = renderTrashInModal;
  A.triggerGoogleSignIn = triggerGoogleSignIn;
  A.signOutFromFirebase = signOutFromFirebase;
  A.initFirebaseIfConfigured = initFirebaseIfConfigured;
  A.bootstrapStartup = bootstrapStartup;
  A.setBootSyncPending = setBootSyncPending;
  A.renderAccountProfileInModal = renderAccountProfileInModal;
  A.showLockScreen = showLockScreen;
  A.unlockAndStartApp = unlockAndStartApp;
  A.setLockError = setLockError;
  A.exportBudgetCsv = exportBudgetCsv;
  A.setupSyncAndSettingsHandlers = setupSyncAndSettingsHandlers;
})();

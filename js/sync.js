(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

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

  // ==================== ISOLATED READ-ONLY CLOUD PREVIEW CACHE ====================
  // Strictly separate from C.STORAGE_KEY (which belongs ONLY to explicit Local-Only mode).
  // Stores only the last verified Firestore document for a specific uid for instant read-only display,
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
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function saveCloudPreviewCache(user, payload, sig) {
    if (!user || !user.uid || !payload || !payload.mainData || !Array.isArray(payload.mainData.v2Rows)) return;
    try {
      var safePayload = A.clone(payload);
      if (safePayload && safePayload.aiSettings) {
        safePayload.aiSettings.apiKey = '';
      }
      A.safeLocSet(C.CLOUD_PREVIEW_CACHE_KEY, JSON.stringify({
        uid: user.uid,
        displayName: user.displayName || '',
        email: user.email || '',
        sig: sig || computePayloadSig(payload),
        payload: safePayload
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
      setSaveStatus('saving', statusText || 'מסנכרן מ-Firebase...');
      // Fallback: if Firestore already hydrated from local IndexedDB cache on slow network,
      // allow editing after 4.5s; if still unhydrated/offline, stay safely read-only.
      S.bootSyncFallbackTimer = setTimeout(function () {
        if (!S.isBootSyncPending) return;
        if (S.isCloudHydrated) {
          S.isBootSyncPending = false;
          if (shell) shell.classList.remove('is-boot-syncing');
          setSaveStatus('saved', 'טעון ממטמון Firebase (ממתין לרשת...)');
        } else {
          setSaveStatus('error', 'אין חיבור ל-Firebase (צפייה בלבד)');
        }
      }, 4500);
    }
  }

  function updateHeaderConnectionSubtitle() {
    var sub = document.getElementById('headerSubtitle');
    var refreshBtn = document.getElementById('refreshCloudBtn');
    var chipAvatar = document.getElementById('authChipAvatar');
    var chipName = document.getElementById('authChipName');

    if (S.currentUser && S.fbDb) {
      var who = S.currentUser.displayName || (S.currentUser.email ? S.currentUser.email.split('@')[0] : '') || 'משתמש מחובר';
      if (sub) sub.textContent = 'מסונכרן בזמן אמת ב-Firebase (' + who + ') · כולל סימולטור יעדים ותובנות AI';
      if (refreshBtn) refreshBtn.disabled = false;
      if (chipName) chipName.textContent = who;
      if (chipAvatar) {
        if (S.currentUser.photoURL) {
          chipAvatar.innerHTML = '<img src="' + A.esc(S.currentUser.photoURL) + '" alt="" referrerpolicy="no-referrer" />';
        } else {
          chipAvatar.textContent = who.charAt(0).toUpperCase();
        }
      }
    } else if (S.isBootSyncPending) {
      var cache = getCloudPreviewCache();
      var whoPreview = cache ? (cache.displayName || (cache.email ? cache.email.split('@')[0] : '') || 'Google') : 'Google';
      if (sub) sub.textContent = 'מתחבר ומסנכרן מול Firebase (' + whoPreview + ') · כולל סימולטור יעדים ותובנות AI';
      if (refreshBtn) refreshBtn.disabled = true;
      if (chipName) chipName.textContent = whoPreview;
      if (chipAvatar) chipAvatar.textContent = whoPreview.charAt(0).toUpperCase();
    } else {
      if (sub) sub.textContent = 'מצב מקומי בלבד (שמור בדפדפן) · לחץ על כפתור החשבון להתחברות Google ועיצוב';
      if (refreshBtn) refreshBtn.disabled = true;
      if (chipName) chipName.textContent = getFirebaseConfig() ? 'מצב מקומי · התחבר' : 'מצב מקומי · הגדרות';
      if (chipAvatar && A.ICONS) {
        chipAvatar.innerHTML = '<span class="icon icon-sm">' + A.ICONS.firebase + '</span>';
      }
    }
  }

  // ==================== ASYNC FIREBASE SDK LOADER ====================
  var FIREBASE_SDK_URLS = [
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth-compat.js',
    'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore-compat.js'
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

    FIREBASE_SDK_URLS.forEach(function (url) {
      var s = document.createElement('script');
      s.src = url;
      // async = false downloads all 3 in parallel while guaranteeing strict app -> auth -> firestore order
      s.async = false;
      s.onload = function () {
        if (failed) return;
        loadedCount++;
        if (loadedCount === FIREBASE_SDK_URLS.length) {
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
      label.textContent = text || 'שגיאת סנכרון מול Firebase';
    }
  }

  function getUserBudgetDocRef(uid) {
    if (!S.fbDb || !uid) return null;
    return S.fbDb.collection('users').doc(uid).collection('budget').doc('main');
  }

  function detachFirestoreListener() {
    if (S.cloudSaveTimer) {
      clearTimeout(S.cloudSaveTimer);
      S.cloudSaveTimer = null;
    }
    S.isCloudHydrated = false;
    if (typeof S.firestoreUnsubscribe === 'function') {
      try { S.firestoreUnsubscribe(); } catch (e) {}
      S.firestoreUnsubscribe = null;
    }
  }

  function sanitizeForFirestore(payload) {
    return JSON.parse(JSON.stringify(payload));
  }

  function startFirestoreRealtimeSync(user, opts) {
    detachFirestoreListener();
    var docRef = getUserBudgetDocRef(user.uid);
    if (!docRef) return;

    var wasOptimisticBoot = !!(opts && opts.wasOptimisticBoot);
    var previewSig = (opts && opts.previewSig) || '';
    var isInitialSnapshot = true;
    var isServerConfirmed = false;
    var updatedFromCloudOnBoot = false;
    var lastAppliedRemoteSig = previewSig;
    setSaveStatus('saving', 'מסנכרן מ-Firebase...');

    S.firestoreUnsubscribe = docRef.onSnapshot(
      { includeMetadataChanges: true },
      function (snap) {
        var isFromCache = !!(snap.metadata && snap.metadata.fromCache);

        if (!snap.exists) {
          // Wait for server confirmation before treating an absent cached doc as a brand-new account.
          if (isFromCache) {
            setSaveStatus('saving', 'ממתין לנתונים מ-Firebase...');
            return;
          }
          // Server confirmed there is no cloud document yet: never auto-upload localStorage or preview cache.
          isInitialSnapshot = false;
          isServerConfirmed = true;
          S.isCloudHydrated = true;
          lastAppliedRemoteSig = '';
          clearCloudPreviewCache();
          S.appPayload = A.createDefaultPayload();
          setBootSyncPending(false);
          if (A.renderAll) A.renderAll();
          setSaveStatus('saved', 'מחובר ל-Firebase');
          return;
        }

        if (!isInitialSnapshot && snap.metadata && snap.metadata.hasPendingWrites) {
          S.isCloudHydrated = true;
          return;
        }

        var remote = snap.data();
        if (!remote || !remote.mainData || !Array.isArray(remote.mainData.v2Rows)) {
          isInitialSnapshot = false;
          // Keep read-only boot lock engaged when cloud doc is invalid so persistState won't silently drop edits
          setSaveStatus('error', 'מבנה נתונים לא תקין ב-Firebase');
          return;
        }

        S.isCloudHydrated = true;
        var remoteToken = String(remote.syncToken || '');
        var remoteSig = computePayloadSig(remote);
        var myCid = getClientId();
        var remoteRev = Number(remote.syncRev) || 0;
        var isOwnSentToken = !!(remoteToken && (
          remoteToken === S.lastLocalSentToken ||
          (Array.isArray(S.localSentTokens) && S.localSentTokens.indexOf(remoteToken) >= 0) ||
          (remote.syncClientId && remote.syncClientId === myCid && S.lastLocalSentRev > 0 && remoteRev <= S.lastLocalSentRev)
        ));

        if (!isInitialSnapshot && isOwnSentToken) {
          if (!isFromCache) {
            isServerConfirmed = true;
            setBootSyncPending(false);
          }
          // Only advance displayed sig & status if no newer local write is queued or in-flight
          if (S.cloudSaveTimer === null && S.cloudInFlightCount === 0) {
            lastAppliedRemoteSig = remoteSig;
            saveCloudPreviewCache(user, S.appPayload, computePayloadSig(S.appPayload));
            setSaveStatus('saved');
          }
          return;
        }

        var matchesAlreadyDisplayed = !!(remoteSig && lastAppliedRemoteSig && remoteSig === lastAppliedRemoteSig);

        if (!isServerConfirmed) {
          if (!matchesAlreadyDisplayed) {
            lastAppliedRemoteSig = remoteSig;
            var refocusInit = A.captureFocusedField();
            S.appPayload = A.ensurePayloadIntegrity(remote);
            S.pendingMainPropagate = null;
            S.mainSliderUndoSnapshot = null;
            if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
            saveCloudPreviewCache(user, S.appPayload, remoteSig);
            if (A.renderAll) A.renderAll();
            A.restoreFocusedField(refocusInit);
            updatedFromCloudOnBoot = true;
          } else {
            // Data matches our instant preview cache — zero DOM re-render needed!
            if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
            saveCloudPreviewCache(user, S.appPayload, remoteSig);
          }

          isInitialSnapshot = false;
          if (!isFromCache) {
            isServerConfirmed = true;
            setBootSyncPending(false);
            setSaveStatus('saved', 'מסונכרן בזמן אמת');
            if (wasOptimisticBoot && updatedFromCloudOnBoot) {
              A.showToast('הנתונים עודכנו מהענן ✓');
            }
          } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setBootSyncPending(false);
            setSaveStatus('saved', 'טעון ממטמון Firebase (מצב לא מקוון)');
          } else {
            setSaveStatus('saving', 'מאמת מול השרת...');
          }
          return;
        }

        // Subsequent live realtime updates after server confirmation
        if (matchesAlreadyDisplayed) {
          if (!isFromCache) setSaveStatus('saved', 'מסונכרן בזמן אמת');
          return;
        }

        // If a genuine remote update arrives while a local debounced write is pending, cancel the stale timer
        if (S.cloudSaveTimer) {
          clearTimeout(S.cloudSaveTimer);
          S.cloudSaveTimer = null;
        }
        lastAppliedRemoteSig = remoteSig;
        var refocus = A.captureFocusedField();
        S.appPayload = A.ensurePayloadIntegrity(remote);
        S.pendingMainPropagate = null;
        S.mainSliderUndoSnapshot = null;
        if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
        saveCloudPreviewCache(user, S.appPayload, remoteSig);
        if (A.renderAll) A.renderAll();
        A.restoreFocusedField(refocus);
        setSaveStatus('saved', 'עודכן בזמן אמת');
        A.showToast('הנתונים עודכנו בזמן אמת ממכשיר אחר ✓');
      },
      function (err) {
        if (S.isCloudHydrated) setBootSyncPending(false);
        var code = err && err.code ? err.code : '';
        if (code === 'permission-denied') {
          setBootSyncPending(false);
          setSaveStatus('error', 'חסרה הרשאת Firestore (בדוק Security Rules)');
          A.showToast('שגיאת הרשאות ב-Firestore — ודא שפרסמת את ה-Security Rules');
        } else {
          setSaveStatus('error', 'שגיאת חיבור ל-Firebase');
        }
      }
    );
  }

  function clearUserSessionCaches() {
    if (A.clearHistory) A.clearHistory();
    A.safeLocDel(C.AI_INSIGHTS_CACHE_KEY);
    A.safeLocDel(C.GEMINI_KEY_STORAGE);
    S.lastLocalSentToken = '';
    S.localSentTokens = [];
    S.lastLocalSentRev = 0;
    S.cloudInFlightCount = 0;
    S.isCloudRequestInFlight = false;
  }

  function persistState() {
    // Hard safety guard: never write while read-only cloud boot verification is pending
    if (S.isBootSyncPending) {
      return;
    }

    var payload = S.appPayload;
    var cid = getClientId();
    var nextRev = Math.max(Number(payload.syncRev) || 0, S.lastLocalSentRev || 0) + 1;
    var tok = cid + ':' + nextRev;
    payload.updatedAt = new Date().toISOString();
    payload.syncClientId = cid;
    payload.syncRev = nextRev;
    payload.syncToken = tok;

    if (!isCloudConfigured()) {
      // Strictly Local-Only Mode writes to C.STORAGE_KEY; never touches cloud preview cache
      if (isLocalOnlyMode() || !getFirebaseConfig()) {
        var savedOk = A.safeLocSet(C.STORAGE_KEY, JSON.stringify(payload));
        if (savedOk) {
          setSaveStatus('saved');
        } else {
          setSaveStatus('error', 'שמירה מקומית נכשלה — אחסון הדפדפן מלא');
          A.showToast('שמירה מקומית נכשלה — נקה נתונים או ייצא גיבוי JSON');
        }
      }
      return;
    }

    // Never overwrite Firestore before the initial cloud state has been verified.
    if (!S.isCloudHydrated) {
      setSaveStatus('saving', 'ממתין לנתונים מ-Firebase...');
      A.showToast('ממתין לטעינת הנתונים מ-Firebase לפני שמירה');
      return;
    }

    S.lastLocalSentToken = tok;
    S.lastLocalSentRev = nextRev;
    if (!Array.isArray(S.localSentTokens)) S.localSentTokens = [];
    S.localSentTokens.push(tok);
    if (S.localSentTokens.length > 25) S.localSentTokens.shift();

    setSaveStatus('saving', 'שומר ב-Firebase...');
    if (S.cloudSaveTimer) clearTimeout(S.cloudSaveTimer);

    S.cloudSaveTimer = setTimeout(function () {
      S.cloudSaveTimer = null;
      var user = S.currentUser;
      var docRef = getUserBudgetDocRef(user && user.uid);
      if (!docRef || !S.isCloudHydrated) return;

      var snapshotToSend = sanitizeForFirestore(S.appPayload);
      var sentSig = computePayloadSig(snapshotToSend);
      var sentUid = user.uid;

      // Update local read-only preview immediately when offline so reload shows latest local edit
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        saveCloudPreviewCache(user, snapshotToSend, sentSig);
        setSaveStatus('saved', 'נשמר אופליין (יסונכרן בחיבור)');
      }

      S.cloudInFlightCount = (S.cloudInFlightCount || 0) + 1;
      S.isCloudRequestInFlight = true;
      docRef.set(snapshotToSend)
        .then(function () {
          S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
          S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
          if (!S.currentUser || S.currentUser.uid !== sentUid) return;
          saveCloudPreviewCache(user, snapshotToSend, sentSig);
          if (S.cloudSaveTimer === null && S.cloudInFlightCount === 0) {
            setSaveStatus('saved');
          }
        })
        .catch(function (err) {
          S.cloudInFlightCount = Math.max(0, (S.cloudInFlightCount || 1) - 1);
          S.isCloudRequestInFlight = S.cloudInFlightCount > 0;
          if (!S.currentUser || S.currentUser.uid !== sentUid) return;
          var code = err && err.code ? err.code : '';
          if (code === 'permission-denied') {
            setSaveStatus('error', 'חסרה הרשאת שמירה ב-Firestore');
          } else {
            setSaveStatus('error', 'שגיאת שמירה ב-Firebase');
          }
        });
    }, 350);
  }

  function refreshFromFirebaseServer() {
    if (!isCloudConfigured()) {
      setSaveStatus('saved', 'מצב מקומי');
      return;
    }
    var user = S.currentUser;
    var docRef = getUserBudgetDocRef(user.uid);
    if (!docRef) return;
    if (S.cloudSaveTimer) {
      clearTimeout(S.cloudSaveTimer);
      S.cloudSaveTimer = null;
    }
    setSaveStatus('saving', 'מרענן מ-Firebase...');
    docRef.get({ source: 'server' })
      .then(function (snap) {
        if (!S.currentUser || S.currentUser.uid !== user.uid) return;
        if (snap.exists) {
          var remote = snap.data();
          if (remote && remote.mainData && Array.isArray(remote.mainData.v2Rows)) {
            S.isCloudHydrated = true;
            S.appPayload = A.ensurePayloadIntegrity(remote);
            S.pendingMainPropagate = null;
            S.mainSliderUndoSnapshot = null;
            if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
            saveCloudPreviewCache(user, S.appPayload, computePayloadSig(remote));
            if (A.renderAll) A.renderAll();
          }
        } else {
          S.isCloudHydrated = true;
          clearCloudPreviewCache();
        }
        setBootSyncPending(false);
        setSaveStatus('saved', 'מסונכרן מול Firebase');
        A.showToast('הנתונים מסונכרנים מול Firebase ✓');
      })
      .catch(function () {
        setSaveStatus('error', 'אין חיבור לשרת Firebase');
        A.showToast('אין חיבור לשרת — נסה שוב כשהרשת תחזור');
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
    if (!S.fbAuth) {
      if (getFirebaseConfig()) {
        setLockError('ספריית ההתחברות עדיין נטענת — נסה שוב בעוד רגע.');
        loadFirebaseSdksAsync(function (ok) {
          if (ok && initFirebaseRuntime()) {
            triggerGoogleSignIn();
          }
        });
      } else {
        setLockError('Firebase עדיין לא מוגדר. הדבק את ה-firebaseConfig או פעל לפי ההוראות.');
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
    detachFirestoreListener();
    setBootSyncPending(false);
    clearCloudPreviewCache();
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
      S.fbDb.enablePersistence({ synchronizeTabs: true }).catch(function () {});

      S.fbAuth.getRedirectResult().catch(function (err) {
        if (err && err.code) setLockError(mapFirebaseAuthError(err));
      });

      var bootPreviewUid = (bootCtx && bootCtx.previewUid) || '';
      var bootPreviewSig = (bootCtx && bootCtx.previewSig) || '';
      var wasOptimisticBoot = !!(bootCtx && bootCtx.optimisticBoot);
      firebaseAuthInitialized = true;

      S.fbAuth.onAuthStateChanged(function (user) {
        hideBootLoader();
        var prevUid = S.currentUser ? S.currentUser.uid : null;
        var nextUid = user ? user.uid : null;
        S.currentUser = user || null;

        if (user) {
          A.safeLocDel(C.LOCAL_ONLY_KEY);
          A.safeSessDel(C.LOCAL_ONLY_KEY);
          if (prevUid !== nextUid || !S.firestoreUnsubscribe) {
            detachFirestoreListener();
            if (prevUid && prevUid !== nextUid) {
              clearUserSessionCaches();
            } else {
              S.lastLocalSentToken = '';
              S.localSentTokens = [];
              S.lastLocalSentRev = 0;
            }
            var matchedPreview = !!(wasOptimisticBoot && bootPreviewUid && user.uid === bootPreviewUid);
            if (!matchedPreview) {
              // Cloud Firestore is the sole source of truth when signed in;
              // never keep unrelated or localStorage data in memory.
              clearCloudPreviewCache();
              if (A.clearHistory) A.clearHistory();
              S.appPayload = A.createDefaultPayload();
              setBootSyncPending(true, 'טוען נתונים מ-Firebase...');
              if (!S.appUnlocked) {
                unlockAndStartApp({ optimisticCloud: true });
              } else {
                updateHeaderConnectionSubtitle();
                if (A.renderAll) A.renderAll();
              }
            } else {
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
      setLockError('שגיאה באתחול Firebase: ' + (e && e.message ? e.message : e));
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

    // 1) Explicit local-only mode: instant start using strictly C.STORAGE_KEY
    // Do NOT auto-init Firebase Auth here so a stale session never hijacks Local-Only mode.
    if (isLocalOnlyMode()) {
      hideBootLoader();
      S.appPayload = A.loadLocalPayload();
      unlockAndStartApp({ optimisticCloud: false });
      return;
    }

    // 2) No Firebase config at all: immediately show setup/local screen
    if (!cfg) {
      hideBootLoader();
      showLockScreen();
      return;
    }

    // 3) Returning signed-in cloud user with verified UID-scoped cloud preview cache:
    // INSTANT read-only display while Firebase loads & verifies in the background.
    // Never touches C.STORAGE_KEY and never writes to Firebase before S.isCloudHydrated === true.
    var preview = getCloudPreviewCache();
    if (preview) {
      hideBootLoader();
      S.appPayload = A.ensurePayloadIntegrity(preview.payload);
      setBootSyncPending(true, 'מתחבר ל-Firebase...');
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
          // Stay strictly read-only if Firebase SDK cannot load offline; auto-recover on 'online'
          pendingOfflineBootCtx = bootCtx;
          setSaveStatus('error', 'מצב לא מקוון (צפייה בלבד במטמון הענן)');
        }
      });
      return;
    }

    // 4) Cold / first visit / signed-out user: show sleek loader (never blank screen) while checking auth
    showBootLoader('מתחבר לחשבון...');
    loadFirebaseSdksAsync(function (ok) {
      if (ok) {
        if (!initFirebaseRuntime({ previewUid: '', previewSig: '', optimisticBoot: false })) {
          hideBootLoader();
          showLockScreen();
        }
      } else {
        hideBootLoader();
        showLockScreen('לא ניתן להתחבר לשרתי Google כרגע — ניתן להמשיך במצב מקומי בלבד.');
      }
    });
  }

  // Automatic recovery when network returns after an offline read-only boot
  window.addEventListener('online', function () {
    if (pendingOfflineBootCtx && !firebaseAuthInitialized && !isLocalOnlyMode()) {
      var retryCtx = pendingOfflineBootCtx;
      setSaveStatus('saving', 'מתחבר מחדש ל-Firebase...');
      loadFirebaseSdksAsync(function (ok) {
        if (ok && initFirebaseRuntime(retryCtx)) {
          pendingOfflineBootCtx = null;
        }
      });
    } else if (isCloudConfigured() && S.cloudInFlightCount === 0 && S.cloudSaveTimer === null) {
      setSaveStatus('saved', 'מסונכרן בזמן אמת');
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
      var avatarHtml = S.currentUser.photoURL
        ? '<img src="' + A.esc(S.currentUser.photoURL) + '" alt="" class="account-avatar" referrerpolicy="no-referrer" />'
        : '<span class="account-avatar">' + A.esc((name || email || 'G').charAt(0).toUpperCase()) + '</span>';
      box.innerHTML = avatarHtml +
        '<div class="account-meta"><strong>' + A.esc(name) + '</strong><span>' + A.esc(email) + ' · מסונכרן בזמן אמת</span></div>';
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
        : 'כדי להפעיל התחברות עם Google וסנכרון בזמן אמת, הזן פעם אחת את ה-firebaseConfig של הפרויקט שלך.';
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
      A.switchTab('main');
    } else {
      updateHeaderConnectionSubtitle();
    }
    if (!(opts && opts.optimisticCloud) && !isCloudConfigured() && !S.isBootSyncPending) {
      setSaveStatus('saved', 'מצב מקומי');
    }
  }

  // ==================== CSV EXPORT & SETTINGS/BACKUP HANDLERS ====================
  function exportBudgetCsv() {
    var m = S.appPayload.mainData;
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var d = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var csv = '\uFEFFחודש,הכנסות צפויות,הלוואה נכנסת,הפרשה להשקעה,הוצאות מיוחדות,הוצאות שוטפות,הלוואה יוצאת,תזרים נטו,תזרים נטו + השקעות,כסף בחשבון בסוף החודש,פירוט והערות הכנסות,פירוט והערות הוצאות שוטפות,פירוט והערות הוצאות מיוחדות\n';
    d.rows.forEach(function (r) {
      var incNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[0]).replace(/"/g, '""');
      var ongNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[1]).replace(/"/g, '""');
      var specNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[2]).replace(/"/g, '""');
      var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
      csv += '"' + String(r.month || '').replace(/"/g, '""') + '",' + r.income + ',' + r.loanReturn + ',' + r.invest + ',' + r.special + ',' + r.ongoing + ',' + r.loanGiven + ',' + r.net + ',' + netWithInv + ',' + r.endBalance + ',"' + incNote + '","' + ongNote + '","' + specNote + '"\n';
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
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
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
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    A.showToast('קובץ CSV יוצא ✓');
  }

  function setupSyncAndSettingsHandlers() {
    document.getElementById('googleSignInBtn').addEventListener('click', triggerGoogleSignIn);

    document.getElementById('saveLockFirebaseConfigBtn').addEventListener('click', function () {
      var raw = document.getElementById('lockFirebaseConfigInput').value;
      var parsed = parseFirebaseConfigInput(raw);
      if (!parsed) {
        setLockError('לא זוהה firebaseConfig תקין (חייב לכלול apiKey, authDomain ו-projectId).');
        return;
      }
      if (!A.safeLocSet(C.FIREBASE_CFG_STORAGE_KEY, JSON.stringify(parsed))) {
        setLockError('שמירת ההגדרות בדפדפן נכשלה — בדוק שאחסון הדפדפן אינו חסום או מלא.');
        return;
      }
      setLockError('');
      if (initFirebaseIfConfigured()) {
        showLockScreen();
        A.showToast('הגדרות Firebase נשמרו — לחץ התחבר עם Google ✓');
      }
    });

    document.getElementById('lockLocalOnlyBtn').addEventListener('click', function () {
      setBootSyncPending(false);
      clearCloudPreviewCache();
      clearUserSessionCaches();
      A.safeSessSet(C.LOCAL_ONLY_KEY, '1');
      A.safeLocSet(C.LOCAL_ONLY_KEY, '1');
      S.appPayload = A.loadLocalPayload();
      if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
      unlockAndStartApp({ optimisticCloud: false });
      A.showToast('נפתח במצב מקומי בלבד');
    });

    document.getElementById('refreshCloudBtn').addEventListener('click', refreshFromFirebaseServer);
    document.getElementById('lockNowBtn').addEventListener('click', signOutFromFirebase);
    document.getElementById('exportCsvBtn').addEventListener('click', exportBudgetCsv);

    function closeCloudModal() {
      var modal = document.getElementById('cloudModal');
      if (A.closeModalA11y) A.closeModalA11y(modal);
      else if (modal) modal.classList.add('hidden');
    }

    // Settings / Account / Backup Modal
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
      var legacyUrlInput = document.getElementById('legacyScriptUrlInput');
      if (legacyUrlInput && !legacyUrlInput.value) {
        legacyUrlInput.value = A.safeLocGet('budget_v2_cloud_endpoint') || '';
      }
      var geminiFb = document.getElementById('geminiTestFeedback');
      if (geminiFb) geminiFb.classList.add('hidden');
      var modal = document.getElementById('cloudModal');
      if (A.openModalA11y) A.openModalA11y(modal, document.getElementById('closeCloudModalBtn'));
      else if (modal) modal.classList.remove('hidden');
    });

    document.getElementById('closeCloudModalBtn').addEventListener('click', closeCloudModal);

    document.getElementById('cloudModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeCloudModal();
    });

    document.getElementById('modalGoogleSignInBtn').addEventListener('click', function () {
      closeCloudModal();
      triggerGoogleSignIn();
    });

    document.getElementById('modalSignOutBtn').addEventListener('click', function () {
      closeCloudModal();
      signOutFromFirebase();
    });

    document.getElementById('savePresetsBtn').addEventListener('click', function () {
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מ-Firebase...');
        return;
      }
      var p1Lbl = document.getElementById('preset1Label').value.trim() || C.DEFAULT_ONGOING_PRESETS[0].label;
      var p1Amt = Math.max(0, Number(document.getElementById('preset1Amount').value) || 0);
      var p2Lbl = document.getElementById('preset2Label').value.trim() || C.DEFAULT_ONGOING_PRESETS[1].label;
      var p2Amt = Math.max(0, Number(document.getElementById('preset2Amount').value) || 0);
      A.pushUndo('main', 'עדכון מפתחות הוצאות שוטפות');
      S.appPayload.mainData.ongoingPresets = [
        { label: p1Lbl, amount: p1Amt },
        { label: p2Lbl, amount: p2Amt }
      ];
      if (A.renderAll) A.renderAll();
      persistState();
      A.showToast('מפתחות ההוצאות עודכנו ✓');
    });

    document.getElementById('saveSafetyCushionBtn').addEventListener('click', function () {
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מ-Firebase...');
        return;
      }
      var inp = document.getElementById('safetyCushionSettingInput');
      if (!inp) return;
      var nextVal = Math.max(0, Math.round(Number(inp.value) || 0));
      A.pushUndo('main', 'עדכון כרית ביטחון');
      S.appPayload.mainData.v2SafetyCushion = nextVal;
      if (A.renderAll) A.renderAll();
      persistState();
      A.showToast(nextVal > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(nextVal) + ' ✓') : 'כרית הביטחון כובתה ✓');
    });

    document.getElementById('importLegacyScriptBtn').addEventListener('click', function () {
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מ-Firebase לפני ייבוא');
        return;
      }
      var urlVal = document.getElementById('legacyScriptUrlInput').value.trim();
      var passVal = document.getElementById('legacyScriptPassInput').value.trim();
      if (!urlVal || urlVal.indexOf('https://') !== 0) {
        A.showToast('הזן כתובת Apps Script תקינה (https://...)');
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
            A.showToast(json.error || 'קוד גישה ישן שגוי');
            return;
          }
          var remote = json && (json.payload || (json.mainData ? json : null));
          if (remote && remote.mainData && Array.isArray(remote.mainData.v2Rows)) {
            A.pushUndo('main', 'ייבוא מ-Apps Script');
            var keepAi = S.appPayload && S.appPayload.aiSettings ? A.clone(S.appPayload.aiSettings) : null;
            S.appPayload = A.ensurePayloadIntegrity(remote);
            if (keepAi && keepAi.apiKey && !S.appPayload.aiSettings.apiKey) S.appPayload.aiSettings = keepAi;
            if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
            if (A.renderAll) A.renderAll();
            persistState();
            closeCloudModal();
            A.showToast('הנתונים יובאו ונשמרו ב-Firebase ✓');
          } else {
            A.showToast('לא נמצאו נתונים בכתובת הזו');
          }
        })
        .catch(function () {
          btn.disabled = false;
          btn.textContent = 'ייבא ל-Firebase';
          A.showToast('שגיאה בחיבור ל-Apps Script הישן');
        });
    });

    document.getElementById('downloadBackupBtn').addEventListener('click', function () {
      var safeExport = A.clone(S.appPayload);
      if (safeExport && safeExport.aiSettings) {
        safeExport.aiSettings.apiKey = '';
      }
      var blob = new Blob([JSON.stringify(safeExport, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'budget_backup_' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      A.showToast('קובץ הגיבוי הורד (ללא מפתח API מטעמי אבטחה) ✓');
    });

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
          A.showToast('ממתין להשלמת הסנכרון מ-Firebase לפני טעינת גיבוי');
          e.target.value = '';
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var parsed = JSON.parse(reader.result);
            if (parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows)) {
              A.pushUndo('main', 'טעינת גיבוי JSON');
              var keepAi = S.appPayload && S.appPayload.aiSettings ? A.clone(S.appPayload.aiSettings) : null;
              S.appPayload = A.ensurePayloadIntegrity(parsed);
              if (keepAi && keepAi.apiKey && !S.appPayload.aiSettings.apiKey) {
                S.appPayload.aiSettings = keepAi;
              }
              if (A.syncGeminiLocalFromPayload) A.syncGeminiLocalFromPayload(S.appPayload);
              if (A.renderAll) A.renderAll();
              persistState();
              closeCloudModal();
              A.showToast('הגיבוי נטען בהצלחה ✓');
            } else {
              A.showToast('קובץ JSON לא תקין');
            }
          } catch (err) {
            A.showToast('שגיאה בקריאת קובץ JSON');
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
  A.setSaveStatus = setSaveStatus;
  A.persistState = persistState;
  A.refreshFromFirebaseServer = refreshFromFirebaseServer;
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

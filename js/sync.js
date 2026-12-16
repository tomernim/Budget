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

  function getClientId() {
    var cid = A.safeLocGet(C.CLIENT_ID_KEY);
    if (!cid) {
      cid = 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      A.safeLocSet(C.CLIENT_ID_KEY, cid);
    }
    return cid;
  }

  function updateHeaderConnectionSubtitle() {
    var sub = document.getElementById('headerSubtitle');
    var refreshBtn = document.getElementById('refreshCloudBtn');
    if (!sub) return;
    if (S.currentUser && S.fbDb) {
      var who = S.currentUser.displayName || S.currentUser.email || 'Google';
      sub.textContent = 'מסונכרן בזמן אמת ב-Firebase (' + who + ') · הסימולטור מבודד ואינו משנה את הדף הראשי';
      if (refreshBtn) refreshBtn.disabled = false;
    } else {
      sub.textContent = 'מצב מקומי בלבד (שמור בדפדפן) · ניתן להתחבר עם Google דרך ⚙️ הגדרות וגיבוי';
      if (refreshBtn) refreshBtn.disabled = true;
    }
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
    if (!S.fbDb || !uid) return null;
    return S.fbDb.collection('users').doc(uid).collection('budget').doc('main');
  }

  function detachFirestoreListener() {
    if (typeof S.firestoreUnsubscribe === 'function') {
      try { S.firestoreUnsubscribe(); } catch (e) {}
      S.firestoreUnsubscribe = null;
    }
  }

  function hasExistingLocalData() {
    try {
      var raw = A.safeLocGet(C.STORAGE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      return !!(parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows) && parsed.mainData.v2Rows.length > 0);
    } catch (e) {
      return false;
    }
  }

  function sanitizeForFirestore(payload) {
    return JSON.parse(JSON.stringify(payload));
  }

  function startFirestoreRealtimeSync(user) {
    detachFirestoreListener();
    var docRef = getUserBudgetDocRef(user.uid);
    if (!docRef) return;

    var isInitialSnapshot = true;
    setSaveStatus('saving', 'מתחבר ל-Firebase...');

    S.firestoreUnsubscribe = docRef.onSnapshot(
      function (snap) {
        if (!snap.exists) {
          isInitialSnapshot = false;
          if (hasExistingLocalData()) {
            persistState();
            A.showToast('הנתונים הקיימים שלך הועברו אוטומטית ל-Firebase ✓');
          } else {
            persistState();
          }
          setSaveStatus('saved', 'מחובר ל-Firebase');
          return;
        }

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
        if (!isInitialSnapshot && remoteToken && remoteToken === S.lastLocalSentToken) {
          setSaveStatus('saved');
          return;
        }

        var refocus = A.captureFocusedField();
        S.appPayload = A.ensurePayloadIntegrity(remote);
        A.safeLocSet(C.STORAGE_KEY, JSON.stringify(S.appPayload));
        if (A.renderAll) A.renderAll();
        A.restoreFocusedField(refocus);

        if (isInitialSnapshot) {
          isInitialSnapshot = false;
          setSaveStatus('saved', 'מסונכרן בזמן אמת');
        } else {
          setSaveStatus('saved', 'עודכן בזמן אמת');
          A.showToast('הנתונים עודכנו בזמן אמת ממכשיר אחר ✓');
        }
      },
      function (err) {
        var code = err && err.code ? err.code : '';
        if (code === 'permission-denied') {
          setSaveStatus('error', 'חסרה הרשאת Firestore (בדוק Security Rules)');
          A.showToast('שגיאת הרשאות ב-Firestore — ודא שפרסמת את ה-Security Rules');
        } else {
          setSaveStatus('error', 'שגיאת חיבור ל-Firebase (נשמר מקומית)');
        }
      }
    );
  }

  function persistState() {
    var payload = S.appPayload;
    var cid = getClientId();
    var nextRev = (Number(payload.syncRev) || 0) + 1;
    var tok = cid + ':' + nextRev;
    payload.updatedAt = new Date().toISOString();
    payload.syncClientId = cid;
    payload.syncRev = nextRev;
    payload.syncToken = tok;
    A.safeLocSet(C.STORAGE_KEY, JSON.stringify(payload));

    if (!isCloudConfigured()) {
      setSaveStatus('saved');
      return;
    }

    S.lastLocalSentToken = tok;
    setSaveStatus('saving', 'שומר ב-Firebase...');
    if (S.cloudSaveTimer) clearTimeout(S.cloudSaveTimer);

    S.cloudSaveTimer = setTimeout(function () {
      S.cloudSaveTimer = null;
      var docRef = getUserBudgetDocRef(S.currentUser && S.currentUser.uid);
      if (!docRef) return;

      var snapshotToSend = sanitizeForFirestore(S.appPayload);
      S.isCloudRequestInFlight = true;
      docRef.set(snapshotToSend)
        .then(function () {
          S.isCloudRequestInFlight = false;
          setSaveStatus('saved');
        })
        .catch(function (err) {
          S.isCloudRequestInFlight = false;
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
    var docRef = getUserBudgetDocRef(S.currentUser.uid);
    if (!docRef) return;
    setSaveStatus('saving', 'מרענן מ-Firebase...');
    docRef.get({ source: 'server' })
      .then(function (snap) {
        if (snap.exists) {
          var remote = snap.data();
          if (remote && remote.mainData && Array.isArray(remote.mainData.v2Rows)) {
            S.appPayload = A.ensurePayloadIntegrity(remote);
            A.safeLocSet(C.STORAGE_KEY, JSON.stringify(S.appPayload));
            if (A.renderAll) A.renderAll();
          }
        }
        setSaveStatus('saved', 'מסונכרן מול Firebase');
        A.showToast('הנתונים מסונכרנים מול Firebase ✓');
      })
      .catch(function () {
        setSaveStatus('saved', 'נטען מקומית (אין חיבור)');
        A.showToast('אין חיבור לשרת — מוצגים נתונים מקומיים');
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
      setLockError('Firebase עדיין לא מוגדר. הדבק את ה-firebaseConfig או פעל לפי ההוראות.');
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
    S.currentUser = null;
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

  function initFirebaseIfConfigured() {
    var cfg = getFirebaseConfig();
    if (!cfg || typeof window.firebase === 'undefined') {
      return false;
    }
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

      S.fbAuth.onAuthStateChanged(function (user) {
        S.currentUser = user || null;
        if (user) {
          A.safeLocDel(C.LOCAL_ONLY_KEY);
          A.safeSessDel(C.LOCAL_ONLY_KEY);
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

  window.addEventListener('beforeunload', function (e) {
    if (S.cloudSaveTimer !== null || S.isCloudRequestInFlight) {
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
    if (A.switchTab) A.switchTab('main');
    if (!isCloudConfigured()) {
      setSaveStatus('saved', 'מצב מקומי');
    }
  }

  // ==================== CSV EXPORT & SETTINGS/BACKUP HANDLERS ====================
  function exportBudgetCsv() {
    var m = S.appPayload.mainData;
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var d = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var csv = '\uFEFFחודש,הכנסות צפויות,הלוואה נכנסת,הפרשה להשקעה,הוצאות מיוחדות,הוצאות שוטפות,הלוואה יוצאת,תזרים נטו,כסף בחשבון בסוף החודש,פירוט והערות הכנסות,פירוט והערות הוצאות שוטפות,פירוט והערות הוצאות מיוחדות\n';
    d.rows.forEach(function (r) {
      var incNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[0]).replace(/"/g, '""');
      var ongNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[1]).replace(/"/g, '""');
      var specNote = A.getCategoryPreviewText(r, C.NOTE_CATEGORIES[2]).replace(/"/g, '""');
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
    URL.revokeObjectURL(url);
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
      A.safeLocSet(C.FIREBASE_CFG_STORAGE_KEY, JSON.stringify(parsed));
      setLockError('');
      if (initFirebaseIfConfigured()) {
        showLockScreen();
        A.showToast('הגדרות Firebase נשמרו — לחץ התחבר עם Google ✓');
      }
    });

    document.getElementById('lockLocalOnlyBtn').addEventListener('click', function () {
      A.safeSessSet(C.LOCAL_ONLY_KEY, '1');
      A.safeLocSet(C.LOCAL_ONLY_KEY, '1');
      unlockAndStartApp();
      A.showToast('נפתח במצב מקומי בלבד');
    });

    document.getElementById('refreshCloudBtn').addEventListener('click', refreshFromFirebaseServer);
    document.getElementById('lockNowBtn').addEventListener('click', signOutFromFirebase);
    document.getElementById('exportCsvBtn').addEventListener('click', exportBudgetCsv);

    // Settings / Account / Backup Modal
    document.getElementById('cloudModalBtn').addEventListener('click', function () {
      renderAccountProfileInModal();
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
            S.appPayload = A.ensurePayloadIntegrity(remote);
            if (A.renderAll) A.renderAll();
            persistState();
            document.getElementById('cloudModal').classList.add('hidden');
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
      var blob = new Blob([JSON.stringify(S.appPayload, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'budget_backup_' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      URL.revokeObjectURL(url);
      A.showToast('קובץ הגיבוי הורד ✓');
    });

    document.getElementById('uploadJsonBackupInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(reader.result);
          if (parsed && parsed.mainData && Array.isArray(parsed.mainData.v2Rows)) {
            A.pushUndo('main', 'טעינת גיבוי JSON');
            S.appPayload = A.ensurePayloadIntegrity(parsed);
            if (A.renderAll) A.renderAll();
            persistState();
            document.getElementById('cloudModal').classList.add('hidden');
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
  A.renderAccountProfileInModal = renderAccountProfileInModal;
  A.showLockScreen = showLockScreen;
  A.unlockAndStartApp = unlockAndStartApp;
  A.setLockError = setLockError;
  A.exportBudgetCsv = exportBudgetCsv;
  A.setupSyncAndSettingsHandlers = setupSyncAndSettingsHandlers;
})();

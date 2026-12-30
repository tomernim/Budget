(function () {
  'use strict';

  var A = window.BudgetApp = window.BudgetApp || {};

  var SDK_VERSION = '13.4.0';
  var SDK_URLS = {
    app: 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/firebase-app.js',
    ai: 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/firebase-ai.js',
    appCheck: 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/firebase-app-check.js'
  };
  var APP_NAME = 'budget-ai';

  var aiServicePromise = null;
  var appCheckInitialized = false;
  var appCheckSkippedLogged = false;

  function getConfig() {
    var cfg = (A.getFirebaseConfig && typeof A.getFirebaseConfig === 'function')
      ? A.getFirebaseConfig()
      : window.FIREBASE_CONFIG;
    if (cfg && typeof cfg === 'object' && cfg.apiKey && cfg.projectId) {
      return cfg;
    }
    return null;
  }

  function getAppCheckSiteKey() {
    return typeof window.BUDGET_APPCHECK_SITE_KEY === 'string'
      ? window.BUDGET_APPCHECK_SITE_KEY.trim()
      : '';
  }

  function isAppCheckConfigured() {
    return !!getAppCheckSiteKey();
  }

  function normalizeSchemaForAiLogic(schema) {
    if (!schema || typeof schema !== 'object') return schema;
    if (Array.isArray(schema)) {
      return schema.map(normalizeSchemaForAiLogic);
    }
    var out = {};
    var keys = Object.keys(schema);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var val = schema[k];
      if (k === 'type' && typeof val === 'string') {
        out.type = val.toLowerCase();
      } else if (k === 'properties' && val && typeof val === 'object' && !Array.isArray(val)) {
        var props = {};
        var propKeys = Object.keys(val);
        for (var j = 0; j < propKeys.length; j++) {
          var pk = propKeys[j];
          props[pk] = normalizeSchemaForAiLogic(val[pk]);
        }
        out.properties = props;
      } else if (k === 'items') {
        out.items = normalizeSchemaForAiLogic(val);
      } else if (Array.isArray(val)) {
        out[k] = val.slice();
      } else if (val && typeof val === 'object') {
        out[k] = normalizeSchemaForAiLogic(val);
      } else {
        out[k] = val;
      }
    }
    return out;
  }

  function makeFriendlyError(code, message, extra) {
    var err = new Error(message);
    err.code = code;
    if (extra && typeof extra === 'object') {
      var keys = Object.keys(extra);
      for (var i = 0; i < keys.length; i++) {
        err[keys[i]] = extra[keys[i]];
      }
    }
    return err;
  }

  function extractStatusCode(err) {
    if (!err) return 0;
    if (typeof err.status === 'number' && err.status > 0) return err.status;
    if (err.customErrorData && typeof err.customErrorData.status === 'number' && err.customErrorData.status > 0) {
      return err.customErrorData.status;
    }
    var msg = String(err.message || '');
    var m = msg.match(/\[(\d{3})\b/);
    if (m && m[1]) {
      var parsed = Number(m[1]);
      if (parsed >= 100 && parsed <= 599) return parsed;
    }
    return 0;
  }

  function classifyAiLogicError(err, ctx) {
    ctx = ctx || {};
    if (err && (err.aborted || err.code === 'ABORTED' || err.name === 'AbortError')) {
      if (ctx.timedOut) {
        return makeFriendlyError(
          'TIMEOUT',
          'הקריאה ל-Gemini ארכה זמן רב מדי (פג תוקף) — נסה שוב.',
          { status: 408 }
        );
      }
      return makeFriendlyError('ABORTED', 'הבקשה בוטלה', { aborted: true });
    }

    if (ctx.timedOut || (err && err.code === 'TIMEOUT')) {
      return makeFriendlyError(
        'TIMEOUT',
        'הקריאה ל-Gemini ארכה זמן רב מדי (פג תוקף) — נסה שוב.',
        { status: 408 }
      );
    }

    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[Budget AI]', err);
    }

    var code = String((err && err.code) || '').toLowerCase();
    var status = extractStatusCode(err);
    var rawMessage = String((err && (err.rawMessage || err.message)) || '');
    var lower = rawMessage.toLowerCase();

    if (code === 'no_firebase_config') {
      return makeFriendlyError(
        'NO_FIREBASE_CONFIG',
        'הגדרות Firebase חסרות — לא ניתן להתחבר ל-AI כרגע. כל החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { nonRetryable: true }
      );
    }

    if (
      code.indexOf('app-check') >= 0 ||
      code.indexOf('appcheck') >= 0 ||
      lower.indexOf('app check') >= 0 ||
      lower.indexOf('app-check') >= 0 ||
      lower.indexOf('recaptcha') >= 0 ||
      lower.indexOf('attestation') >= 0
    ) {
      return makeFriendlyError(
        'APP_CHECK_ERROR',
        'אימות האבטחה (App Check) חסם את הבקשה ל-AI. ודא שהגדרות App Check ו-AI Logic תקינות בקונסולת Firebase — כל החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: status || 403, nonRetryable: true }
      );
    }

    if (
      code.indexOf('api-not-enabled') >= 0 ||
      code.indexOf('service_disabled') >= 0 ||
      status === 401 ||
      status === 403 ||
      lower.indexOf('api-not-enabled') >= 0 ||
      lower.indexOf('service_disabled') >= 0 ||
      lower.indexOf('not enabled') >= 0 ||
      lower.indexOf('has not been used') >= 0 ||
      lower.indexOf('permission denied') >= 0 ||
      lower.indexOf('permission_denied') >= 0 ||
      lower.indexOf('firebasevertexai') >= 0 && lower.indexOf('disabled') >= 0
    ) {
      return makeFriendlyError(
        'AI_NOT_ENABLED',
        'שירות ה-AI (Firebase AI Logic) עדיין לא הופעל בפרויקט Firebase. יש להפעיל את AI Logic בקונסולת Firebase כדי להשתמש ב-Gemini — כל החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: status || 403, nonRetryable: true }
      );
    }

    if (
      status === 429 ||
      code.indexOf('quota') >= 0 ||
      code.indexOf('resource-exhausted') >= 0 ||
      lower.indexOf('quota') >= 0 ||
      lower.indexOf('rate limit') >= 0 ||
      lower.indexOf('resource_exhausted') >= 0
    ) {
      return makeFriendlyError(
        'RATE_LIMIT',
        'הגעת זמנית למגבלת הקצב של Gemini — המתן כדקה ונסה שוב. החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: 429 }
      );
    }

    if (status === 400) {
      return makeFriendlyError(
        'INVALID_ARGUMENT',
        'המודל לא הצליח לעבד את הבקשה כרגע — נסה שוב או החלף מודל בהגדרות. החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: 400, rawMessage: rawMessage }
      );
    }

    if (status === 404 || lower.indexOf('not found') >= 0) {
      return makeFriendlyError(
        'MODEL_NOT_FOUND',
        'המודל שנבחר אינו זמין כרגע ב-Firebase AI Logic — נסה לבחור מודל אחר בהגדרות.',
        { status: 404 }
      );
    }

    if (status >= 500 && status <= 599) {
      return makeFriendlyError(
        'SERVER_ERROR',
        'שרתי Gemini עמוסים כרגע — נסה שוב בעוד כמה שניות. החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: status }
      );
    }

    if (
      code.indexOf('fetch-error') >= 0 ||
      code.indexOf('network') >= 0 ||
      lower.indexOf('failed to fetch') >= 0 ||
      lower.indexOf('dynamically imported module') >= 0 ||
      lower.indexOf('error loading dynamically') >= 0 ||
      lower.indexOf('networkerror') >= 0 ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    ) {
      return makeFriendlyError(
        'NETWORK_ERROR',
        'אין חיבור לשירות ה-AI (בדוק את האינטרנט או אם AI Logic הופעל בקונסולת Firebase) — החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { status: 0 }
      );
    }

    return makeFriendlyError(
      'AI_ERROR',
      'שירות ה-AI אינו זמין כרגע (ייתכן שיש להפעיל את AI Logic בקונסולת Firebase) — כל החישובים המקומיים ממשיכים לעבוד כרגיל.',
      { status: status }
    );
  }

  function ensureAiService() {
    if (aiServicePromise) return aiServicePromise;

    var cfg = getConfig();
    if (!cfg) {
      return Promise.reject(makeFriendlyError(
        'NO_FIREBASE_CONFIG',
        'הגדרות Firebase חסרות — לא ניתן להתחבר ל-AI כרגע. כל החישובים המקומיים ממשיכים לעבוד כרגיל.',
        { nonRetryable: true }
      ));
    }

    aiServicePromise = Promise.all([
      import(SDK_URLS.app),
      import(SDK_URLS.ai)
    ]).then(function (mods) {
      var appMod = mods[0];
      var aiMod = mods[1];

      var apps = (typeof appMod.getApps === 'function') ? appMod.getApps() : [];
      var aiApp = null;
      for (var i = 0; i < apps.length; i++) {
        if (apps[i] && apps[i].name === APP_NAME) {
          aiApp = apps[i];
          break;
        }
      }
      if (!aiApp) {
        aiApp = appMod.initializeApp(cfg, APP_NAME);
      }

      var siteKey = getAppCheckSiteKey();
      var appCheckStep = Promise.resolve();
      if (siteKey && !appCheckInitialized) {
        appCheckStep = import(SDK_URLS.appCheck).then(function (appCheckMod) {
          if (appCheckInitialized) return;
          appCheckMod.initializeAppCheck(aiApp, {
            provider: new appCheckMod.ReCaptchaEnterpriseProvider(siteKey),
            isTokenAutoRefreshEnabled: true
          });
          appCheckInitialized = true;
        }).catch(function (acErr) {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[Budget AI] App Check initialization failed:', acErr);
          }
        });
      } else if (!siteKey && !appCheckSkippedLogged) {
        appCheckSkippedLogged = true;
        if (typeof console !== 'undefined' && typeof console.info === 'function') {
          console.info('[Budget AI] App Check site key not configured (window.BUDGET_APPCHECK_SITE_KEY is empty); skipping App Check init.');
        }
      }

      return appCheckStep.then(function () {
        var backend = new aiMod.GoogleAIBackend();
        var ai = aiMod.getAI(aiApp, { backend: backend });
        return { appMod: appMod, aiMod: aiMod, app: aiApp, ai: ai };
      });
    }).catch(function (err) {
      aiServicePromise = null;
      throw err;
    });

    return aiServicePromise;
  }

  function cloneGenerationConfig(genConfig) {
    if (!genConfig || typeof genConfig !== 'object') return null;
    var out = {};
    var keys = Object.keys(genConfig);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var val = genConfig[k];
      if (k === 'responseSchema' && val) {
        out.responseSchema = normalizeSchemaForAiLogic(val);
      } else if (k === 'thinkingConfig' && val && typeof val === 'object') {
        var tc = {};
        var tcKeys = Object.keys(val);
        for (var j = 0; j < tcKeys.length; j++) {
          var tk = tcKeys[j];
          tc[tk] = (tk === 'thinkingLevel' && typeof val[tk] === 'string')
            ? val[tk].toUpperCase()
            : val[tk];
        }
        out.thinkingConfig = tc;
      } else {
        out[k] = val;
      }
    }
    return out;
  }

  function generateContent(params, reqOpts) {
    params = params || {};
    reqOpts = reqOpts || {};
    var timeoutMs = Number(reqOpts.timeoutMs) > 0 ? Number(reqOpts.timeoutMs) : 45000;
    var extSignal = reqOpts.signal || null;

    if (extSignal && extSignal.aborted) {
      return Promise.reject(makeFriendlyError('ABORTED', 'הבקשה בוטלה', { aborted: true }));
    }

    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timedOut = false;
    var timer = null;
    var onExtAbort = null;

    if (ctrl) {
      timer = setTimeout(function () {
        timedOut = true;
        try { ctrl.abort(); } catch (e) {}
      }, timeoutMs);
      if (extSignal && typeof extSignal.addEventListener === 'function') {
        onExtAbort = function () {
          try { ctrl.abort(); } catch (e) {}
        };
        extSignal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    function cleanup() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (extSignal && onExtAbort && typeof extSignal.removeEventListener === 'function') {
        try { extSignal.removeEventListener('abort', onExtAbort); } catch (e) {}
        onExtAbort = null;
      }
    }

    return ensureAiService().then(function (svc) {
      if (ctrl && ctrl.signal && ctrl.signal.aborted) {
        throw makeFriendlyError(
          timedOut ? 'TIMEOUT' : 'ABORTED',
          timedOut ? 'הקריאה ל-Gemini ארכה זמן רב מדי (פג תוקף) — נסה שוב.' : 'הבקשה בוטלה',
          timedOut ? { status: 408 } : { aborted: true }
        );
      }
      var modelParams = { model: params.model };
      var genCfg = cloneGenerationConfig(params.generationConfig);
      if (genCfg) modelParams.generationConfig = genCfg;
      if (params.systemInstruction) {
        modelParams.systemInstruction = String(params.systemInstruction);
      }
      var model = svc.aiMod.getGenerativeModel(svc.ai, modelParams);
      var callOpts = ctrl ? { signal: ctrl.signal } : undefined;
      return model.generateContent({ contents: params.contents }, callOpts);
    }).then(function (result) {
      cleanup();
      return (result && result.response) ? result.response : result;
    }, function (err) {
      var wasTimedOut = timedOut;
      cleanup();
      throw classifyAiLogicError(err, { timedOut: wasTimedOut });
    });
  }

  A.aiLogic = {
    SDK_VERSION: SDK_VERSION,
    SDK_URLS: SDK_URLS,
    APP_NAME: APP_NAME,
    isAppCheckConfigured: isAppCheckConfigured,
    ensureAiService: ensureAiService,
    generateContent: generateContent,
    classifyAiLogicError: classifyAiLogicError,
    normalizeSchemaForAiLogic: normalizeSchemaForAiLogic
  };
})();

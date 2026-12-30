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
    if (err.customData && typeof err.customData.httpStatus === 'number' && err.customData.httpStatus > 0) {
      return err.customData.httpStatus;
    }
    var msg = String(err.message || '');
    var m = msg.match(/\[(\d{3})\b/) || msg.match(/\bHTTP status:\s*(\d{3})\b/i);
    if (m && m[1]) {
      var parsed = Number(m[1]);
      if (parsed >= 100 && parsed <= 599) return parsed;
    }
    return 0;
  }

  function sanitizeErrorText(text) {
    if (!text) return '';
    var out = String(text);

    var cfg = getConfig();
    if (cfg && typeof cfg.apiKey === 'string' && cfg.apiKey.length >= 8) {
      out = out.split(cfg.apiKey).join('[REDACTED]');
    }
    var siteKey = getAppCheckSiteKey();
    if (siteKey && siteKey.length >= 8) {
      out = out.split(siteKey).join('[REDACTED]');
    }

    out = out.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]');
    out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?/g, '[REDACTED]');
    out = out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]');
    out = out.replace(/\b6L[0-9A-Za-z_-]{30,}\b/g, '[REDACTED]');
    out = out.replace(/\bya29\.[0-9A-Za-z_.-]+/g, '[REDACTED]');

    out = out.replace(/([?&])(api[_-]?key|key|access[_-]?token|id[_-]?token|app[_-]?check[_-]?token|refresh[_-]?token|token|secret|sig|signature)=([^&#\s"')\]]+)/gi, '$1$2=[REDACTED]');
    out = out.replace(/\b(api[_-]?key|access[_-]?token|id[_-]?token|app[_-]?check[_-]?token|appchecktoken|refresh[_-]?token|x-firebase-appcheck|authorization|secret)(\s*["']?\s*[:=]\s*["']?)([^"'\s,;}\]]+)/gi, '$1$2[REDACTED]');
    out = out.replace(/\b(key|token)(\s*["']?\s*[:=]\s*["']?)(?!(?:invalid|missing|expired|required|blocked|null|none|empty)\b)([A-Za-z0-9._~+\/-]{8,})/gi, '$1$2[REDACTED]');
    out = out.replace(/\b(?![A-Z0-9_]+\b)(?![A-Za-z]+\b)[A-Za-z0-9_-]{32,}\b/g, '[REDACTED]');

    return out.replace(/\s+/g, ' ').trim();
  }

  function formatSanitizedErrorDetail(err, status) {
    if (!err && !status) return '';
    var rawCode = (err && typeof err === 'object' && err.code) ? String(err.code).trim() : '';
    var rawMsg = typeof err === 'string'
      ? err
      : String((err && (err.rawMessage || err.message)) || '');

    var reason = '';
    var details = err && err.customErrorData && err.customErrorData.errorDetails;
    if (Array.isArray(details)) {
      for (var i = 0; i < details.length; i++) {
        if (details[i] && typeof details[i].reason === 'string' && details[i].reason.trim()) {
          reason = details[i].reason.trim();
          break;
        }
      }
    }
    if (!reason && rawMsg) {
      var rm = rawMsg.match(/"reason"\s*:\s*"([^"]+)"/);
      if (rm && rm[1]) reason = rm[1].trim();
    }

    var msg = rawMsg.replace(/\s+/g, ' ').trim();
    msg = msg.replace(/^FirebaseError:\s*/i, '');
    msg = msg.replace(/^(?:AI:\s*)?Error fetching from https?:\/\/\S+?:\s+/i, '');
    msg = msg.replace(/^AI:\s+/, '');

    var displayCode = rawCode;
    var tailCodeMatch = msg.match(/\s*\(([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+)\)\.?\s*$/);
    if (tailCodeMatch && tailCodeMatch[1]) {
      var tailCode = tailCodeMatch[1];
      var tailLower = tailCode.toLowerCase();
      var rawLower = rawCode.toLowerCase();
      if (!rawCode && tailCode.indexOf('/') >= 0) {
        displayCode = tailCode;
        msg = msg.slice(0, msg.length - tailCodeMatch[0].length).trim();
      } else if (rawCode && (tailLower === rawLower || tailLower.slice(-(rawLower.length + 1)) === '/' + rawLower)) {
        displayCode = tailCode;
        msg = msg.slice(0, msg.length - tailCodeMatch[0].length).trim();
      }
    }

    if (status > 0) {
      msg = msg.replace(/^\[\d{3}[^\]]*\]\s*/, '').trim();
    }

    if (reason) {
      var strippedJson = msg.replace(/\s*\[\{"@type"\s*:\s*"type\.googleapis\.com\/.*\}\]\s*$/, '').trim();
      if (strippedJson) {
        msg = strippedJson;
      }
    } else {
      msg = msg.replace(/"@type"\s*:\s*"type\.googleapis\.com\/([^"]+)"\s*,?\s*/g, '"$1", ');
    }

    var origErrMsg = err && err.customData && typeof err.customData.originalErrorMessage === 'string'
      ? err.customData.originalErrorMessage.trim()
      : '';
    if (origErrMsg && msg.indexOf(origErrMsg) < 0) {
      msg = msg ? (msg + ' [' + origErrMsg + ']') : origErrMsg;
    }
    var causeMsg = err && err.cause && err.cause.message
      ? String(err.cause.message).trim()
      : '';
    if (causeMsg && msg.indexOf(causeMsg) < 0) {
      msg = msg ? (msg + ' [cause: ' + causeMsg + ']') : causeMsg;
    }

    var tags = [];
    if (status > 0) tags.push(String(status));
    if (displayCode) tags.push(displayCode);
    if (reason && (!displayCode || displayCode.indexOf(reason) < 0) && msg.indexOf(reason) < 0) {
      tags.push(reason);
    }

    var prefix = tags.join(' | ');
    var combined = (prefix && msg) ? (prefix + ': ' + msg) : (msg || prefix);
    var sanitized = sanitizeErrorText(combined);
    if (!sanitized) return '';
    if (sanitized.length > 200) {
      sanitized = sanitized.slice(0, 197).replace(/\s+$/, '') + '...';
    }
    return sanitized;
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

    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[Budget AI]', err);
    }

    var code = String((err && err.code) || '').toLowerCase();
    var status = extractStatusCode(err);
    var rawMessage = typeof err === 'string'
      ? err
      : String((err && (err.rawMessage || err.message)) || '');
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
      var appCheckDetail = formatSanitizedErrorDetail(err, status);
      return makeFriendlyError(
        'APP_CHECK_ERROR',
        'אימות האבטחה (App Check) חסם את הבקשה ל-AI. ודא שהגדרות App Check ו-AI Logic תקינות בקונסולת Firebase — כל החישובים המקומיים ממשיכים לעבוד כרגיל.' + (appCheckDetail ? ' (' + appCheckDetail + ')' : ''),
        { status: status || 403, nonRetryable: true }
      );
    }

    if (
      code.indexOf('api-not-enabled') >= 0 ||
      code.indexOf('service_disabled') >= 0 ||
      code.indexOf('permission-denied') >= 0 ||
      code.indexOf('unauthenticated') >= 0 ||
      status === 401 ||
      status === 403 ||
      lower.indexOf('api-not-enabled') >= 0 ||
      lower.indexOf('service_disabled') >= 0 ||
      lower.indexOf('not enabled') >= 0 ||
      lower.indexOf('has not been used') >= 0 ||
      lower.indexOf('permission denied') >= 0 ||
      lower.indexOf('permission_denied') >= 0 ||
      lower.indexOf('unauthenticated') >= 0 ||
      lower.indexOf('unauthorized') >= 0 ||
      lower.indexOf('firebasevertexai') >= 0 && lower.indexOf('disabled') >= 0
    ) {
      var authDetail = formatSanitizedErrorDetail(err, status);
      return makeFriendlyError(
        'AI_NOT_ENABLED',
        'שירות ה-AI (Firebase AI Logic) עדיין לא הופעל בפרויקט Firebase. יש להפעיל את AI Logic בקונסולת Firebase כדי להשתמש ב-Gemini — כל החישובים המקומיים ממשיכים לעבוד כרגיל.' + (authDetail ? ' (' + authDetail + ')' : ''),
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
      var resp = (result && result.response) ? result.response : result;
      try {
        if (A.recordAiUsage && typeof A.recordAiUsage === 'function') {
          var usageMeta = (resp && resp.usageMetadata) || (result && result.usageMetadata) || null;
          A.recordAiUsage(params.model, usageMeta);
        }
      } catch (uErr) {}
      return resp;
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

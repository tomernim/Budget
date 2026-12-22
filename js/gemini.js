(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  var DEFAULT_MODEL = 'gemini-helium';
  var FALLBACK_MODEL = 'gemini-3.5-flash-lite';
  var AVAILABLE_MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium — חכם ומהיר (מומלץ · חינמי)' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite — מהיר במיוחד (חינמי)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash — מאוזן' }
  ];

  // ==================== API KEY & MODEL MANAGEMENT ====================
  function getGeminiApiKey() {
    var synced = S.appPayload && S.appPayload.aiSettings && typeof S.appPayload.aiSettings.apiKey === 'string'
      ? S.appPayload.aiSettings.apiKey.trim()
      : '';
    if (synced) return synced;
    var local = A.safeLocGet(C.GEMINI_KEY_STORAGE);
    return local ? String(local).trim() : '';
  }

  function getGeminiModel() {
    var synced = S.appPayload && S.appPayload.aiSettings && typeof S.appPayload.aiSettings.model === 'string'
      ? S.appPayload.aiSettings.model.trim()
      : '';
    if (synced) return synced;
    var local = A.safeLocGet(C.GEMINI_MODEL_STORAGE);
    return (local && String(local).trim()) ? String(local).trim() : DEFAULT_MODEL;
  }

  function hasGeminiApiKey() {
    return !!getGeminiApiKey();
  }

  function syncGeminiLocalFromPayload(payload) {
    if (!payload || !payload.aiSettings || typeof payload.aiSettings !== 'object') return;
    var k = typeof payload.aiSettings.apiKey === 'string' ? payload.aiSettings.apiKey.trim() : '';
    var m = typeof payload.aiSettings.model === 'string' ? payload.aiSettings.model.trim() : '';
    if (k) A.safeLocSet(C.GEMINI_KEY_STORAGE, k);
    if (m) A.safeLocSet(C.GEMINI_MODEL_STORAGE, m);
  }

  function saveGeminiSettings(apiKey, model) {
    A.ensurePayloadIntegrity(S.appPayload);
    var cleanKey = String(apiKey || '').trim();
    var cleanModel = String(model || '').trim() || DEFAULT_MODEL;

    S.appPayload.aiSettings = {
      apiKey: cleanKey,
      model: cleanModel
    };

    if (cleanKey) A.safeLocSet(C.GEMINI_KEY_STORAGE, cleanKey);
    else A.safeLocDel(C.GEMINI_KEY_STORAGE);
    A.safeLocSet(C.GEMINI_MODEL_STORAGE, cleanModel);

    if (A.persistState) A.persistState();
    renderGeminiSettingsInModal();
    if (A.renderAll) A.renderAll();
  }

  function renderGeminiSettingsInModal() {
    var keyInp = document.getElementById('geminiApiKeyInput');
    var modelSel = document.getElementById('geminiModelSelect');
    var statusEl = document.getElementById('geminiStatusBadge');
    var clearBtn = document.getElementById('clearGeminiKeyBtn');

    var curKey = getGeminiApiKey();
    var curModel = getGeminiModel();

    if (keyInp) keyInp.value = curKey;
    if (modelSel) {
      var exists = AVAILABLE_MODELS.some(function (m) { return m.id === curModel; });
      modelSel.innerHTML = AVAILABLE_MODELS.map(function (m) {
        return '<option value="' + A.esc(m.id) + '"' + (m.id === curModel ? ' selected' : '') + '>' + A.esc(m.label) + '</option>';
      }).join('') + (!exists ? ('<option value="' + A.esc(curModel) + '" selected>' + A.esc(curModel) + '</option>') : '');
    }
    if (statusEl) {
      if (curKey) {
        var masked = curKey.length > 8 ? (curKey.slice(0, 4) + '•••' + curKey.slice(-4)) : '••••';
        statusEl.textContent = '✓ מפתח מחובר (' + masked + ')';
        statusEl.className = 'insight-pill is-good';
      } else {
        statusEl.textContent = 'לא מוגדר';
        statusEl.className = 'insight-pill is-neutral';
      }
    }
    if (clearBtn) clearBtn.classList.toggle('hidden', !curKey);
  }

  function openGeminiSettingsModal() {
    var cloudBtn = document.getElementById('cloudModalBtn');
    if (cloudBtn) {
      cloudBtn.click();
    } else {
      var modal = document.getElementById('cloudModal');
      if (modal) modal.classList.remove('hidden');
      renderGeminiSettingsInModal();
    }
    setTimeout(function () {
      var sec = document.getElementById('geminiSettingsSection');
      var inp = document.getElementById('geminiApiKeyInput');
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (inp) inp.focus();
    }, 80);
  }

  // ==================== DETERMINISTIC HASH & BUDGET CONTEXT ====================
  function hashString(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    }
    return 'h' + (h >>> 0).toString(36);
  }

  function buildBudgetAiContext() {
    A.ensurePayloadIntegrity(S.appPayload);
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var series = A.computeSeries(m.v2StartBalance, rows, novAdj, m.v2Loans);
    var curIdx = A.findCurrentMonthIndex(series.rows);
    var cushion = Math.max(0, Number(m.v2SafetyCushion) || 0);
    var now = new Date();
    var currentHebrewMonth = (C.HEBREW_MONTHS && C.HEBREW_MONTHS[now.getMonth()]) || '';

    var futureRows = (curIdx >= 0 && curIdx < series.rows.length)
      ? series.rows.slice(curIdx)
      : series.rows.slice();
    var minFuture = futureRows.length ? futureRows[0] : null;
    futureRows.forEach(function (r) {
      if (!minFuture || r.endBalance < minFuture.endBalance) minFuture = r;
    });

    var rowCount = Math.max(1, series.rows.length);
    var openRowsCount = series.rows.filter(function (r) { return !r.locked; }).length;
    var curBalance = (curIdx >= 0 && series.rows[curIdx])
      ? series.rows[curIdx].endBalance
      : series.endBalance;

    // Closed-month spending category averages (if user filled categories in Month Close)
    var spendCats = C.SPEND_CATEGORIES || [];
    var catTotals = {};
    spendCats.forEach(function (c) { catTotals[c.key] = { amt: 0, pct: 0 }; });
    var catClosedCount = 0;
    var catBaseSum = 0;

    var monthsOut = series.rows.map(function (r) {
      var orig = rows[r.origIdx] || {};
      var bd = A.getRowCategoryBreakdown ? A.getRowCategoryBreakdown(orig) : null;
      if (bd) {
        catClosedCount++;
        catBaseSum += bd.baseAmount;
        spendCats.forEach(function (c) {
          catTotals[c.key].amt += (bd.amounts[c.key] || 0);
          catTotals[c.key].pct += (bd.pcts[c.key] || 0);
        });
      }

      var incNote = A.getCategoryPreviewText ? A.getCategoryPreviewText(orig, C.NOTE_CATEGORIES[0]) : '';
      var ongNote = A.getCategoryPreviewText ? A.getCategoryPreviewText(orig, C.NOTE_CATEGORIES[1]) : '';
      var specNote = A.getCategoryPreviewText ? A.getCategoryPreviewText(orig, C.NOTE_CATEGORIES[2]) : '';
      var notesObj = {};
      if (incNote) notesObj.income = incNote;
      if (ongNote) notesObj.ongoing = ongNote;
      if (specNote) notesObj.special = specNote;

      var item = {
        idx: r.origIdx,
        id: r.id,
        month: r.month,
        locked: !!r.locked,
        closedViaBank: !!(orig.bankCloseMeta),
        income: r.income,
        invest: r.invest,
        investPct: r.investPct,
        ongoing: r.ongoing,
        special: r.special,
        loanReturn: r.loanReturn,
        loanGiven: r.loanGiven,
        net: r.net,
        netWithInvest: r.netWithInvest,
        endBalance: r.endBalance
      };
      if (Object.keys(notesObj).length) item.notes = notesObj;
      if (orig.bankCloseMeta && typeof orig.bankCloseMeta.ongoingDelta === 'number') {
        item.vsPlannedDelta = orig.bankCloseMeta.ongoingDelta;
      }
      if (orig.bankCloseMeta && typeof orig.bankCloseMeta.pendingCc === 'number' && orig.bankCloseMeta.pendingCc > 0) {
        item.creditCard = orig.bankCloseMeta.pendingCc;
      }
      if (bd) {
        var catCompact = {};
        spendCats.forEach(function (c) {
          if (bd.pcts[c.key] > 0) {
            catCompact[c.label] = { pct: bd.pcts[c.key], nis: bd.amounts[c.key] };
          }
        });
        item.categories = catCompact;
      }
      return item;
    });

    var closedCategoryStats = null;
    if (catClosedCount > 0) {
      closedCategoryStats = {
        closedMonthsCount: catClosedCount,
        avgMonthlyTrackedExpenses: Math.round(catBaseSum / catClosedCount),
        categories: spendCats.map(function (c) {
          var avgAmt = Math.round(catTotals[c.key].amt / catClosedCount);
          var weightedPct = catBaseSum > 0 ? A.roundPct1((catTotals[c.key].amt / catBaseSum) * 100) : 0;
          return {
            key: c.key,
            label: c.label,
            discretionary: !!c.discretionary,
            avgPct: weightedPct,
            avgMonthlyShekels: avgAmt
          };
        }).filter(function (x) { return x.avgPct > 0 || x.avgMonthlyShekels > 0; })
      };
    }

    var rowNameById = {};
    rows.forEach(function (r) { rowNameById[r.id] = r.month; });
    var openLoans = (m.v2Loans || []).filter(function (l) { return !l.repaid && Number(l.amount) > 0; }).map(function (l) {
      return {
        direction: l.direction === 'borrowed' ? 'borrowed_by_me' : 'lent_to_other',
        amount: Math.round(Number(l.amount) || 0),
        note: l.note || '',
        giveMonth: l.giveMonthId ? (rowNameById[l.giveMonthId] || '') : 'already_done',
        returnStartMonth: l.returnMonthId ? (rowNameById[l.returnMonthId] || '') : '',
        installments: Math.max(1, Number(l.installments) || 1)
      };
    });

    var gn = S.appPayload.generalNotes || { items: [], freeText: '' };
    var unscheduled = (gn.items || []).map(function (it) {
      return {
        kind: it.kind || 'note',
        text: it.text || '',
        amount: Number(it.amount) || 0
      };
    });

    var ctx = {
      todayIso: now.toISOString().slice(0, 10),
      currentYear: now.getFullYear(),
      currentHebrewMonth: currentHebrewMonth,
      currentMonthIdx: curIdx,
      currency: 'ILS (₪)',
      summary: {
        startBalance: Number(m.v2StartBalance) || 0,
        safetyCushion: cushion,
        currentMonthBalance: curBalance,
        minFutureBalance: minFuture ? minFuture.endBalance : series.endBalance,
        minFutureMonth: minFuture ? minFuture.month : '',
        endOfPlanBalance: series.endBalance,
        totalMonths: series.rows.length,
        openMonthsCount: openRowsCount,
        avgMonthlyIncome: Math.round(series.totalIncome / rowCount),
        avgMonthlyInvest: Math.round(series.totalInvest / rowCount),
        avgMonthlyOngoing: Math.round(series.totalOngoing / rowCount),
        avgMonthlySpecial: Math.round(series.totalSpecial / rowCount),
        totalInvestedInPlan: series.totalInvest
      },
      ongoingPresets: A.getOngoingPresets(m),
      months: monthsOut,
      closedCategoryStats: closedCategoryStats,
      openLoans: openLoans,
      generalNotes: {
        items: unscheduled,
        freeText: (gn.freeText || '').trim().slice(0, 600)
      }
    };

    // Stable hash ignoring todayIso clock noise so cache survives across days unless budget changed
    var hashBasis = JSON.stringify({
      s: ctx.summary,
      m: ctx.months,
      l: ctx.openLoans,
      g: ctx.generalNotes
    });

    return {
      context: ctx,
      series: series,
      curIdx: curIdx,
      safetyCushion: cushion,
      dataHash: hashString(hashBasis)
    };
  }

  // ==================== GEMINI REST API CLIENT ====================
  function extractJsonFromGeminiResponse(respJson) {
    var candidates = respJson && respJson.candidates;
    if (!Array.isArray(candidates) || !candidates.length) {
      var blockReason = respJson && respJson.promptFeedback && respJson.promptFeedback.blockReason;
      throw new Error(blockReason ? ('התגובה נחסמה על ידי Gemini (' + blockReason + ')') : 'לא התקבלה תשובה מ-Gemini');
    }
    var parts = (candidates[0].content && candidates[0].content.parts) || [];
    var textChunks = [];
    parts.forEach(function (p) {
      if (p && typeof p.text === 'string' && !p.thought) {
        textChunks.push(p.text);
      }
    });
    if (!textChunks.length) {
      parts.forEach(function (p) {
        if (p && typeof p.text === 'string') textChunks.push(p.text);
      });
    }
    var rawText = textChunks.join('').trim();
    if (!rawText) throw new Error('תשובת Gemini הגיעה ריקה');

    // Clean optional markdown code fences
    rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(rawText);
    } catch (e) {
      // Last-resort JSON object extraction
      var firstBrace = rawText.indexOf('{');
      var lastBrace = rawText.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
      }
      throw new Error('לא הצלחנו לפענח את תשובת ה-JSON מ-Gemini — נסה שוב');
    }
  }

  function mapGeminiHttpError(status, errMsg) {
    var lower = String(errMsg || '').toLowerCase();
    if (status === 401 || status === 403 || lower.indexOf('api key not valid') >= 0 || lower.indexOf('api_key_invalid') >= 0) {
      return 'מפתח ה-Gemini API אינו תקין או שאין לו הרשאה — בדוק את המפתח בהגדרות';
    }
    if (status === 429 || lower.indexOf('quota') >= 0 || lower.indexOf('rate limit') >= 0 || lower.indexOf('resource_exhausted') >= 0) {
      return 'הגעת זמנית למגבלת הקצב החינמית של Gemini — המתן כדקה ונסה שוב';
    }
    if (status === 404) {
      return 'המודל שנבחר אינו זמין כרגע עבור המפתח הזה';
    }
    if (status >= 500) {
      return 'שרתי Gemini עמוסים כרגע — נסה שוב בעוד כמה שניות';
    }
    return errMsg ? ('שגיאת Gemini: ' + errMsg) : ('שגיאה בקריאה ל-Gemini (HTTP ' + status + ')');
  }

  function executeGeminiRequest(apiKey, model, payload) {
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok) {
          var apiErr = (body && body.error && body.error.message) ? body.error.message : '';
          var err = new Error(mapGeminiHttpError(res.status, apiErr));
          err.status = res.status;
          err.rawMessage = apiErr;
          throw err;
        }
        return body;
      });
    }, function () {
      var netErr = new Error('אין חיבור לרשת — בדוק את האינטרנט ונסה שוב');
      netErr.status = 0;
      throw netErr;
    });
  }

  function callGeminiJson(opts) {
    opts = opts || {};
    var apiKey = opts.apiKeyOverride != null ? String(opts.apiKeyOverride).trim() : getGeminiApiKey();
    if (!apiKey) {
      var noKeyErr = new Error('טרם הוגדר מפתח Gemini API — לחץ על "הגדר מפתח Gemini" כדי לחבר');
      noKeyErr.code = 'NO_KEY';
      return Promise.reject(noKeyErr);
    }

    var primaryModel = opts.modelOverride || getGeminiModel() || DEFAULT_MODEL;
    var genConfig = {
      responseMimeType: 'application/json',
      maxOutputTokens: opts.maxOutputTokens || 8192
    };
    if (opts.responseSchema) {
      genConfig.responseSchema = opts.responseSchema;
    }
    if (opts.thinkingLevel) {
      genConfig.thinkingConfig = { thinkingLevel: opts.thinkingLevel };
    }

    var reqBody = {
      contents: [{ role: 'user', parts: [{ text: String(opts.userPrompt || '') }] }],
      generationConfig: genConfig
    };
    if (opts.systemPrompt) {
      reqBody.systemInstruction = { parts: [{ text: String(opts.systemPrompt) }] };
    }

    function runWithModel(modelName, allowStripThinking) {
      return executeGeminiRequest(apiKey, modelName, reqBody).then(function (respJson) {
        return {
          data: extractJsonFromGeminiResponse(respJson),
          modelUsed: modelName
        };
      }).catch(function (err) {
        var raw = String((err && err.rawMessage) || '').toLowerCase();
        // If model rejected thinkingConfig / thinkingLevel with 400, retry cleanly without thinkingConfig
        if (allowStripThinking && err && err.status === 400 && reqBody.generationConfig.thinkingConfig &&
            (raw.indexOf('thinking') >= 0 || raw.indexOf('unknown name') >= 0)) {
          var retryBody = A.clone(reqBody);
          delete retryBody.generationConfig.thinkingConfig;
          return executeGeminiRequest(apiKey, modelName, retryBody).then(function (respJson2) {
            return {
              data: extractJsonFromGeminiResponse(respJson2),
              modelUsed: modelName
            };
          });
        }
        throw err;
      });
    }

    return runWithModel(primaryModel, true).catch(function (err) {
      // Automatic fallback to Flash-Lite if primary model is unavailable / rate-limited
      var canFallback = !opts.disableFallback && primaryModel !== FALLBACK_MODEL &&
        err && (err.status === 404 || err.status === 429 || err.status === 503);
      if (canFallback) {
        return runWithModel(FALLBACK_MODEL, true);
      }
      throw err;
    });
  }

  function testGeminiConnection(apiKey, model) {
    var started = Date.now();
    return callGeminiJson({
      apiKeyOverride: apiKey,
      modelOverride: model || DEFAULT_MODEL,
      thinkingLevel: 'minimal',
      maxOutputTokens: 128,
      systemPrompt: 'Return strictly valid JSON.',
      userPrompt: 'Return {"ok": true, "greeting": "מחובר בהצלחה"}',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          ok: { type: 'BOOLEAN' },
          greeting: { type: 'STRING' }
        },
        required: ['ok', 'greeting']
      }
    }).then(function (res) {
      return {
        ok: true,
        modelUsed: res.modelUsed,
        latencyMs: Date.now() - started
      };
    });
  }

  // ==================== SETTINGS MODAL HANDLERS ====================
  function setupGeminiHandlers() {
    var saveBtn = document.getElementById('saveGeminiSettingsBtn');
    var testBtn = document.getElementById('testGeminiKeyBtn');
    var clearBtn = document.getElementById('clearGeminiKeyBtn');
    var toggleVisBtn = document.getElementById('toggleGeminiKeyVisBtn');
    var keyInp = document.getElementById('geminiApiKeyInput');
    var modelSel = document.getElementById('geminiModelSelect');
    var feedbackEl = document.getElementById('geminiTestFeedback');

    function setFeedback(msg, tone) {
      if (!feedbackEl) return;
      if (!msg) {
        feedbackEl.classList.add('hidden');
        feedbackEl.textContent = '';
        return;
      }
      feedbackEl.textContent = msg;
      feedbackEl.className = 'gemini-feedback-box tone-' + (tone || 'info');
      feedbackEl.classList.remove('hidden');
    }

    if (toggleVisBtn && keyInp) {
      toggleVisBtn.addEventListener('click', function () {
        var isPwd = keyInp.type === 'password';
        keyInp.type = isPwd ? 'text' : 'password';
        toggleVisBtn.textContent = isPwd ? '🙈 הסתר' : '👁️ הצג';
      });
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var keyVal = keyInp ? keyInp.value.trim() : '';
        var modelVal = modelSel ? modelSel.value : DEFAULT_MODEL;
        saveGeminiSettings(keyVal, modelVal);
        setFeedback(
          keyVal
            ? (A.isCloudConfigured && A.isCloudConfigured()
                ? '✓ מפתח Gemini נשמר ומסונכרן בחשבון ה-Firebase הפרטי שלך (מחשב + טלפון).'
                : '✓ מפתח Gemini נשמר בדפדפן.')
            : 'המפתח הוסר.',
          keyVal ? 'good' : 'info'
        );
        A.showToast(keyVal ? 'הגדרות Gemini AI נשמרו ✓' : 'מפתח Gemini הוסר');
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        if (keyInp) keyInp.value = '';
        saveGeminiSettings('', modelSel ? modelSel.value : DEFAULT_MODEL);
        setFeedback('מפתח Gemini נמחק.', 'info');
        A.showToast('מפתח Gemini נמחק');
      });
    }

    if (testBtn) {
      testBtn.addEventListener('click', function () {
        var keyVal = keyInp ? keyInp.value.trim() : getGeminiApiKey();
        var modelVal = modelSel ? modelSel.value : getGeminiModel();
        if (!keyVal) {
          setFeedback('הדבק קודם מפתח Gemini API מ-Google AI Studio.', 'warn');
          if (keyInp) keyInp.focus();
          return;
        }
        testBtn.disabled = true;
        var prevTxt = testBtn.textContent;
        testBtn.textContent = 'בודק...';
        setFeedback('מתחבר ל-Gemini API...', 'info');
        testGeminiConnection(keyVal, modelVal)
          .then(function (res) {
            testBtn.disabled = false;
            testBtn.textContent = prevTxt;
            saveGeminiSettings(keyVal, modelVal);
            var sec = (res.latencyMs / 1000).toFixed(1);
            setFeedback('✓ החיבור תקין! מודל פעיל: ' + res.modelUsed + ' (' + sec + ' שנ׳) — המפתח נשמר אוטומטית.', 'good');
            A.showToast('חיבור ל-Gemini API אומת ונשמר ✓');
          })
          .catch(function (err) {
            testBtn.disabled = false;
            testBtn.textContent = prevTxt;
            setFeedback('⚠️ ' + (err && err.message ? err.message : 'בדיקת החיבור נכשלה'), 'bad');
          });
      });
    }
  }

  A.GEMINI_MODELS = AVAILABLE_MODELS;
  A.DEFAULT_GEMINI_MODEL = DEFAULT_MODEL;
  A.getGeminiApiKey = getGeminiApiKey;
  A.getGeminiModel = getGeminiModel;
  A.hasGeminiApiKey = hasGeminiApiKey;
  A.syncGeminiLocalFromPayload = syncGeminiLocalFromPayload;
  A.saveGeminiSettings = saveGeminiSettings;
  A.renderGeminiSettingsInModal = renderGeminiSettingsInModal;
  A.openGeminiSettingsModal = openGeminiSettingsModal;
  A.buildBudgetAiContext = buildBudgetAiContext;
  A.callGeminiJson = callGeminiJson;
  A.testGeminiConnection = testGeminiConnection;
  A.setupGeminiHandlers = setupGeminiHandlers;
})();

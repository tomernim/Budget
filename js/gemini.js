(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  var DEFAULT_MODEL = 'gemini-helium';
  var FALLBACK_MODEL = 'gemini-3.5-flash-lite';
  var AVAILABLE_MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium (מומלץ)', shortLabel: 'Gemini Helium' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (מהיר)', shortLabel: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (מאוזן)', shortLabel: 'Gemini 3.8 Flash' }
  ];

  var AI_LOGIC_CONSOLE_URL = 'https://console.firebase.google.com/project/tomernimbudget/ailogic';
  var AI_STUDIO_RATE_LIMIT_URL = 'https://aistudio.google.com/rate-limit';
  var FREE_TIER_DAILY_LIMITS = {
    'gemini-helium': 20,
    'gemini-3.8-flash': 20,
    'gemini-3.5-flash-lite': 500
  };
  var KNOWN_LIMIT_MODELS = ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];

  function getGeminiModelLabel(id) {
    for (var i = 0; i < AVAILABLE_MODELS.length; i++) {
      if (AVAILABLE_MODELS[i].id === id) return AVAILABLE_MODELS[i].label;
    }
    return 'Gemini';
  }

  function getGeminiModelShortLabel(id) {
    for (var i = 0; i < AVAILABLE_MODELS.length; i++) {
      if (AVAILABLE_MODELS[i].id === id) return AVAILABLE_MODELS[i].shortLabel || AVAILABLE_MODELS[i].label;
    }
    var raw = String(id || '').trim();
    return raw || 'Gemini';
  }

  // Defensive one-time cleanup of any legacy device-local Gemini key
  if (A.safeLocDel) A.safeLocDel('budget_v2_gemini_key');

  // ==================== MODEL MANAGEMENT ====================
  function getGeminiModel() {
    var synced = S.appPayload && S.appPayload.aiSettings && typeof S.appPayload.aiSettings.model === 'string'
      ? S.appPayload.aiSettings.model.trim()
      : '';
    if (synced) return synced;
    var local = A.safeLocGet(C.GEMINI_MODEL_STORAGE);
    return (local && String(local).trim()) ? String(local).trim() : DEFAULT_MODEL;
  }

  function syncGeminiLocalFromPayload(payload) {
    if (!payload || !payload.aiSettings || typeof payload.aiSettings !== 'object') return;
    if (typeof payload.aiSettings.model === 'string') {
      var m = payload.aiSettings.model.trim();
      if (m) A.safeLocSet(C.GEMINI_MODEL_STORAGE, m);
    }
  }

  function saveGeminiModel(model) {
    A.ensurePayloadIntegrity(S.appPayload);
    var cleanModel = String(model || '').trim() || DEFAULT_MODEL;
    var prevModel = (S.appPayload.aiSettings && S.appPayload.aiSettings.model) || '';

    S.appPayload.aiSettings = { model: cleanModel };
    A.safeLocSet(C.GEMINI_MODEL_STORAGE, cleanModel);

    if (prevModel !== cleanModel && A.persistState) A.persistState();
    renderGeminiSettingsInModal();
    if (A.renderAll) A.renderAll();
  }

  function getUsageScopeUid() {
    if (S.currentUser && S.currentUser.uid) return S.currentUser.uid;
    if (S.isBootSyncPending && A.safeLocGet) {
      try {
        var rawPreview = A.safeLocGet(C.CLOUD_PREVIEW_CACHE_KEY);
        if (rawPreview) {
          var parsed = JSON.parse(rawPreview);
          if (parsed && typeof parsed.uid === 'string' && parsed.uid.trim()) {
            return parsed.uid.trim();
          }
        }
      } catch (e) {}
    }
    return '';
  }

  function resolveUsageDeviceId() {
    if (A.getClientId && typeof A.getClientId === 'function') {
      var cid = A.getClientId();
      if (cid) return cid;
    }
    var stored = A.safeLocGet ? A.safeLocGet(C.CLIENT_ID_KEY) : '';
    if (stored) return stored;
    var gen = 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    if (A.safeLocSet) A.safeLocSet(C.CLIENT_ID_KEY, gen);
    return gen;
  }

  function recordAiUsage(modelId, usageMetadata, opts) {
    if (!A.incrementAiUsageData) return null;
    A.ensurePayloadIntegrity(S.appPayload);
    var scopeUid = getUsageScopeUid();
    var localBackup = A.loadLocalAiUsageBackup ? A.loadLocalAiUsageBackup(scopeUid) : null;
    var baseUsage = localBackup
      ? A.mergeAiUsage(S.appPayload.aiUsage, localBackup, opts && opts.now)
      : S.appPayload.aiUsage;

    var cleanModel = String(modelId || '').trim() || getGeminiModel() || DEFAULT_MODEL;
    var nextUsage = A.incrementAiUsageData(baseUsage, {
      model: cleanModel,
      deviceId: resolveUsageDeviceId(),
      usageMetadata: usageMetadata,
      now: opts && opts.now
    });

    S.appPayload.aiUsage = nextUsage;
    if (A.saveLocalAiUsageBackup) {
      A.saveLocalAiUsageBackup(scopeUid, nextUsage);
    }
    renderGeminiUsageInModal();
    if (A.persistState && !(opts && opts.skipPersist)) {
      A.persistState();
    }
    return nextUsage;
  }

  function formatTokensTooltip(stats) {
    if (!stats) return '';
    var fmtNum = A.fmtInt || function (n) { return Math.round(Number(n) || 0).toLocaleString('he-IL'); };
    return 'קלט: ' + fmtNum(stats.i) + ', פלט: ' + fmtNum(stats.o);
  }

  function renderGeminiUsageInModal() {
    var box = document.getElementById('geminiUsageBox');
    if (!box || !A.summarizeAiUsage) return;

    A.ensurePayloadIntegrity(S.appPayload);
    var scopeUid = getUsageScopeUid();
    var localBackup = A.loadLocalAiUsageBackup ? A.loadLocalAiUsageBackup(scopeUid) : null;
    var effectiveUsage = localBackup
      ? A.mergeAiUsage(S.appPayload.aiUsage, localBackup)
      : S.appPayload.aiUsage;

    var sum = A.summarizeAiUsage(effectiveUsage);
    var fmtNum = A.fmtInt || function (n) { return Math.round(Number(n) || 0).toLocaleString('he-IL'); };

    var zeroStats = { r: 0, i: 0, o: 0, t: 0 };
    var byId = Object.create(null);
    (sum.models || []).forEach(function (entry) {
      if (entry && entry.modelId) {
        byId[entry.modelId] = entry;
      }
    });

    var modelRows = [];
    var addedIds = Object.create(null);
    KNOWN_LIMIT_MODELS.forEach(function (id) {
      addedIds[id] = true;
      modelRows.push(byId[id] || {
        modelId: id,
        today: zeroStats,
        month: zeroStats
      });
    });
    (sum.models || []).forEach(function (entry) {
      if (entry && entry.modelId && !addedIds[entry.modelId]) {
        addedIds[entry.modelId] = true;
        modelRows.push(entry);
      }
    });

    var modelsTbodyHtml = modelRows.map(function (entry) {
      var modelId = String((entry && entry.modelId) || '');
      var todayStats = (entry && entry.today) || zeroStats;
      var monthStats = (entry && entry.month) || zeroStats;
      var todayReq = Math.max(0, Math.round(Number(todayStats.r) || 0));
      var monthReq = Math.max(0, Math.round(Number(monthStats.r) || 0));
      var label = getGeminiModelShortLabel(modelId);
      var todayTip = formatTokensTooltip(todayStats);
      var monthTip = formatTokensTooltip(monthStats);
      var limit = Object.prototype.hasOwnProperty.call(FREE_TIER_DAILY_LIMITS, modelId)
        ? FREE_TIER_DAILY_LIMITS[modelId]
        : 0;

      var todayReqCellHtml;
      if (limit > 0) {
        var fillPct = Math.min(100, Math.max(0, Number(((todayReq / limit) * 100).toFixed(2))));
        var stateClass = todayReq >= limit
          ? ' is-danger'
          : ((todayReq * 100 >= limit * 80) ? ' is-warn' : '');
        var barAriaLabel = 'שימוש יומי בבקשות במודל ' + label;
        todayReqCellHtml =
          '<td class="num ai-usage-num ai-usage-limit-cell' + stateClass + '" data-ai-model-today-req="' + A.esc(modelId) + '">' +
            '<div class="ai-usage-limit-wrap">' +
              '<bdi dir="ltr" class="ai-usage-limit-count">' + fmtNum(todayReq) + ' / ' + fmtNum(limit) + '</bdi>' +
              '<div class="ai-usage-limit-bar' + stateClass + '" role="progressbar" aria-valuemin="0" aria-valuemax="' + limit + '" aria-valuenow="' + todayReq + '" aria-label="' + A.esc(barAriaLabel) + '">' +
                '<span class="ai-usage-limit-fill" style="width:' + fillPct + '%"></span>' +
              '</div>' +
            '</div>' +
          '</td>';
      } else {
        todayReqCellHtml =
          '<td class="num ai-usage-num" data-ai-model-today-req="' + A.esc(modelId) + '">' + fmtNum(todayReq) + '</td>';
      }

      return '<tr data-ai-usage-model="' + A.esc(modelId) + '">' +
        '<th scope="row" class="ai-usage-model-name"><bdi dir="ltr">' + A.esc(label) + '</bdi></th>' +
        todayReqCellHtml +
        '<td class="num ai-usage-num" title="' + A.esc(todayTip) + '">' + fmtNum(todayStats.t) + '</td>' +
        '<td class="num ai-usage-num" data-ai-model-month-req="' + A.esc(modelId) + '">' + fmtNum(monthReq) + '</td>' +
        '<td class="num ai-usage-num" title="' + A.esc(monthTip) + '">' + fmtNum(monthStats.t) + '</td>' +
      '</tr>';
    }).join('');

    box.innerHTML =
      '<div class="ai-usage-header">' +
        '<span class="ai-usage-title">שימוש ב-AI</span>' +
        '<span class="muted num ai-usage-reset-hint" title="תאריך נוכחי בשעון החוף המערבי (America/Los_Angeles): ' + A.esc(sum.todayKey) + '">מתאפס בחצות Pacific</span>' +
      '</div>' +
      '<table class="ai-usage-table" aria-label="סיכום שימוש ב-AI היום והחודש">' +
        '<thead>' +
          '<tr>' +
            '<th scope="col">תקופה</th>' +
            '<th scope="col" class="ai-usage-num">בקשות</th>' +
            '<th scope="col" class="ai-usage-num">טוקני קלט</th>' +
            '<th scope="col" class="ai-usage-num">טוקני פלט</th>' +
            '<th scope="col" class="ai-usage-num">סה״כ טוקנים</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' +
          '<tr>' +
            '<th scope="row">היום</th>' +
            '<td class="num ai-usage-num" data-ai-usage="today-requests">' + fmtNum(sum.today.r) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="today-input">' + fmtNum(sum.today.i) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="today-output">' + fmtNum(sum.today.o) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="today-total">' + fmtNum(sum.today.t) + '</td>' +
          '</tr>' +
          '<tr>' +
            '<th scope="row">החודש</th>' +
            '<td class="num ai-usage-num" data-ai-usage="month-requests">' + fmtNum(sum.month.r) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="month-input">' + fmtNum(sum.month.i) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="month-output">' + fmtNum(sum.month.o) + '</td>' +
            '<td class="num ai-usage-num" data-ai-usage="month-total">' + fmtNum(sum.month.t) + '</td>' +
          '</tr>' +
        '</tbody>' +
      '</table>' +
      '<div class="ai-usage-subhead">לפי מודל</div>' +
      '<table class="ai-usage-table ai-usage-models-table" aria-label="פילוח שימוש לפי מודל">' +
        '<thead>' +
          '<tr>' +
            '<th scope="col">מודל</th>' +
            '<th scope="col" class="ai-usage-num">בקשות היום</th>' +
            '<th scope="col" class="ai-usage-num">טוקנים היום</th>' +
            '<th scope="col" class="ai-usage-num">בקשות החודש</th>' +
            '<th scope="col" class="ai-usage-num">טוקנים החודש</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' + modelsTbodyHtml + '</tbody>' +
      '</table>' +
      '<div class="ai-usage-note muted">' +
        'הגבולות היומיים הם הערכות של המסלול החינמי בלבד; הגבולות הרשמיים מופיעים ב-' +
        '<a href="' + A.esc(AI_STUDIO_RATE_LIMIT_URL) + '" target="_blank" rel="noopener noreferrer" class="ai-usage-link">AI Studio</a>.' +
      '</div>' +
      '<div class="ai-usage-note muted">' +
        'ספירה עצמית של האתר בלבד — אינה המכסה הרשמית של Google. ' +
        '<a href="' + A.esc(AI_LOGIC_CONSOLE_URL) + '" target="_blank" rel="noopener noreferrer" class="ai-usage-link">צפייה במכסה הרשמית בקונסולת Firebase AI Logic</a>' +
      '</div>';
  }

  function renderGeminiSettingsInModal() {
    var modelSel = document.getElementById('geminiModelSelect');
    var statusEl = document.getElementById('geminiStatusBadge');
    var curModel = getGeminiModel();

    if (modelSel) {
      var exists = AVAILABLE_MODELS.some(function (m) { return m.id === curModel; });
      modelSel.innerHTML = AVAILABLE_MODELS.map(function (m) {
        return '<option value="' + A.esc(m.id) + '"' + (m.id === curModel ? ' selected' : '') + '>' + A.esc(m.label) + '</option>';
      }).join('') + (!exists ? ('<option value="' + A.esc(curModel) + '" selected>' + A.esc(curModel) + '</option>') : '');
    }
    if (statusEl) {
      statusEl.textContent = 'Firebase AI Logic';
      statusEl.className = 'muted';
    }
    renderGeminiUsageInModal();
  }

  function openGeminiSettingsModal() {
    var cloudBtn = document.getElementById('cloudModalBtn');
    if (cloudBtn) {
      cloudBtn.click();
    } else {
      var modal = document.getElementById('cloudModal');
      var modelSel = document.getElementById('geminiModelSelect');
      if (A.openModalA11y) A.openModalA11y(modal, modelSel);
      else if (modal) modal.classList.remove('hidden');
      renderGeminiSettingsInModal();
    }
    setTimeout(function () {
      var modalEl = document.getElementById('cloudModal');
      if (modalEl && modalEl.classList.contains('hidden')) return;
      var sec = document.getElementById('geminiSettingsSection');
      var focusTarget = document.getElementById('geminiModelSelect') || document.getElementById('testGeminiConnectionBtn');
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (focusTarget) focusTarget.focus();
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
    var todayIl = A.formatIsraelDateYmd(now);
    var ilYear = Number(todayIl.slice(0, 4)) || now.getFullYear();
    var ilMonthIdx = (Number(todayIl.slice(5, 7)) || (now.getMonth() + 1)) - 1;
    var currentHebrewMonth = (C.HEBREW_MONTHS && C.HEBREW_MONTHS[ilMonthIdx]) || '';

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
      if (orig.bankCloseMeta) {
        var bm = orig.bankCloseMeta;
        if (typeof bm.ongoingDelta === 'number' && bm.applyMode !== 'manual') {
          item.vsPlannedDelta = bm.ongoingDelta;
        }
        if (typeof bm.exactMonthCc === 'number' && bm.exactMonthCc >= 0) {
          item.creditCard = Math.round(bm.exactMonthCc);
          if (typeof bm.exactMonthDebit === 'number' && bm.exactMonthDebit >= 0) {
            item.debit = Math.round(bm.exactMonthDebit);
          }
        } else if (!bm.billingCycleDay && typeof bm.pendingCc === 'number' && bm.pendingCc > 0) {
          item.creditCard = Math.round(bm.pendingCc);
        } else if (typeof bm.pendingCc === 'number' && bm.pendingCc > 0) {
          item.pendingCcDays10to31 = Math.round(bm.pendingCc);
        }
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

    // ==================== DEEP SECOND-ORDER ANALYTICS FOR AI ====================
    var avgInc = Math.round(series.totalIncome / rowCount);
    var avgOng = Math.round(series.totalOngoing / rowCount);
    var avgInv = Math.round(series.totalInvest / rowCount);
    var avgSpec = Math.round(series.totalSpecial / rowCount);
    var totalNetWithInvest = series.totalNetWithInvest != null
      ? series.totalNetWithInvest
      : ((series.totalIncome + series.totalLoanReturn - series.totalOutflows) + series.totalInvest);
    var trueSavingsRatePct = series.totalIncome > 0
      ? Math.round((totalNetWithInvest / series.totalIncome) * 100)
      : 0;

    // 1. Forecast Bias (Closed Actual vs Planned Ongoing -> True Projected End Balance)
    var closedWithDelta = [];
    var futureUnclosedCount = 0;
    series.rows.forEach(function (r) {
      var orig = rows[r.origIdx] || {};
      if (orig.bankCloseMeta && orig.bankCloseMeta.applyMode !== 'manual' &&
          typeof orig.bankCloseMeta.ongoingDelta === 'number' &&
          typeof orig.bankCloseMeta.plannedOngoing === 'number') {
        closedWithDelta.push({
          month: r.month,
          planned: orig.bankCloseMeta.plannedOngoing,
          actual: orig.bankCloseMeta.actualOngoing != null ? orig.bankCloseMeta.actualOngoing : r.ongoing,
          delta: orig.bankCloseMeta.ongoingDelta
        });
      } else if (curIdx < 0 || r.origIdx >= curIdx) {
        futureUnclosedCount++;
      }
    });
    var forecastBias = null;
    if (closedWithDelta.length >= 1) {
      var sumDelta = 0, sumPlanned = 0, overrunMonths = 0;
      closedWithDelta.forEach(function (x) {
        sumDelta += x.delta;
        sumPlanned += x.planned;
        if (x.delta > 0) overrunMonths++;
      });
      var avgMonthlyBias = Math.round(sumDelta / closedWithDelta.length);
      var biasPct = sumPlanned > 0 ? Math.round((sumDelta / sumPlanned) * 100) : 0;
      var projectedExtraDrift = avgMonthlyBias * futureUnclosedCount;
      forecastBias = {
        closedMonthsSampled: closedWithDelta.length,
        overrunMonthsCount: overrunMonths,
        avgMonthlyOngoingBiasShekels: avgMonthlyBias,
        biasPct: biasPct,
        remainingFutureMonths: futureUnclosedCount,
        tableEndBalance: series.endBalance,
        projectedTrueEndBalanceIfBiasContinues: Math.round(series.endBalance - projectedExtraDrift),
        projectedTotalDriftShekels: projectedExtraDrift
      };
    }

    // 2. Idle Cash Drag & Compound Opportunity Cost (at 7% annual return)
    var minFutureBalVal = minFuture ? minFuture.endBalance : series.endBalance;
    var recommendedBuffer = Math.max(cushion, avgOng * 2);
    var permanentlyIdleCash = Math.max(0, Math.round(minFutureBalVal - recommendedBuffer));
    var idleCashOpportunity = {
      minFutureBalance: minFutureBalVal,
      recommendedCashBuffer: recommendedBuffer,
      permanentlyIdleCashAboveBuffer: permanentlyIdleCash,
      lost5YearProfitAt7Pct: Math.round(permanentlyIdleCash * (Math.pow(1.07, 5) - 1)),
      lost10YearProfitAt7Pct: Math.round(permanentlyIdleCash * (Math.pow(1.07, 10) - 1)),
      futureValueOfIdleIn5Years: Math.round(permanentlyIdleCash * Math.pow(1.07, 5))
    };

    // 3. Ongoing Trend / Lifestyle Creep Velocity (only compare homogeneous rows: closed actuals OR planned rows)
    var ongoingVelocity = null;
    var closedActualRowsForVel = series.rows.filter(function (r) {
      var orig = rows[r.origIdx] || {};
      return !!(orig.bankCloseMeta && orig.bankCloseMeta.applyMode !== 'manual');
    });
    var plannedRowsForVel = series.rows.filter(function (r) {
      var orig = rows[r.origIdx] || {};
      return !orig.bankCloseMeta;
    });
    var velSourceRows = null;
    var velBasis = '';
    if (closedActualRowsForVel.length >= 4) {
      velSourceRows = closedActualRowsForVel;
      velBasis = 'closed_actuals';
    } else if (plannedRowsForVel.length >= 4) {
      velSourceRows = plannedRowsForVel;
      velBasis = 'planned';
    }
    if (velSourceRows && velSourceRows.length >= 4) {
      var half = Math.floor(velSourceRows.length / 2);
      var firstHalfSum = 0, secondHalfSum = 0;
      for (var h1 = 0; h1 < half; h1++) firstHalfSum += velSourceRows[h1].ongoing;
      for (var h2 = velSourceRows.length - half; h2 < velSourceRows.length; h2++) secondHalfSum += velSourceRows[h2].ongoing;
      var firstAvg = Math.round(firstHalfSum / half);
      var secondAvg = Math.round(secondHalfSum / half);
      var slopeDelta = secondAvg - firstAvg;
      ongoingVelocity = {
        basis: velBasis,
        earlyMonthsAvgOngoing: firstAvg,
        laterMonthsAvgOngoing: secondAvg,
        monthlyChangeShekels: slopeDelta,
        changePct: firstAvg > 0 ? Math.round((slopeDelta / firstAvg) * 100) : 0,
        annualizedImpactShekels: slopeDelta * 12
      };
    }

    // 4. Credit Card vs Invisible Debit/Bit Leakage (from Month Close)
    // For 10th-of-month (10→9) closes, only count months with exact 1–31 CC/debit split (avoid mistaking days 1–9 CC for debit).
    var debitLeakage = null;
    var ccMonths = [];
    rows.forEach(function (orig, idx) {
      var meta = orig && orig.bankCloseMeta;
      if (!meta || !(Number(meta.actualTotalExpenses) > 0)) return;
      var tot = Number(meta.actualTotalExpenses);
      if (typeof meta.exactMonthCc === 'number' && typeof meta.exactMonthDebit === 'number' && meta.exactMonthCc >= 0 && meta.exactMonthDebit >= 0) {
        ccMonths.push({
          month: orig.month || ('חודש ' + (idx + 1)),
          cc: Math.round(meta.exactMonthCc),
          debit: Math.round(meta.exactMonthDebit),
          total: tot,
          exact: true
        });
      } else if (!meta.billingCycleDay && Number(meta.pendingCc) > 0) {
        // Legacy pre-10th-cycle close where pendingCc covered the full calendar month
        var cc = Math.max(0, Number(meta.pendingCc) || 0);
        ccMonths.push({
          month: orig.month || ('חודש ' + (idx + 1)),
          cc: cc,
          debit: Math.max(0, tot - cc),
          total: tot,
          exact: false
        });
      }
    });
    if (ccMonths.length > 0) {
      var sumCc = 0, sumDeb = 0;
      ccMonths.forEach(function (x) { sumCc += x.cc; sumDeb += x.debit; });
      var avgDeb = Math.round(sumDeb / ccMonths.length);
      var debShare = (sumCc + sumDeb) > 0 ? Math.round((sumDeb / (sumCc + sumDeb)) * 100) : 0;
      debitLeakage = {
        monthsCount: ccMonths.length,
        avgCreditCardShekels: Math.round(sumCc / ccMonths.length),
        avgDebitOrBitShekels: avgDeb,
        debitSharePct: debShare,
        annualizedDebitShekels: avgDeb * 12,
        latestMonth: ccMonths[ccMonths.length - 1]
      };
    }

    // 5. Category Tradeoffs & Annualized Lifestyle Cost
    var categoryDeepMetrics = null;
    if (closedCategoryStats && closedCategoryStats.categories.length) {
      var catByKey = {};
      closedCategoryStats.categories.forEach(function (c) { catByKey[c.key] = c; });
      var foodAmt = (catByKey.food && catByKey.food.avgMonthlyShekels) || 0;
      var casualAmt = (catByKey.casualFood && catByKey.casualFood.avgMonthlyShekels) || 0;
      var cultureAmt = (catByKey.culture && catByKey.culture.avgMonthlyShekels) || 0;
      var shopAmt = (catByKey.shopping && catByKey.shopping.avgMonthlyShekels) || 0;
      var otherAmt = (catByKey.other && catByKey.other.avgMonthlyShekels) || 0;
      var discMonthly = casualAmt + cultureAmt + shopAmt;
      var totalFoodMonthly = foodAmt + casualAmt;
      var cut25Disc = Math.round(discMonthly * 0.25);
      // 5-year future value of monthly deposit at 7%/yr
      var mRate = Math.pow(1.07, 1 / 12) - 1;
      var fvCut25In5Y = cut25Disc > 0 ? Math.round(cut25Disc * ((Math.pow(1 + mRate, 60) - 1) / mRate)) : 0;
      categoryDeepMetrics = {
        discretionaryMonthlyShekels: discMonthly,
        discretionaryAnnualShekels: discMonthly * 12,
        discretionaryAsPctOfIncome: avgInc > 0 ? Math.round((discMonthly / avgInc) * 100) : 0,
        casualFoodShareOfTotalFoodPct: totalFoodMonthly > 0 ? Math.round((casualAmt / totalFoodMonthly) * 100) : 0,
        unclassifiedOtherAnnualShekels: otherAmt * 12,
        cuttingDiscretionaryBy25PctMonthly: cut25Disc,
        investingThatCutFor5YearsAt7Pct: fvCut25In5Y
      };
    }

    // 6. Combined Shock Risk (Open Loans + Unscheduled Expenses)
    var openLentTotal = 0, openBorrowedTotal = 0;
    openLoans.forEach(function (l) {
      if (l.direction === 'lent_to_other') openLentTotal += l.amount;
      else openBorrowedTotal += l.amount;
    });
    var unschedExp = 0, unschedInc = 0;
    unscheduled.forEach(function (it) {
      if (it.kind === 'expense') unschedExp += it.amount;
      else if (it.kind === 'income') unschedInc += it.amount;
    });
    var combinedShockRisk = {
      openLentShekels: openLentTotal,
      openBorrowedShekels: openBorrowedTotal,
      lentShareOfLiquidityPct: (Math.max(0, curBalance) + openLentTotal) > 0
        ? Math.round((openLentTotal / (Math.max(0, curBalance) + openLentTotal)) * 100)
        : 0,
      unscheduledExpensesTotal: unschedExp,
      unscheduledIncomeTotal: unschedInc,
      minFutureBalanceIfUnscheduledExpHit: Math.round(minFutureBalVal - unschedExp),
      breaksCushionIfUnscheduledExpHit: (minFutureBalVal - unschedExp) < cushion
    };

    // 7. Special Sub-Item Clusters & Income Concentration
    var specClustersMap = {};
    rows.forEach(function (orig) {
      (orig.specialItems || []).forEach(function (it) {
        var amt = Math.round(Number(it && it.amount) || 0);
        if (amt <= 0) return;
        var lbl = String((it && it.label) || '').trim() || 'הוצאה מיוחדת';
        if (!specClustersMap[lbl]) specClustersMap[lbl] = { label: lbl, total: 0, count: 0 };
        specClustersMap[lbl].total += amt;
        specClustersMap[lbl].count++;
      });
    });
    var topSpecialClusters = Object.keys(specClustersMap).map(function (k) { return specClustersMap[k]; })
      .sort(function (a, b) { return b.total - a.total; })
      .slice(0, 5);

    var futureFromCurCount = curIdx >= 0 ? Math.max(0, series.rows.length - curIdx) : series.rows.length;

    var ctx = {
      todayIso: todayIl,
      currentYear: ilYear,
      currentHebrewMonth: currentHebrewMonth,
      currentMonthIdx: curIdx,
      currency: 'ILS (₪)',
      billingCycle: {
        rowBoundary: 'calendar_month_1_to_31',
        salaryDayOfMonth: 10,
        creditCardChargeDayOfMonth: 10,
        creditCardStatementWindow: '10th_prev_month_to_9th_current_month',
        note: 'Each table row represents calendar month 1-31. Salary arrives on the 10th for that same month. Credit card charges on the 10th cover purchases from 10th to 9th.'
      },
      summary: {
        startBalance: Number(m.v2StartBalance) || 0,
        safetyCushion: cushion,
        currentMonthBalance: curBalance,
        minFutureBalance: minFutureBalVal,
        minFutureMonth: minFuture ? minFuture.month : '',
        endOfPlanBalance: series.endBalance,
        totalMonths: series.rows.length,
        openMonthsCount: openRowsCount,
        futureMonthsFromCurrentCount: futureFromCurCount,
        avgMonthlyIncome: avgInc,
        avgMonthlyInvest: avgInv,
        avgMonthlyOngoing: avgOng,
        avgMonthlySpecial: avgSpec,
        trueSavingsRatePct: trueSavingsRatePct,
        totalInvestedInPlan: series.totalInvest
      },
      deepAnalytics: {
        forecastBias: forecastBias,
        idleCashOpportunity: idleCashOpportunity,
        ongoingVelocity: ongoingVelocity,
        debitLeakage: debitLeakage,
        categoryDeepMetrics: categoryDeepMetrics,
        combinedShockRisk: combinedShockRisk,
        topSpecialClusters: topSpecialClusters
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
      g: ctx.generalNotes,
      dl: ctx.deepAnalytics.debitLeakage
    });

    return {
      context: ctx,
      series: series,
      curIdx: curIdx,
      safetyCushion: cushion,
      dataHash: hashString(hashBasis)
    };
  }

  // ==================== FIREBASE AI LOGIC CLIENT & JSON PARSING ====================
  function escapeRawControlCharsInJsonStrings(str) {
    var out = '';
    var inString = false;
    var escaped = false;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
        } else if (ch === '\\') {
          out += ch;
          escaped = true;
        } else if (ch === '"') {
          out += ch;
          inString = false;
        } else if (ch === '\n') {
          out += '\\n';
        } else if (ch === '\r') {
          out += '\\r';
        } else if (ch === '\t') {
          out += '\\t';
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') inString = true;
        out += ch;
      }
    }
    return out;
  }

  function tryParseJsonText(rawText) {
    var cleaned = String(rawText || '').trim();
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    var candidates = [cleaned];
    var firstBrace = cleaned.indexOf('{');
    var lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      var sliced = cleaned.slice(firstBrace, lastBrace + 1);
      if (sliced !== cleaned) candidates.push(sliced);
    }

    var lastErr = null;
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      try {
        return { ok: true, data: JSON.parse(c) };
      } catch (e1) {
        lastErr = e1;
        try {
          var repaired = escapeRawControlCharsInJsonStrings(c).replace(/,\s*([}\]])/g, '$1');
          return { ok: true, data: JSON.parse(repaired) };
        } catch (e2) {
          lastErr = e2;
        }
      }
    }
    return { ok: false, error: lastErr };
  }

  function extractJsonFromGeminiResponse(resp) {
    var candidates = resp && resp.candidates;
    var textChunks = [];
    var finishReason = '';

    if (Array.isArray(candidates) && candidates.length) {
      var cand = candidates[0];
      finishReason = String((cand && cand.finishReason) || '').toUpperCase();
      var parts = (cand && cand.content && cand.content.parts) || [];
      parts.forEach(function (p) {
        if (p && typeof p.text === 'string' && !p.thought) {
          textChunks.push(p.text);
        }
      });
    } else if (!resp || typeof resp.text !== 'function') {
      var blockReason = resp && resp.promptFeedback && resp.promptFeedback.blockReason;
      throw new Error(blockReason ? ('התגובה נחסמה על ידי Gemini (' + blockReason + ')') : 'לא התקבלה תשובה מ-Gemini');
    }

    var rawText = textChunks.join('').trim();
    if (!rawText && resp && typeof resp.text === 'function') {
      try {
        rawText = String(resp.text() || '').trim();
      } catch (textErr) {
        var blockReasonFb = resp && resp.promptFeedback && resp.promptFeedback.blockReason;
        if (blockReasonFb) {
          throw new Error('התגובה נחסמה על ידי Gemini (' + blockReasonFb + ')');
        }
      }
    }

    if (!rawText) {
      if (finishReason === 'MAX_TOKENS') {
        var emptyTruncErr = new Error('התשובה מ-Gemini נקטעה באמצע — נסה שוב');
        emptyTruncErr.code = 'MAX_TOKENS';
        emptyTruncErr.retryableJson = true;
        throw emptyTruncErr;
      }
      if (finishReason === 'SAFETY' || finishReason === 'RECITATION') {
        throw new Error('התגובה נחסמה על ידי מסנני Gemini');
      }
      var br = resp && resp.promptFeedback && resp.promptFeedback.blockReason;
      if (br) {
        throw new Error('התגובה נחסמה על ידי Gemini (' + br + ')');
      }
      throw new Error('תשובת Gemini הגיעה ריקה — נסה שוב');
    }

    var parsed = tryParseJsonText(rawText);
    if (parsed.ok) return parsed.data;

    if (finishReason === 'MAX_TOKENS') {
      var truncErr = new Error('תשובת Gemini נקטעה באמצע בגלל מגבלת אורך — נסה שוב');
      truncErr.code = 'MAX_TOKENS';
      truncErr.retryableJson = true;
      throw truncErr;
    }
    var badJsonErr = new Error('לא הצלחנו לפענח את התשובה מ-Gemini — נסה שוב');
    badJsonErr.code = 'BAD_JSON';
    badJsonErr.retryableJson = true;
    throw badJsonErr;
  }

  function callGeminiJson(opts) {
    opts = opts || {};
    if (!A.aiLogic || typeof A.aiLogic.generateContent !== 'function') {
      var missingErr = new Error('שירות ה-AI (Firebase AI Logic) אינו זמין כרגע — כל החישובים המקומיים ממשיכים לעבוד כרגיל.');
      missingErr.code = 'AI_UNAVAILABLE';
      missingErr.nonRetryable = true;
      return Promise.reject(missingErr);
    }

    var primaryModel = opts.modelOverride || getGeminiModel() || DEFAULT_MODEL;
    var genConfig = {
      responseMimeType: 'application/json',
      // Note: Gemini thinking tokens count toward maxOutputTokens, so keep generous headroom
      maxOutputTokens: opts.maxOutputTokens || 16384
    };
    if (opts.responseSchema) {
      genConfig.responseSchema = opts.responseSchema;
    }
    if (opts.thinkingLevel) {
      genConfig.thinkingConfig = { thinkingLevel: opts.thinkingLevel };
    }

    var contentsPayload = (Array.isArray(opts.contents) && opts.contents.length)
      ? opts.contents
      : [{ role: 'user', parts: [{ text: String(opts.userPrompt || '') }] }];

    var reqBody = {
      contents: contentsPayload,
      generationConfig: genConfig
    };
    if (opts.systemPrompt) {
      reqBody.systemInstruction = String(opts.systemPrompt);
    }

    var netOpts = {
      signal: opts.signal || null,
      timeoutMs: opts.timeoutMs || 45000
    };

    function runWithModel(modelName, bodyToSend, allowStripThinking, allowJsonRetry) {
      return A.aiLogic.generateContent({
        model: modelName,
        contents: bodyToSend.contents,
        systemInstruction: bodyToSend.systemInstruction,
        generationConfig: bodyToSend.generationConfig
      }, netOpts).then(function (resp) {
        return {
          data: extractJsonFromGeminiResponse(resp),
          modelUsed: modelName
        };
      }).catch(function (err) {
        if (err && (err.aborted || err.code === 'ABORTED')) throw err;
        var raw = String((err && err.rawMessage) || '').toLowerCase();
        // If model rejected thinkingConfig / thinkingLevel with 400, retry cleanly without thinkingConfig
        if (allowStripThinking && err && err.status === 400 && bodyToSend.generationConfig.thinkingConfig &&
            (raw.indexOf('thinking') >= 0 || raw.indexOf('unknown name') >= 0)) {
          var retryBody = A.clone(bodyToSend);
          delete retryBody.generationConfig.thinkingConfig;
          return runWithModel(modelName, retryBody, false, allowJsonRetry);
        }
        // If response hit MAX_TOKENS or returned malformed JSON, automatically retry once with larger output cap & lighter thinking
        if (allowJsonRetry && err && err.retryableJson) {
          var retryJsonBody = A.clone(bodyToSend);
          var prevCap = Number(retryJsonBody.generationConfig.maxOutputTokens) || 16384;
          retryJsonBody.generationConfig.maxOutputTokens = Math.max(prevCap * 2, 32768);
          if (retryJsonBody.generationConfig.thinkingConfig && retryJsonBody.generationConfig.thinkingConfig.thinkingLevel) {
            var lvl = String(retryJsonBody.generationConfig.thinkingConfig.thinkingLevel).toLowerCase();
            if (lvl === 'high' || lvl === 'medium') {
              retryJsonBody.generationConfig.thinkingConfig.thinkingLevel = 'low';
            } else if (lvl === 'low') {
              retryJsonBody.generationConfig.thinkingConfig.thinkingLevel = 'minimal';
            }
          }
          return runWithModel(modelName, retryJsonBody, allowStripThinking, false);
        }
        throw err;
      });
    }

    return runWithModel(primaryModel, reqBody, true, true).catch(function (err) {
      if (err && (err.aborted || err.code === 'ABORTED' || err.nonRetryable)) throw err;
      // Automatic fallback to Flash-Lite if primary model is unavailable / rate-limited
      var canFallback = !opts.disableFallback && primaryModel !== FALLBACK_MODEL &&
        err && (err.status === 404 || err.status === 429 || err.status === 503);
      if (canFallback) {
        return runWithModel(FALLBACK_MODEL, reqBody, true, true);
      }
      throw err;
    });
  }

  function testGeminiConnection(model) {
    var started = Date.now();
    return callGeminiJson({
      modelOverride: model || getGeminiModel() || DEFAULT_MODEL,
      disableFallback: true,
      timeoutMs: 20000,
      thinkingLevel: 'minimal',
      maxOutputTokens: 1024,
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
    var testBtn = document.getElementById('testGeminiConnectionBtn');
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

    if (modelSel) {
      modelSel.addEventListener('change', function () {
        saveGeminiModel(modelSel.value);
        setFeedback('', 'info');
        A.showToast('מודל ה-AI עודכן');
      });
    }

    if (testBtn) {
      testBtn.addEventListener('click', function () {
        var modelVal = modelSel ? modelSel.value : getGeminiModel();
        testBtn.disabled = true;
        var prevTxt = testBtn.textContent;
        testBtn.textContent = 'בודק...';
        setFeedback('בודק חיבור ל-Firebase AI Logic...', 'info');
        testGeminiConnection(modelVal)
          .then(function (res) {
            testBtn.disabled = false;
            testBtn.textContent = prevTxt;
            var sec;
            try {
              sec = new Intl.NumberFormat('he-IL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(res.latencyMs / 1000);
            } catch (e) {
              sec = (res.latencyMs / 1000).toFixed(1);
            }
            setFeedback('החיבור תקין! מודל פעיל: ' + getGeminiModelLabel(res.modelUsed) + ' (' + sec + ' שנ׳)', 'good');
            A.showToast('חיבור ל-Gemini AI אומת');
          })
          .catch(function (err) {
            testBtn.disabled = false;
            testBtn.textContent = prevTxt;
            setFeedback(err && err.message ? err.message : 'בדיקת החיבור נכשלה', 'bad');
          });
      });
    }
  }

  A.GEMINI_MODELS = AVAILABLE_MODELS;
  A.GEMINI_DAILY_LIMITS = FREE_TIER_DAILY_LIMITS;
  A.DEFAULT_GEMINI_MODEL = DEFAULT_MODEL;
  A.getGeminiModelLabel = getGeminiModelLabel;
  A.getGeminiModelShortLabel = getGeminiModelShortLabel;
  A.getGeminiModel = getGeminiModel;
  A.syncGeminiLocalFromPayload = syncGeminiLocalFromPayload;
  A.saveGeminiModel = saveGeminiModel;
  A.recordAiUsage = recordAiUsage;
  A.renderGeminiUsageInModal = renderGeminiUsageInModal;
  A.renderGeminiSettingsInModal = renderGeminiSettingsInModal;
  A.openGeminiSettingsModal = openGeminiSettingsModal;
  A.buildBudgetAiContext = buildBudgetAiContext;
  A.callGeminiJson = callGeminiJson;
  A.testGeminiConnection = testGeminiConnection;
  A.setupGeminiHandlers = setupGeminiHandlers;
})();

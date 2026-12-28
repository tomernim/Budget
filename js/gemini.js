(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  var DEFAULT_MODEL = 'gemini-helium';
  var FALLBACK_MODEL = 'gemini-3.5-flash-lite';
  var AVAILABLE_MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium (מומלץ)' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (מהיר)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (מאוזן)' }
  ];

  function getGeminiModelLabel(id) {
    for (var i = 0; i < AVAILABLE_MODELS.length; i++) {
      if (AVAILABLE_MODELS[i].id === id) return AVAILABLE_MODELS[i].label;
    }
    return 'Gemini';
  }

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

  function syncGeminiLocalFromPayload(payload, opts) {
    if (!payload || !payload.aiSettings || typeof payload.aiSettings !== 'object') return;
    var allowClear = !!(opts && opts.allowClear);
    if (typeof payload.aiSettings.apiKey === 'string') {
      var k = payload.aiSettings.apiKey.trim();
      if (k) A.safeLocSet(C.GEMINI_KEY_STORAGE, k);
      else if (allowClear) A.safeLocDel(C.GEMINI_KEY_STORAGE);
    }
    if (typeof payload.aiSettings.model === 'string') {
      var m = payload.aiSettings.model.trim();
      if (m) A.safeLocSet(C.GEMINI_MODEL_STORAGE, m);
    }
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
    var toggleVisBtn = document.getElementById('toggleGeminiKeyVisBtn');

    var curKey = getGeminiApiKey();
    var curModel = getGeminiModel();
    var masked = curKey ? (curKey.length > 8 ? (curKey.slice(0, 4) + '•••' + curKey.slice(-4)) : '••••') : '';

    if (keyInp) {
      keyInp.value = '';
      keyInp.type = 'password';
      keyInp.placeholder = curKey
        ? ('מפתח שמור (' + masked + ') — הדבק מפתח חדש להחלפה')
        : 'AIzaSy...';
    }
    if (toggleVisBtn) toggleVisBtn.textContent = 'הצג';
    if (modelSel) {
      var exists = AVAILABLE_MODELS.some(function (m) { return m.id === curModel; });
      modelSel.innerHTML = AVAILABLE_MODELS.map(function (m) {
        return '<option value="' + A.esc(m.id) + '"' + (m.id === curModel ? ' selected' : '') + '>' + A.esc(m.label) + '</option>';
      }).join('') + (!exists ? ('<option value="' + A.esc(curModel) + '" selected>' + A.esc(curModel) + '</option>') : '');
    }
    if (statusEl) {
      if (curKey) {
        statusEl.textContent = 'מחובר (' + masked + ')';
        statusEl.className = 'muted';
      } else {
        statusEl.textContent = '';
        statusEl.className = 'muted hidden';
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
      var keyInp = document.getElementById('geminiApiKeyInput');
      if (A.openModalA11y) A.openModalA11y(modal, keyInp);
      else if (modal) modal.classList.remove('hidden');
      renderGeminiSettingsInModal();
    }
    setTimeout(function () {
      var modalEl = document.getElementById('cloudModal');
      if (modalEl && modalEl.classList.contains('hidden')) return;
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
      todayIso: now.toISOString().slice(0, 10),
      currentYear: now.getFullYear(),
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

  // ==================== GEMINI REST API CLIENT ====================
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

  function extractJsonFromGeminiResponse(respJson) {
    var candidates = respJson && respJson.candidates;
    if (!Array.isArray(candidates) || !candidates.length) {
      var blockReason = respJson && respJson.promptFeedback && respJson.promptFeedback.blockReason;
      throw new Error(blockReason ? ('התגובה נחסמה על ידי Gemini (' + blockReason + ')') : 'לא התקבלה תשובה מ-Gemini');
    }
    var cand = candidates[0];
    var finishReason = String((cand && cand.finishReason) || '').toUpperCase();
    var parts = (cand && cand.content && cand.content.parts) || [];
    var textChunks = [];
    parts.forEach(function (p) {
      if (p && typeof p.text === 'string' && !p.thought) {
        textChunks.push(p.text);
      }
    });
    var rawText = textChunks.join('').trim();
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

  function mapGeminiHttpError(status, errMsg) {
    var lower = String(errMsg || '').toLowerCase();
    if (status === 401 || status === 403 || lower.indexOf('api key not valid') >= 0 || lower.indexOf('api_key_invalid') >= 0) {
      return 'מפתח ה-Gemini אינו תקין או שאין לו הרשאה — בדוק את המפתח בהגדרות';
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
    return errMsg ? ('שגיאת Gemini: ' + errMsg) : 'שגיאה בקריאה ל-Gemini';
  }

  function executeGeminiRequest(apiKey, model, payload, reqOpts) {
    reqOpts = reqOpts || {};
    var timeoutMs = Number(reqOpts.timeoutMs) > 0 ? Number(reqOpts.timeoutMs) : 45000;
    var extSignal = reqOpts.signal || null;

    if (extSignal && extSignal.aborted) {
      var preAbort = new Error('הבקשה בוטלה');
      preAbort.code = 'ABORTED';
      preAbort.aborted = true;
      return Promise.reject(preAbort);
    }

    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timedOut = false;
    var userAborted = false;
    var timer = null;
    var onExtAbort = null;

    if (ctrl) {
      timer = setTimeout(function () {
        timedOut = true;
        try { ctrl.abort(); } catch (e) {}
      }, timeoutMs);
      if (extSignal && typeof extSignal.addEventListener === 'function') {
        onExtAbort = function () {
          userAborted = true;
          try { ctrl.abort(); } catch (e) {}
        };
        extSignal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    function cleanup() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (extSignal && onExtAbort && typeof extSignal.removeEventListener === 'function') {
        try { extSignal.removeEventListener('abort', onExtAbort); } catch (e) {}
        onExtAbort = null;
      }
    }

    var fetchOpts = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(payload)
    };
    if (ctrl) fetchOpts.signal = ctrl.signal;

    return fetch(url, fetchOpts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        cleanup();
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
      cleanup();
      if (userAborted || (extSignal && extSignal.aborted)) {
        var abErr = new Error('הבקשה בוטלה');
        abErr.code = 'ABORTED';
        abErr.aborted = true;
        throw abErr;
      }
      if (timedOut) {
        var toErr = new Error('הקריאה ל-Gemini ארכה זמן רב מדי (פג תוקף) — נסה שוב');
        toErr.code = 'TIMEOUT';
        toErr.status = 408;
        throw toErr;
      }
      var netErr = new Error('אין חיבור לרשת — בדוק את האינטרנט ונסה שוב');
      netErr.status = 0;
      throw netErr;
    });
  }

  function callGeminiJson(opts) {
    opts = opts || {};
    var apiKey = opts.apiKeyOverride != null ? String(opts.apiKeyOverride).trim() : getGeminiApiKey();
    if (!apiKey) {
      var noKeyErr = new Error('טרם הוגדר מפתח Gemini — לחץ על "הגדר מפתח Gemini" כדי לחבר');
      noKeyErr.code = 'NO_KEY';
      return Promise.reject(noKeyErr);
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
      reqBody.systemInstruction = { parts: [{ text: String(opts.systemPrompt) }] };
    }

    var netOpts = {
      signal: opts.signal || null,
      timeoutMs: opts.timeoutMs || 45000
    };

    function runWithModel(modelName, bodyToSend, allowStripThinking, allowJsonRetry) {
      return executeGeminiRequest(apiKey, modelName, bodyToSend, netOpts).then(function (respJson) {
        return {
          data: extractJsonFromGeminiResponse(respJson),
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
      if (err && (err.aborted || err.code === 'ABORTED')) throw err;
      // Automatic fallback to Flash-Lite if primary model is unavailable / rate-limited
      var canFallback = !opts.disableFallback && primaryModel !== FALLBACK_MODEL &&
        err && (err.status === 404 || err.status === 429 || err.status === 503);
      if (canFallback) {
        return runWithModel(FALLBACK_MODEL, reqBody, true, true);
      }
      throw err;
    });
  }

  function testGeminiConnection(apiKey, model) {
    var started = Date.now();
    return callGeminiJson({
      apiKeyOverride: apiKey,
      modelOverride: model || DEFAULT_MODEL,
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
        toggleVisBtn.textContent = isPwd ? 'הסתר' : 'הצג';
      });
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var enteredKey = keyInp ? keyInp.value.trim() : '';
        var existingKey = getGeminiApiKey();
        var effectiveKey = enteredKey || existingKey;
        var modelVal = modelSel ? modelSel.value : DEFAULT_MODEL;
        saveGeminiSettings(effectiveKey, modelVal);
        setFeedback(
          effectiveKey
            ? (enteredKey
                ? (A.isCloudConfigured && A.isCloudConfigured()
                    ? 'מפתח Gemini נשמר ומסונכרן בחשבון הענן האישי שלך (מחשב + טלפון).'
                    : 'מפתח Gemini נשמר בדפדפן.')
                : 'הגדרות מודל Gemini נשמרו (המפתח הקיים נשמר ללא שינוי).')
            : 'הגדרות המודל נשמרו (טרם הוזן מפתח).',
          effectiveKey ? 'good' : 'info'
        );
        A.showToast(effectiveKey ? 'הגדרות Gemini נשמרו' : 'הגדרות מודל Gemini נשמרו');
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
        var keyVal = (keyInp && keyInp.value.trim()) || getGeminiApiKey();
        var modelVal = modelSel ? modelSel.value : getGeminiModel();
        if (!keyVal) {
          setFeedback('הדבק קודם מפתח Gemini מ-Google AI Studio.', 'warn');
          if (keyInp) keyInp.focus();
          return;
        }
        testBtn.disabled = true;
        var prevTxt = testBtn.textContent;
        testBtn.textContent = 'בודק...';
        setFeedback('מתחבר ל-Gemini...', 'info');
        testGeminiConnection(keyVal, modelVal)
          .then(function (res) {
            testBtn.disabled = false;
            testBtn.textContent = prevTxt;
            saveGeminiSettings(keyVal, modelVal);
            var sec = (res.latencyMs / 1000).toFixed(1);
            setFeedback('החיבור תקין! מודל פעיל: ' + getGeminiModelLabel(res.modelUsed) + ' (' + sec + ' שנ׳) — המפתח נשמר אוטומטית.', 'good');
            A.showToast('חיבור ל-Gemini אומת ונשמר');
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
  A.DEFAULT_GEMINI_MODEL = DEFAULT_MODEL;
  A.getGeminiModelLabel = getGeminiModelLabel;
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

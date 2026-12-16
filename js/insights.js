(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== PLANNED VS ACTUAL & SMART INSIGHTS ====================
  function computeInsightsModel(fullData, viewData, currentMonthIdx, safetyCushion) {
    var allRows = (fullData && fullData.rows) || [];
    var viewRows = (viewData && viewData.rows) || [];
    var presets = A.getOngoingPresets();

    // 1. Closed / actual months analysis
    var actualRows = allRows.filter(function (r) {
      return !!(r.bankCloseMeta || r.locked);
    });
    var bankClosedRows = allRows.filter(function (r) {
      return !!(r.bankCloseMeta && typeof r.bankCloseMeta === 'object');
    });
    var plannedDeltaRows = bankClosedRows.filter(function (r) {
      return typeof r.bankCloseMeta.plannedOngoing === 'number' && typeof r.bankCloseMeta.actualOngoing === 'number';
    });

    var avgActualOngoing = 0;
    if (actualRows.length > 0) {
      var sumAct = 0;
      actualRows.forEach(function (r) { sumAct += Number(r.ongoing) || 0; });
      avgActualOngoing = Math.round(sumAct / actualRows.length);
    }

    var avgPlannedOngoing = 0;
    if (viewRows.length > 0) {
      avgPlannedOngoing = Math.round((Number(viewData.totalOngoing) || 0) / viewRows.length);
    }

    var avgPlanDelta = null;
    if (plannedDeltaRows.length > 0) {
      var sumDelta = 0;
      plannedDeltaRows.forEach(function (r) {
        sumDelta += (Number(r.bankCloseMeta.actualOngoing) || 0) - (Number(r.bankCloseMeta.plannedOngoing) || 0);
      });
      avgPlanDelta = Math.round(sumDelta / plannedDeltaRows.length);
    }

    var ccRows = bankClosedRows.filter(function (r) {
      return Number(r.bankCloseMeta.pendingCc) > 0;
    });
    var avgCc = 0;
    if (ccRows.length > 0) {
      var sumCc = 0;
      ccRows.forEach(function (r) { sumCc += Number(r.bankCloseMeta.pendingCc) || 0; });
      avgCc = Math.round(sumCc / ccRows.length);
    }

    // Find closest configured preset to actual ongoing average
    var closestPresetIdx = 1;
    if (actualRows.length > 0) {
      var d0 = Math.abs(avgActualOngoing - presets[0].amount);
      var d1 = Math.abs(avgActualOngoing - presets[1].amount);
      closestPresetIdx = d0 < d1 ? 0 : 1;
    }
    var closestPreset = presets[closestPresetIdx];
    var presetDiff = actualRows.length > 0 ? (avgActualOngoing - closestPreset.amount) : 0;

    // Count eligible unlocked future rows that can be updated to avgActualOngoing
    var rawRows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var futureStartIdx = currentMonthIdx >= 0 ? currentMonthIdx : 0;
    var eligibleFutureRows = [];
    if (actualRows.length > 0 && avgActualOngoing > 0) {
      for (var i = futureStartIdx; i < rawRows.length; i++) {
        var rw = rawRows[i];
        if (!rw || rw.locked) continue;
        if (A.getRowSubItems(rw, 'ongoingItems').length > 0) continue;
        if (Math.round(Number(rw.ongoing) || 0) !== avgActualOngoing) {
          eligibleFutureRows.push(i);
        }
      }
    }

    // 2. True Savings Rate (over visible/filtered period)
    var inc = Number(viewData.totalIncome) || 0;
    var inv = Number(viewData.totalInvest) || 0;
    var exp = Number(viewData.totalExpenses) || 0;
    var trueSaved = inc - exp;
    var cashSurplus = inc - exp - inv;
    var savingsRate = inc > 0 ? Math.round((trueSaved / inc) * 100) : 0;
    var investRate = inc > 0 ? Math.round((inv / inc) * 100) : 0;
    var cashSurplusRate = inc > 0 ? Math.round((cashSurplus / inc) * 100) : 0;
    var avgMonthlySave = viewRows.length > 0 ? Math.round(trueSaved / viewRows.length) : 0;

    // 3. Runway (months of expenses covered by balance)
    var hasCurRow = currentMonthIdx >= 0 && allRows[currentMonthIdx];
    var refBalance = hasCurRow ? allRows[currentMonthIdx].endBalance : (Number(viewData.endBalance) || 0);
    var refBalanceLabel = hasCurRow
      ? ('לפי יתרת ' + (allRows[currentMonthIdx].month || 'החודש'))
      : 'לפי יתרת סוף התקופה';

    var burnOngoing = (actualRows.length > 0 && avgActualOngoing > 0) ? avgActualOngoing : avgPlannedOngoing;
    var burnSourceLabel = (actualRows.length > 0 && avgActualOngoing > 0) ? 'לפי ביצוע בפועל' : 'לפי תכנון שוטפות';
    var avgSpecial = viewRows.length > 0 ? Math.round((Number(viewData.totalSpecial) || 0) / viewRows.length) : 0;
    var fullBurn = burnOngoing + avgSpecial;

    var runwayMonths = (burnOngoing > 0 && refBalance > 0) ? (refBalance / burnOngoing) : 0;
    var fullRunwayMonths = (fullBurn > 0 && refBalance > 0) ? (refBalance / fullBurn) : 0;

    return {
      actualCount: actualRows.length,
      bankClosedCount: bankClosedRows.length,
      avgActualOngoing: avgActualOngoing,
      avgPlannedOngoing: avgPlannedOngoing,
      avgPlanDelta: avgPlanDelta,
      plannedDeltaCount: plannedDeltaRows.length,
      avgCc: avgCc,
      closestPresetIdx: closestPresetIdx,
      closestPreset: closestPreset,
      presetDiff: presetDiff,
      eligibleFutureCount: eligibleFutureRows.length,
      savingsRate: savingsRate,
      investRate: investRate,
      cashSurplusRate: cashSurplusRate,
      cashSurplus: cashSurplus,
      trueSaved: trueSaved,
      avgMonthlySave: avgMonthlySave,
      hasIncome: inc > 0,
      refBalance: refBalance,
      refBalanceLabel: refBalanceLabel,
      burnOngoing: burnOngoing,
      burnSourceLabel: burnSourceLabel,
      fullBurn: fullBurn,
      runwayMonths: runwayMonths,
      fullRunwayMonths: fullRunwayMonths,
      safetyCushion: Math.max(0, Number(safetyCushion) || 0)
    };
  }

  function formatMonths(val) {
    if (!isFinite(val) || val <= 0) return '0';
    if (val >= 24) return '24+';
    var rounded = Math.round(val * 10) / 10;
    return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1);
  }

  function renderMainInsights(fullData, viewData, currentMonthIdx, safetyCushion) {
    var body = document.getElementById('mainInsightsBody');
    var toggleBtn = document.getElementById('toggleMainInsightsBtn');
    var summaryEl = document.getElementById('mainInsightsSummary');
    if (!body || !toggleBtn || !summaryEl) return;

    var m = A.ensureMainSettings(S.appPayload.mainData);
    var collapsed = !!m.v2InsightsCollapsed;
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var ins = computeInsightsModel(fullData, viewData, currentMonthIdx, safetyCushion);

    // Header summary pills (always visible, great when collapsed)
    var pills = [];
    if (ins.actualCount > 0) {
      pills.push('<span class="note-tag num">שוטפות בפועל: ' + A.fmt(ins.avgActualOngoing) + '/ח׳</span>');
    }
    if (ins.hasIncome) {
      var srCol = ins.savingsRate >= 20 ? 'var(--net-pos)' : (ins.savingsRate > 0 ? 'var(--c-loan-out)' : 'var(--error)');
      pills.push('<span class="note-tag num" style="color:' + srCol + ';">חיסכון: ' + ins.savingsRate + '%</span>');
    }
    if (ins.burnOngoing > 0) {
      pills.push('<span class="note-tag num">🛡️ ' + formatMonths(ins.runwayMonths) + ' חודשי ביטחון</span>');
    }
    summaryEl.innerHTML = pills.join('');

    // ---- TILE 1: Planned vs Actual Ongoing ----
    var pvaHtml = '';
    if (ins.actualCount > 0) {
      var diffCls = ins.presetDiff > 50 ? 'is-bad' : (ins.presetDiff < -50 ? 'is-good' : 'is-neutral');
      var diffBadgeText = Math.abs(ins.presetDiff) <= 50
        ? ('✓ תואם מפתח "' + A.esc(ins.closestPreset.label) + '"')
        : (ins.presetDiff > 0
            ? ('+' + A.fmt(ins.presetDiff) + ' מעל "' + A.esc(ins.closestPreset.label) + '"')
            : (A.fmt(Math.abs(ins.presetDiff)) + ' מתחת ל-"' + A.esc(ins.closestPreset.label) + '"'));

      var pvaChips = [
        '<span class="kpi-chip num">מבוסס על ' + ins.actualCount + (ins.actualCount === 1 ? ' חודש סגור' : ' חודשים סגורים') + '</span>',
        '<span class="kpi-chip num">מפתח "' + A.esc(ins.closestPreset.label) + '": ' + A.fmt(ins.closestPreset.amount) + '</span>'
      ];
      if (ins.avgPlanDelta !== null) {
        var pdCol = ins.avgPlanDelta <= 0 ? 'var(--net-pos)' : 'var(--error)';
        var pdLabel = ins.avgPlanDelta === 0
          ? 'מול התכנון בסגירה: בול ✓'
          : ('מול התכנון בסגירה: ' + A.fmtSigned(ins.avgPlanDelta) + '/ח׳');
        pvaChips.push('<span class="kpi-chip num" style="color:' + pdCol + ';">' + pdLabel + '</span>');
      }
      if (ins.avgCc > 0) {
        pvaChips.push('<span class="kpi-chip num">💳 ממוצע אשראי: ' + A.fmt(ins.avgCc) + '</span>');
      }

      var actionBtns = [];
      if (Math.abs(ins.presetDiff) >= 50 && ins.avgActualOngoing > 0) {
        actionBtns.push(
          '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-update-preset="' + ins.closestPresetIdx + '" data-insight-amt="' + ins.avgActualOngoing + '">' +
            'עדכן מפתח "' + A.esc(ins.closestPreset.label) + '" ל-' + A.fmt(ins.avgActualOngoing) +
          '</button>'
        );
      }
      if (ins.eligibleFutureCount > 0 && ins.avgActualOngoing > 0) {
        actionBtns.push(
          '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-apply-future="' + ins.avgActualOngoing + '">' +
            'החל על ' + ins.eligibleFutureCount + ' חודשים פתוחים' +
          '</button>'
        );
      }

      pvaHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">📊 תכנון מול ביצוע (שוטפות)</span>' +
            '<span class="insight-pill ' + diffCls + ' num">' + diffBadgeText + '</span>' +
          '</div>' +
          '<div class="insight-big-val num">' + A.fmt(ins.avgActualOngoing) + '<span class="insight-unit">/ח׳ בפועל</span></div>' +
          '<div class="kpi-sub-chips">' + pvaChips.join('') + '</div>' +
          (actionBtns.length ? '<div class="insight-actions-row">' + actionBtns.join('') + '</div>' : '') +
        '</div>';
    } else {
      pvaHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">📊 תכנון מול ביצוע (שוטפות)</span>' +
            '<span class="insight-pill is-neutral">ממתין לסגירה ראשונה</span>' +
          '</div>' +
          '<div class="insight-big-val num">' + A.fmt(ins.avgPlannedOngoing) + '<span class="insight-unit">/ח׳ מתוכנן</span></div>' +
          '<div class="muted" style="font-size:12px;">סגור חודש דרך <strong>🏦 סגירת חודש</strong> (או נעל חודש שהסתיים) כדי להשוות ביצוע בפועל למפתחות השוטפות ולעדכן קדימה בלחיצה.</div>' +
          '<div class="insight-actions-row">' +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-open-mc="1">🏦 פתח סגירת חודש</button>' +
          '</div>' +
        '</div>';
    }

    // ---- TILE 2: True Savings Rate ----
    var srCls = ins.savingsRate >= 20 ? 'is-good' : (ins.savingsRate > 0 ? 'is-warn' : 'is-bad');
    var srBadge = !ins.hasIncome
      ? 'אין הכנסות בטווח'
      : (ins.savingsRate >= 40 ? '🔥 קצב מעולה' : (ins.savingsRate >= 20 ? '✅ קצב בריא' : (ins.savingsRate > 0 ? '⚠️ חיסכון נמוך' : '🔴 הוצאות מעל הכנסות')));
    var srColor = !ins.hasIncome ? 'var(--muted)' : (ins.savingsRate >= 20 ? 'var(--net-pos)' : (ins.savingsRate > 0 ? 'var(--c-loan-out)' : 'var(--error)'));

    var invBarW = Math.max(0, Math.min(100, ins.investRate));
    var cashBarW = Math.max(0, Math.min(100 - invBarW, ins.cashSurplusRate));

    var cashChipText = ins.cashSurplus >= 0
      ? ('עודף עו״ש: ' + ins.cashSurplusRate + '%')
      : ('גירעון עו״ש: ' + ins.cashSurplusRate + '%');

    var savingsHtml =
      '<div class="insight-tile">' +
        '<div class="insight-tile-top">' +
          '<span class="insight-tile-title">💰 שיעור חיסכון אמיתי</span>' +
          '<span class="insight-pill ' + srCls + '">' + srBadge + '</span>' +
        '</div>' +
        '<div class="insight-big-val num" style="color:' + srColor + ';">' + (ins.hasIncome ? (ins.savingsRate + '%') : '—') +
          '<span class="insight-unit">מתוך ההכנסות' + (viewData.isFiltered ? ' (בטווח)' : '') + '</span>' +
        '</div>' +
        '<div class="insight-bar-track" title="השקעה (' + ins.investRate + '%) + עודף בעו״ש (' + Math.max(0, ins.cashSurplusRate) + '%)">' +
          '<div class="insight-bar-seg" style="width:' + invBarW + '%;background:var(--c2);"></div>' +
          '<div class="insight-bar-seg" style="width:' + cashBarW + '%;background:var(--net-pos);"></div>' +
        '</div>' +
        '<div class="kpi-sub-chips">' +
          '<span class="kpi-chip num"><span class="dot" style="width:6px;height:6px;background:var(--c2);"></span> השקעה ' + ins.investRate + '%</span>' +
          '<span class="kpi-chip num"><span class="dot" style="width:6px;height:6px;background:' + (ins.cashSurplus >= 0 ? 'var(--net-pos)' : 'var(--error)') + ';"></span> ' + cashChipText + '</span>' +
          '<span class="kpi-chip num">ממוצע ' + A.fmtSigned(ins.avgMonthlySave) + '/ח׳</span>' +
        '</div>' +
      '</div>';

    // ---- TILE 3: Runway (Months of Security) ----
    var rwCls = ins.runwayMonths >= 3 ? 'is-good' : (ins.runwayMonths >= 1 ? 'is-warn' : 'is-bad');
    var rwBadge = ins.burnOngoing <= 0
      ? 'ללא הוצאות שוטפות'
      : (ins.runwayMonths >= 6 ? '🛡️ כרית חזקה (6+ ח׳)' : (ins.runwayMonths >= 3 ? '✅ יציב (3–6 ח׳)' : (ins.runwayMonths >= 1 ? '⚠️ גבולי' : '🔴 מתחת לחודש')));
    var rwColor = ins.runwayMonths >= 3 ? 'var(--net-pos)' : (ins.runwayMonths >= 1 ? 'var(--c-loan-out)' : 'var(--error)');
    var rwBarW = Math.max(0, Math.min(100, Math.round((ins.runwayMonths / 6) * 100)));

    var rwChips = [
      '<span class="kpi-chip num">' + A.esc(ins.refBalanceLabel) + ': <bdi dir="ltr">' + A.fmt(ins.refBalance) + '</bdi></span>',
      '<span class="kpi-chip num">קצב שוטפות (' + ins.burnSourceLabel + '): ' + A.fmt(ins.burnOngoing) + '/ח׳</span>'
    ];
    if (ins.fullBurn > ins.burnOngoing) {
      rwChips.push('<span class="kpi-chip num">כולל מיוחדות: ' + formatMonths(ins.fullRunwayMonths) + ' ח׳</span>');
    }
    if (ins.safetyCushion > 0) {
      var aboveCushion = Math.round(ins.refBalance - ins.safetyCushion);
      var cCol = aboveCushion >= 0 ? 'var(--net-pos)' : 'var(--error)';
      rwChips.push('<span class="kpi-chip num" style="color:' + cCol + ';">מול כרית (' + A.fmt(ins.safetyCushion) + '): ' + A.fmtSigned(aboveCushion) + '</span>');
    }

    var runwayHtml =
      '<div class="insight-tile">' +
        '<div class="insight-tile-top">' +
          '<span class="insight-tile-title">🛡️ חודשי ביטחון (Runway)</span>' +
          '<span class="insight-pill ' + rwCls + '">' + rwBadge + '</span>' +
        '</div>' +
        '<div class="insight-big-val num" style="color:' + rwColor + ';">' + (ins.burnOngoing > 0 ? (formatMonths(ins.runwayMonths) + ' חודשים') : '—') +
          '<span class="insight-unit">כיסוי שוטפות מהעו״ש</span>' +
        '</div>' +
        '<div class="insight-bar-track" title="יעד מומלץ: 6 חודשי מחיה">' +
          '<div class="insight-bar-seg" style="width:' + rwBarW + '%;background:' + rwColor + ';"></div>' +
        '</div>' +
        '<div class="kpi-sub-chips">' + rwChips.join('') + '</div>' +
      '</div>';

    body.innerHTML = '<div class="insights-grid">' + pvaHtml + savingsHtml + runwayHtml + '</div>';
  }

  function setupInsightsHandlers() {
    var toggleBtn = document.getElementById('toggleMainInsightsBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        var m = A.ensureMainSettings(S.appPayload.mainData);
        m.v2InsightsCollapsed = !m.v2InsightsCollapsed;
        if (A.renderMain) A.renderMain();
        if (A.persistState) A.persistState();
      });
    }

    var body = document.getElementById('mainInsightsBody');
    if (!body) return;

    body.addEventListener('click', function (e) {
      var openMc = e.target.closest ? e.target.closest('[data-insight-open-mc]') : null;
      if (openMc) {
        if (A.openMonthCloseModal) A.openMonthCloseModal();
        return;
      }

      var presetBtn = e.target.closest ? e.target.closest('[data-insight-update-preset]') : null;
      if (presetBtn) {
        var pIdx = Number(presetBtn.dataset.insightUpdatePreset);
        var amt = Math.max(0, Math.round(Number(presetBtn.dataset.insightAmt) || 0));
        var m = A.ensureMainSettings(S.appPayload.mainData);
        var presets = A.getOngoingPresets(m);
        if (!presets[pIdx] || amt <= 0) return;
        A.pushUndo('main', 'עדכון מפתח "' + presets[pIdx].label + '" לפי ביצוע בפועל');
        m.ongoingPresets[pIdx].amount = amt;
        if (A.renderAll) A.renderAll();
        if (A.persistState) A.persistState();
        A.showToast('מפתח "' + presets[pIdx].label + '" עודכן ל-' + A.fmt(amt) + ' ✓', '↶ בטל', A.performUndo);
        return;
      }

      var applyFutureBtn = e.target.closest ? e.target.closest('[data-insight-apply-future]') : null;
      if (applyFutureBtn) {
        var targetAmt = Math.max(0, Math.round(Number(applyFutureBtn.dataset.insightApplyFuture) || 0));
        if (targetAmt <= 0) return;
        var mData = A.ensureMainSettings(S.appPayload.mainData);
        var rows = mData.v2Rows || [];
        var curIdx = A.findCurrentMonthIndex(rows);
        var startIdx = curIdx >= 0 ? curIdx : 0;
        var targetIndices = [];
        for (var i = startIdx; i < rows.length; i++) {
          if (!rows[i] || rows[i].locked) continue;
          if (A.getRowSubItems(rows[i], 'ongoingItems').length > 0) continue;
          if (Math.round(Number(rows[i].ongoing) || 0) !== targetAmt) targetIndices.push(i);
        }
        if (!targetIndices.length) return;

        var monthNames = targetIndices.map(function (idx) { return rows[idx].month || ('חודש ' + (idx + 1)); }).join(', ');
        A.openConfirmModal(
          'עדכון הוצאות שוטפות לפי ביצוע בפועל',
          'לעדכן את "הוצאות שוטפות" ל-' + A.fmt(targetAmt) + ' ב-' + targetIndices.length + ' חודשים פתוחים (' + monthNames + ')? (חודשים עם פירוט שורות מותאם לא ישונו)',
          'עדכן חודשים',
          function () {
            A.pushUndo('main', 'עדכון שוטפות עתידיות לפי ביצוע בפועל');
            targetIndices.forEach(function (idx) {
              rows[idx].ongoing = targetAmt;
            });
            A.onMainDataChanged();
            if (A.renderAll) A.renderAll();
            if (A.persistState) A.persistState();
            A.showToast('עודכנו ' + targetIndices.length + ' חודשים ל-' + A.fmt(targetAmt) + ' ✓', '↶ בטל', A.performUndo);
          },
          { tone: 'primary' }
        );
      }
    });
  }

  A.computeInsightsModel = computeInsightsModel;
  A.renderMainInsights = renderMainInsights;
  A.setupInsightsHandlers = setupInsightsHandlers;
})();

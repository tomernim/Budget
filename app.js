(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  // ==================== MAIN RANGE FILTER & JUMP TO CURRENT ====================
  function updateMainRangeFilterBar(fullRows, filterResult, currentMonthIdx) {
    var bar = document.getElementById('mainRangeFilterBar');
    if (bar) {
      bar.querySelectorAll('[data-range-filter]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', btn.dataset.rangeFilter === filterResult.mode ? 'true' : 'false');
      });
    }
    var statusEl = document.getElementById('mainRangeStatusText');
    if (statusEl) {
      if (filterResult.fallbackNote) {
        statusEl.textContent = filterResult.fallbackNote;
        statusEl.classList.remove('hidden');
      } else if (filterResult.series.isFiltered) {
        statusEl.textContent = 'מציג ' + filterResult.series.rows.length + ' מתוך ' + fullRows.length + ' חודשים';
        statusEl.classList.remove('hidden');
      } else {
        statusEl.textContent = '';
        statusEl.classList.add('hidden');
      }
    }
    var jumpBtn = document.getElementById('mainJumpCurrentBtn');
    if (jumpBtn) {
      jumpBtn.disabled = currentMonthIdx < 0;
      jumpBtn.title = currentMonthIdx >= 0
        ? ('קפוץ לחודש הנוכחי (' + (fullRows[currentMonthIdx].month || '') + ')')
        : 'החודש הנוכחי לא נמצא בטבלה';
    }
  }

  var lastMainRenderCtx = null;

  function spotlightRowElement(scope, origIdx) {
    var attr = 'data-main-row-idx';
    var isMobileView = window.matchMedia && window.matchMedia('(max-width: 767px)').matches;
    var sel = isMobileView
      ? ('#mainMobileList [' + attr + '="' + origIdx + '"]')
      : ('#mainTableBody tr[' + attr + '="' + origIdx + '"]');
    var rowEl = document.querySelector(sel) || document.querySelector('[' + attr + '="' + origIdx + '"]');
    if (!rowEl) return false;
    if (rowEl.scrollIntoView) rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    rowEl.classList.remove('row-spotlight');
    void rowEl.offsetWidth;
    rowEl.classList.add('row-spotlight');
    return true;
  }

  function jumpToRow(scope, origIdx) {
    var idxNum = Number(origIdx);
    if (isNaN(idxNum) || idxNum < 0) return;
    if (S.activeTab !== 'main') switchTab('main');

    if (S.searchQueries.main) {
      S.searchQueries.main = '';
      var sInp = document.getElementById('mainSearchInput');
      if (sInp) sInp.value = '';
      renderMain();
    }

    if (!spotlightRowElement('main', idxNum)) {
      S.rangeFilters.main = 'all';
      A.safeLocSet(C.RANGE_FILTER_MAIN_KEY, 'all');
      renderMain();
      spotlightRowElement('main', idxNum);
    }
  }

  function jumpToCurrentMonth() {
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var curIdx = A.findCurrentMonthIndex(rows);
    if (curIdx < 0) {
      A.showToast('החודש הנוכחי לא נמצא בטבלה');
      return;
    }
    jumpToRow('main', curIdx);
  }

  // ==================== MAIN KPI, ALERTS & ALLOCATION ====================
  function updateChartModeButtons() {
    var gBtn = document.getElementById('mainChartModeGrouped');
    var sBtn = document.getElementById('mainChartModeStacked');
    if (gBtn) gBtn.setAttribute('aria-pressed', S.mainChartMode === 'grouped' ? 'true' : 'false');
    if (sBtn) sBtn.setAttribute('aria-pressed', S.mainChartMode === 'stacked' ? 'true' : 'false');
  }

  function renderMainCashflowAlerts(data, safetyCushion) {
    var container = document.getElementById('mainCashflowAlerts');
    if (!container) return;

    var negRows = [];
    var warnRows = [];
    var gapRows = [];
    (data.rows || []).forEach(function (r) {
      var origIdx = typeof r.origIdx === 'number' ? r.origIdx : 0;
      if (r.endBalance < 0) {
        negRows.push({ r: r, idx: origIdx });
      } else if (safetyCushion > 0 && r.endBalance < safetyCushion) {
        warnRows.push({ r: r, idx: origIdx });
      }
      if (r.isManualEndBalance && r.manualGap !== 0) {
        gapRows.push({ r: r, idx: origIdx });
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
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '">' + A.esc(entry.r.month) + ': <bdi dir="ltr" style="color:var(--error);">' + A.fmt(entry.r.endBalance) + '</bdi></button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-danger">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🔴 התראת יתרה שלילית:</span>' +
            '<span>צפויה ירידה למינוס ' + (negRows.length === 1 ? 'בחודש אחד' : ('ב-' + negRows.length + ' חודשים')) + ' (שפל: <strong class="num" style="color:var(--error);"><bdi dir="ltr">' + A.fmt(minNeg.r.endBalance) + '</bdi></strong> ב' + A.esc(minNeg.r.month) + ')</span>' +
          '</div>' +
          '<div class="alert-chips">' + negChips + '</div>' +
        '</div>'
      );
    }

    if (warnRows.length) {
      var warnChips = warnRows.map(function (entry) {
        var shortBy = Math.round(safetyCushion - entry.r.endBalance);
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '" title="חסר ' + A.fmt(shortBy) + ' לכרית הביטחון">' + A.esc(entry.r.month) + ': ' + A.fmt(entry.r.endBalance) + '</button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-warn">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🛡️ מתחת לכרית הביטחון (' + A.fmt(safetyCushion) + '):</span>' +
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
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '">' + A.esc(entry.r.month) + ': <span style="color:' + col + ';">' + A.fmtSigned(entry.r.manualGap) + '</span></button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-gap">' +
          '<div class="alert-main">' +
            '<span class="alert-title">🔍 פער לא מוסבר ביתרה ידנית:</span>' +
            '<span>הפרש מצטבר של <strong>' + A.fmtSigned(totalGap) + '</strong> מול החישוב ' + (gapRows.length === 1 ? 'בחודש אחד' : ('ב-' + gapRows.length + ' חודשים')) + ' — ניתן ללחוץ על תגית הפער בטבלה להשלמה אוטומטית</span>' +
          '</div>' +
          '<div class="alert-chips">' + gapChips + '</div>' +
        '</div>'
      );
    }

    container.classList.remove('hidden');
    container.innerHTML = banners.join('');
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
      return '<div class="alloc-row">' +
        '<div class="alloc-row-head">' +
          '<span class="alloc-name"><span class="legend-swatch" style="background:' + it.col + '"></span><span>' + it.label + '</span></span>' +
          '<strong class="num">' + A.fmt(it.val) + ' <span class="muted">(' + pct + '%)</span></strong>' +
        '</div>' +
        '<div class="bar-bg"><div class="bar-fill" style="width:' + pct + '%;background:' + it.col + '"></div></div>' +
      '</div>';
    }).join('');

    if (data.totalLoanReturn > 0) {
      html += '<div class="alloc-row" style="background:var(--md-secondary-container);color:var(--md-on-secondary-container);">' +
        '<div class="alloc-row-head">' +
          '<span>הלוואות נכנסות בתקופה</span>' +
          '<strong class="num">+' + A.fmt(data.totalLoanReturn) + '</strong>' +
        '</div>' +
      '</div>';
    }
    document.getElementById('mainAllocationBreakdown').innerHTML = html;
  }

  function renderMainSummaryVisuals(fullData, viewData, currentMonthViewIdx, currentMonthFullIdx, safetyCushion) {
    var count = Math.max(1, viewData.rows.length);
    var invPct = viewData.totalIncome > 0 ? Math.round((viewData.totalInvest / viewData.totalIncome) * 100) : 0;
    var avgInc = Math.round(viewData.totalIncome / count);
    var avgInv = Math.round(viewData.totalInvest / count);
    var avgExp = Math.round(viewData.totalExpenses / count);
    var totalNet = viewData.totalNet != null ? viewData.totalNet : (viewData.totalIncome + viewData.totalLoanReturn - viewData.totalOutflows);
    var totalNetWithInvest = viewData.totalNetWithInvest != null ? viewData.totalNetWithInvest : (totalNet + viewData.totalInvest);
    var avgNet = Math.round(totalNet / count);
    var avgNetWithInvest = Math.round(totalNetWithInvest / count);
    var posNetMonths = (viewData.rows || []).filter(function (r) { return r.net >= 0; }).length;
    var netWithInvestPct = viewData.totalIncome > 0 ? Math.round((totalNetWithInvest / viewData.totalIncome) * 100) : 0;

    var incSub = '<span class="kpi-chip">ממוצע ' + A.fmt(avgInc) + '/ח׳</span>' +
      (viewData.totalLoanReturn > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-in);">הלוואה +' + A.fmt(viewData.totalLoanReturn) + '</span>' : '');
    var invSub = '<span class="kpi-chip">ממוצע ' + A.fmt(avgInv) + '/ח׳</span>';
    var expSub = '<span class="kpi-chip">שוטפות ' + A.fmt(viewData.totalOngoing) + '</span>' +
      '<span class="kpi-chip">מיוחדות ' + A.fmt(viewData.totalSpecial) + '</span>' +
      (viewData.totalLoanGiven > 0 ? '<span class="kpi-chip" style="color:var(--c-loan-out);">הלוואות ' + A.fmt(viewData.totalLoanGiven) + '</span>' : '');
    var netSub = '<span class="kpi-chip num">ממוצע ' + A.fmtSignedPlain(avgNet) + '/ח׳</span>';

    S.lastMainEndBalance = viewData.endBalance;
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    var growthLbl = viewData.isFiltered ? 'שינוי נטו בטווח:' : 'שינוי נטו בתקופה:';
    var monthCountChip = viewData.isFiltered
      ? (viewData.rows.length + '/' + fullData.rows.length + ' חודשים')
      : (viewData.rows.length + ' חודשים');

    var cushionLabel = cushion > 0 ? ('כרית ביטחון: ' + A.fmt(cushion)) : 'הגדר כרית ביטחון';
    var shieldIcon = A.ICONS ? '<span class="icon icon-sm">' + A.ICONS.shield + '</span>' : '🛡️';
    var editIcon = A.ICONS ? '<span class="icon" style="width:14px;height:14px;">' + A.ICONS.edit + '</span>' : '✎';
    var bankIcon = A.ICONS ? '<span class="icon icon-sm">' + A.ICONS.bank + '</span>' : '🏦';
    var softBurst = A.M3_SHAPES ? A.M3_SHAPES.softBurst : '';

    var whatIfPillHtml = '';
    if (S.gnWhatIfEnabled && A.computeGeneralNotesWhatIf) {
      var wi = A.computeGeneralNotesWhatIf();
      if (wi.pricedCount > 0 && wi.includedCount > 0) {
        var projBal = Math.round(viewData.endBalance + wi.netImpact);
        whatIfPillHtml = '<button type="button" class="hero-pill num' + (projBal < 0 ? ' is-danger' : '') + '" data-jump-gn="1" title="תצוגת מה אם — כולל ' + wi.includedCount + ' פריטים ללא תאריך (' + A.fmtSigned(wi.netImpact).replace(/<[^>]+>/g, '') + ')">🔮 כולל אפשריים: ' + A.fmt(projBal) + '</button>';
      }
    }

    var heroInlineEditor = '';
    if (S.isEditingSafetyCushion) {
      heroInlineEditor = '<div class="start-bal-inline">' +
        '<input id="mainSafetyCushionInput" type="number" inputmode="numeric" dir="ltr" step="500" min="0" class="input num" value="' + cushion + '" placeholder="כרית ביטחון ₪" aria-label="כרית ביטחון בשקלים" />' +
        '<button type="button" class="btn btn-primary" data-save-safety-cushion title="שמור">✓ שמור</button>' +
        '<button type="button" class="btn btn-outlined" data-cancel-safety-cushion title="ביטול">✕</button>' +
      '</div>';
    }

    // Stacked Proportion Bar segments inside Hero Card (TomerSalary signature)
    var barDenom = Math.max(1, viewData.totalOutflows + Math.max(0, viewData.netGrowth));
    var tierSegs = [
      { label: 'השקעה', val: Math.max(0, viewData.totalInvest), color: 'var(--c2)' },
      { label: 'שוטפות', val: Math.max(0, viewData.totalOngoing), color: 'var(--c4)' },
      { label: 'מיוחדות', val: Math.max(0, viewData.totalSpecial), color: 'var(--c3)' },
      { label: 'הלוואות', val: Math.max(0, viewData.totalLoanGiven), color: 'var(--c-loan-out)' },
      { label: 'עודף בעו״ש', val: Math.max(0, viewData.netGrowth), color: 'var(--md-primary)' }
    ].filter(function (seg) { return seg.val > 0; });

    var tierBarHtml = tierSegs.length
      ? tierSegs.map(function (seg) {
          var wPct = ((seg.val / barDenom) * 100).toFixed(2);
          return '<div class="tier-segment" style="width:' + wPct + '%;background:' + seg.color + '" title="' + seg.label + ': ' + A.fmt(seg.val) + ' (' + Math.round((seg.val / barDenom) * 100) + '%)"></div>';
        }).join('')
      : '<div class="tier-segment" style="width:100%;background:var(--md-outline-variant);opacity:0.4"></div>';

    var tierLegendHtml = tierSegs.map(function (seg) {
      var pct = Math.round((seg.val / barDenom) * 100);
      return '<span class="legend-item">' +
        '<span class="legend-swatch" style="background:' + seg.color + '"></span>' +
        '<span>' + seg.label + ' (' + pct + '%)</span>' +
      '</span>';
    }).join('');

    var heroCardHtml =
      '<div class="hero-card">' +
        '<div class="hero-shape-decor">' + softBurst + '</div>' +
        '<div class="hero-header-row">' +
          '<span class="hero-pill num">' + monthCountChip + '</span>' +
          '<div class="row" style="gap:6px;">' +
            '<button type="button" class="hero-pill num" data-edit-safety-cushion title="לחץ להגדרת סף כרית ביטחון להתראות">' +
              shieldIcon + '<span>' + cushionLabel + '</span>' + editIcon +
            '</button>' +
            whatIfPillHtml +
          '</div>' +
        '</div>' +
        '<div class="hero-main-block">' +
          '<div class="hero-eyebrow">כסף בחשבון בסוף התקופה (עו״ש נטו)</div>' +
          '<div class="hero-amount tabular' + (viewData.endBalance < 0 ? ' is-danger' : '') + '" data-hero-end-balance>' + (viewData.endBalance < 0 ? ('\u200E-' + A.fmt(Math.abs(viewData.endBalance))) : A.fmt(viewData.endBalance)) + '</div>' +
          '<div class="hero-subline tabular">' +
            '<span>' + growthLbl + ' <strong>' + A.fmtSigned(viewData.netGrowth) + '</strong></span>' +
            '<span>הכנסות: ' + A.fmt(viewData.totalIncome) + '</span>' +
            '<span>השקעות: ' + A.fmt(viewData.totalInvest) + ' (' + invPct + '%)</span>' +
          '</div>' +
          heroInlineEditor +
        '</div>' +
        '<div class="tier-bar-wrap">' +
          '<div class="tier-bar" role="img" aria-label="התפלגות הכסף בחשבון">' + tierBarHtml + '</div>' +
          '<div class="tier-legend tabular">' + tierLegendHtml + '</div>' +
        '</div>' +
      '</div>';

    var sideHighlightHtml =
      '<div class="highlight-card">' +
        '<div class="highlight-card-info">' +
          '<span class="highlight-card-label">תזרים נטו + השקעות (הכסף שנותר אצלך)</span>' +
          '<span class="highlight-card-value tabular" style="color:' + (totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)') + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</span>' +
          '<div class="highlight-card-meta">' +
            '<span class="kpi-chip num">ממוצע ' + A.fmtSignedPlain(avgNetWithInvest) + '/ח׳</span>' +
            (viewData.totalIncome > 0 ? '<span class="tag-pill primary num">' + netWithInvestPct + '% מהכנסות</span>' : '') +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-tertiary" data-hero-open-mc="1" title="פתח אשף סגירת חודש והתאמה לבנק">' +
          bankIcon + '<span>סגירת חודש</span>' +
        '</button>' +
      '</div>';

    var sideKpisHtml =
      '<div class="kpi-grid">' +
        A.kpiCard('סה״כ הכנסות צפויות', A.fmt(viewData.totalIncome), incSub, 'var(--c1)', false, '<span class="tag-pill neutral num">' + viewData.rows.length + ' חוד׳</span>') +
        A.kpiCard('סה״כ הפרשה להשקעה', A.fmt(viewData.totalInvest), invSub, 'var(--c2)', false, '<span class="tag-pill primary num">' + invPct + '%</span>', '', 'tone-secondary') +
        A.kpiCard('סה״כ הוצאות', A.fmt(viewData.totalExpenses), expSub, 'var(--c3)', false, '<span class="tag-pill tertiary num">' + A.fmt(avgExp) + '/ח׳</span>', '', 'tone-tertiary') +
        A.kpiCard('סה״כ תזרים נטו', A.fmtSignedPlain(totalNet), netSub, totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)', false, '<span class="tag-pill secondary num">' + posNetMonths + '/' + viewData.rows.length + ' חיוביים</span>') +
      '</div>';

    document.getElementById('mainKpis').innerHTML =
      heroCardHtml +
      '<div class="hero-side">' + sideHighlightHtml + sideKpisHtml + '</div>';

    if (S.isEditingSafetyCushion) {
      var cInp = document.getElementById('mainSafetyCushionInput');
      if (cInp) { cInp.focus(); cInp.select(); }
    }

    renderMainCashflowAlerts(viewData, cushion);
    updateChartModeButtons();

    if (window.BudgetCharts) {
      window.BudgetCharts.renderMainChart(viewData.rows, {
        mode: S.mainChartMode,
        currentMonthIdx: currentMonthViewIdx,
        safetyCushion: cushion
      });
    }
    renderMainAllocation(viewData);
    if (A.renderMainInsights) {
      A.renderMainInsights(fullData, viewData, currentMonthFullIdx, cushion);
    }
  }

  function renderMain() {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var fullData = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var currentMonthFullIdx = A.findCurrentMonthIndex(fullData.rows);
    var filterResult = A.filterComputedSeriesByRange(fullData, S.rangeFilters.main, currentMonthFullIdx);
    var viewData = filterResult.series;
    var safetyCushion = Math.max(0, Number(m.v2SafetyCushion) || 0);

    lastMainRenderCtx = {
      fullData: fullData,
      viewData: viewData,
      currentMonthFullIdx: currentMonthFullIdx,
      safetyCushion: safetyCushion
    };

    updateMainRangeFilterBar(fullData.rows, filterResult, currentMonthFullIdx);
    renderMainSummaryVisuals(fullData, viewData, filterResult.currentMonthViewIdx, currentMonthFullIdx, safetyCushion);
    if (A.renderLoansSection) A.renderLoansSection('main');
    renderMainPropagateBar();
    renderMainTable(viewData, fullData, currentMonthFullIdx, safetyCushion);
    if (A.renderGeneralNotesWhatIfBanner) A.renderGeneralNotesWhatIfBanner();
  }

  function renderMainTable(data, fullData, currentMonthIdx, safetyCushion) {
    var allRows = (fullData && fullData.rows) || data.rows;
    var curIdx = typeof currentMonthIdx === 'number' ? currentMonthIdx : -1;
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    A.updateToggleAllNotesBtn('main', data.rows);
    var q = S.searchQueries.main;
    var filtered = [];
    data.rows.forEach(function (r) {
      var origIdx = typeof r.origIdx === 'number' ? r.origIdx : 0;
      if (A.rowMatchesSearch(r, q)) filtered.push({ r: r, idx: origIdx });
    });
    A.updateSearchStatusBar('main', filtered.length, data.rows.length);

    var isMobile = A.isMobileViewport ? A.isMobileViewport() : false;
    var tbody = document.getElementById('mainTableBody');
    var tfoot = document.getElementById('mainTableFoot');
    var mobileList = document.getElementById('mainMobileList');
    var totalNet = data.totalNet != null ? data.totalNet : (data.totalIncome + data.totalLoanReturn - data.totalOutflows);
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var totalNetWithInvest = data.totalNetWithInvest != null ? data.totalNetWithInvest : (totalNet + data.totalInvest);
    var totalNetInvCol = totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var footEndCol = data.endBalance < 0 ? 'var(--error)' : 'var(--success)';
    var footLabel = data.isFiltered ? ('סה״כ בטווח (' + data.rows.length + ')') : 'סה״כ';
    var emptyTableMsg = String(q || '').trim()
      ? ('לא נמצאו חודשים התואמים לחיפוש "' + A.esc(q) + '"')
      : 'אין עדיין חודשים בטבלה — לחץ על "+ חודש חדש" כדי להתחיל';

    if (!isMobile) {
      if (mobileList && mobileList.childNodes.length) mobileList.innerHTML = '';
      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:24px;" class="muted">' + emptyTableMsg + '</td></tr>';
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
          var endMetaHtml = A.renderEndBalanceMetaHtml('main', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var modeLbl = A.getOngoingModeLabel(r.ongoing);
          var isOpen = A.isRowNotesExpanded('main', r, idx);
          var canMoveUp = idx > 0 && !allRows[idx - 1].locked;
          var canMoveDown = idx < allRows.length - 1 && !allRows[idx + 1].locked;
          var endTitle = r.isManualEndBalance
            ? ('יתרה ידנית (חישוב אוטומטי: ' + A.fmt(r.calcEndBalance) + (r.manualGap !== 0 ? ' · פער: ' + (r.manualGap > 0 ? '+' : '-') + A.fmt(Math.abs(r.manualGap)) : '') + ')')
            : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב כמו 5000+200)';
          var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('הלוואה נכנסת: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
          var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('הלוואה יוצאת: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

          var rowHtml;
          if (r.locked) {
            var lockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
            rowHtml = '<tr class="row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
              '<td class="nowrap" style="font-weight:700;"><div>' + A.highlightMatch(r.month, q) + '</div>' + (isCurrent ? '<span class="current-month-pill">● החודש</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.income) + '</td>' +
              '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + A.fmt(r.loanReturn) : A.fmt(0)) + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.special) + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.ongoing) + '</td>' +
              '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + A.fmt(r.loanGiven) + '</td>' +
              '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td class="locked-cell-val" style="font-weight:700;' + lockedEndCol + '"><div><span data-locked-end-cell="' + idx + '">' + A.fmt(r.endBalance) + '</span>' + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</div>' + endMetaHtml + '</td>' +
              '<td>' + A.renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
              '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
            '</tr>';
          } else {
            var modeBtnHtml = '<button type="button" class="btn" style="padding:3px 7px;" data-main-mode="' + idx + '">' + A.esc(modeLbl) + '</button>';
            rowHtml = '<tr class="' + timeCls.trim() + '" data-main-row-idx="' + idx + '">' +
              '<td><div><input class="cell-input" style="text-align:right;font-weight:600;min-width:78px;" type="text" data-idx="' + idx + '" data-field="month" value="' + A.esc(r.month) + '"/>' + monthBadge + '</div></td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'income', 'incomeItems') + '</td>' +
              '<td><div><input class="cell-input" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);font-weight:700;' : '') + '" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '" title="' + A.esc(retTitle) + '"/>' +
                (r.linkedLoanReturn > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') +
              '</div></td>' +
              '<td><div class="invest-cell-wrap">' +
                '<input class="cell-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '" title="ניתן להקליד גם חישוב"/>' +
                '<div class="invest-slider-row">' +
                  '<input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + A.esc(r.month) + '"/>' +
                  '<span class="muted num invest-pct-pill" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span>' +
                '</div>' +
              '</div></td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'special', 'specialItems') + '</td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'ongoing', 'ongoingItems', modeBtnHtml) + '</td>' +
              '<td><div><input class="cell-input" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);font-weight:700;' : '') + '" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '" title="' + A.esc(giveTitle) + '"/>' +
                (r.linkedLoanGiven > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') +
              '</div></td>' +
              '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td><div><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="font-weight:700;min-width:64px;" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '" title="' + A.esc(endTitle) + '"/>' +
                (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + A.esc(A.fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
              '</div>' + endMetaHtml + '</div></td>' +
              '<td>' + A.renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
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
            rowHtml += '<tr class="notes-drawer-row' + (r.locked ? ' row-locked' : '') + '"><td colspan="12"><div class="notes-drawer-grid">' + A.renderNotesEditors('main', r, idx) + '</div></td></tr>';
          }
          return rowHtml;
        }).join('');
      }

      if (tfoot) {
        tfoot.innerHTML =
          '<tr><td>' + footLabel + '</td><td class="num nowrap">' + A.fmt(data.totalIncome) + '</td>' +
          '<td class="num nowrap" style="color:var(--c-loan-in);">' + A.fmt(data.totalLoanReturn) + '</td>' +
          '<td class="num nowrap" data-main-foot-invest>' + A.fmt(data.totalInvest) + '</td>' +
          '<td class="num nowrap">' + A.fmt(data.totalSpecial) + '</td><td class="num nowrap">' + A.fmt(data.totalOngoing) + '</td>' +
          '<td class="num nowrap" style="color:var(--c-loan-out);">' + A.fmt(data.totalLoanGiven) + '</td>' +
          '<td class="num nowrap" data-main-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</td>' +
          '<td class="num nowrap" data-main-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</td>' +
          '<td class="num nowrap" data-main-foot-end style="color:' + footEndCol + '">' + A.fmt(data.endBalance) + '</td><td colspan="2"></td></tr>';
      }
      return;
    }

    if (tbody && tbody.childNodes.length) tbody.innerHTML = '';
    if (tfoot && tfoot.childNodes.length) tfoot.innerHTML = '';

    if (mobileList) {
      if (!filtered.length) {
        mobileList.innerHTML = '<div class="gn-empty">' + emptyTableMsg + '</div>';
      } else {
        mobileList.innerHTML = filtered.map(function (entry) {
          var r = entry.r;
          var idx = entry.idx;
          var isCurrent = idx === curIdx;
          var isPast = curIdx >= 0 && idx < curIdx;
          var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
          var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
          var endMetaHtml = A.renderEndBalanceMetaHtml('main', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var modeLbl = A.getOngoingModeLabel(r.ongoing);
          var isOpen = A.isRowNotesExpanded('main', r, idx);
          var canMoveUp = idx > 0 && !allRows[idx - 1].locked;
          var canMoveDown = idx < allRows.length - 1 && !allRows[idx + 1].locked;
          var hasOngoingItems = A.getRowSubItems(r, 'ongoingItems').length > 0;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            var mLockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
            return '<div class="m-row-card row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + A.highlightMatch(r.month, q) + '</strong>' + (isCurrent ? '<span class="current-month-pill" style="margin-top:0;">● החודש</span>' : '') + '<span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-net-invest-cell="' + idx + '" style="color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</strong></div>' +
                '<div class="m-summary-cell m-summary-cell-full"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num" data-locked-end-cell="' + idx + '" style="' + mLockedEndCol + '">' + A.fmt(r.endBalance) + '</strong>' + endMetaHtml + '</div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + A.fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + A.fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + A.fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + A.fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>הלוואה נכנסת</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + A.fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>הלוואה יוצאת</span><strong style="color:var(--c-loan-out)">' + A.fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              A.renderLockedNotesChips(r, 'main') +
            '</div>';
          }

          var mobileTimeBadge = isCurrent
            ? '<div class="row" style="gap:6px;"><span class="current-month-pill" style="margin-top:0;">● החודש הנוכחי</span></div>'
            : (isPast ? '<div class="row" style="gap:6px;"><span class="past-month-pill" style="margin-top:0;">חודש שעבר</span></div>' : '');

          return '<div class="m-row-card' + timeCls + '" data-main-row-idx="' + idx + '">' +
            mobileTimeBadge +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-idx="' + idx + '" data-field="month" value="' + A.esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-main-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              (hasOngoingItems ? '' : '<button type="button" class="btn" style="padding:6px 10px;" data-main-mode="' + idx + '">' + A.esc(modeLbl) + '</button>') +
              '<button type="button" class="btn btn-outlined" style="padding:6px 9px;" data-main-close-month="' + idx + '" title="סגירת חודש והתאמה לבנק" aria-label="סגירת חודש והתאמה לבנק">🏦</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-main-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-main-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-net-invest-cell="' + idx + '" style="color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</strong></div>' +
              '<div class="m-summary-cell m-summary-cell-full"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="padding:6px 8px;font-size:15px;" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div>' + endMetaHtml + '</div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              A.renderMobileCatField('main', r, idx, 'הכנסות צפויות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">הלוואה נכנסת</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">הפרשה להשקעה</label><span class="note-tag num" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + A.esc(r.month) + '"/></div>' +
              A.renderMobileCatField('main', r, idx, 'הוצאות מיוחדות', 'special', 'specialItems') +
              A.renderMobileCatField('main', r, idx, 'הוצאות שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">הלוואה יוצאת</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            A.renderMobileNotesBox('main', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>' + footLabel + '</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + A.fmt(data.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה נכנסת</span><strong class="num">' + A.fmt(data.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-main-foot-invest>' + A.fmt(data.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + A.fmt(data.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + A.fmt(data.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה יוצאת</span><strong class="num">' + A.fmt(data.totalLoanGiven) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-main-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-main-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</strong></div>' +
            '<div class="m-summary-cell m-totals-cell-full"><span class="m-field-label">יתרה סופית</span><strong class="num" data-main-foot-end style="color:' + footEndCol + '">' + A.fmt(data.endBalance) + '</strong></div>' +
          '</div>' +
        '</div>';
      }
    }
  }

  // ==================== TABS & MASTER RENDER ====================
  function renderAll() {
    if (window.BudgetCharts) window.BudgetCharts.hideTooltip();
    if (S.activeTab === 'main') renderMain();
    else if (A.renderSimulator) A.renderSimulator();
    if (A.renderGeneralNotes) A.renderGeneralNotes();
    A.updateHistoryButtons();
    if (A.updateHeaderConnectionSubtitle) A.updateHeaderConnectionSubtitle();
  }

  function switchTab(name) {
    S.activeTab = name;
    var isMain = name === 'main';
    var tabMain = document.getElementById('tabMainBtn');
    var tabSim = document.getElementById('tabSimBtn');
    if (tabMain) {
      tabMain.setAttribute('aria-selected', isMain ? 'true' : 'false');
      tabMain.setAttribute('tabindex', isMain ? '0' : '-1');
      tabMain.classList.toggle('active', isMain);
    }
    if (tabSim) {
      tabSim.setAttribute('aria-selected', !isMain ? 'true' : 'false');
      tabSim.setAttribute('tabindex', !isMain ? '0' : '-1');
      tabSim.classList.toggle('active', !isMain);
    }

    [['railTabMain', 'railTabSim'], ['mobileTabMain', 'mobileTabSim']].forEach(function (pair) {
      var mEl = document.getElementById(pair[0]);
      var sEl = document.getElementById(pair[1]);
      if (mEl) {
        if (isMain) mEl.setAttribute('aria-current', 'page');
        else mEl.removeAttribute('aria-current');
        mEl.classList.toggle('active', isMain);
      }
      if (sEl) {
        if (!isMain) sEl.setAttribute('aria-current', 'page');
        else sEl.removeAttribute('aria-current');
        sEl.classList.toggle('active', !isMain);
      }
    });
    var titleEl = document.getElementById('topBarTitle');
    if (titleEl) {
      titleEl.textContent = isMain
        ? 'ניהול תקציב כי אני אחראי ותותח'
        : 'סימולטור יעדים AI · תכנון חיסכון חכם';
    }
    document.getElementById('panel-main').classList.toggle('hidden', !isMain);
    document.getElementById('panel-simulator').classList.toggle('hidden', isMain);
    var mobileFabWrap = document.querySelector('.mobile-fab-wrap');
    if (mobileFabWrap) mobileFabWrap.classList.toggle('hidden', !isMain);
    renderAll();
  }

  // ==================== MAIN TABLE EVENTS ====================
  var mainSliderRafId = null;
  var pendingSliderUpdate = null;

  function getEffectiveRowIncome(row) {
    if (!row) return 0;
    var items = A.getRowSubItems(row, 'incomeItems');
    if (items.length > 0) return A.sumSubItems(items);
    return Number(row.income) || 0;
  }

  function flushMainInvestRowInPlace(idx, pct, activeSliderEl) {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var fullData = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var curFullIdx = A.findCurrentMonthIndex(fullData.rows);
    var filterResult = A.filterComputedSeriesByRange(fullData, S.rangeFilters.main, curFullIdx);
    var viewData = filterResult.series;
    var safetyCushion = Math.max(0, Number(m.v2SafetyCushion) || 0);

    S.lastMainEndBalance = viewData.endBalance;
    lastMainRenderCtx = {
      fullData: fullData,
      viewData: viewData,
      currentMonthFullIdx: curFullIdx,
      safetyCushion: safetyCushion
    };

    var heroBalEl = document.querySelector('[data-hero-end-balance]');
    if (heroBalEl) {
      heroBalEl.textContent = viewData.endBalance < 0 ? ('\u200E-' + A.fmt(Math.abs(viewData.endBalance))) : A.fmt(viewData.endBalance);
      heroBalEl.classList.toggle('is-danger', viewData.endBalance < 0);
    }

    var row = fullData.rows[idx];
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
      fullData.rows.forEach(function (r) {
        var rIdx = r.origIdx;
        var netCell = c.querySelector('[data-net-cell="' + rIdx + '"]');
        if (netCell) {
          netCell.textContent = A.fmtSignedPlain(r.net);
          netCell.style.color = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var netInvCell = c.querySelector('[data-net-invest-cell="' + rIdx + '"]');
        if (netInvCell) {
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          netInvCell.textContent = A.fmtSignedPlain(netWithInv);
          netInvCell.style.color = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var endInp = c.querySelector('[data-idx="' + rIdx + '"][data-field="endBalance"]');
        if (endInp) endInp.value = r.endBalance;
        var lockedEnd = c.querySelector('[data-locked-end-cell="' + rIdx + '"]');
        if (lockedEnd) lockedEnd.textContent = A.fmt(r.endBalance);
      });
    });

    var totalNet = viewData.totalNet != null ? viewData.totalNet : (viewData.totalIncome + viewData.totalLoanReturn - viewData.totalOutflows);
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var totalNetWithInvest = viewData.totalNetWithInvest != null ? viewData.totalNetWithInvest : (totalNet + viewData.totalInvest);
    var totalNetInvCol = totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var footEndCol = viewData.endBalance < 0 ? 'var(--error)' : 'var(--success)';
    document.querySelectorAll('[data-main-foot-invest]').forEach(function (el) { el.textContent = A.fmt(viewData.totalInvest); });
    document.querySelectorAll('[data-main-foot-net]').forEach(function (el) {
      el.textContent = A.fmtSignedPlain(totalNet);
      el.style.color = totalNetCol;
    });
    document.querySelectorAll('[data-main-foot-net-invest]').forEach(function (el) {
      el.textContent = A.fmtSignedPlain(totalNetWithInvest);
      el.style.color = totalNetInvCol;
    });
    document.querySelectorAll('[data-main-foot-end]').forEach(function (el) {
      el.textContent = A.fmt(viewData.endBalance);
      el.style.color = footEndCol;
    });
  }

  function updateMainInvestRowInPlace(idx, pct, activeSliderEl) {
    pendingSliderUpdate = { idx: idx, pct: pct, activeSliderEl: activeSliderEl };
    if (mainSliderRafId !== null) return;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    mainSliderRafId = raf(function () {
      mainSliderRafId = null;
      var job = pendingSliderUpdate;
      pendingSliderUpdate = null;
      if (job) flushMainInvestRowInPlace(job.idx, job.pct, job.activeSliderEl);
    });
  }

  function handleMainInput(e) {
    var el = e.target;
    if (!el || el.dataset.mainInvestSlider == null) return;
    var idx = Number(el.dataset.mainInvestSlider);
    var row = S.appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    if (!S.mainSliderUndoSnapshot) {
      S.mainSliderUndoSnapshot = A.makeHistorySnapshot('main', 'אחוז הפרשה להשקעה');
    }
    var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
    row.investPct = pct;
    row.invest = Math.round(getEffectiveRowIncome(row) * (pct / 100));
    updateMainInvestRowInPlace(idx, pct, el);
  }

  function clearOrphanSliderSnapshotSoon(e) {
    var el = e && e.target;
    if (!el || !el.dataset || el.dataset.mainInvestSlider == null) return;
    if (!S.mainSliderUndoSnapshot) return;
    setTimeout(function () {
      if (S.mainSliderUndoSnapshot) {
        // User dragged slider and returned to original value so 'change' never fired
        S.mainSliderUndoSnapshot = null;
        renderMain();
      }
    }, 60);
  }

  // ==================== PROPAGATE FORWARD (8א — החל מכאן והלאה ↴) ====================
  var PROPAGATE_FIELD_META = {
    income: { label: 'הכנסות צפויות', itemsField: 'incomeItems' },
    ongoing: { label: 'הוצאות שוטפות', itemsField: 'ongoingItems' },
    special: { label: 'הוצאות מיוחדות', itemsField: 'specialItems' },
    investPct: { label: 'אחוז השקעה', itemsField: null },
    invest: { label: 'הפרשה להשקעה', itemsField: null }
  };

  function resolvePropagateSourceIdx(spec) {
    if (!spec) return -1;
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    if (spec.rowId) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i] && rows[i].id === spec.rowId) return i;
      }
      return -1;
    }
    return (typeof spec.rowIdx === 'number' && rows[spec.rowIdx]) ? spec.rowIdx : -1;
  }

  function analyzePropagateTargets(rowIdx, field) {
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var meta = PROPAGATE_FIELD_META[field];
    var res = { open: [], locked: [], subItems: [] };
    if (!meta || rowIdx < 0) return res;
    for (var j = rowIdx + 1; j < rows.length; j++) {
      var r = rows[j];
      if (!r) continue;
      var label = r.month || ('חודש ' + (j + 1));
      if (meta.itemsField && A.getRowSubItems(r, meta.itemsField).length > 0) {
        res.subItems.push({ idx: j, month: label, locked: !!r.locked });
        continue;
      }
      if (r.locked) {
        res.locked.push({ idx: j, month: label, bankClosed: !!r.bankCloseMeta });
      } else {
        res.open.push({ idx: j, month: label });
      }
    }
    return res;
  }

  function formatPropagateMonthList(items, maxShow) {
    if (!items || !items.length) return '';
    var limit = maxShow || 3;
    var shown = items.slice(0, limit).map(function (it) { return it.month; });
    var rest = items.length - shown.length;
    return shown.join(', ') + (rest > 0 ? (' ועוד ' + rest) : '');
  }

  function renderPropagateMonthChips(items, maxShow, isLocked) {
    var limit = maxShow || 5;
    var shown = items.slice(0, limit);
    var rest = items.slice(limit);
    var html = shown.map(function (it) {
      var icon = isLocked ? (it.bankClosed ? '🔒🏦 ' : '🔒 ') : '';
      var tip = isLocked
        ? (it.bankClosed ? 'חודש סגור מול הבנק ונעול — לחץ לקפיצה לשורה' : 'חודש נעול — לחץ לקפיצה לשורה')
        : 'שורה עם פירוט סעיפים — לחץ לקפיצה לשורה';
      return '<button type="button" class="propagate-month-chip' + (isLocked ? ' is-locked' : '') + '" data-propagate-jump="' + it.idx + '" title="' + tip + '">' + icon + A.esc(it.month) + '</button>';
    }).join('');
    if (rest.length > 0) {
      var restNames = rest.map(function (it) { return it.month; }).join(', ');
      html += '<span class="propagate-month-more" title="' + A.esc(restNames) + '">+' + rest.length + ' נוספים</span>';
    }
    return html;
  }

  function renderMainPropagateBar() {
    var bar = document.getElementById('mainPropagateBar');
    if (!bar) return;
    var spec = S.pendingMainPropagate;
    var liveIdx = resolvePropagateSourceIdx(spec);
    if (!spec || liveIdx < 0) {
      S.pendingMainPropagate = null;
      bar.classList.add('hidden');
      bar.classList.remove('is-warning');
      bar.innerHTML = '';
      return;
    }

    var analysis = analyzePropagateTargets(liveIdx, spec.field);
    var openCount = analysis.open.length;
    var lockedCount = analysis.locked.length;
    var subCount = analysis.subItems.length;

    // Follow-up state after applying only to open months when locked months were skipped
    if (spec.mode === 'skippedLocked') {
      if (lockedCount === 0) {
        S.pendingMainPropagate = null;
        bar.classList.add('hidden');
        bar.classList.remove('is-warning');
        bar.innerHTML = '';
        return;
      }
      var skippedTitle = lockedCount === 1
        ? 'חודש אחד לא עודכן כי הוא נעול:'
        : (lockedCount + ' חודשים לא עודכנו כי הם נעולים:');
      var applyLockedLbl = lockedCount === 1
        ? '🔓 החל גם על הנעול (ויישאר נעול)'
        : ('🔓 החל גם על ' + lockedCount + ' הנעולים (ויישארו נעולים)');
      bar.classList.remove('hidden');
      bar.classList.add('is-warning');
      bar.innerHTML =
        '<div class="propagate-bar-body">' +
          '<div class="propagate-bar-text">' +
            '<span>✓ הוחל (<strong>' + A.esc(spec.fieldLabel) + ': ' + A.esc(spec.valueDisplay) + '</strong>) על הפתוחים</span>' +
          '</div>' +
          '<div class="propagate-locked-warn">' +
            '<span class="propagate-locked-label">🔒 <strong>' + skippedTitle + '</strong></span>' +
            '<div class="propagate-chips">' + renderPropagateMonthChips(analysis.locked, 5, true) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="propagate-bar-actions">' +
          '<button type="button" class="btn btn-outlined propagate-locked-btn" data-propagate-apply="locked">' + applyLockedLbl + '</button>' +
          '<button type="button" class="btn btn-outlined propagate-dismiss-btn" data-propagate-dismiss="1" aria-label="סגור הודעה">✕</button>' +
        '</div>';
      return;
    }

    // Normal offer state
    if (openCount === 0 && lockedCount === 0) {
      S.pendingMainPropagate = null;
      bar.classList.add('hidden');
      bar.classList.remove('is-warning');
      bar.innerHTML = '';
      return;
    }

    var lockedWarnHtml = '';
    if (lockedCount > 0) {
      var warnHeading = openCount === 0
        ? (lockedCount === 1 ? '🔒 החודש הבא נעול:' : ('🔒 כל ' + lockedCount + ' החודשים הבאים נעולים:'))
        : (lockedCount === 1 ? '🔒 ידולג כברירת מחדל (חודש נעול):' : ('🔒 ידולגו כברירת מחדל (' + lockedCount + ' נעולים):'));
      lockedWarnHtml =
        '<div class="propagate-locked-warn">' +
          '<span class="propagate-locked-label"><strong>' + warnHeading + '</strong></span>' +
          '<div class="propagate-chips">' + renderPropagateMonthChips(analysis.locked, 5, true) + '</div>' +
        '</div>';
    }

    var subNoteHtml = '';
    if (subCount > 0) {
      subNoteHtml =
        '<div class="propagate-subitems-note">' +
          '<span>📋 ידולגו (' + (subCount === 1 ? 'חודש עם פירוט סעיפים' : (subCount + ' חודשים עם פירוט סעיפים')) + '):</span>' +
          '<div class="propagate-chips">' + renderPropagateMonthChips(analysis.subItems, 4, false) + '</div>' +
        '</div>';
    }

    var actionsHtml = '';
    if (openCount > 0) {
      var openBtnLbl = lockedCount > 0
        ? (openCount === 1 ? '↴ החל על 1 פתוח' : ('↴ החל על ' + openCount + ' הפתוחים'))
        : (openCount === 1 ? '↴ החל על חודש פתוח אחד הבא' : ('↴ החל על ' + openCount + ' החודשים הפתוחים הבאים'));
      actionsHtml += '<button type="button" class="btn btn-primary propagate-apply-btn" data-propagate-apply="open">' + openBtnLbl + '</button>';
    }
    if (lockedCount > 0) {
      var totalWithLocked = openCount + lockedCount;
      var inclBtnLbl = openCount > 0
        ? ('🔓 החל גם על הנעולים (' + totalWithLocked + ')')
        : (lockedCount === 1 ? '🔓 החל על החודש הנעול (ויישאר נעול)' : ('🔓 החל על ' + lockedCount + ' הנעולים (ויישארו נעולים)'));
      actionsHtml += '<button type="button" class="btn btn-outlined propagate-locked-btn" data-propagate-apply="all" title="יעדכן גם את החודשים הנעולים וישאיר אותם נעולים לאחר מכן">' + inclBtnLbl + '</button>';
    }
    actionsHtml += '<button type="button" class="btn btn-outlined propagate-dismiss-btn" data-propagate-dismiss="1" aria-label="סגור הצעה">✕</button>';

    bar.classList.remove('hidden');
    bar.classList.toggle('is-warning', lockedCount > 0);
    bar.innerHTML =
      '<div class="propagate-bar-body">' +
        '<div class="propagate-bar-text">' +
          '<span>↴ עדכנת ב<strong>' + A.esc(spec.monthName) + '</strong> את <strong>' + A.esc(spec.fieldLabel) + '</strong> ל-<strong class="num">' + A.esc(spec.valueDisplay) + '</strong></span>' +
        '</div>' +
        lockedWarnHtml +
        subNoteHtml +
      '</div>' +
      '<div class="propagate-bar-actions">' + actionsHtml + '</div>';
  }

  function applyPropagateValueToRow(r, spec) {
    if (spec.field === 'income') {
      r.income = spec.value;
      r.investPct = A.getRowInvestPct(r);
      r.invest = Math.round(spec.value * (r.investPct / 100));
    } else if (spec.field === 'ongoing') {
      r.ongoing = spec.value;
    } else if (spec.field === 'special') {
      r.special = spec.value;
    } else if (spec.field === 'investPct') {
      var effInc = getEffectiveRowIncome(r);
      r.investPct = spec.value;
      r.invest = Math.round(effInc * (spec.value / 100));
    } else if (spec.field === 'invest') {
      r.invest = spec.value;
      var inc = getEffectiveRowIncome(r);
      r.investPct = inc > 0 ? Math.min(100, Math.max(0, Math.round((spec.value / inc) * 100))) : 0;
    }
    // Clear manualEndBalance override so propagated edits flow cleanly into balance without leaving phantom gaps
    delete r.manualEndBalance;
  }

  function applyMainPropagateForward(specOverride, applyMode) {
    if (S.isBootSyncPending) {
      A.showToast('ממתין להשלמת הסנכרון מ-Firebase...');
      return;
    }
    var spec = specOverride || S.pendingMainPropagate;
    var liveIdx = resolvePropagateSourceIdx(spec);
    if (!spec || liveIdx < 0) {
      S.pendingMainPropagate = null;
      renderMainPropagateBar();
      A.showToast('שורת המקור כבר אינה קיימת — הפעולה בוטלה');
      return;
    }
    var mode = applyMode || 'open';
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var analysis = analyzePropagateTargets(liveIdx, spec.field);

    var targetItems = [];
    if (mode === 'all') {
      targetItems = analysis.open.concat(analysis.locked).sort(function (a, b) { return a.idx - b.idx; });
    } else if (mode === 'locked') {
      targetItems = analysis.locked;
    } else {
      targetItems = analysis.open;
    }

    if (!targetItems.length) {
      S.pendingMainPropagate = null;
      renderMainPropagateBar();
      A.showToast('אין חודשים נוספים להחלה');
      return;
    }

    var undoTitle = mode === 'all'
      ? ('החלת ' + spec.fieldLabel + ' מ-' + spec.monthName + ' והלאה (כולל נעולים)')
      : (mode === 'locked'
        ? ('החלת ' + spec.fieldLabel + ' גם על הנעולים מ-' + spec.monthName)
        : ('החלת ' + spec.fieldLabel + ' מ-' + spec.monthName + ' והלאה'));

    A.pushUndo('main', undoTitle);
    // Note: locked rows intentionally keep r.locked = true so accidental-touch protection stays intact
    targetItems.forEach(function (item) {
      var r = rows[item.idx];
      if (r) applyPropagateValueToRow(r, spec);
    });

    var skippedLocked = mode === 'open' ? analysis.locked : [];
    if (skippedLocked.length > 0) {
      S.pendingMainPropagate = {
        rowIdx: liveIdx,
        rowId: spec.rowId || (rows[liveIdx] && rows[liveIdx].id) || '',
        monthName: spec.monthName,
        field: spec.field,
        fieldLabel: spec.fieldLabel,
        value: spec.value,
        valueDisplay: spec.valueDisplay,
        mode: 'skippedLocked'
      };
    } else {
      S.pendingMainPropagate = null;
    }

    A.onMainDataChanged();
    renderMain();
    if (A.persistState) A.persistState();

    var toastMsg = '';
    var toastDuration = 6500;
    if (mode === 'open') {
      var appliedOpenTxt = targetItems.length === 1 ? 'חודש פתוח אחד' : (targetItems.length + ' חודשים פתוחים');
      if (skippedLocked.length > 0) {
        var skippedTxt = skippedLocked.length === 1
          ? ('🔒 דולג נעול: ' + skippedLocked[0].month)
          : ('🔒 דולגו ' + skippedLocked.length + ' נעולים: ' + formatPropagateMonthList(skippedLocked, 2));
        toastMsg = 'הוחל על ' + appliedOpenTxt + ' ✓ · ' + skippedTxt;
        toastDuration = 8500;
      } else {
        toastMsg = 'הוחל (' + spec.fieldLabel + ': ' + spec.valueDisplay + ') על ' + appliedOpenTxt + ' ✓';
      }
    } else if (mode === 'locked') {
      var lockedOnlyNames = formatPropagateMonthList(targetItems, 3);
      var stayWord = targetItems.length === 1 ? 'נשאר נעול' : 'נשארו נעולים';
      toastMsg = 'הוחל גם על ' + lockedOnlyNames + ' (' + stayWord + ') ✓';
      toastDuration = 7000;
    } else {
      var totalCnt = targetItems.length;
      var lockedInAll = analysis.locked;
      if (analysis.open.length > 0 && lockedInAll.length > 0) {
        var stayAllWord = lockedInAll.length === 1 ? 'נשאר נעול' : 'נשארו נעולים';
        toastMsg = 'הוחל על ' + totalCnt + ' חודשים (כולל ' + formatPropagateMonthList(lockedInAll, 2) + ' — ' + stayAllWord + ') ✓';
      } else {
        var stayOnlyWord = totalCnt === 1 ? 'נשאר נעול' : 'נשארו נעולים';
        toastMsg = 'הוחל על ' + (totalCnt === 1 ? 'חודש נעול אחד' : (totalCnt + ' חודשים נעולים')) + ' (' + formatPropagateMonthList(targetItems, 2) + ' — ' + stayOnlyWord + ') ✓';
      }
      toastDuration = 7500;
    }
    A.showToast(toastMsg, '↶ בטל', A.performUndo, toastDuration);
  }

  function offerMainPropagateForward(rowIdx, field, value, prefixToast) {
    var meta = PROPAGATE_FIELD_META[field];
    if (!meta) return;
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var row = rows[rowIdx];
    var analysis = analyzePropagateTargets(rowIdx, field);
    if (!row || (analysis.open.length === 0 && analysis.locked.length === 0)) {
      S.pendingMainPropagate = null;
      renderMainPropagateBar();
      if (prefixToast) A.showToast(prefixToast);
      return;
    }

    var valDisplay = field === 'investPct' ? (value + '%') : A.fmt(value);
    var spec = {
      rowIdx: rowIdx,
      rowId: row.id || '',
      monthName: row.month || ('חודש ' + (rowIdx + 1)),
      field: field,
      fieldLabel: meta.label,
      value: value,
      valueDisplay: valDisplay,
      mode: 'offer'
    };
    S.pendingMainPropagate = spec;
    renderMainPropagateBar();

    var openCnt = analysis.open.length;
    var lockedCnt = analysis.locked.length;
    var baseMsg = prefixToast ? prefixToast : (meta.label + ' ב' + spec.monthName + ': ' + valDisplay);
    var toastMsg = '';
    var btnLbl = '';
    var toastApplyMode = 'open';
    var toastDuration = 7000;

    if (openCnt > 0 && lockedCnt === 0) {
      toastMsg = prefixToast ? (prefixToast + ' · להחיל על ' + openCnt + ' הבאים?') : baseMsg;
      btnLbl = openCnt === 1 ? '↴ החל על הבא' : ('↴ החל על ' + openCnt + ' הבאים');
      toastApplyMode = 'open';
    } else if (openCnt > 0 && lockedCnt > 0) {
      var lockedWarn = lockedCnt === 1
        ? ('🔒 ידולג נעול: ' + analysis.locked[0].month)
        : ('🔒 ידולגו ' + lockedCnt + ' נעולים: ' + formatPropagateMonthList(analysis.locked, 2));
      toastMsg = baseMsg + ' · ' + lockedWarn;
      btnLbl = openCnt === 1 ? '↴ החל על 1 פתוח' : ('↴ החל על ' + openCnt + ' פתוחים');
      toastApplyMode = 'open';
      toastDuration = 8500;
    } else {
      var allLockedWarn = lockedCnt === 1
        ? ('🔒 החודש הבא נעול (' + analysis.locked[0].month + ')')
        : ('🔒 כל ' + lockedCnt + ' הבאים נעולים (' + formatPropagateMonthList(analysis.locked, 2) + ')');
      toastMsg = baseMsg + ' · ' + allLockedWarn;
      btnLbl = lockedCnt === 1 ? '🔓 החל על הנעול' : ('🔓 החל על ' + lockedCnt + ' נעולים');
      toastApplyMode = 'all';
      toastDuration = 8500;
    }

    A.showToast(toastMsg, btnLbl, function () { applyMainPropagateForward(spec, toastApplyMode); }, toastDuration);
  }

  function handleMainChange(e) {
    if (A.handleSharedSubItemChange(e)) return;
    var el = e.target;
    if (!el) return;
    if (el.dataset.mainInvestSlider != null) {
      var sIdx = Number(el.dataset.mainInvestSlider);
      var sRow = S.appPayload.mainData.v2Rows[sIdx];
      if (!sRow || sRow.locked) return;
      var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
      if (S.mainSliderUndoSnapshot) {
        A.pushPreCapturedUndo('main', S.mainSliderUndoSnapshot);
        S.mainSliderUndoSnapshot = null;
      } else {
        A.pushUndo('main', 'אחוז הפרשה להשקעה');
      }
      sRow.investPct = pct;
      sRow.invest = Math.round(getEffectiveRowIncome(sRow) * (pct / 100));
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
      offerMainPropagateForward(sIdx, 'investPct', pct, null);
      return;
    }

    if (el.dataset.field == null) return;
    var idx = Number(el.dataset.idx);
    var field = el.dataset.field;
    var row = S.appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    A.ensureMainSettings(S.appPayload.mainData);

    var mathToast = null;
    var warnToast = null;
    var propField = null;
    var propVal = null;

    if (field === 'month') {
      A.pushUndo('main', 'עריכת שם חודש');
      row.month = el.value;
    } else if (A.isCommentField(field)) {
      A.pushUndo('main', 'עריכת הערה ב-' + (row.month || 'חודש'));
      row[field] = el.value;
      A.onMainDataChanged();
      A.refreshNotesPreviewInPlace('main', row, idx);
      if (A.persistState) A.persistState();
      return;
    } else if (field === 'endBalance') {
      var rawEnd = String(el.value).trim();
      if (rawEnd === '') {
        A.pushUndo('main', 'איפוס יתרת סוף חודש');
        delete row.manualEndBalance;
      } else {
        var parsedEnd = A.parseMathAmount(rawEnd);
        if (!parsedEnd) {
          A.showToast('סכום או ביטוי לא תקין — הערך הקודם נשמר');
          renderMain();
          return;
        }
        A.pushUndo('main', 'עריכת יתרת ' + (row.month || 'חודש'));
        row.manualEndBalance = parsedEnd.value;
        if (parsedEnd.wasExpression) mathToast = parsedEnd.raw + ' = ' + A.fmt(parsedEnd.value);
      }
    } else if (field === 'loanReturn' || field === 'loanGiven') {
      var rawLoan = String(el.value).trim();
      var parsedLoan = rawLoan === '' ? { value: 0, wasExpression: false, raw: '0' } : A.parseMathAmount(rawLoan);
      if (!parsedLoan) {
        A.showToast('סכום או ביטוי לא תקין — הערך הקודם נשמר');
        renderMain();
        return;
      }
      var loanMaps = A.buildLoanMaps(S.appPayload.mainData.v2Loans, S.appPayload.mainData.v2Rows);
      var linkedVal = row.id ? ((field === 'loanReturn' ? loanMaps.returnById[row.id] : loanMaps.givenById[row.id]) || 0) : 0;
      var loanVal = Math.max(0, parsedLoan.value);
      if (loanVal < linkedVal) {
        warnToast = 'לא ניתן לרדת מתחת לסכום המקושר מההלוואות (' + A.fmt(linkedVal) + ') — ערוך במדור ההלוואות';
      }
      A.pushUndo('main', 'עריכת ' + (row.month || 'חודש'));
      row[field] = Math.max(0, loanVal - linkedVal);
      if (parsedLoan.wasExpression) mathToast = parsedLoan.raw + ' = ' + A.fmt(loanVal);
    } else {
      var rawNum = String(el.value).trim();
      var parsedNum = rawNum === '' ? { value: 0, wasExpression: false, raw: '0' } : A.parseMathAmount(rawNum);
      if (!parsedNum) {
        A.showToast('סכום או ביטוי לא תקין — הערך הקודם נשמר');
        renderMain();
        return;
      }
      var numVal = parsedNum.value;
      if (numVal < 0) {
        numVal = 0;
        warnToast = 'לא ניתן להזין סכום שלילי בשדה זה — אופס ל-0 ₪';
      }
      A.pushUndo('main', 'עריכת ' + (row.month || 'חודש'));
      row[field] = numVal;
      if (parsedNum.wasExpression) mathToast = parsedNum.raw + ' = ' + A.fmt(numVal);
      if (field === 'income') {
        row.investPct = A.getRowInvestPct(row);
        row.invest = Math.round(numVal * (row.investPct / 100));
        propField = 'income';
        propVal = numVal;
      } else if (field === 'invest') {
        var inc = getEffectiveRowIncome(row);
        row.investPct = inc > 0 ? Math.min(100, Math.max(0, Math.round((numVal / inc) * 100))) : 0;
        propField = 'invest';
        propVal = numVal;
      } else if (field === 'ongoing' || field === 'special') {
        propField = field;
        propVal = numVal;
      }
    }

    var refocus = A.captureFocusedField();
    A.onMainDataChanged();
    renderMain();
    A.restoreFocusedField(refocus);
    if (A.persistState) A.persistState();
    if (warnToast) {
      A.showToast(warnToast);
    } else if (propField) {
      offerMainPropagateForward(idx, propField, propVal, mathToast);
    } else if (mathToast) {
      A.showToast(mathToast);
    }
  }

  function deleteMainRowAt(idx) {
    var row = S.appPayload.mainData.v2Rows[idx];
    if (!row || row.locked) return;
    var monthName = row.month || 'חודש';
    A.pushUndo('main', 'מחיקת ' + monthName);
    var removed = S.appPayload.mainData.v2Rows.splice(idx, 1)[0];
    if (removed) {
      delete S.expandedNotes.main[A.getRowKey(removed, idx)];
      (S.appPayload.mainData.v2Loans || []).forEach(function (loan) {
        if (loan.giveMonthId === removed.id) loan.giveMonthId = '';
        if (loan.returnMonthId === removed.id) loan.returnMonthId = '';
      });
    }
    S.pendingMainPropagate = null;
    A.onMainDataChanged();
    renderMain();
    if (A.persistState) A.persistState();
    A.showToast('החודש "' + monthName + '" נמחק', '↶ בטל', A.performUndo);
  }

  function handleMainClick(e) {
    if (A.handleSharedSubItemClick(e)) return;

    var gapBtn = e.target.closest ? e.target.closest('[data-reconcile-gap]') : null;
    if (gapBtn) {
      A.reconcileManualGap(gapBtn.dataset.reconcileGap, Number(gapBtn.dataset.gapIdx));
      return;
    }

    var toggleEl = e.target.closest ? e.target.closest('[data-toggle-notes="main"]') : null;
    if (toggleEl) {
      var key = toggleEl.dataset.rowKey;
      var focusSubcat = toggleEl.dataset.focusSubcat;
      var rowIdx = toggleEl.dataset.rowIdx;
      var containerId = (toggleEl.closest && toggleEl.closest('#mainMobileList')) ? 'mainMobileList' : 'mainTableBody';
      if (focusSubcat) S.expandedNotes.main[key] = true;
      else S.expandedNotes.main[key] = !S.expandedNotes.main[key];
      renderMain();
      if (focusSubcat && rowIdx != null) {
        var container = document.getElementById(containerId) || document.getElementById('mainTableBody');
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
      var rows = S.appPayload.mainData.v2Rows;
      if (!rows[mIdx] || !rows[targetIdx] || rows[mIdx].locked || rows[targetIdx].locked) return;
      A.pushUndo('main', 'שינוי סדר חודשים');
      var tmp = rows[mIdx];
      rows[mIdx] = rows[targetIdx];
      rows[targetIdx] = tmp;
      S.pendingMainPropagate = null;
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
    } else if (btn.dataset.mainCloseMonth != null) {
      if (A.openMonthCloseModal) A.openMonthCloseModal(Number(btn.dataset.mainCloseMonth));
    } else if (btn.dataset.mainLock != null) {
      var lIdx = Number(btn.dataset.mainLock);
      var lRow = S.appPayload.mainData.v2Rows[lIdx];
      if (!lRow) return;
      A.pushUndo('main', lRow.locked ? 'ביטול נעילת חודש' : 'נעילת חודש');
      lRow.locked = !lRow.locked;
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
    } else if (btn.dataset.mainMode != null) {
      var i = Number(btn.dataset.mainMode);
      var r = S.appPayload.mainData.v2Rows[i];
      if (!r || r.locked || A.getRowSubItems(r, 'ongoingItems').length > 0) return;
      var presets = A.getOngoingPresets();
      A.pushUndo('main', 'שינוי מפתח שוטפות');
      var nextOngoing = Number(r.ongoing) === presets[1].amount ? presets[0].amount : presets[1].amount;
      r.ongoing = nextOngoing;
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
      offerMainPropagateForward(i, 'ongoing', nextOngoing, null);
    } else if (btn.dataset.mainResetEnd != null) {
      var rIdx = Number(btn.dataset.mainResetEnd);
      if (!S.appPayload.mainData.v2Rows[rIdx] || S.appPayload.mainData.v2Rows[rIdx].locked) return;
      A.pushUndo('main', 'איפוס יתרת סוף חודש לאוטומטי');
      delete S.appPayload.mainData.v2Rows[rIdx].manualEndBalance;
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
    } else if (btn.dataset.mainDel != null) {
      var d = Number(btn.dataset.mainDel);
      var rowToDel = S.appPayload.mainData.v2Rows[d];
      if (!rowToDel || rowToDel.locked) return;
      var delRowId = rowToDel.id;
      if (A.isRowNonEmpty(rowToDel, S.appPayload.mainData.v2Loans)) {
        A.openConfirmModal(
          'מחיקת חודש "' + (rowToDel.month || 'ללא שם') + '"',
          'החודש מכיל נתונים, הערות או הלוואות מקושרות. האם למחוק אותו? (ניתן לשחזר מיד בלחיצה על ביטול)',
          'מחק חודש',
          function () {
            var liveRows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
            var liveIdx = -1;
            for (var k = 0; k < liveRows.length; k++) {
              if (liveRows[k] && liveRows[k].id === delRowId) { liveIdx = k; break; }
            }
            if (liveIdx >= 0) deleteMainRowAt(liveIdx);
          }
        );
      } else {
        deleteMainRowAt(d);
      }
    }
  }

  // ==================== EVENT WIRING & BOOTSTRAP ====================
  function setupEventListeners() {
    function toggleThemeHandler() {
      var next = A.getEffectiveTheme() === 'dark' ? 'light' : 'dark';
      A.applyTheme(next);
    }

    function openNotesSection() {
      A.ensurePayloadIntegrity(S.appPayload);
      if (S.appPayload.generalNotes.collapsed) {
        S.appPayload.generalNotes.collapsed = false;
        if (A.renderGeneralNotes) A.renderGeneralNotes();
        if (A.persistState) A.persistState();
      }
      var gnCard = document.getElementById('generalNotesCard');
      if (gnCard && gnCard.scrollIntoView) {
        gnCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function triggerAddRowForActiveTab() {
      if (S.activeTab !== 'main') switchTab('main');
      var targetBtn = document.getElementById('addMainRowBtn');
      if (targetBtn) targetBtn.click();
    }

    // Header, Rail & Theme / Dynamic Palette Controls
    document.getElementById('undoBtn').addEventListener('click', A.performUndo);
    document.getElementById('redoBtn').addEventListener('click', A.performRedo);
    ['themeToggleBtn', 'railThemeToggleBtn', 'modalThemeSwitch'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', toggleThemeHandler);
    });
    ['paletteCycleBtn', 'railPaletteBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        if (A.cyclePalette) A.cyclePalette();
      });
    });
    var paletteGrid = document.getElementById('palettePickerGrid');
    if (paletteGrid) {
      paletteGrid.addEventListener('click', function (e) {
        var opt = e.target.closest ? e.target.closest('[data-select-palette]') : null;
        if (!opt || !A.applyPalette) return;
        A.applyPalette(opt.dataset.selectPalette, true);
      });
    }

    // Navigation Rail, Mobile Bottom Bar, FABs & Tabs
    document.getElementById('tabMainBtn').addEventListener('click', function () { switchTab('main'); });
    document.getElementById('tabSimBtn').addEventListener('click', function () { switchTab('simulator'); });
    ['railTabMain', 'mobileTabMain'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        switchTab('main');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    ['railTabSim', 'mobileTabSim'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        switchTab('simulator');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
    ['railMonthCloseBtn', 'mobileMonthCloseBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        if (A.openMonthCloseModal) A.openMonthCloseModal();
      });
    });
    ['railNotesBtn', 'mobileNotesBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', openNotesSection);
    });
    ['railSettingsBtn', 'mobileSettingsBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function () {
        var modalBtn = document.getElementById('cloudModalBtn');
        if (modalBtn) modalBtn.click();
      });
    });
    ['railFabBtn', 'mobileFabBtn'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', triggerAddRowForActiveTab);
    });
    var railBrand = document.getElementById('railBrandBtn');
    if (railBrand) {
      railBrand.addEventListener('click', function () {
        switchTab('main');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    // Main Range Filter Bar & Jump to Current Month
    var mainRangeBar = document.getElementById('mainRangeFilterBar');
    if (mainRangeBar) {
      mainRangeBar.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-range-filter]') : null;
        if (!btn) return;
        S.rangeFilters.main = btn.dataset.rangeFilter || 'all';
        A.safeLocSet(C.RANGE_FILTER_MAIN_KEY, S.rangeFilters.main);
        renderMain();
      });
    }

    var mainJumpBtn = document.getElementById('mainJumpCurrentBtn');
    if (mainJumpBtn) {
      mainJumpBtn.addEventListener('click', function () {
        jumpToCurrentMonth('main');
      });
    }

    // Chart mode toggle
    document.getElementById('mainChartModeGrouped').addEventListener('click', function () {
      S.mainChartMode = 'grouped';
      A.safeLocSet(C.CHART_MODE_KEY, S.mainChartMode);
      renderMain();
    });
    document.getElementById('mainChartModeStacked').addEventListener('click', function () {
      S.mainChartMode = 'stacked';
      A.safeLocSet(C.CHART_MODE_KEY, S.mainChartMode);
      renderMain();
    });

    // Hero KPI inline safety cushion editor & Month-Close CTA
    document.getElementById('mainKpis').addEventListener('click', function (e) {
      var heroMc = e.target.closest ? e.target.closest('[data-hero-open-mc]') : null;
      if (heroMc) {
        if (A.openMonthCloseModal) A.openMonthCloseModal();
        return;
      }
      var editCushion = e.target.closest ? e.target.closest('[data-edit-safety-cushion]') : null;
      if (editCushion) {
        S.isEditingSafetyCushion = !S.isEditingSafetyCushion;
        renderMain();
        return;
      }
      var saveCushion = e.target.closest ? e.target.closest('[data-save-safety-cushion]') : null;
      if (saveCushion) {
        var cInp = document.getElementById('mainSafetyCushionInput');
        if (cInp) {
          A.pushUndo('main', 'עדכון כרית ביטחון');
          S.appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(Number(cInp.value) || 0));
          S.isEditingSafetyCushion = false;
          renderMain();
          if (A.persistState) A.persistState();
          A.showToast(S.appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(S.appPayload.mainData.v2SafetyCushion) + ' ✓') : 'כרית הביטחון כובתה ✓');
        }
        return;
      }
      var cancelCushion = e.target.closest ? e.target.closest('[data-cancel-safety-cushion]') : null;
      if (cancelCushion) {
        S.isEditingSafetyCushion = false;
        renderMain();
        return;
      }
      var jumpGn = e.target.closest ? e.target.closest('[data-jump-gn]') : null;
      if (jumpGn) {
        openNotesSection();
      }
    });

    document.getElementById('mainKpis').addEventListener('keydown', function (e) {
      if (!e.target || e.target.id !== 'mainSafetyCushionInput') return;
      if (e.key === 'Enter') {
        e.preventDefault();
        A.pushUndo('main', 'עדכון כרית ביטחון');
        S.appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(Number(e.target.value) || 0));
        S.isEditingSafetyCushion = false;
        renderMain();
        if (A.persistState) A.persistState();
        A.showToast(S.appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(S.appPayload.mainData.v2SafetyCushion) + ' ✓') : 'כרית הביטחון כובתה ✓');
      } else if (e.key === 'Escape') {
        S.isEditingSafetyCushion = false;
        renderMain();
      }
    });

    // Cashflow alert jump chips
    document.getElementById('mainCashflowAlerts').addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('[data-jump-row]') : null;
      if (!chip) return;
      jumpToRow('main', chip.dataset.jumpRow);
    });

    // Propagate-forward inline bar (8א)
    var propBar = document.getElementById('mainPropagateBar');
    if (propBar) {
      propBar.addEventListener('click', function (e) {
        var jumpChip = e.target.closest ? e.target.closest('[data-propagate-jump]') : null;
        if (jumpChip) {
          jumpToRow('main', Number(jumpChip.dataset.propagateJump));
          return;
        }
        var applyBtn = e.target.closest ? e.target.closest('[data-propagate-apply]') : null;
        if (applyBtn) {
          var mode = applyBtn.dataset.propagateApply || 'open';
          applyMainPropagateForward(null, mode);
          return;
        }
        var dismissBtn = e.target.closest ? e.target.closest('[data-propagate-dismiss]') : null;
        if (dismissBtn) {
          S.pendingMainPropagate = null;
          renderMainPropagateBar();
        }
      });
    }

    // Debounced search for Main Table (only re-renders table, avoiding chart/insights churn)
    (function bindMainSearch() {
      var input = document.getElementById('mainSearchInput');
      var clearBtn = document.getElementById('mainSearchClear');
      var statusBar = document.getElementById('mainSearchStatus');
      var searchTimer = null;
      function applySearchRender() {
        if (lastMainRenderCtx) {
          renderMainTable(
            lastMainRenderCtx.viewData,
            lastMainRenderCtx.fullData,
            lastMainRenderCtx.currentMonthFullIdx,
            lastMainRenderCtx.safetyCushion
          );
        } else {
          renderMain();
        }
      }
      if (input) {
        input.addEventListener('input', function (e) {
          S.searchQueries.main = e.target.value;
          if (searchTimer) clearTimeout(searchTimer);
          searchTimer = setTimeout(function () {
            searchTimer = null;
            applySearchRender();
          }, 120);
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
          S.searchQueries.main = '';
          if (input) { input.value = ''; input.focus(); }
          applySearchRender();
        });
      }
      if (statusBar) {
        statusBar.addEventListener('click', function (e) {
          if (e.target && e.target.dataset && e.target.dataset.clearSearch === 'main') {
            if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
            S.searchQueries.main = '';
            if (input) input.value = '';
            applySearchRender();
          }
        });
      }
    })();

    // Keyboard arrow navigation for top ARIA tablist (RTL aware)
    var tabBarEl = document.querySelector('.tab-bar[role="tablist"]');
    if (tabBarEl) {
      tabBarEl.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        var tabs = Array.prototype.slice.call(tabBarEl.querySelectorAll('[role="tab"]'));
        var cur = tabs.indexOf(document.activeElement);
        if (cur < 0) return;
        e.preventDefault();
        var nextIdx = cur;
        if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabs.length - 1;
        else if (e.key === 'ArrowLeft') nextIdx = (cur + 1) % tabs.length;
        else if (e.key === 'ArrowRight') nextIdx = (cur - 1 + tabs.length) % tabs.length;
        var nextTab = tabs[nextIdx];
        if (nextTab) {
          nextTab.focus();
          switchTab(nextTab.id === 'tabSimBtn' ? 'simulator' : 'main');
        }
      });
    }

    // Main Table Actions
    document.getElementById('addMainRowBtn').addEventListener('click', function () {
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מ-Firebase...');
        return;
      }
      A.ensureMainSettings(S.appPayload.mainData);
      A.pushUndo('main', 'הוספת חודש');
      var newRow = A.buildNewRowFromPrevious(S.appPayload.mainData.v2Rows, 'r', 40);
      S.appPayload.mainData.v2Rows.push(newRow);
      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
      A.showToast('נוסף חודש "' + newRow.month + '"');
    });

    document.getElementById('toggleAllMainNotesBtn').addEventListener('click', function () {
      var targetRows = (lastMainRenderCtx && lastMainRenderCtx.viewData && lastMainRenderCtx.viewData.rows)
        ? lastMainRenderCtx.viewData.rows
        : S.appPayload.mainData.v2Rows;
      A.toggleAllNotesForScope('main', targetRows);
      renderMain();
    });

    ['mainTableBody', 'mainMobileList'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', handleMainInput);
      el.addEventListener('change', handleMainChange);
      el.addEventListener('click', handleMainClick);
      el.addEventListener('keydown', A.handleTableKeydown);
      el.addEventListener('pointerup', clearOrphanSliderSnapshotSoon);
      el.addEventListener('keyup', clearOrphanSliderSnapshotSoon);
      el.addEventListener('focusout', clearOrphanSliderSnapshotSoon);
    });

    // Delegate module handlers
    if (A.setupGeminiHandlers) A.setupGeminiHandlers();
    if (A.setupSyncAndSettingsHandlers) A.setupSyncAndSettingsHandlers();
    if (A.setupMonthCloseHandlers) A.setupMonthCloseHandlers();
    if (A.setupInsightsHandlers) A.setupInsightsHandlers();
    if (A.setupLoanScopeHandlers) {
      A.setupLoanScopeHandlers('main');
    }
    if (A.setupGeneralNotesHandlers) A.setupGeneralNotesHandlers();
    if (A.setupSimulatorHandlers) A.setupSimulatorHandlers();

    // Confirm modal actions
    document.getElementById('confirmCancelBtn').addEventListener('click', A.closeConfirmModal);
    document.getElementById('confirmOkBtn').addEventListener('click', function () {
      var cb = S.pendingConfirmCallback;
      A.closeConfirmModal();
      if (typeof cb === 'function') cb();
    });
    document.getElementById('confirmModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) A.closeConfirmModal();
    });

    // Toast action button
    document.getElementById('toastActionBtn').addEventListener('click', function () {
      var cb = S.toastActionCallback;
      A.hideToast();
      if (typeof cb === 'function') cb();
    });

    // Global Keyboard Shortcuts: Undo, Redo (works on Hebrew layout too), Escape modals
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var confirmModalEl = document.getElementById('confirmModal');
        if (confirmModalEl && !confirmModalEl.classList.contains('hidden')) {
          A.closeConfirmModal();
          return;
        }
        var mcModalEl = document.getElementById('monthCloseModal');
        if (mcModalEl && !mcModalEl.classList.contains('hidden')) {
          if (A.closeMonthCloseModal) A.closeMonthCloseModal();
          return;
        }
        var cloudModalEl = document.getElementById('cloudModal');
        if (cloudModalEl && !cloudModalEl.classList.contains('hidden')) {
          if (A.closeModalA11y) A.closeModalA11y(cloudModalEl);
          else cloudModalEl.classList.add('hidden');
          return;
        }
      }

      if (A.hasOpenModal && A.hasOpenModal()) return;

      var tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (S.isBootSyncPending) return;
        var key = e.key ? e.key.toLowerCase() : '';
        var isZ = e.code === 'KeyZ' || key === 'z' || key === 'ז';
        var isY = e.code === 'KeyY' || key === 'y' || key === 'ט';
        if (isZ && !e.shiftKey) {
          e.preventDefault();
          A.performUndo();
        } else if ((isZ && e.shiftKey) || isY) {
          e.preventDefault();
          A.performRedo();
        }
      }
    });

    // Re-render active view cleanly if window crosses desktop/mobile breakpoint (767px)
    if (window.matchMedia) {
      var mq = window.matchMedia('(max-width: 767px)');
      var onBpChange = function () {
        if (S.appUnlocked) renderAll();
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onBpChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onBpChange);
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      var hadController = !!navigator.serviceWorker.controller;
      var updateNotified = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadController || updateNotified) return;
        updateNotified = true;
        A.showToast('✨ גרסה חדשה של האתר מוכנה', 'רענן', function () {
          window.location.reload();
        }, 9000);
      });
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  A.renderMain = renderMain;
  A.renderAll = renderAll;
  A.switchTab = switchTab;
  A.jumpToRow = jumpToRow;
  A.jumpToCurrentMonth = jumpToCurrentMonth;

  // ==================== BOOTSTRAP ====================
  if (A.applyPalette) A.applyPalette(A.getEffectivePalette(), false, false);
  A.applyTheme(A.safeLocGet(C.THEME_KEY));
  setupEventListeners();
  registerServiceWorker();

  if (A.bootstrapStartup) {
    A.bootstrapStartup();
  } else if (A.unlockAndStartApp) {
    A.unlockAndStartApp();
  }
})();

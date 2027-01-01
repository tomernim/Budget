(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  // ==================== URL STATE SYNC (TAB / RANGE / SEARCH) ====================
  function readUrlStateOnInit() {
    try {
      var params = new URLSearchParams(window.location.search);
      var urlTab = params.get('tab');
      if (urlTab === 'simulator' || urlTab === 'main') {
        S.activeTab = urlTab;
      }
      var urlRange = params.get('range');
      if (urlRange === 'all' || urlRange === 'fromCurrent' || urlRange === 'currentYear' || urlRange === 'unlocked') {
        S.rangeFilters.main = urlRange;
      }
      var urlSearch = params.get('search');
      if (urlSearch != null && urlSearch !== '') {
        S.searchQueries.main = urlSearch;
        var sInp = document.getElementById('mainSearchInput');
        if (sInp) sInp.value = urlSearch;
      }
      var urlAction = params.get('action');
      var hashAction = String(window.location.hash || '').replace(/^#/, '');
      var candidateAction = urlAction || hashAction;
      if (candidateAction === 'quick-add' || candidateAction === 'recurring' || candidateAction === 'month-close' || candidateAction === 'notes') {
        S.pendingLaunchAction = candidateAction;
      }
    } catch (e) {}
  }

  function syncUrlState() {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    try {
      var params = new URLSearchParams(window.location.search);
      params.delete('action');
      if (S.activeTab && S.activeTab !== 'main') params.set('tab', S.activeTab);
      else params.delete('tab');
      if (S.rangeFilters.main && S.rangeFilters.main !== 'all') params.set('range', S.rangeFilters.main);
      else params.delete('range');
      var q = String(S.searchQueries.main || '').trim();
      if (q) params.set('search', q);
      else params.delete('search');
      var qs = params.toString();
      var nextUrl = window.location.pathname + (qs ? ('?' + qs) : '') + window.location.hash;
      window.history.replaceState(null, '', nextUrl);
    } catch (e) {}
  }

  function consumePendingLaunchAction() {
    var action = S.pendingLaunchAction;
    if (!action) return;
    S.pendingLaunchAction = '';
    try {
      if (window.location.hash === ('#' + action) && window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch (e) {}
    syncUrlState();
    if (action === 'quick-add') {
      openQuickAddModal();
    } else if (action === 'recurring') {
      if (A.openRecurringModal) A.openRecurringModal(false);
    } else if (action === 'month-close') {
      if (A.openMonthCloseModal) A.openMonthCloseModal();
    } else if (action === 'notes') {
      var notesBtn = document.getElementById('railNotesBtn');
      if (notesBtn) notesBtn.click();
    }
  }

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
      syncUrlState();
      renderMain();
    }

    if (!spotlightRowElement('main', idxNum)) {
      if (!S.mainTableShowAll) {
        S.mainTableShowAll = true;
        renderMain();
        if (spotlightRowElement('main', idxNum)) return;
      }
      S.rangeFilters.main = 'all';
      A.safeLocSet(C.RANGE_FILTER_MAIN_KEY, 'all');
      syncUrlState();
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
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '"><bdi>' + A.esc(entry.r.month) + '</bdi>: <bdi dir="ltr" style="color:var(--error);">' + A.fmt(entry.r.endBalance) + '</bdi></button>';
      }).join('');
      banners.push(
        '<div class="alert-banner alert-danger">' +
          '<div class="alert-main">' +
            '<span class="alert-title">התראת יתרה שלילית:</span>' +
            '<span>צפויה ירידה למינוס ' + (negRows.length === 1 ? 'בחודש אחד' : ('ב-' + negRows.length + ' חודשים')) + ' (שפל: <strong class="num" style="color:var(--error);"><bdi dir="ltr">' + A.fmt(minNeg.r.endBalance) + '</bdi></strong> ב<bdi>' + A.esc(minNeg.r.month) + '</bdi>)</span>' +
          '</div>' +
          '<div class="alert-chips">' + negChips + '</div>' +
        '</div>'
      );
    }

    if (warnRows.length) {
      var warnChips = warnRows.map(function (entry) {
        var shortBy = Math.round(safetyCushion - entry.r.endBalance);
        return '<button type="button" class="alert-month-chip num" data-jump-row="' + entry.idx + '" title="חסר ' + A.fmt(shortBy) + ' לכרית הביטחון"><bdi>' + A.esc(entry.r.month) + '</bdi>: ' + A.fmt(entry.r.endBalance) + '</button>';
      }).join('');
      var warnShield = A.ICONS ? '<span class="icon icon-sm">' + A.ICONS.shield + '</span>' : '';
      banners.push(
        '<div class="alert-banner alert-warn">' +
          '<div class="alert-main">' +
            '<span class="alert-title">' + warnShield + 'מתחת לכרית הביטחון (' + A.fmt(safetyCushion) + '):</span>' +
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
            '<span class="alert-title">פער לא מוסבר ביתרה ידנית:</span>' +
            '<span>הפרש מצטבר של <strong>' + A.fmtSigned(totalGap) + '</strong> מול החישוב ' + (gapRows.length === 1 ? 'בחודש אחד' : ('ב-' + gapRows.length + ' חודשים')) + ' — ניתן ללחוץ על תגית הפער בטבלה להשלמה אוטומטית</span>' +
          '</div>' +
          '<div class="alert-chips">' + gapChips + '</div>' +
        '</div>'
      );
    }

    container.classList.remove('hidden');
    container.innerHTML = banners.join('');
  }

  var TIER_SEGMENT_DEFS = [
    { key: 'invest', label: 'השקעה', color: 'var(--c2)', getVal: function (d) { return Math.max(0, d.totalInvest); } },
    { key: 'ongoing', label: 'שוטפות', color: 'var(--c4)', getVal: function (d) { return Math.max(0, d.totalOngoing); } },
    { key: 'special', label: 'מיוחדות', color: 'var(--c3)', getVal: function (d) { return Math.max(0, d.totalSpecial); } },
    { key: 'loans', label: 'הלוואות', color: 'var(--c-loan-out)', getVal: function (d) { return Math.max(0, d.totalLoanGiven); } },
    { key: 'surplus', label: 'עודף בעו״ש', color: 'var(--md-primary)', getVal: function (d) { return Math.max(0, d.netGrowth); } }
  ];

  function setHtmlIfChanged(el, html) {
    if (!el) return;
    if (el._lastHtml !== html) {
      el._lastHtml = html;
      el.innerHTML = html;
    }
  }

  function ensureMainSummaryShell(kpisEl) {
    if (kpisEl.querySelector('[data-main-hero-card]')) return;
    var softBurst = A.M3_SHAPES ? A.M3_SHAPES.softBurst : '';
    var initSegsHtml = TIER_SEGMENT_DEFS.map(function (def) {
      return '<div class="tier-segment is-zero" data-tier-key="' + def.key + '" style="width:0%;background:' + def.color + '"></div>';
    }).join('');

    kpisEl.innerHTML =
      '<div class="hero-card summary-hero-compact" data-main-hero-card>' +
        '<div class="hero-shape-decor" aria-hidden="true">' + softBurst + '</div>' +
        '<div class="summary-hero-top">' +
          '<div class="hero-main-block">' +
            '<div class="hero-balances-row">' +
              '<div class="hero-balance-col">' +
                '<h2 class="summary-hero-label">יתרה בסוף התקופה</h2>' +
                '<div class="hero-amount tabular" data-hero-end-balance></div>' +
              '</div>' +
              '<div class="hero-balance-col hero-balance-col-last hidden" data-hero-last-month-wrap>' +
                '<div class="summary-hero-label">' +
                  '<span>יתרה בחשבון</span>' +
                  '<span class="hero-month-ref" data-hero-last-month-label></span>' +
                '</div>' +
                '<div class="hero-amount hero-amount-last tabular" data-hero-last-month-balance></div>' +
              '</div>' +
            '</div>' +
            '<div class="hero-subline tabular" data-hero-subline></div>' +
            '<div data-hero-inline-editor></div>' +
          '</div>' +
          '<div class="summary-hero-pills" data-hero-pills></div>' +
        '</div>' +
        '<div class="tier-bar-wrap">' +
          '<div class="tier-bar" role="img" aria-label="התפלגות הכסף בחשבון" data-hero-tier-bar>' + initSegsHtml + '</div>' +
          '<div class="tier-legend tabular" data-hero-tier-legend></div>' +
        '</div>' +
      '</div>' +
      '<div class="highlight-card summary-highlight-compact" data-main-highlight-card>' +
        '<div class="highlight-card-info">' +
          '<span class="highlight-card-label">תזרים נטו + השקעות</span>' +
          '<span class="highlight-card-value tabular" data-highlight-net-invest></span>' +
          '<div class="highlight-card-meta" data-highlight-meta></div>' +
        '</div>' +
      '</div>';
  }

  function syncMainSummaryDom(fullData, viewData, safetyCushion, allowEditorSync) {
    var kpisEl = document.getElementById('mainKpis');
    if (!kpisEl) return;
    ensureMainSummaryShell(kpisEl);

    var count = Math.max(1, viewData.rows.length);
    var invPct = viewData.totalIncome > 0 ? Math.round((viewData.totalInvest / viewData.totalIncome) * 100) : 0;
    var totalNet = viewData.totalNet != null ? viewData.totalNet : (viewData.totalIncome + viewData.totalLoanReturn - viewData.totalOutflows);
    var totalNetWithInvest = viewData.totalNetWithInvest != null ? viewData.totalNetWithInvest : (totalNet + viewData.totalInvest);
    var avgNetWithInvest = Math.round(totalNetWithInvest / count);
    var netWithInvestPct = viewData.totalIncome > 0 ? Math.round((totalNetWithInvest / viewData.totalIncome) * 100) : 0;

    S.lastMainEndBalance = viewData.endBalance;
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    var growthLbl = viewData.isFiltered ? 'שינוי נטו בטווח:' : 'שינוי נטו בתקופה:';
    var monthCountChip = viewData.isFiltered
      ? (viewData.rows.length + '/' + fullData.rows.length + ' חודשים')
      : (viewData.rows.length + ' חודשים');

    var cushionLabel = cushion > 0 ? ('כרית ביטחון: ' + A.fmt(cushion)) : 'הגדר כרית ביטחון';
    var shieldIcon = A.ICONS ? '<span class="icon icon-sm">' + A.ICONS.shield + '</span>' : '';
    var editIcon = A.ICONS ? '<span class="icon" style="width:14px;height:14px;">' + A.ICONS.edit + '</span>' : '';

    var whatIfPillHtml = '';
    if (S.gnWhatIfEnabled && A.computeGeneralNotesWhatIf) {
      var wi = A.computeGeneralNotesWhatIf();
      if (wi.pricedCount > 0 && wi.includedCount > 0) {
        var projBal = Math.round(viewData.endBalance + wi.netImpact);
        whatIfPillHtml = '<button type="button" class="hero-pill num' + (projBal < 0 ? ' is-danger' : '') + '" data-jump-gn="1" title="תצוגת מה אם — כולל ' + wi.includedCount + ' פריטים ללא תאריך (' + A.fmtSigned(wi.netImpact).replace(/<[^>]+>/g, '') + ')">כולל אפשריים: ' + A.fmt(projBal) + '</button>';
      }
    }

    var heroBalEl = kpisEl.querySelector('[data-hero-end-balance]');
    var viewBalAg = viewData.endBalanceAgorot != null
      ? viewData.endBalanceAgorot
      : Math.round((Number(viewData.endBalance) || 0) * 100);
    if (heroBalEl) {
      heroBalEl.textContent = viewBalAg < 0 ? ('\u200E-' + A.fmt(Math.abs(viewData.endBalance))) : A.fmt(viewData.endBalance);
      heroBalEl.classList.toggle('is-danger', viewBalAg < 0);
    }

    var lastMonthWrapEl = kpisEl.querySelector('[data-hero-last-month-wrap]');
    var lastMonthLblEl = kpisEl.querySelector('[data-hero-last-month-label]');
    var lastMonthBalEl = kpisEl.querySelector('[data-hero-last-month-balance]');
    if (lastMonthWrapEl && lastMonthLblEl && lastMonthBalEl) {
      var fullRows = (fullData && Array.isArray(fullData.rows)) ? fullData.rows : [];
      var lastSel = A.selectPreviousMonthRow ? A.selectPreviousMonthRow(fullRows) : null;
      if (!lastSel || !lastSel.row) {
        lastMonthWrapEl.classList.add('hidden');
        lastMonthLblEl.textContent = '';
        lastMonthBalEl.textContent = '';
        lastMonthBalEl.classList.remove('is-danger');
      } else {
        var lastRow = lastSel.row;
        var lastMonthName = String(lastRow.month || '').trim();
        var lastMonthRef = lastMonthName ? ('לפי סוף ' + lastMonthName) : 'לפי סוף חודש קודם';
        var lastBalAg = lastRow.endBalanceAgorot != null
          ? lastRow.endBalanceAgorot
          : Math.round((Number(lastRow.endBalance) || 0) * 100);
        var isLastNeg = lastBalAg < 0;
        lastMonthWrapEl.classList.remove('hidden');
        lastMonthLblEl.textContent = lastMonthRef;
        lastMonthBalEl.textContent = isLastNeg
          ? ('\u200E-' + A.fmt(Math.abs(lastRow.endBalance)))
          : A.fmt(lastRow.endBalance);
        lastMonthBalEl.classList.toggle('is-danger', isLastNeg);
      }
    }

    var sublineHtml =
      '<span>' + growthLbl + ' <strong>' + A.fmtSigned(viewData.netGrowth) + '</strong></span>' +
      '<span>הכנסות: ' + A.fmt(viewData.totalIncome) + '</span>' +
      '<span>השקעות: ' + A.fmt(viewData.totalInvest) + ' (' + invPct + '%)</span>' +
      '<span>' + monthCountChip + '</span>';
    setHtmlIfChanged(kpisEl.querySelector('[data-hero-subline]'), sublineHtml);

    var pillsHtml =
      '<button type="button" class="hero-pill num" data-edit-safety-cushion title="לחץ להגדרת סף כרית ביטחון להתראות">' +
        shieldIcon + '<span>' + cushionLabel + '</span>' + editIcon +
      '</button>' +
      whatIfPillHtml;
    setHtmlIfChanged(kpisEl.querySelector('[data-hero-pills]'), pillsHtml);

    if (allowEditorSync) {
      var editorWrap = kpisEl.querySelector('[data-hero-inline-editor]');
      if (editorWrap) {
        if (S.isEditingSafetyCushion) {
          var existingInp = document.getElementById('mainSafetyCushionInput');
          if (!existingInp) {
            editorWrap.innerHTML =
              '<div class="start-bal-inline">' +
                '<input id="mainSafetyCushionInput" type="text" inputmode="decimal" dir="ltr" enterkeyhint="done" class="input num" value="' + cushion + '" placeholder="כרית ביטחון ₪" aria-label="כרית ביטחון בשקלים" />' +
                '<button type="button" class="btn btn-outlined" data-save-safety-cushion title="שמור">שמור</button>' +
                '<button type="button" class="btn btn-outlined" data-cancel-safety-cushion title="ביטול">✕</button>' +
              '</div>';
            var cInp = document.getElementById('mainSafetyCushionInput');
            if (cInp) { cInp.focus(); cInp.select(); }
          }
        } else if (editorWrap.innerHTML !== '') {
          editorWrap.innerHTML = '';
        }
      }
    }

    // Update Stacked Proportion Bar segments in-place so CSS width transitions animate smoothly
    var barDenom = Math.max(1, viewData.totalOutflows + Math.max(0, viewData.netGrowth));
    var tierBarEl = kpisEl.querySelector('[data-hero-tier-bar]');
    var activeCount = 0;
    var legendParts = [];

    TIER_SEGMENT_DEFS.forEach(function (def) {
      var val = def.getVal(viewData);
      var isActive = val > 0;
      var wPct = isActive ? ((val / barDenom) * 100).toFixed(2) : '0';
      var roundedPct = isActive ? Math.round((val / barDenom) * 100) : 0;
      var segEl = tierBarEl ? tierBarEl.querySelector('[data-tier-key="' + def.key + '"]') : null;
      if (segEl) {
        segEl.style.width = wPct + '%';
        segEl.classList.toggle('is-zero', !isActive);
        segEl.classList.toggle('has-gap', isActive && activeCount > 0);
        if (isActive) {
          segEl.title = def.label + ': ' + A.fmt(val) + ' (' + roundedPct + '%)';
        } else {
          segEl.removeAttribute('title');
        }
      }
      if (isActive) {
        activeCount++;
        legendParts.push(
          '<span class="legend-item">' +
            '<span class="legend-swatch" style="background:' + def.color + '"></span>' +
            '<span>' + A.esc(def.label) + ' (' + roundedPct + '%)</span>' +
          '</span>'
        );
      }
    });

    if (tierBarEl) {
      tierBarEl.classList.toggle('is-empty', activeCount === 0);
    }
    setHtmlIfChanged(kpisEl.querySelector('[data-hero-tier-legend]'), legendParts.join(''));

    var hlValEl = kpisEl.querySelector('[data-highlight-net-invest]');
    if (hlValEl) {
      hlValEl.textContent = A.fmtSignedPlain(totalNetWithInvest);
      hlValEl.style.color = totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    }
    var hlMetaHtml =
      '<span class="muted num">ממוצע ' + A.fmtSignedPlain(avgNetWithInvest) + ' לחודש</span>' +
      (viewData.totalIncome > 0 ? '<span class="muted num">' + netWithInvestPct + '% מההכנסות</span>' : '');
    setHtmlIfChanged(kpisEl.querySelector('[data-highlight-meta]'), hlMetaHtml);
  }

  function renderMainSummaryVisuals(fullData, viewData, currentMonthViewIdx, currentMonthFullIdx, safetyCushion) {
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    syncMainSummaryDom(fullData, viewData, cushion, true);

    renderMainCashflowAlerts(viewData, cushion);
    updateChartModeButtons();

    if (window.BudgetCharts) {
      window.BudgetCharts.renderMainChart(viewData.rows, {
        mode: S.mainChartMode,
        currentMonthIdx: currentMonthViewIdx,
        safetyCushion: cushion
      });
    }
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

    var loansList = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Loans) || [];
    var hasLoans = loansList.length > 0 || allRows.some(function (r) { return r.loanReturn > 0 || r.loanGiven > 0; });
    var colCount = hasLoans ? 12 : 10;
    var budgetTable = document.getElementById('mainBudgetTable');
    if (budgetTable) {
      budgetTable.querySelectorAll('th[data-loan-col="1"]').forEach(function (th) {
        th.classList.toggle('hidden', !hasLoans);
      });
    }

    var lockIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.lock + '</span>' : '';
    var unlockIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.unlock + '</span>' : '';
    var bankIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.bank + '</span>' : '';
    var upIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.chevronUp + '</span>' : '';
    var downIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.chevronDown + '</span>' : '';
    var resetIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.reset + '</span>' : '';

    var DEFAULT_VISIBLE_MONTHS = 6;
    var hasSearch = !!String(q || '').trim();
    var visibleEntries = filtered;
    var hiddenRowsCount = 0;
    if (!hasSearch && !S.mainTableShowAll && filtered.length > DEFAULT_VISIBLE_MONTHS) {
      var anchorPos = -1;
      for (var fi = 0; fi < filtered.length; fi++) {
        if (filtered[fi].idx === curIdx) { anchorPos = fi; break; }
      }
      if (anchorPos < 0) {
        for (var ui = 0; ui < filtered.length; ui++) {
          if (!filtered[ui].r.locked) { anchorPos = ui; break; }
        }
      }
      if (anchorPos < 0) anchorPos = 0;
      var winStart = Math.max(0, anchorPos - 1);
      var winEnd = Math.min(filtered.length, winStart + DEFAULT_VISIBLE_MONTHS);
      if (winEnd - winStart < DEFAULT_VISIBLE_MONTHS) {
        winStart = Math.max(0, winEnd - DEFAULT_VISIBLE_MONTHS);
      }
      visibleEntries = filtered.slice(winStart, winEnd);
      hiddenRowsCount = filtered.length - visibleEntries.length;
    }

    var moreBar = document.getElementById('mainTableMoreBar');
    if (moreBar) {
      if (!hasSearch && filtered.length > DEFAULT_VISIBLE_MONTHS) {
        moreBar.classList.remove('hidden');
        if (hiddenRowsCount > 0) {
          moreBar.innerHTML =
            '<span class="muted">מציג ' + visibleEntries.length + ' מתוך ' + filtered.length + ' חודשים (סביב החודש הנוכחי)</span>' +
            '<button type="button" class="btn btn-outlined" data-main-toggle-show-all="1">הצג עוד (' + hiddenRowsCount + ' נוספים)</button>';
        } else {
          moreBar.innerHTML =
            '<span class="muted">מציג את כל ' + filtered.length + ' החודשים</span>' +
            '<button type="button" class="btn btn-outlined" data-main-toggle-show-all="1">הצג פחות</button>';
        }
      } else {
        moreBar.classList.add('hidden');
        moreBar.innerHTML = '';
      }
    }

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
    var emptyTableHtml = hasSearch
      ? ('<div class="empty-state-cta-wrap"><span>לא נמצאו חודשים התואמים לחיפוש "<bdi>' + A.esc(q) + '</bdi>"</span><button type="button" class="btn btn-outlined" data-empty-clear-search="1">נקה חיפוש</button></div>')
      : '<div class="empty-state-cta-wrap"><span>אין עדיין חודשים בתקציב — הוסף חודש ראשון כדי להתחיל</span><button type="button" class="btn btn-primary" data-empty-add-month="1">הוסף חודש ראשון</button></div>';

    if (!isMobile) {
      if (mobileList && mobileList.childNodes.length) mobileList.innerHTML = '';
      if (!visibleEntries.length) {
        tbody.innerHTML = '<tr><td colspan="' + colCount + '" style="text-align:center;padding:24px;" class="muted">' + emptyTableHtml + '</td></tr>';
      } else {
        tbody.innerHTML = visibleEntries.map(function (entry) {
          var r = entry.r;
          var idx = entry.idx;
          var isCurrent = idx === curIdx;
          var isPast = curIdx >= 0 && idx < curIdx;
          var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
          var monthBadge = isCurrent ? '<div><span class="current-month-pill">החודש</span></div>' : '';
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
            ? ('יתרה ידנית (חישוב אוטומטי: ' + A.fmt(r.calcEndBalance) + (r.manualGap !== 0 ? ', פער: ' + (r.manualGap > 0 ? '+' : '-') + A.fmt(Math.abs(r.manualGap)) : '') + ')')
            : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב כמו 5000+200)';
          var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('הלוואה נכנסת: ' + r.loanReturnNotes.join(', ')) : 'ניתן להקליד גם חישוב';
          var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('הלוואה יוצאת: ' + r.loanGivenNotes.join(', ')) : 'ניתן להקליד גם חישוב';

          var rowHtml;
          if (r.locked) {
            var lockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
            rowHtml = '<tr class="row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
              '<td class="nowrap" style="font-weight:700;"><div><bdi>' + A.highlightMatch(r.month, q) + '</bdi></div>' + (isCurrent ? '<span class="current-month-pill">החודש</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.income) + '</td>' +
              (hasLoans ? '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + A.fmt(r.loanReturn) : A.fmt(0)) + '</td>' : '') +
              '<td class="locked-cell-val">' + A.fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.special) + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.ongoing) + '</td>' +
              (hasLoans ? '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + A.fmt(r.loanGiven) + '</td>' : '') +
              '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td class="locked-cell-val" style="font-weight:700;' + lockedEndCol + '"><div><span data-locked-end-cell="' + idx + '">' + A.fmt(r.endBalance) + '</span>' + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</div>' + endMetaHtml + '</td>' +
              '<td>' + A.renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
              '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">' + lockIconHtml + '</button></td>' +
            '</tr>';
          } else {
            var modeBtnHtml = '<button type="button" class="btn row-mode-btn" data-main-mode="' + idx + '">' + A.esc(modeLbl) + '</button>';
            rowHtml = '<tr class="' + timeCls.trim() + '" data-main-row-idx="' + idx + '">' +
              '<td><div><input class="cell-input" style="text-align:right;font-weight:600;min-width:78px;" type="text" data-idx="' + idx + '" data-field="month" value="' + A.esc(r.month) + '" aria-label="שם חודש"/>' + monthBadge + '</div></td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'income', 'incomeItems') + '</td>' +
              (hasLoans
                ? '<td><div><input class="cell-input" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);font-weight:700;' : '') + '" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '" aria-label="' + A.esc('הלוואה נכנסת לחודש ' + (r.month || '')) + '" title="' + A.esc(retTitle) + '"/>' +
                    (r.linkedLoanReturn > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') +
                  '</div></td>'
                : '') +
              '<td><div class="invest-cell-wrap">' +
                '<input class="cell-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '" aria-label="' + A.esc('הפרשה להשקעה לחודש ' + (r.month || '')) + '" title="ניתן להקליד גם חישוב"/>' +
                '<div class="invest-slider-row">' +
                  '<input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + A.esc(r.month) + '"/>' +
                  '<span class="muted num invest-pct-pill" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span>' +
                '</div>' +
              '</div></td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'special', 'specialItems') + '</td>' +
              '<td>' + A.renderDesktopCatCell('main', r, idx, 'ongoing', 'ongoingItems', modeBtnHtml) + '</td>' +
              (hasLoans
                ? '<td><div><input class="cell-input" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);font-weight:700;' : '') + '" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '" aria-label="' + A.esc('הלוואה יוצאת לחודש ' + (r.month || '')) + '" title="' + A.esc(giveTitle) + '"/>' +
                    (r.linkedLoanGiven > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') +
                  '</div></td>'
                : '') +
              '<td class="num nowrap" data-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td><div><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="font-weight:700;min-width:64px;" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '" aria-label="' + A.esc('יתרה בסוף חודש ' + (r.month || '')) + '" title="' + A.esc(endTitle) + '"/>' +
                (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + A.esc(A.fmt(r.calcEndBalance)) + ')" aria-label="חזרה לחישוב אוטומטי">' + resetIconHtml + '</button>' : '') +
              '</div>' + endMetaHtml + '</div></td>' +
              '<td>' + A.renderNotesPreviewCell('main', r, idx, isOpen) + '</td>' +
              '<td style="text-align:center;"><div class="row-actions-cell">' +
                '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="-1" title="הזז למעלה" aria-label="הזז חודש למעלה"' + (canMoveUp ? '' : ' disabled') + '>' + upIconHtml + '</button>' +
                '<button type="button" class="btn btn-outlined move-btn" data-main-move="' + idx + '" data-dir="1" title="הזז למטה" aria-label="הזז חודש למטה"' + (canMoveDown ? '' : ' disabled') + '>' + downIconHtml + '</button>' +
                '<button type="button" class="btn btn-outlined row-close-btn" data-main-close-month="' + idx + '" title="סגירת חודש והתאמה לבנק" aria-label="סגירת חודש והתאמה לבנק">' + bankIconHtml + '</button>' +
                '<button type="button" class="btn btn-outlined row-lock-btn" data-main-lock="' + idx + '" title="נעל עריכת חודש" aria-label="נעל חודש">' + unlockIconHtml + '</button>' +
                '<button type="button" class="btn btn-outlined row-del-btn" data-main-del="' + idx + '" title="מחק חודש" aria-label="מחק חודש">✕</button>' +
              '</div></td>' +
            '</tr>';
          }
          if (isOpen) {
            rowHtml += '<tr class="notes-drawer-row' + (r.locked ? ' row-locked' : '') + '"><td colspan="' + colCount + '"><div class="notes-drawer-grid">' + A.renderNotesEditors('main', r, idx) + '</div></td></tr>';
          }
          return rowHtml;
        }).join('');
      }

      if (tfoot) {
        tfoot.innerHTML =
          '<tr><td>' + footLabel + '</td><td class="num nowrap">' + A.fmt(data.totalIncome) + '</td>' +
          (hasLoans ? '<td class="num nowrap" style="color:var(--c-loan-in);">' + A.fmt(data.totalLoanReturn) + '</td>' : '') +
          '<td class="num nowrap" data-main-foot-invest>' + A.fmt(data.totalInvest) + '</td>' +
          '<td class="num nowrap">' + A.fmt(data.totalSpecial) + '</td><td class="num nowrap">' + A.fmt(data.totalOngoing) + '</td>' +
          (hasLoans ? '<td class="num nowrap" style="color:var(--c-loan-out);">' + A.fmt(data.totalLoanGiven) + '</td>' : '') +
          '<td class="num nowrap" data-main-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</td>' +
          '<td class="num nowrap" data-main-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</td>' +
          '<td class="num nowrap" data-main-foot-end style="color:' + footEndCol + '">' + A.fmt(data.endBalance) + '</td><td colspan="2"></td></tr>';
      }
      return;
    }

    if (tbody && tbody.childNodes.length) tbody.innerHTML = '';
    if (tfoot && tfoot.childNodes.length) tfoot.innerHTML = '';

    if (mobileList) {
      if (!visibleEntries.length) {
        mobileList.innerHTML = '<div class="gn-empty">' + emptyTableHtml + '</div>';
      } else {
        mobileList.innerHTML = visibleEntries.map(function (entry) {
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
            var hasLoanVals = hasLoans && (r.loanReturn > 0 || r.loanGiven > 0);
            var mLockedEndCol = r.endBalance < 0 ? 'color:var(--error);' : (cushion > 0 && r.endBalance < cushion ? 'color:var(--c-loan-out);' : '');
            return '<div class="m-row-card row-locked' + timeCls + '" data-main-row-idx="' + idx + '">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + A.highlightMatch(r.month, q) + '</strong>' + (isCurrent ? '<span class="current-month-pill" style="margin-top:0;">החודש</span>' : '') + '<span class="note-tag">' + lockIconHtml + 'נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-main-lock="' + idx + '" aria-label="בטל נעילת חודש">' + unlockIconHtml + '<span>בטל נעילה</span></button>' +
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
            ? '<div class="row" style="gap:6px;"><span class="current-month-pill" style="margin-top:0;">החודש</span></div>'
            : '';

          return '<div class="m-row-card' + timeCls + '" data-main-row-idx="' + idx + '">' +
            mobileTimeBadge +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-idx="' + idx + '" data-field="month" value="' + A.esc(r.month) + '" aria-label="שם חודש"/>' +
              '<button type="button" class="btn btn-outlined" data-main-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>' + upIconHtml + '</button>' +
              '<button type="button" class="btn btn-outlined" data-main-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>' + downIconHtml + '</button>' +
              (hasOngoingItems ? '' : '<button type="button" class="btn btn-outlined" data-main-mode="' + idx + '">' + A.esc(modeLbl) + '</button>') +
              '<button type="button" class="btn btn-outlined" data-main-close-month="' + idx + '" title="סגירת חודש והתאמה לבנק" aria-label="סגירת חודש והתאמה לבנק">' + bankIconHtml + '</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" data-main-lock="' + idx + '" aria-label="נעל חודש">' + unlockIconHtml + '</button>' +
              '<button type="button" class="btn btn-outlined" data-main-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-net-cell="' + idx + '" style="color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-net-invest-cell="' + idx + '" style="color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</strong></div>' +
              '<div class="m-summary-cell m-summary-cell-full"><span class="m-field-label">יתרה בסוף חודש' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="padding:6px 8px;" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="endBalance" value="' + r.endBalance + '" aria-label="' + A.esc('יתרה בסוף חודש ' + (r.month || '')) + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-main-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">' + resetIconHtml + '</button>' : '') + '</div>' + endMetaHtml + '</div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              A.renderMobileCatField('main', r, idx, 'הכנסות צפויות', 'income', 'incomeItems') +
              (hasLoans ? '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">הלוואה נכנסת</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanReturn" value="' + r.loanReturn + '" aria-label="' + A.esc('הלוואה נכנסת לחודש ' + (r.month || '')) + '"/></div>' : '') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">הפרשה להשקעה</label><span class="note-tag num" data-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="invest" value="' + r.invest + '" aria-label="' + A.esc('הפרשה להשקעה לחודש ' + (r.month || '')) + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-main-invest-slider="' + idx + '" aria-label="אחוז השקעה לחודש ' + A.esc(r.month) + '"/></div>' +
              A.renderMobileCatField('main', r, idx, 'הוצאות מיוחדות', 'special', 'specialItems') +
              A.renderMobileCatField('main', r, idx, 'הוצאות שוטפות', 'ongoing', 'ongoingItems') +
              (hasLoans ? '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">הלוואה יוצאת</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" dir="ltr" data-math-cell="1" data-idx="' + idx + '" data-field="loanGiven" value="' + r.loanGiven + '" aria-label="' + A.esc('הלוואה יוצאת לחודש ' + (r.month || '')) + '"/></div>' : '') +
            '</div>' +
            A.renderMobileNotesBox('main', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>' + footLabel + '</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + A.fmt(data.totalIncome) + '</strong></div>' +
            (hasLoans ? '<div class="m-summary-cell"><span class="m-field-label">הלוואה נכנסת</span><strong class="num">' + A.fmt(data.totalLoanReturn) + '</strong></div>' : '') +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-main-foot-invest>' + A.fmt(data.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + A.fmt(data.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + A.fmt(data.totalOngoing) + '</strong></div>' +
            (hasLoans ? '<div class="m-summary-cell"><span class="m-field-label">הלוואה יוצאת</span><strong class="num">' + A.fmt(data.totalLoanGiven) + '</strong></div>' : '') +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-main-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-main-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</strong></div>' +
            '<div class="m-summary-cell m-totals-cell-full"><span class="m-field-label">יתרה בסוף חודש</span><strong class="num" data-main-foot-end style="color:' + footEndCol + '">' + A.fmt(data.endBalance) + '</strong></div>' +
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
    if (A.renderRecurringAlertsBanner) A.renderRecurringAlertsBanner();
    var recModal = document.getElementById('recurringModal');
    if (recModal && !recModal.classList.contains('hidden') && A.renderRecurringModal) {
      A.renderRecurringModal();
    }
    A.updateHistoryButtons();
    if (A.updateHeaderConnectionSubtitle) A.updateHeaderConnectionSubtitle();
  }

  function switchTab(name) {
    S.activeTab = name === 'simulator' ? 'simulator' : 'main';
    if (window.BudgetDiagnostics && typeof window.BudgetDiagnostics.logEvent === 'function') {
      window.BudgetDiagnostics.logEvent('tab', S.activeTab);
    }
    var isMain = S.activeTab === 'main';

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
        : 'סימולטור יעדים';
    }
    document.getElementById('panel-main').classList.toggle('hidden', !isMain);
    document.getElementById('panel-simulator').classList.toggle('hidden', isMain);
    var mobileFabWrap = document.querySelector('.mobile-fab-wrap');
    if (mobileFabWrap) mobileFabWrap.classList.toggle('hidden', !isMain);
    syncUrlState();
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

    syncMainSummaryDom(fullData, viewData, safetyCushion, false);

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
    var lockSvg = (isLocked && A.ICONS) ? '<span class="icon icon-xs">' + A.ICONS.lock + '</span>' : '';
    var html = shown.map(function (it) {
      var tip = isLocked
        ? (it.bankClosed ? 'חודש סגור מול הבנק ונעול — לחץ לקפיצה לשורה' : 'חודש נעול — לחץ לקפיצה לשורה')
        : 'שורה עם פירוט סעיפים — לחץ לקפיצה לשורה';
      return '<button type="button" class="propagate-month-chip' + (isLocked ? ' is-locked' : '') + '" data-propagate-jump="' + it.idx + '" title="' + tip + '">' + lockSvg + '<bdi>' + A.esc(it.month) + '</bdi></button>';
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
        ? 'החל גם על הנעול (ויישאר נעול)'
        : ('החל גם על ' + lockedCount + ' הנעולים (ויישארו נעולים)');
      bar.classList.remove('hidden');
      bar.classList.add('is-warning');
      bar.innerHTML =
        '<div class="propagate-bar-body">' +
          '<div class="propagate-bar-text">' +
            '<span>הוחל (<strong>' + A.esc(spec.fieldLabel) + ': ' + A.esc(spec.valueDisplay) + '</strong>) על הפתוחים</span>' +
          '</div>' +
          '<div class="propagate-locked-warn">' +
            '<span class="propagate-locked-label"><strong>' + skippedTitle + '</strong></span>' +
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
        ? (lockedCount === 1 ? 'החודש הבא נעול:' : ('כל ' + lockedCount + ' החודשים הבאים נעולים:'))
        : (lockedCount === 1 ? 'ידולג כברירת מחדל (חודש נעול):' : ('ידולגו כברירת מחדל (' + lockedCount + ' נעולים):'));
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
          '<span>ידולגו (' + (subCount === 1 ? 'חודש עם פירוט סעיפים' : (subCount + ' חודשים עם פירוט סעיפים')) + '):</span>' +
          '<div class="propagate-chips">' + renderPropagateMonthChips(analysis.subItems, 4, false) + '</div>' +
        '</div>';
    }

    var actionsHtml = '';
    if (openCount > 0) {
      var openBtnLbl = lockedCount > 0
        ? (openCount === 1 ? 'החל על 1 פתוח' : ('החל על ' + openCount + ' הפתוחים'))
        : (openCount === 1 ? 'החל על חודש פתוח אחד הבא' : ('החל על ' + openCount + ' החודשים הפתוחים הבאים'));
      actionsHtml += '<button type="button" class="btn btn-outlined propagate-apply-btn" data-propagate-apply="open">' + openBtnLbl + '</button>';
    }
    if (lockedCount > 0) {
      var totalWithLocked = openCount + lockedCount;
      var inclBtnLbl = openCount > 0
        ? ('החל גם על הנעולים (' + totalWithLocked + ')')
        : (lockedCount === 1 ? 'החל על החודש הנעול (ויישאר נעול)' : ('החל על ' + lockedCount + ' הנעולים (ויישארו נעולים)'));
      actionsHtml += '<button type="button" class="btn btn-outlined propagate-locked-btn" data-propagate-apply="all" title="יעדכן גם את החודשים הנעולים וישאיר אותם נעולים לאחר מכן">' + inclBtnLbl + '</button>';
    }
    actionsHtml += '<button type="button" class="btn btn-outlined propagate-dismiss-btn" data-propagate-dismiss="1" aria-label="סגור הצעה">✕</button>';

    bar.classList.remove('hidden');
    bar.classList.toggle('is-warning', lockedCount > 0);
    bar.innerHTML =
      '<div class="propagate-bar-body">' +
        '<div class="propagate-bar-text">' +
          '<span>עדכנת ב<strong>' + A.esc(spec.monthName) + '</strong> את <strong>' + A.esc(spec.fieldLabel) + '</strong> ל-<strong class="num">' + A.esc(spec.valueDisplay) + '</strong></span>' +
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
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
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
          ? ('דולג נעול: ' + skippedLocked[0].month)
          : ('דולגו ' + skippedLocked.length + ' נעולים: ' + formatPropagateMonthList(skippedLocked, 2));
        toastMsg = 'הוחל על ' + appliedOpenTxt + ' (' + skippedTxt + ')';
        toastDuration = 8500;
      } else {
        toastMsg = 'הוחל (' + spec.fieldLabel + ': ' + spec.valueDisplay + ') על ' + appliedOpenTxt;
      }
    } else if (mode === 'locked') {
      var lockedOnlyNames = formatPropagateMonthList(targetItems, 3);
      var stayWord = targetItems.length === 1 ? 'נשאר נעול' : 'נשארו נעולים';
      toastMsg = 'הוחל גם על ' + lockedOnlyNames + ' (' + stayWord + ')';
      toastDuration = 7000;
    } else {
      var totalCnt = targetItems.length;
      var lockedInAll = analysis.locked;
      if (analysis.open.length > 0 && lockedInAll.length > 0) {
        var stayAllWord = lockedInAll.length === 1 ? 'נשאר נעול' : 'נשארו נעולים';
        toastMsg = 'הוחל על ' + totalCnt + ' חודשים (כולל ' + formatPropagateMonthList(lockedInAll, 2) + ' — ' + stayAllWord + ')';
      } else {
        var stayOnlyWord = totalCnt === 1 ? 'נשאר נעול' : 'נשארו נעולים';
        toastMsg = 'הוחל על ' + (totalCnt === 1 ? 'חודש נעול אחד' : (totalCnt + ' חודשים נעולים')) + ' (' + formatPropagateMonthList(targetItems, 2) + ' — ' + stayOnlyWord + ')';
      }
      toastDuration = 7500;
    }
    A.showToast(toastMsg, 'בטל', A.performUndo, toastDuration);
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
      toastMsg = prefixToast ? (prefixToast + ' — להחיל על ' + openCnt + ' הבאים?') : baseMsg;
      btnLbl = openCnt === 1 ? 'החל על הבא' : ('החל על ' + openCnt + ' הבאים');
      toastApplyMode = 'open';
    } else if (openCnt > 0 && lockedCnt > 0) {
      var lockedWarn = lockedCnt === 1
        ? ('ידולג נעול: ' + analysis.locked[0].month)
        : ('ידולגו ' + lockedCnt + ' נעולים: ' + formatPropagateMonthList(analysis.locked, 2));
      toastMsg = baseMsg + ' (' + lockedWarn + ')';
      btnLbl = openCnt === 1 ? 'החל על 1 פתוח' : ('החל על ' + openCnt + ' פתוחים');
      toastApplyMode = 'open';
      toastDuration = 8500;
    } else {
      var allLockedWarn = lockedCnt === 1
        ? ('החודש הבא נעול: ' + analysis.locked[0].month)
        : ('כל ' + lockedCnt + ' הבאים נעולים: ' + formatPropagateMonthList(analysis.locked, 2));
      toastMsg = baseMsg + ' (' + allLockedWarn + ')';
      btnLbl = lockedCnt === 1 ? 'החל על הנעול' : ('החל על ' + lockedCnt + ' נעולים');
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
    A.showToast('החודש "' + monthName + '" נמחק', 'בטל', A.performUndo);
  }

  function handleMainClick(e) {
    var emptyAddBtn = e.target.closest ? e.target.closest('[data-empty-add-month]') : null;
    if (emptyAddBtn) {
      var addBtn = document.getElementById('addMainRowBtn');
      if (addBtn) addBtn.click();
      return;
    }

    var emptyClearBtn = e.target.closest ? e.target.closest('[data-empty-clear-search]') : null;
    if (emptyClearBtn) {
      S.searchQueries.main = '';
      var sInp = document.getElementById('mainSearchInput');
      if (sInp) sInp.value = '';
      syncUrlState();
      renderMain();
      return;
    }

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

  // ==================== QUICK-ADD MODAL (<= 3 TAPS) ====================
  var qaSelectedCat = 'special';
  var qaSaving = false;

  function setQuickAddError(msg) {
    var box = document.getElementById('qaErrorBox');
    if (!box) return;
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  function syncQuickAddCatButtons() {
    var group = document.getElementById('qaCategoryGroup');
    if (!group) return;
    group.querySelectorAll('[data-qa-cat]').forEach(function (btn) {
      var isAct = btn.dataset.qaCat === qaSelectedCat;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
    });
  }

  function saveQuickAddDraft() {
    if (!A.saveFormDraft) return;
    var amtEl = document.getElementById('qaAmountInput');
    var lblEl = document.getElementById('qaLabelInput');
    var monEl = document.getElementById('qaMonthSelect');
    A.saveFormDraft('quickAdd', {
      amount: amtEl ? amtEl.value : '',
      label: lblEl ? lblEl.value : '',
      cat: qaSelectedCat,
      rowId: monEl ? monEl.value : ''
    });
  }

  function openQuickAddModal() {
    if (S.isBootSyncPending) {
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
      return;
    }
    A.ensureMainSettings(S.appPayload.mainData);
    var rows = S.appPayload.mainData.v2Rows || [];
    var unlocked = rows.filter(function (r) { return r && !r.locked; });
    if (!unlocked.length) {
      A.showToast('אין חודש פתוח — הוסף חודש או בטל נעילה של חודש בטבלה');
      return;
    }

    var monEl = document.getElementById('qaMonthSelect');
    var curIdx = A.findCurrentMonthIndex(rows);
    var defaultRow = (curIdx >= 0 && rows[curIdx] && !rows[curIdx].locked) ? rows[curIdx] : unlocked[0];
    if (monEl) {
      monEl.innerHTML = unlocked.map(function (r) {
        return '<option value="' + A.esc(r.id) + '">' + A.esc(r.month || 'חודש') + '</option>';
      }).join('');
      monEl.value = defaultRow.id;
    }

    var draft = A.loadFormDraft ? A.loadFormDraft('quickAdd') : null;
    var amtEl = document.getElementById('qaAmountInput');
    var lblEl = document.getElementById('qaLabelInput');
    if (draft && typeof draft === 'object') {
      if (amtEl) amtEl.value = draft.amount || '';
      if (lblEl) lblEl.value = draft.label || '';
      qaSelectedCat = (draft.cat === 'income' || draft.cat === 'ongoing' || draft.cat === 'special') ? draft.cat : 'special';
      if (monEl && draft.rowId && unlocked.some(function (r) { return r.id === draft.rowId; })) {
        monEl.value = draft.rowId;
      }
    } else {
      if (amtEl) amtEl.value = '';
      if (lblEl) lblEl.value = '';
      qaSelectedCat = 'special';
    }

    syncQuickAddCatButtons();
    setQuickAddError('');
    var modal = document.getElementById('quickAddModal');
    if (A.openModalA11y) A.openModalA11y(modal, amtEl);
    else if (modal) modal.classList.remove('hidden');
  }

  function closeQuickAddModal() {
    var modal = document.getElementById('quickAddModal');
    setQuickAddError('');
    if (A.closeModalA11y) A.closeModalA11y(modal);
    else if (modal) modal.classList.add('hidden');
  }

  function saveQuickAddForm() {
    if (qaSaving) return;
    if (S.isBootSyncPending) {
      setQuickAddError('ממתין לסיום הסנכרון מהענן — נסה שוב בעוד רגע.');
      return;
    }
    var amtEl = document.getElementById('qaAmountInput');
    var lblEl = document.getElementById('qaLabelInput');
    var monEl = document.getElementById('qaMonthSelect');
    var saveBtn = document.getElementById('qaSaveBtn');

    var rawAmt = amtEl ? String(amtEl.value || '').trim() : '';
    var parsed = A.parseMathAmount ? A.parseMathAmount(rawAmt) : null;
    if (!rawAmt || !parsed || !isFinite(parsed.value) || parsed.value <= 0) {
      setQuickAddError('נא להזין סכום חיובי גדול מ-0 (לדוגמה: 150 או 80+70).');
      if (amtEl) amtEl.focus();
      return;
    }

    var rowId = monEl ? monEl.value : '';
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    var rowIdx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].id === rowId) { rowIdx = i; break; }
    }
    var row = rowIdx >= 0 ? rows[rowIdx] : null;
    if (!row || row.locked) {
      setQuickAddError('החודש שנבחר אינו זמין או נעול — בחר חודש פתוח אחר.');
      if (monEl) monEl.focus();
      return;
    }

    var cat = A.getCategoryByValueField(qaSelectedCat);
    if (!cat) return;

    qaSaving = true;
    if (saveBtn) saveBtn.disabled = true;

    try {
      var label = (lblEl && lblEl.value.trim()) ? lblEl.value.trim() : cat.short;
      var amt = parsed.value;
      A.pushUndo('main', 'הוספה מהירה: ' + label);

      var existingItems = A.getRowSubItems(row, cat.itemsField);
      var existingVal = Number(row[cat.valueField]) || 0;
      if (!Array.isArray(row[cat.itemsField])) row[cat.itemsField] = [];
      if (existingItems.length === 0 && existingVal > 0) {
        var existingComment = String(row[cat.field] || '').trim();
        var prevLabel = (existingComment && existingComment.length <= 42)
          ? existingComment
          : (cat.valueField === 'income' ? 'הכנסה קיימת' : 'סכום קודם');
        if (existingComment && existingComment.length <= 42) row[cat.field] = '';
        row[cat.itemsField].push({
          id: 'it-' + Date.now() + '-prev-' + Math.random().toString(36).slice(2, 5),
          label: prevLabel,
          amount: existingVal
        });
      }
      row[cat.itemsField].push({
        id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        label: label,
        amount: amt
      });
      A.syncRowCategoryFromSubItems(row, cat, 'main', rowIdx);

      if (A.clearFormDraft) A.clearFormDraft('quickAdd');
      if (amtEl) amtEl.value = '';
      if (lblEl) lblEl.value = '';
      setQuickAddError('');

      A.onMainDataChanged();
      renderMain();
      if (A.persistState) A.persistState();
      closeQuickAddModal();
      A.showToast('נוסף "' + label + '" (' + A.fmt(amt) + ') ל' + (row.month || 'חודש'), 'בטל', A.performUndo);
    } finally {
      setTimeout(function () {
        qaSaving = false;
        if (saveBtn) saveBtn.disabled = false;
      }, 250);
    }
  }

  // ==================== EVENT WIRING & BOOTSTRAP ====================
  function setupEventListeners() {
    function toggleThemeHandler() {
      var next = A.getEffectiveTheme() === 'dark' ? 'light' : 'dark';
      A.applyTheme(next);
    }

    function openNotesSection() {
      if (S.activeTab !== 'main') switchTab('main');
      A.ensurePayloadIntegrity(S.appPayload);
      S.gnFormOpen = true;
      if (S.appPayload.generalNotes.collapsed) {
        S.appPayload.generalNotes.collapsed = false;
        if (A.persistState) A.persistState();
      }
      if (A.renderGeneralNotes) A.renderGeneralNotes();
      var gnCard = document.getElementById('generalNotesCard');
      if (gnCard && gnCard.scrollIntoView) {
        gnCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function triggerAddRowForActiveTab() {
      if (S.activeTab !== 'main') switchTab('main');
      openQuickAddModal();
    }

    var openQuickAddBtn = document.getElementById('openQuickAddBtn');
    if (openQuickAddBtn) openQuickAddBtn.addEventListener('click', openQuickAddModal);
    var closeQuickAddBtn = document.getElementById('closeQuickAddModalBtn');
    if (closeQuickAddBtn) closeQuickAddBtn.addEventListener('click', closeQuickAddModal);
    var qaCancelBtn = document.getElementById('qaCancelBtn');
    if (qaCancelBtn) qaCancelBtn.addEventListener('click', closeQuickAddModal);
    var qaSaveBtn = document.getElementById('qaSaveBtn');
    if (qaSaveBtn) qaSaveBtn.addEventListener('click', saveQuickAddForm);
    var qaModalEl = document.getElementById('quickAddModal');
    if (qaModalEl) {
      qaModalEl.addEventListener('click', function (e) {
        if (e.target === e.currentTarget) closeQuickAddModal();
      });
    }
    var qaCatGroup = document.getElementById('qaCategoryGroup');
    if (qaCatGroup) {
      qaCatGroup.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-qa-cat]') : null;
        if (!btn) return;
        qaSelectedCat = btn.dataset.qaCat || 'special';
        syncQuickAddCatButtons();
        saveQuickAddDraft();
      });
    }
    ['qaAmountInput', 'qaLabelInput', 'qaMonthSelect'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () {
        setQuickAddError('');
        saveQuickAddDraft();
      });
      el.addEventListener('change', saveQuickAddDraft);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && el.id !== 'qaMonthSelect') {
          e.preventDefault();
          if (el.id === 'qaAmountInput') {
            var lbl = document.getElementById('qaLabelInput');
            if (lbl) lbl.focus();
          } else {
            saveQuickAddForm();
          }
        }
      });
    });

    // Header, Rail & Theme / Dynamic Palette Controls (Theme & Palette live in Settings modal)
    document.getElementById('undoBtn').addEventListener('click', A.performUndo);
    document.getElementById('redoBtn').addEventListener('click', A.performRedo);
    var modalThemeSwitch = document.getElementById('modalThemeSwitch');
    if (modalThemeSwitch) modalThemeSwitch.addEventListener('click', toggleThemeHandler);
    var paletteGrid = document.getElementById('palettePickerGrid');
    if (paletteGrid) {
      paletteGrid.addEventListener('click', function (e) {
        var opt = e.target.closest ? e.target.closest('[data-select-palette]') : null;
        if (!opt || !A.applyPalette) return;
        A.applyPalette(opt.dataset.selectPalette, true);
      });
    }

    // Navigation Rail, Mobile Bottom Bar & Mobile FAB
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
    var mobileFabBtn = document.getElementById('mobileFabBtn');
    if (mobileFabBtn) mobileFabBtn.addEventListener('click', triggerAddRowForActiveTab);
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
        syncUrlState();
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

    // Hero KPI inline safety cushion editor
    document.getElementById('mainKpis').addEventListener('click', function (e) {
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
          var parsedCushion = A.parseMathAmount ? A.parseMathAmount(cInp.value) : null;
          S.appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(parsedCushion ? parsedCushion.value : (Number(cInp.value) || 0)));
          S.isEditingSafetyCushion = false;
          renderMain();
          if (A.persistState) A.persistState();
          A.showToast(S.appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(S.appPayload.mainData.v2SafetyCushion)) : 'כרית הביטחון כובתה');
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
        var parsedCushionK = A.parseMathAmount ? A.parseMathAmount(e.target.value) : null;
        S.appPayload.mainData.v2SafetyCushion = Math.max(0, Math.round(parsedCushionK ? parsedCushionK.value : (Number(e.target.value) || 0)));
        S.isEditingSafetyCushion = false;
        renderMain();
        if (A.persistState) A.persistState();
        A.showToast(S.appPayload.mainData.v2SafetyCushion > 0 ? ('כרית ביטחון עודכנה ל-' + A.fmt(S.appPayload.mainData.v2SafetyCushion)) : 'כרית הביטחון כובתה');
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
            syncUrlState();
            applySearchRender();
          }, 120);
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
          S.searchQueries.main = '';
          if (input) { input.value = ''; input.focus(); }
          syncUrlState();
          applySearchRender();
        });
      }
      if (statusBar) {
        statusBar.addEventListener('click', function (e) {
          if (e.target && e.target.dataset && e.target.dataset.clearSearch === 'main') {
            if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
            S.searchQueries.main = '';
            if (input) input.value = '';
            syncUrlState();
            applySearchRender();
          }
        });
      }
    })();

    // Main Table Actions
    var moreBarEl = document.getElementById('mainTableMoreBar');
    if (moreBarEl) {
      moreBarEl.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-main-toggle-show-all]') : null;
        if (!btn) return;
        S.mainTableShowAll = !S.mainTableShowAll;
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
      });
    }

    document.getElementById('addMainRowBtn').addEventListener('click', function () {
      if (S.isBootSyncPending) {
        A.showToast('ממתין להשלמת הסנכרון מהענן...');
        return;
      }
      A.ensureMainSettings(S.appPayload.mainData);
      A.pushUndo('main', 'הוספת חודש');
      var newRow = A.buildNewRowFromPrevious(S.appPayload.mainData.v2Rows, 'r', 40);
      S.appPayload.mainData.v2Rows.push(newRow);
      S.mainTableShowAll = true;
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
    if (A.setupRecurringHandlers) A.setupRecurringHandlers();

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
        var qaModalEsc = document.getElementById('quickAddModal');
        if (qaModalEsc && !qaModalEsc.classList.contains('hidden')) {
          closeQuickAddModal();
          return;
        }
        var mcModalEl = document.getElementById('monthCloseModal');
        if (mcModalEl && !mcModalEl.classList.contains('hidden')) {
          if (A.closeMonthCloseModal) A.closeMonthCloseModal();
          return;
        }
        var recModalEl = document.getElementById('recurringModal');
        if (recModalEl && !recModalEl.classList.contains('hidden')) {
          if (A.closeRecurringModal) A.closeRecurringModal();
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

  function requestPersistentStorage() {
    try {
      if (navigator && navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(function () {});
      }
    } catch (e) {}
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') return;

    var refreshing = false;
    var reloadOnControllerChange = false;
    var promptedWorker = null;

    function promptUpdate(waitingWorker) {
      if (!waitingWorker || !navigator.serviceWorker.controller) return;
      if (promptedWorker === waitingWorker) return;
      promptedWorker = waitingWorker;
      A.showToast('גרסה חדשה זמינה', 'רענן עכשיו', function () {
        if (waitingWorker.state === 'activated') {
          if (!refreshing) {
            refreshing = true;
            window.location.reload();
          }
          return;
        }
        reloadOnControllerChange = true;
        try {
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        } catch (e) {
          if (!refreshing) {
            refreshing = true;
            window.location.reload();
          }
        }
      }, 20000);
    }

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!reloadOnControllerChange || refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      if (!reg) return;
      if (reg.waiting && navigator.serviceWorker.controller) {
        promptUpdate(reg.waiting);
      }
      reg.addEventListener('updatefound', function () {
        var installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', function () {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            promptUpdate(reg.waiting || installing);
          }
        });
      });
    }).catch(function () {});
  }

  A.renderMain = renderMain;
  A.renderAll = renderAll;
  A.switchTab = switchTab;
  A.syncUrlState = syncUrlState;
  A.readUrlStateOnInit = readUrlStateOnInit;
  A.jumpToRow = jumpToRow;
  A.jumpToCurrentMonth = jumpToCurrentMonth;
  A.openQuickAddModal = openQuickAddModal;
  A.closeQuickAddModal = closeQuickAddModal;
  A.consumePendingLaunchAction = consumePendingLaunchAction;

  // ==================== BOOTSTRAP ====================
  readUrlStateOnInit();
  if (A.applyPalette) A.applyPalette(A.getEffectivePalette(), false, false);
  A.applyTheme(A.safeLocGet(C.THEME_KEY));
  setupEventListeners();
  requestPersistentStorage();
  registerServiceWorker();

  if (A.bootstrapStartup) {
    A.bootstrapStartup();
  } else if (A.unlockAndStartApp) {
    A.unlockAndStartApp();
  }
})();

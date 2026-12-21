(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  // ==================== PORTFOLIO PROJECTION HELPER ====================
  function computePortfolioProjection(simRows, annualReturn, horizonYears, postMonthly) {
    var annualRate = (Number(annualReturn) || 0) / 100;
    var monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;
    var years = Number(horizonYears) || 5;
    var postAmt = Number(postMonthly) || 0;
    var rowsLen = (simRows || []).length;
    var totalMonths = rowsLen + years * 12;

    var portfolio = 0, principal = 0;
    var points = [{ lbl: 'התחלה', val: 0, prin: 0 }];
    for (var i = 0; i < totalMonths; i++) {
      var c = i < rowsLen ? (Number(simRows[i].invest) || 0) : postAmt;
      principal += c;
      portfolio = (portfolio + c) * (1 + monthlyRate);
      if (i === rowsLen - 1) {
        points.push({ lbl: 'סוף תקופה', val: portfolio, prin: principal });
      } else if (i >= rowsLen && (i - rowsLen + 1) % 12 === 0) {
        points.push({ lbl: '+' + Math.round((i - rowsLen + 1) / 12) + 'ש׳', val: portfolio, prin: principal });
      }
    }
    return { portfolio: portfolio, principal: principal, points: points, years: years };
  }

  // ==================== RANGE FILTER BAR (SIMULATOR) ====================
  function updateSimRangeFilterBar(fullSimRows, filterResult, currentMonthIdx) {
    var bar = document.getElementById('simRangeFilterBar');
    if (bar) {
      bar.querySelectorAll('[data-range-filter]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', btn.dataset.rangeFilter === filterResult.mode ? 'true' : 'false');
      });
    }
    var statusEl = document.getElementById('simRangeStatusText');
    if (statusEl) {
      if (filterResult.fallbackNote) {
        statusEl.textContent = filterResult.fallbackNote;
        statusEl.classList.remove('hidden');
      } else if (filterResult.series.isFiltered) {
        statusEl.textContent = 'מציג ' + filterResult.series.rows.length + ' מתוך ' + fullSimRows.length + ' חודשים';
        statusEl.classList.remove('hidden');
      } else {
        statusEl.textContent = '';
        statusEl.classList.add('hidden');
      }
    }
    var jumpBtn = document.getElementById('simJumpCurrentBtn');
    if (jumpBtn) {
      jumpBtn.disabled = currentMonthIdx < 0;
      jumpBtn.title = currentMonthIdx >= 0
        ? ('קפוץ לחודש הנוכחי (' + (fullSimRows[currentMonthIdx].month || '') + ')')
        : 'החודש הנוכחי לא נמצא בטבלת הסימולטור';
    }
  }

  // ==================== SAVED SCENARIOS MANAGER ====================
  function formatScenarioDate(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  var lastRenderedScenariosHtml = '';

  function renderSimScenariosBar(mainRes) {
    var listEl = document.getElementById('simScenariosList');
    var countEl = document.getElementById('simScenariosCount');
    if (!listEl) return;

    A.ensurePayloadIntegrity(S.appPayload);
    var scenarios = S.appPayload.simulatorScenarios || [];
    var activeId = S.appPayload.simulatorData.activeScenarioId || '';
    var novAdj = S.appPayload.mainData.v2NovRoundingAdj != null ? Number(S.appPayload.mainData.v2NovRoundingAdj) : 0;

    if (countEl) {
      if (scenarios.length > 0) {
        countEl.textContent = scenarios.length + (scenarios.length === 1 ? ' תרחיש שמור' : ' תרחישים שמורים');
        countEl.classList.remove('hidden');
      } else {
        countEl.classList.add('hidden');
      }
    }

    var nextHtml;
    if (!scenarios.length) {
      nextHtml = '<div class="gn-empty">אין עדיין תרחישים שמורים. תן שם לתרחיש למעלה (למשל "דירה לבד" או "העלאה בשכר") ולחץ שמור כדי להשוות בין תרחישים בקלות.</div>';
    } else {
      nextHtml = scenarios.map(function (sc) {
        var isActive = sc.id === activeId;
        var isRenaming = S.renamingScenarioId === sc.id;
        var scRes = A.computeSeries(sc.data.startBalance, sc.data.rows, novAdj, sc.data.loans);
        var scProj = computePortfolioProjection(scRes.rows, sc.data.annualReturn, sc.data.horizonYears, sc.data.postJulyInvest);
        var bDiff = scRes.endBalance - mainRes.endBalance;
        var iDiff = scRes.totalInvest - mainRes.totalInvest;
        var dateLbl = formatScenarioDate(sc.savedAt);

        var titleHtml = isRenaming
          ? '<div class="scen-rename-row">' +
              '<input type="text" class="input scen-rename-input" data-scen-rename-input="' + A.esc(sc.id) + '" value="' + A.esc(sc.name) + '" aria-label="שם חדש לתרחיש"/>' +
              '<button type="button" class="btn btn-primary scen-mini-btn" data-scen-rename-save="' + A.esc(sc.id) + '" title="שמור שם">✓</button>' +
              '<button type="button" class="btn btn-outlined scen-mini-btn" data-scen-rename-cancel="1" title="ביטול">✕</button>' +
            '</div>'
          : '<div class="scen-card-head">' +
              '<div class="scen-title-group">' +
                '<strong class="scen-name">' + A.esc(sc.name) + '</strong>' +
                (isActive ? '<span class="scen-active-pill">פעיל</span>' : '') +
              '</div>' +
              (dateLbl ? '<span class="muted" style="font-size:11px;">' + A.esc(dateLbl) + '</span>' : '') +
            '</div>';

        return '<div class="scen-card' + (isActive ? ' is-active' : '') + '" data-scen-id="' + A.esc(sc.id) + '">' +
          titleHtml +
          '<div class="scen-metrics-grid">' +
            '<div class="scen-metric">' +
              '<span class="scen-metric-lbl">יתרה סופית</span>' +
              '<strong class="num"><bdi dir="ltr">' + A.fmt(scRes.endBalance) + '</bdi></strong>' +
              '<span class="scen-metric-diff" style="color:' + (bDiff >= 0 ? 'var(--net-pos)' : 'var(--net-neg)') + ';">' + A.fmtSigned(bDiff) + '</span>' +
            '</div>' +
            '<div class="scen-metric">' +
              '<span class="scen-metric-lbl">סה״כ השקעה</span>' +
              '<strong class="num">' + A.fmt(scRes.totalInvest) + '</strong>' +
              '<span class="scen-metric-diff" style="color:' + (iDiff >= 0 ? 'var(--net-pos)' : 'var(--muted)') + ';">' + A.fmtSigned(iDiff) + '</span>' +
            '</div>' +
            '<div class="scen-metric">' +
              '<span class="scen-metric-lbl">תיק ל-' + scProj.years + 'ש׳</span>' +
              '<strong class="num" style="color:var(--success);">' + A.fmt(scProj.portfolio) + '</strong>' +
              '<span class="scen-metric-diff muted">' + (sc.data.rows || []).length + ' חוד׳ · ' + (sc.data.investPct || 0) + '%</span>' +
            '</div>' +
          '</div>' +
          '<div class="scen-actions">' +
            '<button type="button" class="btn ' + (isActive ? 'btn-outlined' : 'btn-primary') + ' scen-mini-btn" data-scen-load="' + A.esc(sc.id) + '">' + (isActive ? 'טען מחדש' : 'טען תרחיש') + '</button>' +
            '<button type="button" class="btn btn-outlined scen-mini-btn" data-scen-overwrite="' + A.esc(sc.id) + '" title="שמור את מצב הסימולטור הנוכחי לתוך תרחיש זה">💾 עדכן</button>' +
            '<button type="button" class="btn btn-outlined scen-mini-btn" data-scen-rename="' + A.esc(sc.id) + '" title="שנה שם" aria-label="שנה שם תרחיש">✎</button>' +
            '<button type="button" class="btn scen-mini-btn" data-scen-del="' + A.esc(sc.id) + '" title="מחק תרחיש" aria-label="מחק תרחיש">✕</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }

    if (nextHtml !== lastRenderedScenariosHtml) {
      listEl.innerHTML = nextHtml;
      lastRenderedScenariosHtml = nextHtml;
    }

    if (S.renamingScenarioId) {
      var renInp = listEl.querySelector('[data-scen-rename-input]');
      if (renInp && document.activeElement !== renInp) {
        renInp.focus();
        renInp.select();
      }
    }
  }

  function saveCurrentAsScenario() {
    A.ensurePayloadIntegrity(S.appPayload);
    var inp = document.getElementById('simScenarioNameInput');
    var rawName = inp ? inp.value.trim() : '';
    var scenarios = S.appPayload.simulatorScenarios;
    var name = rawName || ('תרחיש ' + (scenarios.length + 1));

    A.pushUndo('simulator', 'שמירת תרחיש "' + name + '"');
    var newId = 'scen-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    var snapData = A.clone(S.appPayload.simulatorData);
    snapData.activeScenarioId = newId;
    scenarios.unshift({
      id: newId,
      name: name,
      savedAt: new Date().toISOString(),
      data: snapData
    });
    S.appPayload.simulatorData.activeScenarioId = newId;
    if (inp) inp.value = '';
    renderSimulator();
    if (A.persistState) A.persistState();
    A.showToast('התרחיש "' + name + '" נשמר ✓');
  }

  // ==================== SIMULATOR RENDERING ====================
  function computeSimulatorVisuals(m, s) {
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var fullMainRes = A.computeSeries(m.v2StartBalance, m.v2Rows, novAdj, m.v2Loans);
    var fullSimRes = A.computeSeries(s.startBalance, s.rows, novAdj, s.loans);

    var curMainIdx = A.findCurrentMonthIndex(fullMainRes.rows);
    var curSimIdx = A.findCurrentMonthIndex(fullSimRes.rows);
    var filterMode = S.rangeFilters.simulator || 'all';
    var simFiltered = A.filterComputedSeriesByRange(fullSimRes, filterMode, curSimIdx);
    var mainFiltered = A.filterComputedSeriesByRange(fullMainRes, filterMode, curMainIdx);
    var simView = simFiltered.series;
    var mainView = mainFiltered.series;

    updateSimRangeFilterBar(fullSimRes.rows, simFiltered, curSimIdx);

    var proj = computePortfolioProjection(fullSimRes.rows, s.annualReturn, s.horizonYears, s.postJulyInvest);

    S.lastSimEndBalance = simView.endBalance;
    var count = Math.max(1, simView.rows.length);
    var simTotalNet = simView.totalNet != null ? simView.totalNet : (simView.totalIncome + simView.totalLoanReturn - simView.totalOutflows);
    var mainTotalNet = mainView.totalNet != null ? mainView.totalNet : (mainView.totalIncome + mainView.totalLoanReturn - mainView.totalOutflows);
    var simTotalNetWithInvest = simView.totalNetWithInvest != null ? simView.totalNetWithInvest : (simTotalNet + simView.totalInvest);
    var mainTotalNetWithInvest = mainView.totalNetWithInvest != null ? mainView.totalNetWithInvest : (mainTotalNet + mainView.totalInvest);
    var bDiff = simView.endBalance - mainView.endBalance;
    var iDiff = simView.totalInvest - mainView.totalInvest;
    var eDiff = simView.totalExpenses - mainView.totalExpenses;
    var netDiff = simTotalNet - mainTotalNet;
    var netInvDiff = simTotalNetWithInvest - mainTotalNetWithInvest;
    var avgSimNet = Math.round(simTotalNet / count);
    var avgSimNetInv = Math.round(simTotalNetWithInvest / count);

    var simBalDiffPill = '<span class="tag-pill ' + (bDiff >= 0 ? 'primary' : 'tertiary') + ' num">מול הראשי: ' + A.fmtSigned(bDiff) + '</span>';
    var simWhatIfHtml = '';
    if (S.gnWhatIfEnabled && A.computeGeneralNotesWhatIf) {
      var wiSim = A.computeGeneralNotesWhatIf();
      if (wiSim.pricedCount > 0 && wiSim.includedCount > 0) {
        var simProj = Math.round(simView.endBalance + wiSim.netImpact);
        simWhatIfHtml = '<button type="button" class="kpi-chip kpi-chip-btn num" style="color:' + (simProj < 0 ? 'var(--error)' : 'var(--primary)') + ';font-weight:700;" data-jump-gn="1" title="תצוגת מה אם — כולל ' + wiSim.includedCount + ' פריטים ללא תאריך">🔮 כולל אפשריים: ' + A.fmt(simProj) + '</button>';
      }
    }

    var softBurst = A.M3_SHAPES ? A.M3_SHAPES.softBurst : '';
    var profitVal = Math.max(0, proj.portfolio - proj.principal);
    var portDenom = Math.max(1, proj.portfolio);
    var prinPct = Math.min(100, Math.round((proj.principal / portDenom) * 100));
    var profPct = Math.max(0, 100 - prinPct);

    var simHeroHtml =
      '<div class="hero-card">' +
        '<div class="hero-shape-decor">' + softBurst + '</div>' +
        '<div class="hero-header-row">' +
          '<span class="hero-pill num">אופק השקעה: ' + proj.years + ' שנים · ' + (s.annualReturn || 0) + '% תשואה שנתית</span>' +
          (simView.isFiltered ? '<span class="hero-pill num">' + simView.rows.length + '/' + fullSimRes.rows.length + ' חודשים</span>' : '<span class="hero-pill num">' + simView.rows.length + ' חודשים</span>') +
        '</div>' +
        '<div class="hero-main-block">' +
          '<div class="hero-eyebrow">שווי תיק השקעות משוער בעוד ' + proj.years + ' שנים (ריבית דריבית)</div>' +
          '<div class="hero-amount tabular">' + A.fmt(proj.portfolio) + '</div>' +
          '<div class="hero-subline tabular">' +
            '<span>קרן שהופקדה: <strong>' + A.fmt(proj.principal) + '</strong></span>' +
            '<span>רווח ריבית דריבית: <strong>' + A.fmtSigned(proj.portfolio - proj.principal) + '</strong></span>' +
          '</div>' +
        '</div>' +
        '<div class="tier-bar-wrap">' +
          '<div class="tier-bar" role="img" aria-label="יחס קרן מול רווח ריבית דריבית">' +
            '<div class="tier-segment" style="width:' + prinPct + '%;background:var(--c2)" title="קרן: ' + A.fmt(proj.principal) + '"></div>' +
            (profPct > 0 ? '<div class="tier-segment" style="width:' + profPct + '%;background:var(--md-primary)" title="רווח: ' + A.fmt(profitVal) + '"></div>' : '') +
          '</div>' +
          '<div class="tier-legend tabular">' +
            '<span class="legend-item"><span class="legend-swatch" style="background:var(--c2)"></span><span>קרן שהופקדה (' + prinPct + '%)</span></span>' +
            '<span class="legend-item"><span class="legend-swatch" style="background:var(--md-primary)"></span><span>רווח ריבית דריבית (' + profPct + '%)</span></span>' +
          '</div>' +
        '</div>' +
      '</div>';

    var simSideHighlightHtml =
      '<div class="highlight-card">' +
        '<div class="highlight-card-info">' +
          '<span class="highlight-card-label">יתרה בסימולטור (סוף תקופה)</span>' +
          '<span class="highlight-card-value tabular" style="color:' + (simView.endBalance < 0 ? 'var(--error)' : (bDiff >= 0 ? 'var(--success)' : 'var(--warning)')) + '">' + (simView.endBalance < 0 ? ('\u200E-' + A.fmt(Math.abs(simView.endBalance))) : A.fmt(simView.endBalance)) + '</span>' +
          '<div class="highlight-card-meta">' +
            simBalDiffPill +
            simWhatIfHtml +
          '</div>' +
        '</div>' +
      '</div>';

    var simSideKpisHtml =
      '<div class="kpi-grid">' +
        A.kpiCard('השקעה בסימולטור', A.fmt(simView.totalInvest), '<span class="kpi-chip">מול הראשי: ' + A.fmtSigned(iDiff) + '</span>', 'var(--c2)', false, '', '', 'tone-secondary') +
        A.kpiCard('הוצאות בסימולטור', A.fmt(simView.totalExpenses), '<span class="kpi-chip">מול הראשי: ' + A.fmtSigned(eDiff) + '</span>', 'var(--c3)', false, '', '', 'tone-tertiary') +
        A.kpiCard('תזרים נטו בסימולטור', A.fmtSignedPlain(simTotalNet), '<span class="kpi-chip">מול הראשי: ' + A.fmtSigned(netDiff) + '</span>', simTotalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)', false, '<span class="tag-pill neutral num">' + A.fmtSignedPlain(avgSimNet) + '/ח׳</span>') +
        A.kpiCard('תזרים נטו + השקעות', A.fmtSignedPlain(simTotalNetWithInvest), '<span class="kpi-chip">מול הראשי: ' + A.fmtSigned(netInvDiff) + '</span>', simTotalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)', false, '<span class="tag-pill primary num">' + A.fmtSignedPlain(avgSimNetInv) + '/ח׳</span>') +
      '</div>';

    document.getElementById('simComparisonKpis').innerHTML =
      simHeroHtml +
      '<div class="hero-side">' + simSideHighlightHtml + simSideKpisHtml + '</div>';

    if (window.BudgetCharts) {
      window.BudgetCharts.renderSimCompareChart(mainView.rows, simView.rows);
      window.BudgetCharts.renderSimPortfolioChart(proj.points, proj.years, proj.portfolio);
    }
    renderSimScenariosBar(fullMainRes);
    if (A.renderGeneralNotesWhatIfBanner) A.renderGeneralNotesWhatIfBanner();
    return { full: fullSimRes, view: simView, curSimIdx: curSimIdx };
  }

  function renderSimulator() {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var s = S.appPayload.simulatorData;
    A.updateSimulatorOutdatedIndicators();

    var startIdx = A.getSimApplyStartIndex(s);
    var startRow = s.rows[startIdx];
    var startMonthLabel = startRow ? startRow.month : 'החודש הראשון';
    var presets = A.getOngoingPresets(m);

    var applySel = document.getElementById('simApplyFromRow');
    if (applySel) {
      applySel.innerHTML = s.rows.map(function (r) {
        return '<option value="' + A.esc(r.id) + '"' + (startRow && r.id === startRow.id ? ' selected' : '') + '>' + A.esc(r.month) + (r.locked ? ' (נעול)' : '') + '</option>';
      }).join('');
    }

    document.getElementById('simInvestPctTitle').textContent = 'אחוז השקעה מדומה (החל מ' + startMonthLabel + ')';
    document.getElementById('simAutoSyncLabel').textContent = 'סנכרן אחוז השקעה לחודשים פתוחים החל מ' + startMonthLabel;
    document.getElementById('simOngoingPresetsTitle').textContent = 'מפתח הוצאות שוטפות (החל מ' + startMonthLabel + ')';
    document.getElementById('simSoloBtn').textContent = presets[0].label + ': ' + A.fmt(presets[0].amount) + ' (' + Math.round(presets[0].amount / 4).toLocaleString('he-IL') + '/שבוע)';
    document.getElementById('simLironBtn').textContent = presets[1].label + ': ' + A.fmt(presets[1].amount) + ' (' + Math.round(presets[1].amount / 4).toLocaleString('he-IL') + '/שבוע)';

    document.getElementById('simInvestPct').value = s.investPct;
    document.getElementById('simInvestPctLabel').textContent = s.investPct + '%';
    document.getElementById('simAutoSyncInvest').checked = !!s.autoSyncInvest;
    document.getElementById('simAnnualReturn').value = s.annualReturn;
    document.getElementById('simAnnualReturnLabel').textContent = s.annualReturn + '%';
    document.getElementById('simHorizonYears').value = s.horizonYears;
    document.getElementById('simHorizonYearsLabel').textContent = s.horizonYears + ' שנים';
    document.getElementById('simPostJulyInvest').value = s.postJulyInvest;

    var resPack = computeSimulatorVisuals(m, s);
    if (A.renderLoansSection) A.renderLoansSection('simulator');
    renderSimTable(resPack.view, resPack.full, resPack.curSimIdx);
  }

  function renderSimTable(simRes, fullSimRes, curIdx) {
    var allRows = (fullSimRes && fullSimRes.rows) || simRes.rows;
    var cushion = Math.max(0, Number(S.appPayload.mainData && S.appPayload.mainData.v2SafetyCushion) || 0);
    A.updateToggleAllNotesBtn('simulator', simRes.rows);
    var q = S.searchQueries.simulator;
    var filtered = [];
    simRes.rows.forEach(function (r) {
      var origIdx = typeof r.origIdx === 'number' ? r.origIdx : 0;
      if (A.rowMatchesSearch(r, q)) filtered.push({ r: r, idx: origIdx });
    });
    A.updateSearchStatusBar('simulator', filtered.length, simRes.rows.length);

    var totalNet = simRes.totalNet != null ? simRes.totalNet : (simRes.totalIncome + simRes.totalLoanReturn - simRes.totalOutflows);
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var totalNetWithInvest = simRes.totalNetWithInvest != null ? simRes.totalNetWithInvest : (totalNet + simRes.totalInvest);
    var totalNetInvCol = totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';

    var isMobile = A.isMobileViewport ? A.isMobileViewport() : false;
    var tbody = document.getElementById('simTableBody');
    var tfoot = document.getElementById('simTableFoot');
    var simMobileList = document.getElementById('simMobileList');
    var footLabel = simRes.isFiltered ? ('סה״כ בטווח (' + simRes.rows.length + ')') : 'סה״כ סימולטור';

    if (!isMobile) {
      if (simMobileList && simMobileList.childNodes.length) simMobileList.innerHTML = '';
      if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;padding:24px;" class="muted">לא נמצאו חודשים התואמים לחיפוש "' + A.esc(q) + '"</td></tr>';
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
          var endMetaHtml = A.renderEndBalanceMetaHtml('simulator', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var isOpen = A.isRowNotesExpanded('simulator', r, idx);
          var canMoveUp = idx > 0 && !allRows[idx - 1].locked;
          var canMoveDown = idx < allRows.length - 1 && !allRows[idx + 1].locked;
          var endTitle = r.isManualEndBalance
            ? ('יתרה ידנית (חישוב אוטומטי: ' + A.fmt(r.calcEndBalance) + (r.manualGap !== 0 ? ' · פער: ' + (r.manualGap > 0 ? '+' : '-') + A.fmt(Math.abs(r.manualGap)) : '') + ')')
            : 'חישוב אוטומטי — ניתן לערוך ידנית (או חישוב)';
          var retTitle = r.loanReturnNotes && r.loanReturnNotes.length ? ('הלוואה נכנסת: ' + r.loanReturnNotes.join(' · ')) : 'ניתן להקליד גם חישוב';
          var giveTitle = r.loanGivenNotes && r.loanGivenNotes.length ? ('הלוואה יוצאת: ' + r.loanGivenNotes.join(' · ')) : 'ניתן להקליד גם חישוב';

          var rowHtml;
          if (r.locked) {
            var lockedEndCol = r.endBalance < 0 ? 'var(--error)' : (cushion > 0 && r.endBalance < cushion ? 'var(--c-loan-out)' : 'var(--primary)');
            rowHtml = '<tr class="row-locked' + timeCls + '" data-sim-row-idx="' + idx + '">' +
              '<td class="nowrap" style="font-weight:700;"><div>' + A.highlightMatch(r.month, q) + '</div>' + (isCurrent ? '<span class="current-month-pill">● החודש</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.income) + '</td>' +
              '<td class="locked-cell-val" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);' : '') + '">' + (r.loanReturn > 0 ? '+' + A.fmt(r.loanReturn) : A.fmt(0)) + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.invest) + (r.investPct > 0 ? ' <span class="muted" style="font-size:11px;">(' + r.investPct + '%)</span>' : '') + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.special) + '</td>' +
              '<td class="locked-cell-val">' + A.fmt(r.ongoing) + '</td>' +
              '<td class="locked-cell-val" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);' : '') + '">' + A.fmt(r.loanGiven) + '</td>' +
              '<td class="num nowrap" data-sim-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-sim-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td class="locked-cell-val" style="font-weight:700;color:' + lockedEndCol + ';"><div>' + A.fmt(r.endBalance) + (r.isManualEndBalance ? ' <span class="muted" style="font-size:10px;">(ידני)</span>' : '') + '</div>' + endMetaHtml + '</td>' +
              '<td>' + A.renderNotesPreviewCell('simulator', r, idx, isOpen) + '</td>' +
              '<td style="text-align:center;"><button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" title="חודש נעול — לחץ לביטול נעילה" aria-label="בטל נעילת חודש">🔒</button></td>' +
            '</tr>';
          } else {
            rowHtml = '<tr class="' + timeCls.trim() + '" data-sim-row-idx="' + idx + '">' +
              '<td><div><input class="cell-input" style="text-align:right;font-weight:600;min-width:78px;" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + A.esc(r.month) + '"/>' + monthBadge + '</div></td>' +
              '<td>' + A.renderDesktopCatCell('simulator', r, idx, 'income', 'incomeItems') + '</td>' +
              '<td><div><input class="cell-input" style="' + (r.loanReturn > 0 ? 'color:var(--c-loan-in);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanReturn" value="' + r.loanReturn + '" title="' + A.esc(retTitle) + '"/>' +
                (r.linkedLoanReturn > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') +
              '</div></td>' +
              '<td><div class="invest-cell-wrap">' +
                '<input class="cell-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="invest" value="' + r.invest + '" title="ניתן להקליד גם חישוב"/>' +
                '<div class="invest-slider-row">' +
                  '<input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-sim-invest-slider="' + idx + '" aria-label="אחוז השקעה בסימולטור לחודש ' + A.esc(r.month) + '"/>' +
                  '<span class="muted num invest-pct-pill" data-sim-invest-pct-label="' + idx + '">' + r.investPct + '%</span>' +
                '</div>' +
              '</div></td>' +
              '<td>' + A.renderDesktopCatCell('simulator', r, idx, 'special', 'specialItems') + '</td>' +
              '<td>' + A.renderDesktopCatCell('simulator', r, idx, 'ongoing', 'ongoingItems') + '</td>' +
              '<td><div><input class="cell-input" style="' + (r.loanGiven > 0 ? 'color:var(--c-loan-out);font-weight:700;' : '') + '" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanGiven" value="' + r.loanGiven + '" title="' + A.esc(giveTitle) + '"/>' +
                (r.linkedLoanGiven > 0 ? '<span class="loan-sub-pill" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') +
              '</div></td>' +
              '<td class="num nowrap" data-sim-net-cell="' + idx + '" style="font-weight:700;color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</td>' +
              '<td class="num nowrap" data-sim-net-invest-cell="' + idx + '" style="font-weight:700;color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</td>' +
              '<td><div><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="cell-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="font-weight:700;color:var(--primary);min-width:64px;" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '" title="' + A.esc(endTitle) + '"/>' +
                (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" title="חזרה לחישוב אוטומטי (' + A.esc(A.fmt(r.calcEndBalance)) + ')">↺</button>' : '') +
              '</div>' + endMetaHtml + '</div></td>' +
              '<td>' + A.renderNotesPreviewCell('simulator', r, idx, isOpen) + '</td>' +
              '<td style="text-align:center;"><div class="row-actions-cell">' +
                '<button type="button" class="btn btn-outlined move-btn" data-sim-move="' + idx + '" data-dir="-1" title="הזז למעלה" aria-label="הזז חודש למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
                '<button type="button" class="btn btn-outlined move-btn" data-sim-move="' + idx + '" data-dir="1" title="הזז למטה" aria-label="הזז חודש למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
                '<button type="button" class="btn btn-outlined row-lock-btn" data-sim-lock="' + idx + '" title="נעל עריכת חודש" aria-label="נעל חודש">🔓</button>' +
                '<button type="button" class="btn" style="padding:3px 7px;" data-sim-del="' + idx + '" title="מחק חודש" aria-label="מחק חודש">✕</button>' +
              '</div></td>' +
            '</tr>';
          }
          if (isOpen) {
            rowHtml += '<tr class="notes-drawer-row' + (r.locked ? ' row-locked' : '') + '"><td colspan="12"><div class="notes-drawer-grid">' + A.renderNotesEditors('simulator', r, idx) + '</div></td></tr>';
          }
          return rowHtml;
        }).join('');
      }

      if (tfoot) {
        tfoot.innerHTML =
          '<tr><td>' + footLabel + '</td><td class="num nowrap">' + A.fmt(simRes.totalIncome) + '</td>' +
          '<td class="num nowrap" style="color:var(--c-loan-in);">' + A.fmt(simRes.totalLoanReturn) + '</td>' +
          '<td class="num nowrap" data-sim-foot-invest>' + A.fmt(simRes.totalInvest) + '</td>' +
          '<td class="num nowrap">' + A.fmt(simRes.totalSpecial) + '</td><td class="num nowrap">' + A.fmt(simRes.totalOngoing) + '</td>' +
          '<td class="num nowrap" style="color:var(--c-loan-out);">' + A.fmt(simRes.totalLoanGiven) + '</td>' +
          '<td class="num nowrap" data-sim-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</td>' +
          '<td class="num nowrap" data-sim-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</td>' +
          '<td class="num nowrap" data-sim-foot-end style="color:var(--primary)">' + A.fmt(simRes.endBalance) + '</td><td colspan="2"></td></tr>';
      }
      return;
    }

    if (tbody && tbody.childNodes.length) tbody.innerHTML = '';
    if (tfoot && tfoot.childNodes.length) tfoot.innerHTML = '';

    if (simMobileList) {
      if (!filtered.length) {
        simMobileList.innerHTML = '<div class="gn-empty">לא נמצאו חודשים התואמים לחיפוש "' + A.esc(q) + '"</div>';
      } else {
        simMobileList.innerHTML = filtered.map(function (entry) {
          var r = entry.r;
          var idx = entry.idx;
          var isCurrent = idx === curIdx;
          var isPast = curIdx >= 0 && idx < curIdx;
          var timeCls = isCurrent ? ' row-current-month' : (isPast ? ' row-past-month' : '');
          var endStateCls = r.endBalance < 0 ? ' cell-end-danger' : (cushion > 0 && r.endBalance < cushion ? ' cell-end-warn' : '');
          var endMetaHtml = A.renderEndBalanceMetaHtml('simulator', r, idx, cushion);

          var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
          var isOpen = A.isRowNotesExpanded('simulator', r, idx);
          var canMoveUp = idx > 0 && !allRows[idx - 1].locked;
          var canMoveDown = idx < allRows.length - 1 && !allRows[idx + 1].locked;

          if (r.locked) {
            var hasLoanVals = r.loanReturn > 0 || r.loanGiven > 0;
            var mLockedEndCol = r.endBalance < 0 ? 'var(--error)' : (cushion > 0 && r.endBalance < cushion ? 'var(--c-loan-out)' : 'var(--primary)');
            return '<div class="m-row-card row-locked' + timeCls + '" data-sim-row-idx="' + idx + '">' +
              '<div class="between">' +
                '<div class="row" style="gap:6px;"><strong style="font-size:15px;">' + A.highlightMatch(r.month, q) + '</strong>' + (isCurrent ? '<span class="current-month-pill" style="margin-top:0;">● החודש</span>' : '') + '<span class="note-tag">🔒 נעול</span></div>' +
                '<button type="button" class="btn row-lock-btn is-locked" data-sim-lock="' + idx + '" aria-label="בטל נעילת חודש">🔓 בטל נעילה</button>' +
              '</div>' +
              '<div class="m-summary-strip">' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</strong></div>' +
                '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-sim-net-invest-cell="' + idx + '" style="color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</strong></div>' +
                '<div class="m-summary-cell m-summary-cell-full"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><strong class="num" style="color:' + mLockedEndCol + '">' + A.fmt(r.endBalance) + '</strong>' + endMetaHtml + '</div>' +
              '</div>' +
              '<div class="m-locked-grid">' +
                '<div class="m-locked-stat"><span>הכנסות</span><strong>' + A.fmt(r.income) + '</strong></div>' +
                '<div class="m-locked-stat"><span>השקעה</span><strong>' + A.fmt(r.invest) + (r.investPct > 0 ? ' (' + r.investPct + '%)' : '') + '</strong></div>' +
                '<div class="m-locked-stat"><span>מיוחדות</span><strong>' + A.fmt(r.special) + '</strong></div>' +
                '<div class="m-locked-stat"><span>שוטפות</span><strong>' + A.fmt(r.ongoing) + '</strong></div>' +
                (hasLoanVals ? '<div class="m-locked-stat"><span>הלוואה נכנסת</span><strong style="color:var(--c-loan-in)">' + (r.loanReturn > 0 ? '+' : '') + A.fmt(r.loanReturn) + '</strong></div>' +
                  '<div class="m-locked-stat"><span>הלוואה יוצאת</span><strong style="color:var(--c-loan-out)">' + A.fmt(r.loanGiven) + '</strong></div>' : '') +
              '</div>' +
              A.renderLockedNotesChips(r, 'simulator') +
            '</div>';
          }

          var simMobileTimeBadge = isCurrent
            ? '<div class="row" style="gap:6px;"><span class="current-month-pill" style="margin-top:0;">● החודש הנוכחי</span></div>'
            : (isPast ? '<div class="row" style="gap:6px;"><span class="past-month-pill" style="margin-top:0;">חודש שעבר</span></div>' : '');

          return '<div class="m-row-card' + timeCls + '" data-sim-row-idx="' + idx + '">' +
            simMobileTimeBadge +
            '<div class="m-row-head">' +
              '<input class="m-month-input" type="text" data-sim-idx="' + idx + '" data-sim-field="month" value="' + A.esc(r.month) + '"/>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="-1" aria-label="הזז למעלה"' + (canMoveUp ? '' : ' disabled') + '>↑</button>' +
              '<button type="button" class="btn btn-outlined" style="padding:6px 8px;" data-sim-move="' + idx + '" data-dir="1" aria-label="הזז למטה"' + (canMoveDown ? '' : ' disabled') + '>↓</button>' +
              '<button type="button" class="btn btn-outlined row-lock-btn" style="padding:6px 9px;" data-sim-lock="' + idx + '" aria-label="נעל חודש">🔓</button>' +
              '<button type="button" class="btn" style="padding:6px 9px;" data-sim-del="' + idx + '" aria-label="מחק חודש">✕</button>' +
            '</div>' +
            '<div class="m-summary-strip">' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-net-cell="' + idx + '" style="color:' + netCol + '">' + A.fmtSignedPlain(r.net) + '</strong></div>' +
              '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-sim-net-invest-cell="' + idx + '" style="color:' + netInvCol + '">' + A.fmtSignedPlain(netWithInv) + '</strong></div>' +
              '<div class="m-summary-cell m-summary-cell-full"><span class="m-field-label">יתרה משוערת' + (r.isManualEndBalance ? ' (ידני)' : '') + '</span><div class="row" style="flex-wrap:nowrap;gap:4px;"><input class="m-field-input num' + (r.isManualEndBalance ? ' cell-input-manual' : '') + endStateCls + '" style="padding:6px 8px;font-size:15px;color:var(--primary);" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="endBalance" value="' + r.endBalance + '"/>' + (r.isManualEndBalance ? '<button type="button" class="btn btn-outlined end-balance-reset-btn" data-sim-reset-end="' + idx + '" aria-label="חזרה לחישוב אוטומטי">↺</button>' : '') + '</div>' + endMetaHtml + '</div>' +
            '</div>' +
            '<div class="m-fields-grid">' +
              A.renderMobileCatField('simulator', r, idx, 'הכנסות', 'income', 'incomeItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-in);">הלוואה נכנסת</label>' + (r.linkedLoanReturn > 0 ? '<span class="note-tag" style="color:var(--c-loan-in);">מהלוואות: +' + A.fmt(r.linkedLoanReturn) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanReturn" value="' + r.loanReturn + '"/></div>' +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label">השקעה</label><span class="note-tag num" data-sim-invest-pct-label="' + idx + '">' + r.investPct + '%</span></div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="invest" value="' + r.invest + '"/><input class="invest-mini-range" type="range" min="0" max="100" step="5" value="' + r.investPct + '" data-sim-invest-slider="' + idx + '" aria-label="אחוז השקעה בסימולטור לחודש ' + A.esc(r.month) + '"/></div>' +
              A.renderMobileCatField('simulator', r, idx, 'מיוחדות', 'special', 'specialItems') +
              A.renderMobileCatField('simulator', r, idx, 'שוטפות', 'ongoing', 'ongoingItems') +
              '<div class="m-field"><div class="between" style="gap:4px;"><label class="m-field-label" style="color:var(--c-loan-out);">הלוואה יוצאת</label>' + (r.linkedLoanGiven > 0 ? '<span class="note-tag" style="color:var(--c-loan-out);">הלוואה: ' + A.fmt(r.linkedLoanGiven) + '</span>' : '') + '</div><input class="m-field-input" type="text" inputmode="decimal" data-math-cell="1" data-sim-idx="' + idx + '" data-sim-field="loanGiven" value="' + r.loanGiven + '"/></div>' +
            '</div>' +
            A.renderMobileNotesBox('simulator', r, idx, isOpen) +
          '</div>';
        }).join('') +
        '<div class="m-totals-card">' +
          '<strong>' + footLabel + '</strong>' +
          '<div class="m-totals-grid">' +
            '<div class="m-summary-cell"><span class="m-field-label">הכנסות</span><strong class="num">' + A.fmt(simRes.totalIncome) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה נכנסת</span><strong class="num">' + A.fmt(simRes.totalLoanReturn) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">השקעה</span><strong class="num" data-sim-foot-invest>' + A.fmt(simRes.totalInvest) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">מיוחדות</span><strong class="num">' + A.fmt(simRes.totalSpecial) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">שוטפות</span><strong class="num">' + A.fmt(simRes.totalOngoing) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">הלוואה יוצאת</span><strong class="num">' + A.fmt(simRes.totalLoanGiven) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו</span><strong class="num" data-sim-foot-net style="color:' + totalNetCol + '">' + A.fmtSignedPlain(totalNet) + '</strong></div>' +
            '<div class="m-summary-cell"><span class="m-field-label">תזרים נטו + השקעות</span><strong class="num" data-sim-foot-net-invest style="color:' + totalNetInvCol + '">' + A.fmtSignedPlain(totalNetWithInvest) + '</strong></div>' +
            '<div class="m-summary-cell m-totals-cell-full"><span class="m-field-label">יתרה סופית</span><strong class="num" data-sim-foot-end style="color:var(--primary)">' + A.fmt(simRes.endBalance) + '</strong></div>' +
          '</div>' +
        '</div>';
      }
    }
  }

  // ==================== SIMULATOR TABLE & SLIDER EVENTS ====================
  function updateSimInvestRowInPlace(idx, pct, activeSliderEl) {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var s = S.appPayload.simulatorData;
    var resPack = computeSimulatorVisuals(m, s);
    var simRes = resPack.view;
    var fullRes = resPack.full;
    var row = fullRes.rows[idx];

    [document.getElementById('simTableBody'), document.getElementById('simMobileList')].forEach(function (c) {
      if (!c) return;
      if (row) {
        var invInp = c.querySelector('[data-sim-idx="' + idx + '"][data-sim-field="invest"]');
        if (invInp) invInp.value = row.invest;
        var pctLbl = c.querySelector('[data-sim-invest-pct-label="' + idx + '"]');
        if (pctLbl) pctLbl.textContent = pct + '%';
        var otherSlider = c.querySelector('[data-sim-invest-slider="' + idx + '"]');
        if (otherSlider && otherSlider !== activeSliderEl) otherSlider.value = pct;
      }
      fullRes.rows.forEach(function (r) {
        var rIdx = r.origIdx;
        var netCell = c.querySelector('[data-sim-net-cell="' + rIdx + '"]');
        if (netCell) {
          netCell.textContent = A.fmtSignedPlain(r.net);
          netCell.style.color = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var netInvCell = c.querySelector('[data-sim-net-invest-cell="' + rIdx + '"]');
        if (netInvCell) {
          var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
          netInvCell.textContent = A.fmtSignedPlain(netWithInv);
          netInvCell.style.color = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
        }
        var endInp = c.querySelector('[data-sim-idx="' + rIdx + '"][data-sim-field="endBalance"]');
        if (endInp) endInp.value = r.endBalance;
      });
    });

    var totalNet = simRes.totalNet != null ? simRes.totalNet : (simRes.totalIncome + simRes.totalLoanReturn - simRes.totalOutflows);
    var totalNetCol = totalNet >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    var totalNetWithInvest = simRes.totalNetWithInvest != null ? simRes.totalNetWithInvest : (totalNet + simRes.totalInvest);
    var totalNetInvCol = totalNetWithInvest >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
    document.querySelectorAll('[data-sim-foot-invest]').forEach(function (el) { el.textContent = A.fmt(simRes.totalInvest); });
    document.querySelectorAll('[data-sim-foot-net]').forEach(function (el) {
      el.textContent = A.fmtSignedPlain(totalNet);
      el.style.color = totalNetCol;
    });
    document.querySelectorAll('[data-sim-foot-net-invest]').forEach(function (el) {
      el.textContent = A.fmtSignedPlain(totalNetWithInvest);
      el.style.color = totalNetInvCol;
    });
    document.querySelectorAll('[data-sim-foot-end]').forEach(function (el) { el.textContent = A.fmt(simRes.endBalance); });
  }

  function handleSimInput(e) {
    var el = e.target;
    if (!el || el.dataset.simInvestSlider == null) return;
    var idx = Number(el.dataset.simInvestSlider);
    var row = S.appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;
    if (!S.simSliderUndoSnapshot) {
      S.simSliderUndoSnapshot = A.makeHistorySnapshot('simulator', 'אחוז השקעה בסימולטור');
    }
    var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
    row.investPct = pct;
    row.invest = Math.round((Number(row.income) || 0) * (pct / 100));
    S.appPayload.simulatorData.isCustomized = true;
    updateSimInvestRowInPlace(idx, pct, el);
  }

  function handleSimChange(e) {
    if (A.handleSharedSubItemChange(e)) return;
    var el = e.target;
    if (!el) return;
    if (el.dataset.simInvestSlider != null) {
      var sIdx = Number(el.dataset.simInvestSlider);
      var sRow = S.appPayload.simulatorData.rows[sIdx];
      if (!sRow || sRow.locked) return;
      var pct = Math.min(100, Math.max(0, Number(el.value) || 0));
      if (S.simSliderUndoSnapshot) {
        A.pushPreCapturedUndo('simulator', S.simSliderUndoSnapshot);
        S.simSliderUndoSnapshot = null;
      } else {
        A.pushUndo('simulator', 'אחוז השקעה בסימולטור');
        sRow.investPct = pct;
        sRow.invest = Math.round((Number(sRow.income) || 0) * (pct / 100));
      }
      S.appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      if (A.persistState) A.persistState();
      return;
    }

    if (el.dataset.simField == null) return;
    var idx = Number(el.dataset.simIdx);
    var field = el.dataset.simField;
    var row = S.appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;

    A.pushUndo('simulator', 'עריכה בסימולטור');
    S.appPayload.simulatorData.isCustomized = true;

    var mathToast = null;
    if (field === 'month') {
      row.month = el.value;
    } else if (A.isCommentField(field)) {
      row[field] = el.value;
      A.refreshNotesPreviewInPlace('simulator', row, idx);
      renderSimulator();
      if (A.persistState) A.persistState();
      return;
    } else if (field === 'endBalance') {
      var rawEnd = String(el.value).trim();
      if (rawEnd === '') {
        delete row.manualEndBalance;
      } else {
        var parsedEnd = A.parseMathAmount(rawEnd);
        row.manualEndBalance = parsedEnd ? parsedEnd.value : 0;
        if (parsedEnd && parsedEnd.wasExpression) mathToast = parsedEnd.raw + ' = ' + A.fmt(parsedEnd.value);
      }
    } else if (field === 'loanReturn' || field === 'loanGiven') {
      var loanMaps = A.buildLoanMaps(S.appPayload.simulatorData.loans, S.appPayload.simulatorData.rows);
      var linkedVal = row.id ? ((field === 'loanReturn' ? loanMaps.returnById[row.id] : loanMaps.givenById[row.id]) || 0) : 0;
      var parsedLoan = A.parseMathAmount(el.value);
      var loanVal = parsedLoan ? parsedLoan.value : 0;
      row[field] = loanVal - linkedVal;
      if (parsedLoan && parsedLoan.wasExpression) mathToast = parsedLoan.raw + ' = ' + A.fmt(loanVal);
    } else {
      var parsedNum = A.parseMathAmount(el.value);
      var v = parsedNum ? parsedNum.value : 0;
      row[field] = v;
      if (parsedNum && parsedNum.wasExpression) mathToast = parsedNum.raw + ' = ' + A.fmt(v);
      if (field === 'income') {
        var startIdx = A.getSimApplyStartIndex(S.appPayload.simulatorData);
        if (S.appPayload.simulatorData.autoSyncInvest && idx >= startIdx) {
          row.investPct = S.appPayload.simulatorData.investPct;
          row.invest = Math.round(v * (S.appPayload.simulatorData.investPct / 100));
        } else {
          row.investPct = A.getRowInvestPct(row);
          row.invest = Math.round(v * (row.investPct / 100));
        }
      } else if (field === 'invest') {
        var inc = Number(row.income) || 0;
        row.investPct = inc > 0 ? Math.min(100, Math.max(0, Math.round((v / inc) * 100))) : 0;
      }
    }

    var refocus = A.captureFocusedField();
    renderSimulator();
    A.restoreFocusedField(refocus);
    if (A.persistState) A.persistState();
    if (mathToast) A.showToast(mathToast);
  }

  function deleteSimRowAt(idx) {
    var row = S.appPayload.simulatorData.rows[idx];
    if (!row || row.locked) return;
    var monthName = row.month || 'חודש';
    A.pushUndo('simulator', 'מחיקת ' + monthName + ' בסימולטור');
    S.appPayload.simulatorData.isCustomized = true;
    var removed = S.appPayload.simulatorData.rows.splice(idx, 1)[0];
    if (removed) {
      delete S.expandedNotes.simulator[A.getRowKey(removed, idx)];
      (S.appPayload.simulatorData.loans || []).forEach(function (loan) {
        if (loan.giveMonthId === removed.id) loan.giveMonthId = '';
        if (loan.returnMonthId === removed.id) loan.returnMonthId = '';
      });
    }
    renderSimulator();
    if (A.persistState) A.persistState();
    A.showToast('החודש "' + monthName + '" נמחק מהסימולטור', '↶ בטל', A.performUndo);
  }

  function handleSimClick(e) {
    if (A.handleSharedSubItemClick(e)) return;

    var gapBtn = e.target.closest ? e.target.closest('[data-reconcile-gap]') : null;
    if (gapBtn) {
      A.reconcileManualGap(gapBtn.dataset.reconcileGap, Number(gapBtn.dataset.gapIdx));
      return;
    }

    var toggleEl = e.target.closest ? e.target.closest('[data-toggle-notes="simulator"]') : null;
    if (toggleEl) {
      var key = toggleEl.dataset.rowKey;
      var focusSubcat = toggleEl.dataset.focusSubcat;
      var rowIdx = toggleEl.dataset.rowIdx;
      if (focusSubcat) S.expandedNotes.simulator[key] = true;
      else S.expandedNotes.simulator[key] = !S.expandedNotes.simulator[key];
      renderSimulator();
      if (focusSubcat && rowIdx != null) {
        var container = toggleEl.closest('#simTableBody, #simMobileList') || document.getElementById('simTableBody');
        var target = container && container.querySelector('[data-subadd-label="1"][data-subadd-scope="simulator"][data-subadd-row="' + rowIdx + '"][data-subadd-cat="' + focusSubcat + '"]');
        if (target && typeof target.focus === 'function') target.focus();
      }
      return;
    }

    var btn = e.target.closest ? e.target.closest('button') : e.target;
    if (!btn) return;

    if (btn.dataset.simMove != null) {
      var mIdx = Number(btn.dataset.simMove);
      var dir = Number(btn.dataset.dir);
      var targetIdx = mIdx + dir;
      var rows = S.appPayload.simulatorData.rows;
      if (!rows[mIdx] || !rows[targetIdx] || rows[mIdx].locked || rows[targetIdx].locked) return;
      A.pushUndo('simulator', 'שינוי סדר חודשים בסימולטור');
      S.appPayload.simulatorData.isCustomized = true;
      var tmp = rows[mIdx];
      rows[mIdx] = rows[targetIdx];
      rows[targetIdx] = tmp;
      renderSimulator();
      if (A.persistState) A.persistState();
      return;
    }
    if (btn.dataset.simLock != null) {
      var lIdx = Number(btn.dataset.simLock);
      var lRow = S.appPayload.simulatorData.rows[lIdx];
      if (!lRow) return;
      A.pushUndo('simulator', lRow.locked ? 'ביטול נעילת חודש בסימולטור' : 'נעילת חודש בסימולטור');
      S.appPayload.simulatorData.isCustomized = true;
      lRow.locked = !lRow.locked;
      renderSimulator();
      if (A.persistState) A.persistState();
      return;
    }
    if (btn.dataset.simResetEnd != null) {
      var rIdx = Number(btn.dataset.simResetEnd);
      if (!S.appPayload.simulatorData.rows[rIdx] || S.appPayload.simulatorData.rows[rIdx].locked) return;
      A.pushUndo('simulator', 'איפוס יתרה משוערת לאוטומטי');
      S.appPayload.simulatorData.isCustomized = true;
      delete S.appPayload.simulatorData.rows[rIdx].manualEndBalance;
      renderSimulator();
      if (A.persistState) A.persistState();
      return;
    }
    if (btn.dataset.simDel != null) {
      var dIdx = Number(btn.dataset.simDel);
      var rowToDel = S.appPayload.simulatorData.rows[dIdx];
      if (!rowToDel || rowToDel.locked) return;
      if (A.isRowNonEmpty(rowToDel)) {
        A.openConfirmModal(
          'מחיקת חודש "' + (rowToDel.month || 'ללא שם') + '" מהסימולטור',
          'החודש מכיל נתונים. למחוק אותו מהסימולטור?',
          'מחק חודש',
          function () { deleteSimRowAt(dIdx); }
        );
      } else {
        deleteSimRowAt(dIdx);
      }
    }
  }

  function setupSimulatorHandlers() {
    document.getElementById('syncSimFromMainBtn').addEventListener('click', function () {
      A.pushUndo('simulator', 'איפוס לדף הראשי');
      S.appPayload.simulatorData = A.createDefaultSimulatorFromMain(S.appPayload.mainData);
      S.expandedNotes.simulator = {};
      renderSimulator();
      if (A.persistState) A.persistState();
      A.showToast('הסימולטור אופס לפי הדף הראשי ✓');
    });

    // Saved Scenarios handlers
    var saveScenBtn = document.getElementById('saveSimScenarioBtn');
    var scenNameInp = document.getElementById('simScenarioNameInput');
    if (saveScenBtn) saveScenBtn.addEventListener('click', saveCurrentAsScenario);
    if (scenNameInp) {
      scenNameInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); saveCurrentAsScenario(); }
      });
    }

    var scenListEl = document.getElementById('simScenariosList');
    if (scenListEl) {
      scenListEl.addEventListener('keydown', function (e) {
        var renInp = e.target && e.target.dataset && e.target.dataset.scenRenameInput ? e.target : null;
        if (!renInp) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          var saveBtn = scenListEl.querySelector('[data-scen-rename-save="' + renInp.dataset.scenRenameInput + '"]');
          if (saveBtn) saveBtn.click();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          S.renamingScenarioId = null;
          renderSimulator();
        }
      });

      scenListEl.addEventListener('click', function (e) {
        A.ensurePayloadIntegrity(S.appPayload);
        var scenarios = S.appPayload.simulatorScenarios || [];

        var loadBtn = e.target.closest ? e.target.closest('[data-scen-load]') : null;
        if (loadBtn) {
          var loadId = loadBtn.dataset.scenLoad;
          var target = scenarios.filter(function (sc) { return sc.id === loadId; })[0];
          if (!target) return;
          A.pushUndo('simulator', 'טעינת תרחיש "' + target.name + '"');
          S.appPayload.simulatorData = A.normalizeSimulatorState(A.clone(target.data), S.appPayload.mainData);
          S.appPayload.simulatorData.activeScenarioId = target.id;
          S.appPayload.simulatorData.isCustomized = true;
          S.expandedNotes.simulator = {};
          S.renamingScenarioId = null;
          renderSimulator();
          if (A.persistState) A.persistState();
          A.showToast('נטען תרחיש "' + target.name + '" ✓', '↶ בטל', A.performUndo);
          return;
        }

        var overBtn = e.target.closest ? e.target.closest('[data-scen-overwrite]') : null;
        if (overBtn) {
          var overId = overBtn.dataset.scenOverwrite;
          var scOver = scenarios.filter(function (sc) { return sc.id === overId; })[0];
          if (!scOver) return;
          A.pushUndo('simulator', 'עדכון תרחיש "' + scOver.name + '"');
          scOver.data = A.clone(S.appPayload.simulatorData);
          scOver.data.activeScenarioId = scOver.id;
          scOver.savedAt = new Date().toISOString();
          S.appPayload.simulatorData.activeScenarioId = scOver.id;
          renderSimulator();
          if (A.persistState) A.persistState();
          A.showToast('התרחיש "' + scOver.name + '" עודכן ✓', '↶ בטל', A.performUndo);
          return;
        }

        var renBtn = e.target.closest ? e.target.closest('[data-scen-rename]') : null;
        if (renBtn) {
          S.renamingScenarioId = renBtn.dataset.scenRename;
          renderSimulator();
          return;
        }

        var renCancel = e.target.closest ? e.target.closest('[data-scen-rename-cancel]') : null;
        if (renCancel) {
          S.renamingScenarioId = null;
          renderSimulator();
          return;
        }

        var renSave = e.target.closest ? e.target.closest('[data-scen-rename-save]') : null;
        if (renSave) {
          var rId = renSave.dataset.scenRenameSave;
          var rInp = scenListEl.querySelector('[data-scen-rename-input="' + rId + '"]');
          var scRen = scenarios.filter(function (sc) { return sc.id === rId; })[0];
          if (scRen && rInp) {
            var nextName = rInp.value.trim();
            if (nextName && nextName !== scRen.name) {
              A.pushUndo('simulator', 'שינוי שם תרחיש');
              scRen.name = nextName;
              if (A.persistState) A.persistState();
              A.showToast('שם התרחיש עודכן ✓');
            }
          }
          S.renamingScenarioId = null;
          renderSimulator();
          return;
        }

        var delBtn = e.target.closest ? e.target.closest('[data-scen-del]') : null;
        if (delBtn) {
          var delId = delBtn.dataset.scenDel;
          var delIdx = -1;
          for (var i = 0; i < scenarios.length; i++) {
            if (scenarios[i].id === delId) { delIdx = i; break; }
          }
          if (delIdx < 0) return;
          var removedName = scenarios[delIdx].name;
          A.pushUndo('simulator', 'מחיקת תרחיש "' + removedName + '"');
          scenarios.splice(delIdx, 1);
          if (S.appPayload.simulatorData.activeScenarioId === delId) {
            S.appPayload.simulatorData.activeScenarioId = '';
          }
          if (S.renamingScenarioId === delId) S.renamingScenarioId = null;
          renderSimulator();
          if (A.persistState) A.persistState();
          A.showToast('התרחיש "' + removedName + '" נמחק', '↶ בטל', A.performUndo);
        }
      });
    }

    // Simulator Range Filter Bar & Jump to Current Month
    var simRangeBar = document.getElementById('simRangeFilterBar');
    if (simRangeBar) {
      simRangeBar.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-range-filter]') : null;
        if (!btn) return;
        S.rangeFilters.simulator = btn.dataset.rangeFilter || 'all';
        A.safeLocSet(C.RANGE_FILTER_SIM_KEY, S.rangeFilters.simulator);
        renderSimulator();
      });
    }

    var simJumpBtn = document.getElementById('simJumpCurrentBtn');
    if (simJumpBtn) {
      simJumpBtn.addEventListener('click', function () {
        if (A.jumpToCurrentMonth) A.jumpToCurrentMonth('simulator');
      });
    }

    document.getElementById('simComparisonKpis').addEventListener('click', function (e) {
      var jumpGn = e.target.closest ? e.target.closest('[data-jump-gn]') : null;
      if (!jumpGn) return;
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
    });

    document.getElementById('simApplyFromRow').addEventListener('change', function (e) {
      A.pushUndo('simulator', 'שינוי חודש התחלה בסימולטור');
      S.appPayload.simulatorData.applyFromRowId = e.target.value;
      S.appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      if (A.persistState) A.persistState();
    });

    document.getElementById('simInvestPct').addEventListener('input', function (e) {
      if (!S.simParamUndoSnapshot) {
        S.simParamUndoSnapshot = A.makeHistorySnapshot('simulator', 'אחוז השקעה בסימולטור');
      }
      var pct = Number(e.target.value);
      S.appPayload.simulatorData.investPct = pct;
      S.appPayload.simulatorData.isCustomized = true;
      document.getElementById('simInvestPctLabel').textContent = pct + '%';
      if (S.appPayload.simulatorData.autoSyncInvest) {
        var startIdx = A.getSimApplyStartIndex(S.appPayload.simulatorData);
        S.appPayload.simulatorData.rows.forEach(function (r, idx) {
          if (idx >= startIdx && !r.locked) {
            r.investPct = pct;
            r.invest = Math.round((Number(r.income) || 0) * (pct / 100));
          }
        });
        renderSimulator();
      }
    });
    document.getElementById('simInvestPct').addEventListener('change', function () {
      if (S.simParamUndoSnapshot) {
        A.pushPreCapturedUndo('simulator', S.simParamUndoSnapshot);
        S.simParamUndoSnapshot = null;
      }
      if (A.persistState) A.persistState();
    });

    document.getElementById('simAutoSyncInvest').addEventListener('change', function (e) {
      A.pushUndo('simulator', 'סנכרון השקעה בסימולטור');
      S.appPayload.simulatorData.autoSyncInvest = e.target.checked;
      S.appPayload.simulatorData.isCustomized = true;
      if (e.target.checked) {
        var pct = S.appPayload.simulatorData.investPct;
        var startIdx = A.getSimApplyStartIndex(S.appPayload.simulatorData);
        S.appPayload.simulatorData.rows.forEach(function (r, idx) {
          if (idx >= startIdx && !r.locked) {
            r.investPct = pct;
            r.invest = Math.round((Number(r.income) || 0) * (pct / 100));
          }
        });
      }
      renderSimulator();
      if (A.persistState) A.persistState();
    });

    document.getElementById('simSoloBtn').addEventListener('click', function () {
      var presets = A.getOngoingPresets();
      var startIdx = A.getSimApplyStartIndex(S.appPayload.simulatorData);
      A.pushUndo('simulator', 'מפתח ' + presets[0].label);
      S.appPayload.simulatorData.isCustomized = true;
      S.appPayload.simulatorData.rows.forEach(function (r, idx) {
        if (idx >= startIdx && !r.locked) r.ongoing = presets[0].amount;
      });
      renderSimulator();
      if (A.persistState) A.persistState();
    });

    document.getElementById('simLironBtn').addEventListener('click', function () {
      var presets = A.getOngoingPresets();
      var startIdx = A.getSimApplyStartIndex(S.appPayload.simulatorData);
      A.pushUndo('simulator', 'מפתח ' + presets[1].label);
      S.appPayload.simulatorData.isCustomized = true;
      S.appPayload.simulatorData.rows.forEach(function (r, idx) {
        if (idx >= startIdx && !r.locked) r.ongoing = presets[1].amount;
      });
      renderSimulator();
      if (A.persistState) A.persistState();
    });

    document.getElementById('simAnnualReturn').addEventListener('input', function (e) {
      if (!S.simParamUndoSnapshot) {
        S.simParamUndoSnapshot = A.makeHistorySnapshot('simulator', 'תשואה שנתית בסימולטור');
      }
      S.appPayload.simulatorData.annualReturn = Number(e.target.value);
      S.appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    });
    document.getElementById('simAnnualReturn').addEventListener('change', function () {
      if (S.simParamUndoSnapshot) {
        A.pushPreCapturedUndo('simulator', S.simParamUndoSnapshot);
        S.simParamUndoSnapshot = null;
      }
      if (A.persistState) A.persistState();
    });

    document.getElementById('simHorizonYears').addEventListener('input', function (e) {
      if (!S.simParamUndoSnapshot) {
        S.simParamUndoSnapshot = A.makeHistorySnapshot('simulator', 'טווח שנים בסימולטור');
      }
      S.appPayload.simulatorData.horizonYears = Number(e.target.value);
      S.appPayload.simulatorData.isCustomized = true;
      renderSimulator();
    });
    document.getElementById('simHorizonYears').addEventListener('change', function () {
      if (S.simParamUndoSnapshot) {
        A.pushPreCapturedUndo('simulator', S.simParamUndoSnapshot);
        S.simParamUndoSnapshot = null;
      }
      if (A.persistState) A.persistState();
    });

    document.getElementById('simPostJulyInvest').addEventListener('change', function (e) {
      var nextVal = Number(e.target.value) || 0;
      if (nextVal === (Number(S.appPayload.simulatorData.postJulyInvest) || 0)) return;
      A.pushUndo('simulator', 'הפקדה חודשית לאחר הטבלה');
      S.appPayload.simulatorData.postJulyInvest = nextVal;
      S.appPayload.simulatorData.isCustomized = true;
      renderSimulator();
      if (A.persistState) A.persistState();
    });

    document.getElementById('addSimRowBtn').addEventListener('click', function () {
      A.pushUndo('simulator', 'הוספת חודש לסימולטור');
      S.appPayload.simulatorData.isCustomized = true;
      var newRow = A.buildNewRowFromPrevious(S.appPayload.simulatorData.rows, 'sim', S.appPayload.simulatorData.investPct);
      S.appPayload.simulatorData.rows.push(newRow);
      renderSimulator();
      if (A.persistState) A.persistState();
      A.showToast('נוסף חודש "' + newRow.month + '" לסימולטור');
    });

    document.getElementById('toggleAllSimNotesBtn').addEventListener('click', function () {
      A.toggleAllNotesForScope('simulator', S.appPayload.simulatorData.rows);
      renderSimulator();
    });

    document.getElementById('simTableBody').addEventListener('input', handleSimInput);
    document.getElementById('simTableBody').addEventListener('change', handleSimChange);
    document.getElementById('simTableBody').addEventListener('click', handleSimClick);
    document.getElementById('simTableBody').addEventListener('keydown', A.handleTableKeydown);
    document.getElementById('simMobileList').addEventListener('input', handleSimInput);
    document.getElementById('simMobileList').addEventListener('change', handleSimChange);
    document.getElementById('simMobileList').addEventListener('click', handleSimClick);
    document.getElementById('simMobileList').addEventListener('keydown', A.handleTableKeydown);
  }

  A.computePortfolioProjection = computePortfolioProjection;
  A.renderSimulator = renderSimulator;
  A.setupSimulatorHandlers = setupSimulatorHandlers;
})();

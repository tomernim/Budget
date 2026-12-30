(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== MONTH CLOSE / BANK RECONCILIATION ====================
  var BILLING_CYCLE_DAY = 10;

  function getDefaultMonthCloseRowIdx(rows) {
    if (!Array.isArray(rows) || !rows.length) return -1;
    var curIdx = A.findCurrentMonthIndex(rows);
    var dayOfMonth = new Date().getDate();
    // Up to the 15th (covering both pre-10th and right after the 10th salary/CC), prefer closing the previous unlocked month
    if (curIdx > 0 && dayOfMonth <= 15 && !rows[curIdx - 1].locked) {
      return curIdx - 1;
    }
    if (curIdx >= 0 && !rows[curIdx].locked) return curIdx;
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].locked) return i;
    }
    return -1;
  }

  function getSmartTimingForRow(rows, rowIdx) {
    var curIdx = A.findCurrentMonthIndex(rows);
    if (curIdx < 0) return 'end';
    // 2+ months ago: the following month's 10th has definitely passed
    if (rowIdx <= curIdx - 2) return 'after';
    // Immediately previous month: only switch to 'after' once the 10th has arrived (days 1-9 are STILL before the 10th!)
    if (rowIdx === curIdx - 1) {
      return new Date().getDate() >= BILLING_CYCLE_DAY ? 'after' : 'end';
    }
    return 'end';
  }

  function updateMonthCloseCycleHints() {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var rowIdx = S.monthCloseState.rowIdx;
    var row = rows[rowIdx];
    var prevRow = rowIdx > 0 ? rows[rowIdx - 1] : null;
    var nextRow = rows[rowIdx + 1] || null;
    var curIdx = A.findCurrentMonthIndex(rows);
    var dayOfMonth = new Date().getDate();
    var mode = S.monthCloseState.timing === 'after' ? 'after' : 'end';
    var monthName = (row && row.month) ? row.month : 'החודש';
    var nextMonthName = (nextRow && nextRow.month) ? nextRow.month : 'החודש הבא';

    var ccInp = document.getElementById('mcPendingCcInput');
    if (ccInp) {
      if (mode === 'after') {
        ccInp.title = 'השאר 0 אם חיוב ה-10 כבר ירד מהעו״ש';
      } else if (curIdx >= 0 && rowIdx === curIdx - 1 && dayOfMonth < BILLING_CYCLE_DAY) {
        ccInp.title = 'רק עסקאות באשראי שבוצעו עד סוף ' + monthName + ' (בלי עסקאות מה-1 ל' + nextMonthName + ')';
      } else {
        ccInp.title = 'החיוב הפתוח ל-10 הבא עבור עסקאות עד סוף ' + monthName + ' (10–31)';
      }
    }

    var afterTip = document.getElementById('mcAfterCycleTip');
    var nextSpendChk = document.getElementById('mcNextMonthSpendCheck');
    if (afterTip) {
      var isPre10NextMonth = mode === 'end' && curIdx >= 0 && rowIdx === curIdx - 1 && dayOfMonth < BILLING_CYCLE_DAY;
      var showTip = (mode === 'after' || isPre10NextMonth) && !(nextSpendChk && nextSpendChk.checked);
      afterTip.classList.toggle('hidden', !showTip);
      afterTip.textContent = mode === 'after'
        ? ('חיוב האשראי ב-10 כולל גם עסקאות מ-1–9 של ' + nextMonthName + ' — סמן למעלה והזן אותן (+ דביט של ' + nextMonthName + ') כדי שלא ייספרו כהוצאות ' + monthName + '.')
        : ('אם כבר ירדו הוצאות דביט/ביט של ' + nextMonthName + ' מהעו״ש (מ-1 לחודש), אפשר לסמן למעלה ולהחזיר אותן ליתרת ' + monthName + '.');
    }

    var cc10Row = document.getElementById('mcClearedCc10Row');
    var cc10Lbl = document.getElementById('mcClearedCc10Label');
    var cc10Inp = document.getElementById('mcClearedCc10Input');
    var prevMeta = prevRow && prevRow.bankCloseMeta;
    var prevPending = (prevMeta && prevMeta.timing !== 'after' && typeof prevMeta.pendingCc === 'number' && prevMeta.pendingCc >= 0)
      ? Math.round(prevMeta.pendingCc)
      : null;
    if (cc10Row) {
      cc10Row.classList.toggle('hidden', mode === 'after');
    }
    if (cc10Lbl) {
      cc10Lbl.textContent = 'חיוב האשראי שירד ב-10 ל' + monthName + ' (אופציונלי)';
    }
    if (cc10Inp) {
      if (prevPending !== null) {
        var prevName = (prevRow && prevRow.month) ? prevRow.month : 'החודש הקודם';
        cc10Inp.title = 'לא משנה את היתרה — יופחתו אוטומטית ' + A.fmt(prevPending) + ' (אשראי פתוח מ' + prevName + ') לחישוב מדויק של אשראי 1–31 מול דביט/ביט';
      } else {
        cc10Inp.title = 'לא משנה את היתרה — החל מהחודש הבא (לאחר שמירת אשראי פתוח בחודש הקודם) יבודד אוטומטית את ימים 1–9';
      }
    }
  }

  function setMonthCloseTiming(mode, preserveManualChecks) {
    var nextMode = mode === 'after' ? 'after' : 'end';
    S.monthCloseState.timing = nextMode;
    var endBtn = document.getElementById('mcTimingEndBtn');
    var afterBtn = document.getElementById('mcTimingAfterBtn');
    var ccInp = document.getElementById('mcPendingCcInput');
    var salChk = document.getElementById('mcNextSalaryCheck');
    var salAmt = document.getElementById('mcNextSalaryAmount');
    var spendChk = document.getElementById('mcNextMonthSpendCheck');
    var spendAmt = document.getElementById('mcNextMonthSpendAmount');
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');

    if (endBtn) endBtn.setAttribute('aria-pressed', nextMode === 'end' ? 'true' : 'false');
    if (afterBtn) afterBtn.setAttribute('aria-pressed', nextMode === 'after' ? 'true' : 'false');

    if (!preserveManualChecks) {
      if (nextMode === 'after') {
        if (salChk) salChk.checked = true;
        if (salAmt) salAmt.disabled = false;
        if (ccInp && !String(ccInp.value || '').trim()) ccInp.value = '0';
      } else {
        if (salChk) salChk.checked = false;
        if (salAmt) salAmt.disabled = true;
        if (spendChk) spendChk.checked = false;
        if (spendAmt) spendAmt.disabled = true;
        if (invChk) invChk.checked = false;
        if (invAmt) invAmt.disabled = true;
      }
    }
    updateMonthCloseCycleHints();
  }

  var C = A.CONSTANTS;

  function getEditableSpendCategories() {
    return (C.SPEND_CATEGORIES || []).filter(function (c) { return !c.auto; });
  }

  function ensureCategoryInputsBuilt() {
    var grid = document.getElementById('mcCatGrid');
    if (!grid || grid.dataset.built === '1') return;
    grid.dataset.built = '1';

    var cardsHtml = (C.SPEND_CATEGORIES || []).map(function (cat) {
      if (cat.auto) {
        return '<div class="mc-cat-card is-auto" data-mc-cat-card="' + cat.key + '">' +
          '<div class="mc-cat-head">' +
            '<span class="mc-cat-name"><span class="mc-cat-dot" style="background:' + cat.color + ';"></span>' + A.esc(cat.label) + '</span>' +
            '<span class="mc-cat-auto-tag">אוטומטי</span>' +
          '</div>' +
          '<div class="mc-cat-auto-val num" id="mcCatOtherPct">—</div>' +
          '<div class="mc-cat-nis num" data-mc-cat-nis="' + cat.key + '">' + A.esc(cat.hint) + '</div>' +
        '</div>';
      }
      return '<label class="mc-cat-card" data-mc-cat-card="' + cat.key + '">' +
        '<div class="mc-cat-head">' +
          '<span class="mc-cat-name"><span class="mc-cat-dot" style="background:' + cat.color + ';"></span>' + A.esc(cat.label) + '</span>' +
        '</div>' +
        '<div class="mc-cat-input-wrap">' +
          '<input type="text" dir="ltr" inputmode="decimal" class="input num mc-cat-input" data-mc-cat-input="' + cat.key + '" placeholder="0" aria-label="אחוז הוצאה עבור ' + A.esc(cat.label) + '" title="הזן אחוז (ניתן גם עשרוני או חישוב כמו 12.5+7.5)" />' +
          '<span class="mc-cat-pct-sign">%</span>' +
        '</div>' +
        '<div class="mc-cat-nis num" data-mc-cat-nis="' + cat.key + '">' + A.esc(cat.hint) + '</div>' +
      '</label>';
    }).join('');

    grid.innerHTML = cardsHtml;
  }

  function parseCategoryPctValue(raw) {
    var str = String(raw == null ? '' : raw).replace(/%/g, '').trim();
    if (!str) return 0;
    var parsed = A.parseMathAmount ? A.parseMathAmount(str, { decimals: 1, commaAsDecimal: true }) : null;
    if (parsed && isFinite(parsed.value)) return A.roundPct1(Math.max(0, parsed.value));
    var num = Number(str.replace(/,/g, '.'));
    return isFinite(num) ? A.roundPct1(Math.max(0, num)) : 0;
  }

  function readCategoryInputsState() {
    var editable = getEditableSpendCategories();
    var pcts = {};
    var assignedSum = 0;
    editable.forEach(function (cat) {
      var inp = document.querySelector('[data-mc-cat-input="' + cat.key + '"]');
      var val = inp ? parseCategoryPctValue(inp.value) : 0;
      pcts[cat.key] = val;
      assignedSum += val;
    });
    assignedSum = A.roundPct1(assignedSum);
    var hasAny = assignedSum > 0;
    var isOverflow = assignedSum > 100;
    var otherPct = (hasAny && !isOverflow) ? A.roundPct1(Math.max(0, 100 - assignedSum)) : 0;
    pcts.other = otherPct;
    return {
      pcts: pcts,
      assignedSum: assignedSum,
      otherPct: otherPct,
      hasAny: hasAny,
      isOverflow: isOverflow
    };
  }

  function findPreviousCategoryBreakdown(currentRowIdx) {
    var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
    for (var i = currentRowIdx - 1; i >= 0; i--) {
      var bd = A.getRowCategoryBreakdown(rows[i]);
      if (bd) return { row: rows[i], bd: bd };
    }
    for (var j = rows.length - 1; j >= 0; j--) {
      if (j === currentRowIdx) continue;
      var bd2 = A.getRowCategoryBreakdown(rows[j]);
      if (bd2) return { row: rows[j], bd: bd2 };
    }
    return null;
  }

  function setCategoryInputsValues(pctsObj) {
    ensureCategoryInputsBuilt();
    getEditableSpendCategories().forEach(function (cat) {
      var inp = document.querySelector('[data-mc-cat-input="' + cat.key + '"]');
      if (!inp) return;
      var v = pctsObj ? A.roundPct1(pctsObj[cat.key]) : 0;
      inp.value = v > 0 ? String(v) : '';
    });
  }

  function normalizeCategoryInputsTo100() {
    var st = readCategoryInputsState();
    if (!st.hasAny || st.assignedSum <= 0) return;
    var editable = getEditableSpendCategories();
    var scaled = {};
    var sum = 0;
    var maxKey = null;
    var maxVal = -1;
    editable.forEach(function (cat) {
      var raw = st.pcts[cat.key] || 0;
      var val = raw > 0 ? A.roundPct1((raw / st.assignedSum) * 100) : 0;
      scaled[cat.key] = val;
      sum = A.roundPct1(sum + val);
      if (val > maxVal) {
        maxVal = val;
        maxKey = cat.key;
      }
    });
    if (maxKey && sum !== 100) {
      scaled[maxKey] = A.roundPct1(Math.max(0, scaled[maxKey] + (100 - sum)));
    }
    setCategoryInputsValues(scaled);
    renderMonthClosePreview();
  }

  function updateCategoryBreakdownPreview(mcData) {
    ensureCategoryInputsBuilt();
    var st = readCategoryInputsState();

    var hasActualBase = !!(mcData && mcData.hasBankInput && mcData.actualTotalExpenses > 0);
    var baseAmount = hasActualBase
      ? Math.round(mcData.actualTotalExpenses)
      : (mcData && mcData.comp ? Math.max(0, Math.round((mcData.comp.ongoing || 0) + (mcData.comp.special || 0))) : 0);

    (C.SPEND_CATEGORIES || []).forEach(function (cat) {
      var pct = st.pcts[cat.key] || 0;
      var nisEl = document.querySelector('[data-mc-cat-nis="' + cat.key + '"]');
      var cardEl = document.querySelector('[data-mc-cat-card="' + cat.key + '"]');
      if (cardEl) cardEl.classList.toggle('is-active', st.hasAny && pct > 0 && !st.isOverflow);

      if (cat.auto) {
        var otherPctEl = document.getElementById('mcCatOtherPct');
        if (otherPctEl) {
          otherPctEl.textContent = !st.hasAny ? '—' : (st.isOverflow ? '0%' : A.formatPct(st.otherPct));
        }
        if (nisEl) {
          if (!st.hasAny) {
            nisEl.textContent = cat.hint;
          } else if (st.isOverflow) {
            nisEl.textContent = 'חריגה מעל 100%';
          } else if (st.otherPct <= 0) {
            nisEl.textContent = 'כל 100% משויכים';
          } else if (baseAmount > 0) {
            nisEl.textContent = '≈ ' + A.fmt(Math.round(baseAmount * (st.otherPct / 100)));
          } else {
            nisEl.textContent = A.formatPct(st.otherPct) + ' מההוצאות';
          }
        }
        return;
      }

      if (nisEl) {
        if (pct > 0 && baseAmount > 0) {
          nisEl.textContent = '≈ ' + A.fmt(Math.round(baseAmount * (pct / 100)));
        } else if (pct > 0) {
          nisEl.textContent = A.formatPct(pct) + ' מההוצאות';
        } else {
          nisEl.textContent = cat.hint;
        }
      }
    });

    var pill = document.getElementById('mcCatStatusPill');
    if (pill) {
      pill.classList.remove('is-good', 'is-warn', 'is-bad');
      if (!st.hasAny) {
        pill.textContent = '';
        pill.classList.add('hidden');
      } else if (st.isOverflow) {
        pill.textContent = A.formatPct(st.assignedSum) + ' (מעל 100%)';
        pill.classList.add('is-bad');
        pill.classList.remove('hidden');
      } else if (st.otherPct >= 30) {
        pill.textContent = 'לא משויך: ' + A.formatPct(st.otherPct);
        pill.classList.add('is-warn');
        pill.classList.remove('hidden');
      } else {
        pill.textContent = '';
        pill.classList.add('hidden');
      }
    }

    var clearBtn = document.getElementById('mcCatClearBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !st.hasAny);

    var barWrap = document.getElementById('mcCatBarWrap');
    var barEl = document.getElementById('mcCatStackedBar');
    if (barWrap && barEl) {
      if (st.hasAny && !st.isOverflow) {
        barWrap.classList.remove('hidden');
        barEl.innerHTML = (C.SPEND_CATEGORIES || []).map(function (cat) {
          var pct = st.pcts[cat.key] || 0;
          if (pct <= 0) return '';
          var amtTxt = baseAmount > 0 ? (' (≈ ' + A.fmt(Math.round(baseAmount * (pct / 100))) + ')') : '';
          return '<div class="mc-cat-bar-seg" style="width:' + pct + '%;background:' + cat.color + ';" title="' + A.esc(cat.label + ': ' + A.formatPct(pct) + amtTxt) + '"></div>';
        }).join('');
      } else {
        barWrap.classList.add('hidden');
        barEl.innerHTML = '';
      }
    }

    var warnEl = document.getElementById('mcCatOverflowWarn');
    var warnTextEl = document.getElementById('mcCatOverflowText');
    if (warnEl) {
      if (st.isOverflow) {
        var over = A.roundPct1(st.assignedSum - 100);
        warnEl.classList.remove('hidden');
        if (warnTextEl) {
          warnTextEl.innerHTML = 'סך האחוזים שהוזנו הוא <strong class="num">' + A.formatPct(st.assignedSum) + '</strong> (חורג ב-<strong class="num">' + A.formatPct(over) + '</strong> מ-100%).';
        }
      } else {
        warnEl.classList.add('hidden');
        if (warnTextEl) warnTextEl.innerHTML = '';
      }
    }

    return st;
  }

  function populateMonthCloseForRow(rowIdx, keepBankInput) {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var series = A.computeSeries(m.v2StartBalance, rows, novAdj, m.v2Loans);
    var row = rows[rowIdx];
    var comp = series.rows[rowIdx];
    if (!row || !comp) return;

    S.monthCloseState.rowIdx = rowIdx;
    S.monthCloseState.autoSwitchedToManual = false;

    var prevBal = rowIdx === 0 ? (Number(m.v2StartBalance) || 0) : series.rows[rowIdx - 1].endBalance;
    var chips = [];
    if (rowIdx > 0) {
      var prevName = (rows[rowIdx - 1] && rows[rowIdx - 1].month) ? ('יתרת ' + rows[rowIdx - 1].month) : 'יתרה קודמת';
      chips.push('<span class="kpi-chip num">' + A.esc(prevName) + ': ' + A.fmt(prevBal) + '</span>');
    }
    chips.push(
      '<span class="kpi-chip num">הכנסות: ' + A.fmt(comp.income) + '</span>',
      '<span class="kpi-chip num">השקעה מתוכננת: ' + A.fmt(comp.invest) + ' (' + comp.investPct + '%)</span>',
      '<span class="kpi-chip num">שוטפות מתוכנן: ' + A.fmt(comp.ongoing) + '</span>'
    );
    if (comp.special > 0) chips.push('<span class="kpi-chip num">מיוחדות: ' + A.fmt(comp.special) + '</span>');
    if (comp.loanReturn > 0) chips.push('<span class="kpi-chip num" style="color:var(--c-loan-in);">הלוואה נכנסת: +' + A.fmt(comp.loanReturn) + '</span>');
    if (comp.loanGiven > 0) chips.push('<span class="kpi-chip num" style="color:var(--c-loan-out);">הלוואה יוצאת: -' + A.fmt(comp.loanGiven) + '</span>');

    var chipsEl = document.getElementById('mcContextChips');
    if (chipsEl) chipsEl.innerHTML = chips.join('');

    var nextComp = series.rows[rowIdx + 1] || null;
    var defaultNextSalary = nextComp ? nextComp.income : comp.income;
    var defaultNextInvest = nextComp ? nextComp.invest : comp.invest;
    var nextMonthName = nextComp && nextComp.month ? nextComp.month : 'החודש הבא';

    var salLbl = document.getElementById('mcNextSalaryLabel');
    var spendLbl = document.getElementById('mcNextMonthSpendLabel');
    var invLbl = document.getElementById('mcNextInvestLabel');
    if (salLbl) {
      salLbl.textContent = nextComp
        ? ('משכורת ' + nextMonthName + ' (ב-10) כבר נכנסה בעו״ש (−)')
        : 'משכורת החודש הבא (ב-10) כבר נכנסה בעו״ש (−)';
    }
    if (spendLbl) {
      spendLbl.textContent = nextComp
        ? ('הוצאות ' + nextMonthName + ' שכבר ירדו (אשראי 1–9 / דביט) (+)')
        : 'הוצאות החודש הבא שכבר ירדו (אשראי 1–9 / דביט) (+)';
    }
    if (invLbl) {
      invLbl.textContent = nextComp
        ? ('השקעת ' + nextMonthName + ' כבר ירדה מהעו״ש (+)')
        : 'השקעת החודש הבא כבר ירדה מהעו״ש (+)';
    }

    var bankInp = document.getElementById('mcBankBalanceInput');
    var ccInp = document.getElementById('mcPendingCcInput');
    var salChk = document.getElementById('mcNextSalaryCheck');
    var salAmt = document.getElementById('mcNextSalaryAmount');
    var spendChk = document.getElementById('mcNextMonthSpendCheck');
    var spendAmt = document.getElementById('mcNextMonthSpendAmount');
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');
    var cc10Inp = document.getElementById('mcClearedCc10Input');
    var modeOngoing = document.getElementById('mcModeOngoing');
    var alreadyInvChk = document.getElementById('mcInvestAlreadyDeductedCheck');
    var invSlider = document.getElementById('mcInvestPctSlider');

    var meta = row.bankCloseMeta;
    if (meta && typeof meta === 'object' && !keepBankInput) {
      if (bankInp) bankInp.value = meta.bankBalance != null ? String(meta.bankBalance) : '';
      if (ccInp) ccInp.value = meta.pendingCc != null ? String(meta.pendingCc) : '0';
      if (salChk) salChk.checked = !!meta.nextSalaryIncluded;
      if (salAmt) {
        salAmt.value = String(meta.nextSalaryAmount != null ? meta.nextSalaryAmount : defaultNextSalary);
        salAmt.disabled = !meta.nextSalaryIncluded;
      }
      if (spendChk) spendChk.checked = !!meta.nextMonthSpendIncluded;
      if (spendAmt) {
        spendAmt.value = meta.nextMonthSpendAmount ? String(meta.nextMonthSpendAmount) : '';
        spendAmt.disabled = !meta.nextMonthSpendIncluded;
      }
      if (invChk) invChk.checked = !!meta.nextInvestIncluded;
      if (invAmt) {
        invAmt.value = String(meta.nextInvestAmount != null ? meta.nextInvestAmount : defaultNextInvest);
        invAmt.disabled = !meta.nextInvestIncluded;
      }
      if (cc10Inp) {
        cc10Inp.value = meta.clearedCc10 > 0 ? String(meta.clearedCc10) : '';
      }
      setMonthCloseTiming(meta.timing || (meta.nextSalaryIncluded ? 'after' : 'end'), true);
      // Backward compatibility: older bankCloseMeta without investPending assumed investment was already deducted
      S.monthCloseState.investPending = typeof meta.investPending === 'boolean' ? meta.investPending : false;
      S.monthCloseState.investPct = typeof meta.chosenInvestPct === 'number'
        ? Math.min(100, Math.max(0, Math.round(meta.chosenInvestPct)))
        : comp.investPct;
    } else {
      if (salAmt) salAmt.value = String(defaultNextSalary);
      if (invAmt) invAmt.value = String(defaultNextInvest);
      if (!keepBankInput) {
        if (bankInp) bankInp.value = '';
        if (ccInp) ccInp.value = '0';
        if (spendChk) spendChk.checked = false;
        if (spendAmt) { spendAmt.value = ''; spendAmt.disabled = true; }
        if (invChk) invChk.checked = false;
        if (invAmt) invAmt.disabled = true;
        if (cc10Inp) cc10Inp.value = '';
        setMonthCloseTiming(getSmartTimingForRow(rows, rowIdx), false);
        S.monthCloseState.investPending = comp.income > 0;
        S.monthCloseState.investPct = comp.investPct;
      } else {
        if (salAmt && salChk) salAmt.disabled = !salChk.checked;
        if (spendAmt && spendChk) spendAmt.disabled = !spendChk.checked;
        if (invAmt && invChk) invAmt.disabled = !invChk.checked;
        updateMonthCloseCycleHints();
      }
    }

    if (alreadyInvChk) alreadyInvChk.checked = !S.monthCloseState.investPending;
    if (invSlider) invSlider.value = String(S.monthCloseState.investPct != null ? S.monthCloseState.investPct : comp.investPct);

    if (!keepBankInput) {
      var savedBd = A.getRowCategoryBreakdown(row);
      setCategoryInputsValues(savedBd ? savedBd.pcts : null);
    }
    var prevCat = findPreviousCategoryBreakdown(rowIdx);
    var copyPrevBtn = document.getElementById('mcCatCopyPrevBtn');
    if (copyPrevBtn) {
      copyPrevBtn.classList.toggle('hidden', !prevCat);
      if (prevCat && prevCat.row && prevCat.row.month) {
        copyPrevBtn.title = 'העתק אחוזים מ' + prevCat.row.month;
      }
    }

    if (modeOngoing) modeOngoing.checked = true;
    renderMonthClosePreview();
  }

  function openMonthCloseModal(requestedRowIdx) {
    if (S.isBootSyncPending) {
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
      return;
    }
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var unlockedIndices = [];
    rows.forEach(function (r, i) {
      if (!r.locked) unlockedIndices.push(i);
    });
    if (!unlockedIndices.length) {
      A.showToast('כל החודשים נעולים — בטל נעילה של חודש בטבלה כדי לסגור אותו');
      return;
    }

    var targetIdx = (typeof requestedRowIdx === 'number' && rows[requestedRowIdx] && !rows[requestedRowIdx].locked)
      ? requestedRowIdx
      : getDefaultMonthCloseRowIdx(rows);
    if (targetIdx < 0) targetIdx = unlockedIndices[0];

    var sel = document.getElementById('mcMonthSelect');
    if (sel) {
      sel.innerHTML = unlockedIndices.map(function (i) {
        var r = rows[i];
        return '<option value="' + i + '"' + (i === targetIdx ? ' selected' : '') + '>' + A.esc(r.month || ('חודש ' + (i + 1))) + '</option>';
      }).join('');
    }

    var lockChk = document.getElementById('mcLockRowCheck');
    if (lockChk) lockChk.checked = true;

    populateMonthCloseForRow(targetIdx, false);

    var modal = document.getElementById('monthCloseModal');
    var bankInp = document.getElementById('mcBankBalanceInput');
    if (A.openModalA11y) {
      A.openModalA11y(modal, bankInp);
    } else if (modal) {
      modal.classList.remove('hidden');
    }
    if (bankInp) {
      setTimeout(function () {
        if (modal && modal.classList.contains('hidden')) return;
        bankInp.focus();
        bankInp.select();
      }, 30);
    }
  }

  function closeMonthCloseModal() {
    var modal = document.getElementById('monthCloseModal');
    if (A.closeModalA11y) {
      A.closeModalA11y(modal);
    } else if (modal) {
      modal.classList.add('hidden');
    }
  }

  function computeMonthCloseData() {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var idx = S.monthCloseState.rowIdx;
    var row = rows[idx];
    if (!row || row.locked) return null;

    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var series = A.computeSeries(m.v2StartBalance, rows, novAdj, m.v2Loans);
    var comp = series.rows[idx];
    if (!comp) return null;

    var prevBal = idx === 0 ? (Number(m.v2StartBalance) || 0) : series.rows[idx - 1].endBalance;
    var adj = (novAdj && idx === 0 && Number(m.v2StartBalance) === 5500 && comp.income === 360 && comp.invest === 0 && comp.special === 0 && comp.ongoing === 1000 && comp.loanReturn === 0 && comp.loanGiven === 0) ? novAdj : 0;
    var safetyCushion = Math.max(0, Number(m.v2SafetyCushion) || 0);

    var rawBank = String((document.getElementById('mcBankBalanceInput') || {}).value || '').trim();
    var parsedBank = rawBank !== '' ? A.parseMathAmount(rawBank) : null;
    var hasBankInput = !!(parsedBank && isFinite(parsedBank.value));
    var bankBalance = hasBankInput ? parsedBank.value : 0;

    var rawCc = String((document.getElementById('mcPendingCcInput') || {}).value || '').trim();
    var parsedCc = rawCc !== '' ? A.parseMathAmount(rawCc) : null;
    var pendingCc = parsedCc && isFinite(parsedCc.value) ? Math.max(0, parsedCc.value) : 0;

    var salChk = document.getElementById('mcNextSalaryCheck');
    var nextSalaryIncluded = !!(salChk && salChk.checked);
    var rawSal = String((document.getElementById('mcNextSalaryAmount') || {}).value || '').trim();
    var parsedSal = rawSal !== '' ? A.parseMathAmount(rawSal) : null;
    var nextSalaryAmount = parsedSal && isFinite(parsedSal.value) ? Math.max(0, parsedSal.value) : 0;
    var nextSalaryDeduct = nextSalaryIncluded ? nextSalaryAmount : 0;

    var spendChk = document.getElementById('mcNextMonthSpendCheck');
    var nextMonthSpendIncluded = !!(spendChk && spendChk.checked);
    var rawSpend = String((document.getElementById('mcNextMonthSpendAmount') || {}).value || '').trim();
    var parsedSpend = rawSpend !== '' ? A.parseMathAmount(rawSpend) : null;
    var nextMonthSpendAmount = parsedSpend && isFinite(parsedSpend.value) ? Math.max(0, parsedSpend.value) : 0;
    var nextMonthSpendAdd = nextMonthSpendIncluded ? nextMonthSpendAmount : 0;

    var invChk = document.getElementById('mcNextInvestCheck');
    var nextInvestIncluded = !!(invChk && invChk.checked);
    var rawInv = String((document.getElementById('mcNextInvestAmount') || {}).value || '').trim();
    var parsedInv = rawInv !== '' ? A.parseMathAmount(rawInv) : null;
    var nextInvestAmount = parsedInv && isFinite(parsedInv.value) ? Math.max(0, parsedInv.value) : 0;
    var nextInvestAdd = nextInvestIncluded ? nextInvestAmount : 0;

    var rawCc10 = String((document.getElementById('mcClearedCc10Input') || {}).value || '').trim();
    var parsedCc10 = rawCc10 !== '' ? A.parseMathAmount(rawCc10) : null;
    var clearedCc10 = parsedCc10 && isFinite(parsedCc10.value) ? Math.max(0, parsedCc10.value) : 0;

    var cleanBalanceBeforeInvest = Math.round(bankBalance - pendingCc - nextSalaryDeduct + nextMonthSpendAdd + nextInvestAdd);
    var investPending = S.monthCloseState.investPending !== false;

    var plannedInvestPct = (row.bankCloseMeta && typeof row.bankCloseMeta.plannedInvestPct === 'number')
      ? row.bankCloseMeta.plannedInvestPct
      : comp.investPct;
    var plannedInvest = (row.bankCloseMeta && typeof row.bankCloseMeta.plannedInvest === 'number')
      ? row.bankCloseMeta.plannedInvest
      : comp.invest;

    var chosenInvestPct = investPending
      ? Math.min(100, Math.max(0, Math.round(Number(S.monthCloseState.investPct != null ? S.monthCloseState.investPct : comp.investPct) || 0)))
      : comp.investPct;
    var chosenInvest = investPending
      ? (comp.income > 0 ? Math.round(comp.income * (chosenInvestPct / 100)) : 0)
      : comp.invest;

    var actualTotalExpenses = investPending
      ? Math.round(prevBal + comp.income + comp.loanReturn - comp.loanGiven + adj - cleanBalanceBeforeInvest)
      : Math.round(prevBal + comp.income + comp.loanReturn - comp.invest - comp.loanGiven + adj - cleanBalanceBeforeInvest);
    var actualOngoing = Math.round(actualTotalExpenses - comp.special);
    var finalEndBalance = investPending
      ? Math.round(cleanBalanceBeforeInvest - chosenInvest)
      : cleanBalanceBeforeInvest;
    var monthlySurplusBeforeInvest = Math.round(comp.income + comp.loanReturn - actualTotalExpenses - comp.loanGiven);

    var plannedOngoing = (row.bankCloseMeta && typeof row.bankCloseMeta.plannedOngoing === 'number')
      ? row.bankCloseMeta.plannedOngoing
      : comp.ongoing;
    var ongoingDelta = actualOngoing - plannedOngoing;

    // Exact 1–31 CC vs Debit/Bit split for 10th-of-month (10→9) billing cycle:
    // CC(1–9) = clearedCc10 (charged on 10th of this month) − prevMonth.pendingCc (10–31 of prev month)
    // Total CC(1–31) = CC(1–9) + pendingCc (10–31 of this month)
    var prevRow = idx > 0 ? rows[idx - 1] : null;
    var prevMeta = prevRow && prevRow.bankCloseMeta;
    var prevPendingCc = (prevMeta && prevMeta.timing !== 'after' && typeof prevMeta.pendingCc === 'number' && prevMeta.pendingCc >= 0)
      ? Math.round(prevMeta.pendingCc)
      : null;
    var hasExactCcSplit = false;
    var ccDays1to9 = null;
    var exactMonthCc = null;
    var exactMonthDebit = null;
    var clearedCc10Warn = '';
    if (S.monthCloseState.timing !== 'after' && clearedCc10 > 0) {
      if (prevPendingCc !== null) {
        if (clearedCc10 < prevPendingCc) {
          clearedCc10Warn = 'חיוב ה-10 שהוזן (' + A.fmt(clearedCc10) + ') נמוך מהאשראי הפתוח שנשמר בחודש הקודם (' + A.fmt(prevPendingCc) + ').';
        } else {
          ccDays1to9 = Math.round(clearedCc10 - prevPendingCc);
          exactMonthCc = Math.round(ccDays1to9 + pendingCc);
          if (hasBankInput && actualTotalExpenses >= 0) {
            if (exactMonthCc <= actualTotalExpenses) {
              exactMonthDebit = Math.round(actualTotalExpenses - exactMonthCc);
              hasExactCcSplit = true;
            } else {
              clearedCc10Warn = 'סך האשראי המחושב (' + A.fmt(exactMonthCc) + ') גבוה מסך ההוצאות בפועל (' + A.fmt(actualTotalExpenses) + ') — בדוק את סכומי האשראי.';
            }
          }
        }
      } else {
        clearedCc10Warn = 'לחישוב אשראי ימים 1–9 נדרש אשראי פתוח שמור בחודש הקודם — מהחודש הבא יחושב אוטומטית.';
      }
    }

    var bankOutflowsThisMonth = (hasBankInput && pendingCc > 0 && actualTotalExpenses >= pendingCc) ? (actualTotalExpenses - pendingCc) : null;
    var nextRow = rows[idx + 1] || null;

    return {
      idx: idx,
      row: row,
      comp: comp,
      nextRow: nextRow,
      prevBal: prevBal,
      safetyCushion: safetyCushion,
      hasBankInput: hasBankInput,
      bankBalance: bankBalance,
      pendingCc: pendingCc,
      nextSalaryIncluded: nextSalaryIncluded,
      nextSalaryAmount: nextSalaryAmount,
      nextSalaryDeduct: nextSalaryDeduct,
      nextMonthSpendIncluded: nextMonthSpendIncluded,
      nextMonthSpendAmount: nextMonthSpendAmount,
      nextMonthSpendAdd: nextMonthSpendAdd,
      nextInvestIncluded: nextInvestIncluded,
      nextInvestAmount: nextInvestAmount,
      nextInvestAdd: nextInvestAdd,
      clearedCc10: clearedCc10,
      prevPendingCc: prevPendingCc,
      hasExactCcSplit: hasExactCcSplit,
      ccDays1to9: ccDays1to9,
      exactMonthCc: exactMonthCc,
      exactMonthDebit: exactMonthDebit,
      clearedCc10Warn: clearedCc10Warn,
      bankOutflowsThisMonth: bankOutflowsThisMonth,
      investPending: investPending,
      plannedInvestPct: plannedInvestPct,
      plannedInvest: plannedInvest,
      chosenInvestPct: chosenInvestPct,
      chosenInvest: chosenInvest,
      cleanBalanceBeforeInvest: cleanBalanceBeforeInvest,
      finalEndBalance: finalEndBalance,
      cleanEndBalance: finalEndBalance,
      monthlySurplusBeforeInvest: monthlySurplusBeforeInvest,
      actualTotalExpenses: actualTotalExpenses,
      actualOngoing: actualOngoing,
      plannedOngoing: plannedOngoing,
      ongoingDelta: ongoingDelta,
      isNegativeOngoing: actualOngoing < 0
    };
  }

  function syncMonthCloseModeCards() {
    var modeOngoing = document.getElementById('mcModeOngoing');
    var modeManual = document.getElementById('mcModeManual');
    var cardOngoing = document.getElementById('mcModeOngoingCard');
    var cardManual = document.getElementById('mcModeManualCard');
    if (cardOngoing && modeOngoing) {
      cardOngoing.classList.toggle('is-selected', !!modeOngoing.checked && !modeOngoing.disabled);
      cardOngoing.classList.toggle('is-disabled', !!modeOngoing.disabled);
    }
    if (cardManual && modeManual) {
      cardManual.classList.toggle('is-selected', !!modeManual.checked);
    }
  }

  function renderMonthCloseInvestDecision(d) {
    var section = document.getElementById('mcInvestDecisionSection');
    var body = document.getElementById('mcInvestSliderBody');
    var alreadyNote = document.getElementById('mcInvestAlreadyNote');
    var slider = document.getElementById('mcInvestPctSlider');
    var pctOut = document.getElementById('mcInvestPctVal');
    var amtOut = document.getElementById('mcInvestAmtVal');
    var baseHint = document.getElementById('mcInvestIncomeHint');
    var finalRow = document.getElementById('mcInvestFinalBalanceBox');
    var presetsWrap = document.getElementById('mcInvestPresetBtns');
    var warnEl = document.getElementById('mcInvestWarnBox');
    if (!section || !d) return;

    var isPending = d.investPending;
    section.classList.toggle('is-deducted', !isPending);
    if (body) body.classList.toggle('hidden', !isPending);
    if (alreadyNote) {
      alreadyNote.classList.toggle('hidden', isPending);
      if (!isPending) {
        alreadyNote.textContent = 'מחשב לפי ההשקעה שכבר רשומה בחודש (' + A.fmt(d.comp.invest) + ', ' + d.comp.investPct + '%) — היתרה שהזנת נחשבת יתרה לאחר הפקדה.';
      }
    }
    if (!isPending) return;

    var hasIncome = d.comp.income > 0;
    if (slider) {
      slider.value = String(d.chosenInvestPct);
      slider.disabled = !hasIncome;
    }
    if (pctOut) pctOut.textContent = d.chosenInvestPct + '%';
    if (amtOut) amtOut.textContent = A.fmt(d.chosenInvest);
    if (baseHint) {
      baseHint.textContent = hasIncome
        ? ('מתוך הכנסות החודש (' + A.fmt(d.comp.income) + '), מתוכנן במקור: ' + d.plannedInvestPct + '% (' + A.fmt(d.plannedInvest) + ')')
        : 'אין הכנסות רשומות בחודש זה — ההשקעה היא 0 ₪';
    }

    if (presetsWrap) {
      var fixedPcts = [0, 20, 30, 40, 50];
      var btnsHtml = fixedPcts.map(function (p) {
        var isAct = d.chosenInvestPct === p;
        return '<button type="button" class="mc-invest-preset-btn num' + (isAct ? ' is-active' : '') + '" data-mc-invest-pct="' + p + '"' + (!hasIncome ? ' disabled' : '') + '>' + p + '%</button>';
      }).join('');

      if (d.hasBankInput && hasIncome) {
        var keepPrevPct = Math.min(100, Math.max(0, Math.round(((d.cleanBalanceBeforeInvest - d.prevBal) / d.comp.income) * 100)));
        btnsHtml += '<button type="button" class="mc-invest-preset-btn mc-invest-smart-btn' + (d.chosenInvestPct === keepPrevPct ? ' is-active' : '') + '" data-mc-invest-pct="' + keepPrevPct + '" title="משקיע את כל העודף החודשי ומשאיר את העו״ש ביתרה של החודש הקודם">שמור יתרה קודמת (' + keepPrevPct + '%)</button>';
        if (d.safetyCushion > 0) {
          var maxCushionPct = Math.min(100, Math.max(0, Math.floor(((d.cleanBalanceBeforeInvest - d.safetyCushion) / d.comp.income) * 100)));
          btnsHtml += '<button type="button" class="mc-invest-preset-btn mc-invest-smart-btn' + (d.chosenInvestPct === maxCushionPct ? ' is-active' : '') + '" data-mc-invest-pct="' + maxCushionPct + '" title="מקסימום אחוז השקעה שמשאיר אותך מעל כרית הביטחון (' + A.fmt(d.safetyCushion) + ')">עד כרית ביטחון (' + maxCushionPct + '%)</button>';
        }
      }
      presetsWrap.innerHTML = btnsHtml;
    }

    if (finalRow) {
      if (!d.hasBankInput) {
        finalRow.innerHTML = '<div class="muted" style="font-size:12px;">הזן יתרת עו״ש למעלה כדי לראות כמה יישאר בחשבון אחרי ההפקדה של <strong class="num">' + A.fmt(d.chosenInvest) + '</strong>.</div>';
      } else {
        var belowZero = d.finalEndBalance < 0;
        var belowCushion = d.safetyCushion > 0 && d.finalEndBalance < d.safetyCushion;
        var balCol = belowZero ? 'var(--error)' : (belowCushion ? 'var(--warning)' : 'var(--net-pos)');
        var surplusColor = d.monthlySurplusBeforeInvest >= 0 ? 'var(--net-pos)' : 'var(--error)';
        var finalBalStr = d.finalEndBalance < 0 ? ('\u200E-' + A.fmt(Math.abs(d.finalEndBalance))) : A.fmt(d.finalEndBalance);
        var beforeBalStr = d.cleanBalanceBeforeInvest < 0 ? ('\u200E-' + A.fmt(Math.abs(d.cleanBalanceBeforeInvest))) : A.fmt(d.cleanBalanceBeforeInvest);
        finalRow.innerHTML =
          '<div class="mc-invest-summary-grid">' +
            '<div class="mc-invest-summary-cell">' +
              '<span class="mc-stat-label">עודף חודשי לפני השקעה</span>' +
              '<strong class="num" style="color:' + surplusColor + ';">' + A.fmtSignedPlain(d.monthlySurplusBeforeInvest) + '</strong>' +
            '</div>' +
            '<div class="mc-invest-summary-cell">' +
              '<span class="mc-stat-label">סכום להעברה להשקעה</span>' +
              '<strong class="num" style="color:var(--primary);">−' + A.fmt(d.chosenInvest) + '</strong>' +
            '</div>' +
            '<div class="mc-invest-summary-cell is-final">' +
              '<span class="mc-stat-label">יתרה סופית בעו״ש אחרי ההפקדה</span>' +
              '<strong class="mc-invest-final-val num" style="color:' + balCol + ';">' + finalBalStr + '</strong>' +
              '<span class="mc-stat-sub num">' + beforeBalStr + ' − ' + A.fmt(d.chosenInvest) + '</span>' +
            '</div>' +
          '</div>';
      }
    }

    if (warnEl) {
      if (d.hasBankInput && d.finalEndBalance < 0) {
        warnEl.textContent = 'הפקדה של ' + A.fmt(d.chosenInvest) + ' תכניס את העו״ש למינוס (' + A.fmt(d.finalEndBalance) + '). מומלץ להוריד את אחוז ההשקעה.';
        warnEl.classList.remove('hidden');
      } else if (d.hasBankInput && d.safetyCushion > 0 && d.finalEndBalance < d.safetyCushion) {
        warnEl.textContent = 'היתרה אחרי ההפקדה (' + A.fmt(d.finalEndBalance) + ') נמוכה מכרית הביטחון שהגדרת (' + A.fmt(d.safetyCushion) + ').';
        warnEl.classList.remove('hidden');
      } else {
        warnEl.textContent = '';
        warnEl.classList.add('hidden');
      }
    }
  }

  function renderMonthClosePreview() {
    var box = document.getElementById('mcPreviewBox');
    var applyBtn = document.getElementById('mcApplyBtn');
    var modeOngoing = document.getElementById('mcModeOngoing');
    var modeManual = document.getElementById('mcModeManual');
    var ongoingDesc = document.getElementById('mcModeOngoingDesc');
    var d = computeMonthCloseData();
    var catState = updateCategoryBreakdownPreview(d);
    renderMonthCloseInvestDecision(d);

    if (!d || !d.hasBankInput) {
      if (box) {
        box.className = 'mc-preview-card is-empty';
        box.innerHTML = 'הזן את היתרה הנוכחית בעו״ש כדי לראות את היתרה הנקייה ואת ההוצאות בפועל';
      }
      if (modeOngoing) modeOngoing.disabled = false;
      if (ongoingDesc) ongoingDesc.textContent = 'יעדכן את השוטפות (ואת אחוז ההשקעה שבחרת) לפי כמה שבאמת הוצאת, וישאיר יתרה נקייה ללא פערים';
      syncMonthCloseModeCards();
      if (applyBtn) applyBtn.disabled = true;
      return;
    }

    var formulaParts = ['עו״ש ' + A.fmt(d.bankBalance)];
    var nextLabelName = d.nextRow && d.nextRow.month ? d.nextRow.month : 'החודש הבא';
    if (d.pendingCc > 0) formulaParts.push('− אשראי פתוח ל-10 ' + A.fmt(d.pendingCc));
    if (d.nextSalaryDeduct > 0) {
      formulaParts.push('− משכורת ' + nextLabelName + ' ' + A.fmt(d.nextSalaryDeduct));
    }
    if (d.nextMonthSpendAdd > 0) {
      formulaParts.push('+ הוצאות ' + nextLabelName + ' ' + A.fmt(d.nextMonthSpendAdd));
    }
    if (d.nextInvestAdd > 0) formulaParts.push('+ השקעה הבאה ' + A.fmt(d.nextInvestAdd));

    var deltaHtml;
    if (d.ongoingDelta === 0) {
      deltaHtml = '<span style="color:var(--net-pos);">בול על התכנון</span>';
    } else if (d.ongoingDelta < 0) {
      deltaHtml = '<span style="color:var(--net-pos);">חסכת ' + A.fmt(Math.abs(d.ongoingDelta)) + ' מהתכנון</span>';
    } else {
      deltaHtml = '<span style="color:var(--error);">' + A.fmt(d.ongoingDelta) + ' מעל התכנון</span>';
    }

    var splitHtml = '';
    if (d.hasExactCcSplit) {
      splitHtml = '<div class="mc-split-chip num"><span>פירוק מדויק (1–31): סך אשראי ' + A.fmt(d.exactMonthCc) +
        ' (1–9: ' + A.fmt(d.ccDays1to9) + ' + 10–31: ' + A.fmt(d.pendingCc) + ')</span><span>דביט/ביט ' + A.fmt(d.exactMonthDebit) + '</span></div>';
    } else if (d.clearedCc10Warn) {
      splitHtml = '<div class="mc-split-chip num">' + A.esc(d.clearedCc10Warn) + '</div>';
    } else if (d.bankOutflowsThisMonth !== null) {
      splitHtml = '<div class="mc-split-chip num"><span>פירוק תזרים: אשראי פתוח (10–31) ' + A.fmt(d.pendingCc) +
        '</span><span>ירד בעו״ש החודש (אשראי 1–9 + דביט) ' + A.fmt(d.bankOutflowsThisMonth) + '</span></div>';
    }

    var warnHtml = '';
    if (d.isNegativeOngoing) {
      var excess = A.fmt(Math.abs(d.actualOngoing));
      var salHint = !d.nextSalaryIncluded
        ? ' אולי משכורת החודש הבא כבר נכנסה בעו״ש? (סמן את התיבה למעלה) או שנכנסה הכנסה/החזר שלא נרשמו.'
        : ' ייתכן שנכנסה הכנסה נוספת או החזר שלא נרשמו בשורת החודש.';
      warnHtml = '<div class="mc-warn-box">היתרה הנקייה גבוהה ב-' + excess + ' מהסכום שאפשר להסביר רק מהוצאות.' + salHint + '</div>';
      if (modeOngoing && modeManual) {
        if (modeOngoing.checked) S.monthCloseState.autoSwitchedToManual = true;
        modeOngoing.disabled = true;
        modeManual.checked = true;
      }
      if (ongoingDesc) ongoingDesc.textContent = 'לא זמין כשהיתרה גבוהה מההכנסות (בדוק אם המשכורת הבאה כבר נכנסה)';
    } else {
      if (modeOngoing) {
        modeOngoing.disabled = false;
        if (S.monthCloseState.autoSwitchedToManual) {
          modeOngoing.checked = true;
          S.monthCloseState.autoSwitchedToManual = false;
        }
      }
      if (ongoingDesc) {
        var invSuffix = d.investPending ? (' ויעדכן השקעה ל-' + d.chosenInvestPct + '% (' + A.fmt(d.chosenInvest) + ')') : '';
        var existingOngoingItems = A.getRowSubItems(d.row, 'ongoingItems');
        if (existingOngoingItems.length > 0) {
          var nonTagItems = existingOngoingItems.filter(function (it) { return !(it && it.systemTag === 'month_close_reconcile'); });
          var subSum = A.sumSubItems(nonTagItems);
          if (d.actualOngoing > subSum) {
            ongoingDesc.textContent = 'יעדכן פריט "דביט ושוטפות (סגירת חודש)" ל-' + A.fmt(d.actualOngoing - subSum) + ' לסך כולל של ' + A.fmt(d.actualOngoing) + invSuffix;
          } else {
            ongoingDesc.textContent = 'יתאים יחסית את ' + nonTagItems.length + ' פריטי השוטפות לסך ' + A.fmt(d.actualOngoing) + invSuffix + ' ללא איבוד שמות';
          }
        } else {
          ongoingDesc.textContent = 'יעדכן "הוצאות שוטפות" ל-' + A.fmt(d.actualOngoing) + invSuffix + ' וישאיר יתרה סופית של ' + A.fmt(d.finalEndBalance);
        }
      }
    }

    var heroLabel = d.investPending
      ? ('יתרה נקייה בעו״ש לפני הפקדה להשקעה (' + A.esc(d.row.month || 'החודש') + '):')
      : ('יתרה נקייה לסוף ' + A.esc(d.row.month || 'החודש') + ':');
    var shownHeroBal = d.investPending ? d.cleanBalanceBeforeInvest : d.finalEndBalance;
    var heroCol = shownHeroBal < 0 ? 'color:var(--error);' : '';
    var shownHeroStr = shownHeroBal < 0 ? ('\u200E-' + A.fmt(Math.abs(shownHeroBal))) : A.fmt(shownHeroBal);
    if (box) {
      box.className = 'mc-preview-card';
      box.innerHTML =
        '<div class="mc-preview-hero">' +
          '<span style="font-size:13px;font-weight:700;">' + heroLabel + '</span>' +
          '<strong class="mc-preview-hero-val num" style="' + heroCol + '">' + shownHeroStr + '</strong>' +
        '</div>' +
        '<div class="mc-formula-line num">' + A.esc(formulaParts.join(' ')) + '</div>' +
        '<div class="mc-stats-grid">' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">סך הוצאות בפועל (דביט + אשראי)</span>' +
            '<strong class="mc-stat-val num">' + A.fmt(d.actualTotalExpenses) + '</strong>' +
            '<span class="mc-stat-sub num">' + (d.comp.special > 0 ? ('מתוכן מיוחדות: ' + A.fmt(d.comp.special)) : 'ללא הוצאות מיוחדות') + '</span>' +
          '</div>' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">הוצאות שוטפות בפועל</span>' +
            '<strong class="mc-stat-val num">' + A.fmt(d.actualOngoing) + '</strong>' +
            '<span class="mc-stat-sub">' + deltaHtml + '</span>' +
          '</div>' +
        '</div>' +
        splitHtml +
        warnHtml;
    }

    syncMonthCloseModeCards();
    if (d && d.hasBankInput && !(catState && catState.isOverflow)) setMcFormError('');
    if (applyBtn) applyBtn.disabled = !!(catState && catState.isOverflow);
  }

  var mcApplying = false;

  function setMcFormError(msg) {
    var box = document.getElementById('mcFormErrorBox');
    if (!box) return;
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  function applyMonthClose() {
    if (mcApplying) return;
    var d = computeMonthCloseData();
    if (!d || !d.hasBankInput) {
      setMcFormError('נא להזין את היתרה הנוכחית בעו״ש כדי לסגור את החודש.');
      var bankInp = document.getElementById('mcBankBalanceInput');
      if (bankInp) bankInp.focus();
      A.showToast('הזן יתרה נוכחית בעו״ש');
      return;
    }

    var catState = readCategoryInputsState();
    if (catState.isOverflow) {
      setMcFormError('סך אחוזי הקטגוריות חורג מ-100% — תקן את האחוזים או לחץ "נרמל ל-100%".');
      A.showToast('סך אחוזי הקטגוריות חורג מ-100% — תקן או לחץ "נרמל ל-100%"');
      return;
    }

    var applyBtn = document.getElementById('mcApplyBtn');
    mcApplying = true;
    if (applyBtn) applyBtn.disabled = true;
    setMcFormError('');
    try {

    var row = d.row;
    var modeOngoing = document.getElementById('mcModeOngoing');
    var useOngoing = !!(modeOngoing && modeOngoing.checked && !d.isNegativeOngoing);
    var lockChk = document.getElementById('mcLockRowCheck');
    var shouldLock = !!(lockChk && lockChk.checked);

    A.pushUndo('main', 'סגירת חודש ' + (row.month || ''));

    var categoryBreakdown = null;
    if (catState.hasAny) {
      var baseAmt = d.actualTotalExpenses > 0
        ? Math.round(d.actualTotalExpenses)
        : (d.actualOngoing > 0 ? Math.round(d.actualOngoing) : Math.max(0, Math.round((d.comp.ongoing || 0) + (d.comp.special || 0))));
      categoryBreakdown = {
        food: catState.pcts.food,
        casualFood: catState.pcts.casualFood,
        general: catState.pcts.general,
        culture: catState.pcts.culture,
        shopping: catState.pcts.shopping,
        other: catState.pcts.other,
        baseAmount: baseAmt
      };
    }

    row.bankCloseMeta = {
      billingCycleDay: BILLING_CYCLE_DAY,
      timing: S.monthCloseState.timing,
      bankBalance: d.bankBalance,
      pendingCc: d.pendingCc,
      nextSalaryIncluded: d.nextSalaryIncluded,
      nextSalaryAmount: d.nextSalaryAmount,
      nextMonthSpendIncluded: d.nextMonthSpendIncluded,
      nextMonthSpendAmount: d.nextMonthSpendAmount,
      nextInvestIncluded: d.nextInvestIncluded,
      nextInvestAmount: d.nextInvestAmount,
      clearedCc10: S.monthCloseState.timing === 'after' ? 0 : d.clearedCc10,
      prevPendingCcUsed: d.hasExactCcSplit ? d.prevPendingCc : null,
      exactMonthCc: d.hasExactCcSplit ? d.exactMonthCc : null,
      exactMonthDebit: d.hasExactCcSplit ? d.exactMonthDebit : null,
      investPending: d.investPending,
      plannedInvestPct: d.plannedInvestPct,
      plannedInvest: d.plannedInvest,
      chosenInvestPct: d.chosenInvestPct,
      chosenInvest: d.chosenInvest,
      cleanBalanceBeforeInvest: d.cleanBalanceBeforeInvest,
      cleanEndBalance: d.finalEndBalance,
      plannedOngoing: d.plannedOngoing,
      actualOngoing: d.actualOngoing,
      actualTotalExpenses: d.actualTotalExpenses,
      ongoingDelta: d.ongoingDelta,
      applyMode: useOngoing ? 'ongoing' : 'manual',
      categoryBreakdown: categoryBreakdown,
      updatedAt: new Date().toISOString()
    };

    if (d.investPending) {
      row.investPct = d.chosenInvestPct;
      row.invest = d.chosenInvest;
    }

    if (useOngoing) {
      A.applyCategoryTargetToRow(row, 'ongoing', d.actualOngoing, 'דביט ושוטפות (סגירת חודש)', 'month_close_reconcile');
      delete row.manualEndBalance;
    } else {
      row.manualEndBalance = d.finalEndBalance;
    }

    if (shouldLock) row.locked = true;

    A.onMainDataChanged();
    if (A.renderAll) A.renderAll();
    else if (A.renderMain) A.renderMain();
    if (A.persistState) A.persistState();
    closeMonthCloseModal();

    var invToast = d.investPending ? (', להשקעה: ' + A.fmt(d.chosenInvest) + ' (' + d.chosenInvestPct + '%), יתרה: ' + A.fmt(d.finalEndBalance)) : '';
    var catSuffix = categoryBreakdown ? ', כולל קטגוריות' : '';
    var toastMsg = useOngoing
      ? ('חודש ' + (row.month || '') + ' נסגר — הוצאות: ' + A.fmt(d.actualTotalExpenses) + invToast + catSuffix)
      : ('יתרת סוף ' + (row.month || '') + ' עודכנה ל-' + A.fmt(d.finalEndBalance) + invToast + catSuffix);
    A.showToast(toastMsg, 'בטל', A.performUndo);
    } finally {
      setTimeout(function () {
        mcApplying = false;
        if (applyBtn) applyBtn.disabled = false;
      }, 300);
    }
  }

  function setupMonthCloseHandlers() {
    var openMcBtn = document.getElementById('openMonthCloseBtn');
    if (openMcBtn) {
      openMcBtn.addEventListener('click', function () {
        openMonthCloseModal();
      });
    }

    var mcModalEl = document.getElementById('monthCloseModal');
    if (!mcModalEl) return;

    document.getElementById('closeMonthCloseModalBtn').addEventListener('click', closeMonthCloseModal);
    document.getElementById('mcCancelBtn').addEventListener('click', closeMonthCloseModal);
    mcModalEl.addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeMonthCloseModal();
    });

    document.getElementById('mcMonthSelect').addEventListener('change', function (e) {
      var nextIdx = Number(e.target.value);
      if (!isNaN(nextIdx)) populateMonthCloseForRow(nextIdx, false);
    });

    document.getElementById('mcTimingEndBtn').addEventListener('click', function () {
      setMonthCloseTiming('end', false);
      renderMonthClosePreview();
    });
    document.getElementById('mcTimingAfterBtn').addEventListener('click', function () {
      setMonthCloseTiming('after', false);
      renderMonthClosePreview();
    });

    ['mcBankBalanceInput', 'mcPendingCcInput', 'mcNextSalaryAmount', 'mcNextMonthSpendAmount', 'mcNextInvestAmount', 'mcClearedCc10Input'].forEach(function (id) {
      var inp = document.getElementById(id);
      if (!inp) return;
      inp.addEventListener('input', renderMonthClosePreview);
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          var parsed = A.parseMathAmount(inp.value);
          if (parsed && isFinite(parsed.value)) {
            var val = id === 'mcBankBalanceInput' ? parsed.value : Math.max(0, parsed.value);
            inp.value = String(val);
          }
          renderMonthClosePreview();
        }
      });
    });

    document.getElementById('mcNextSalaryCheck').addEventListener('change', function (e) {
      var amtEl = document.getElementById('mcNextSalaryAmount');
      if (amtEl) amtEl.disabled = !e.target.checked;
      setMonthCloseTiming(e.target.checked ? 'after' : 'end', true);
      renderMonthClosePreview();
    });

    var nextSpendChkEl = document.getElementById('mcNextMonthSpendCheck');
    if (nextSpendChkEl) {
      nextSpendChkEl.addEventListener('change', function (e) {
        var amtEl = document.getElementById('mcNextMonthSpendAmount');
        if (amtEl) {
          amtEl.disabled = !e.target.checked;
          if (e.target.checked) amtEl.focus();
        }
        updateMonthCloseCycleHints();
        renderMonthClosePreview();
      });
    }

    document.getElementById('mcNextInvestCheck').addEventListener('change', function (e) {
      var amtEl = document.getElementById('mcNextInvestAmount');
      if (amtEl) amtEl.disabled = !e.target.checked;
      renderMonthClosePreview();
    });

    // End-of-month investment slider & toggle
    var alreadyInvChk = document.getElementById('mcInvestAlreadyDeductedCheck');
    if (alreadyInvChk) {
      alreadyInvChk.addEventListener('change', function (e) {
        S.monthCloseState.investPending = !e.target.checked;
        renderMonthClosePreview();
      });
    }
    var invSlider = document.getElementById('mcInvestPctSlider');
    if (invSlider) {
      invSlider.addEventListener('input', function (e) {
        S.monthCloseState.investPct = Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0)));
        renderMonthClosePreview();
      });
    }
    var invPresets = document.getElementById('mcInvestPresetBtns');
    if (invPresets) {
      invPresets.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-mc-invest-pct]') : null;
        if (!btn || btn.disabled) return;
        S.monthCloseState.investPct = Math.min(100, Math.max(0, Math.round(Number(btn.dataset.mcInvestPct) || 0)));
        if (invSlider) invSlider.value = String(S.monthCloseState.investPct);
        renderMonthClosePreview();
      });
    }

    // Spending categories breakdown interactions
    var catSection = document.getElementById('mcCategoriesSection');
    if (catSection) {
      catSection.addEventListener('input', function (e) {
        if (e.target && e.target.dataset && e.target.dataset.mcCatInput) {
          renderMonthClosePreview();
        }
      });
      catSection.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.mcCatInput) {
          e.preventDefault();
          var val = parseCategoryPctValue(e.target.value);
          e.target.value = val > 0 ? String(val) : '';
          renderMonthClosePreview();
        }
      });
      catSection.addEventListener('blur', function (e) {
        if (e.target && e.target.dataset && e.target.dataset.mcCatInput) {
          var raw = String(e.target.value || '').trim();
          if (raw) {
            var val = parseCategoryPctValue(raw);
            var nextStr = val > 0 ? String(val) : '';
            if (e.target.value !== nextStr) {
              e.target.value = nextStr;
              renderMonthClosePreview();
            }
          }
        }
      }, true);
      catSection.addEventListener('click', function (e) {
        var normBtn = e.target.closest ? e.target.closest('[data-mc-cat-normalize]') : null;
        if (normBtn) {
          normalizeCategoryInputsTo100();
          return;
        }
      });
    }

    var copyPrevBtn = document.getElementById('mcCatCopyPrevBtn');
    if (copyPrevBtn) {
      copyPrevBtn.addEventListener('click', function () {
        var prev = findPreviousCategoryBreakdown(S.monthCloseState.rowIdx);
        if (!prev) return;
        setCategoryInputsValues(prev.bd.pcts);
        renderMonthClosePreview();
        A.showToast('הועתקו אחוזים מ' + (prev.row.month || 'חודש קודם'));
      });
    }

    var clearCatBtn = document.getElementById('mcCatClearBtn');
    if (clearCatBtn) {
      clearCatBtn.addEventListener('click', function () {
        setCategoryInputsValues(null);
        renderMonthClosePreview();
      });
    }

    document.getElementById('mcModeOngoing').addEventListener('change', function () {
      S.monthCloseState.autoSwitchedToManual = false;
      syncMonthCloseModeCards();
    });
    document.getElementById('mcModeManual').addEventListener('change', function () {
      S.monthCloseState.autoSwitchedToManual = false;
      syncMonthCloseModeCards();
    });

    document.getElementById('mcApplyBtn').addEventListener('click', applyMonthClose);
  }

  A.openMonthCloseModal = openMonthCloseModal;
  A.closeMonthCloseModal = closeMonthCloseModal;
  A.setupMonthCloseHandlers = setupMonthCloseHandlers;
})();

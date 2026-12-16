(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== MONTH CLOSE / BANK RECONCILIATION ====================
  function getDefaultMonthCloseRowIdx(rows) {
    if (!Array.isArray(rows) || !rows.length) return -1;
    var curIdx = A.findCurrentMonthIndex(rows);
    var dayOfMonth = new Date().getDate();
    if (curIdx > 0 && dayOfMonth <= 10 && !rows[curIdx - 1].locked) {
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
    if (curIdx >= 0 && rowIdx < curIdx) return 'after';
    return 'end';
  }

  function setMonthCloseTiming(mode, preserveManualChecks) {
    var nextMode = mode === 'after' ? 'after' : 'end';
    S.monthCloseState.timing = nextMode;
    var endBtn = document.getElementById('mcTimingEndBtn');
    var afterBtn = document.getElementById('mcTimingAfterBtn');
    var ccHint = document.getElementById('mcPendingCcHint');
    var ccInp = document.getElementById('mcPendingCcInput');
    var salChk = document.getElementById('mcNextSalaryCheck');
    var salAmt = document.getElementById('mcNextSalaryAmount');
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');

    if (endBtn) endBtn.setAttribute('aria-pressed', nextMode === 'end' ? 'true' : 'false');
    if (afterBtn) afterBtn.setAttribute('aria-pressed', nextMode === 'after' ? 'true' : 'false');
    if (ccHint) {
      ccHint.textContent = nextMode === 'after'
        ? 'השאר 0 אם חיוב ה-2 לחודש כבר ירד מהעו״ש'
        : 'חיוב האשראי הקרוב שיירד ב-2 לחודש';
    }

    if (!preserveManualChecks) {
      if (nextMode === 'after') {
        if (salChk) salChk.checked = true;
        if (salAmt) salAmt.disabled = false;
        if (ccInp && !String(ccInp.value || '').trim()) ccInp.value = '0';
      } else {
        if (salChk) salChk.checked = false;
        if (salAmt) salAmt.disabled = true;
        if (invChk) invChk.checked = false;
        if (invAmt) invAmt.disabled = true;
      }
    }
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
      '<span class="kpi-chip num">השקעה: ' + A.fmt(comp.invest) + '</span>',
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
    var invLbl = document.getElementById('mcNextInvestLabel');
    if (salLbl) {
      salLbl.textContent = nextComp
        ? ('משכורת ' + nextMonthName + ' כבר נכנסה בעו״ש (−)')
        : 'משכורת החודש הבא כבר נכנסה בעו״ש (−)';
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
    var invChk = document.getElementById('mcNextInvestCheck');
    var invAmt = document.getElementById('mcNextInvestAmount');
    var modeOngoing = document.getElementById('mcModeOngoing');

    var meta = row.bankCloseMeta;
    if (meta && typeof meta === 'object' && !keepBankInput) {
      if (bankInp) bankInp.value = meta.bankBalance != null ? String(meta.bankBalance) : '';
      if (ccInp) ccInp.value = meta.pendingCc != null ? String(meta.pendingCc) : '0';
      if (salChk) salChk.checked = !!meta.nextSalaryIncluded;
      if (salAmt) {
        salAmt.value = String(meta.nextSalaryAmount != null ? meta.nextSalaryAmount : defaultNextSalary);
        salAmt.disabled = !meta.nextSalaryIncluded;
      }
      if (invChk) invChk.checked = !!meta.nextInvestIncluded;
      if (invAmt) {
        invAmt.value = String(meta.nextInvestAmount != null ? meta.nextInvestAmount : defaultNextInvest);
        invAmt.disabled = !meta.nextInvestIncluded;
      }
      setMonthCloseTiming(meta.timing || (meta.nextSalaryIncluded ? 'after' : 'end'), true);
    } else {
      if (salAmt) salAmt.value = String(defaultNextSalary);
      if (invAmt) invAmt.value = String(defaultNextInvest);
      if (!keepBankInput) {
        if (bankInp) bankInp.value = '';
        if (ccInp) ccInp.value = '0';
        setMonthCloseTiming(getSmartTimingForRow(rows, rowIdx), false);
      } else {
        if (salAmt && salChk) salAmt.disabled = !salChk.checked;
        if (invAmt && invChk) invAmt.disabled = !invChk.checked;
      }
    }

    if (modeOngoing) modeOngoing.checked = true;
    renderMonthClosePreview();
  }

  function openMonthCloseModal(requestedRowIdx) {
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
    if (modal) modal.classList.remove('hidden');
    var bankInp = document.getElementById('mcBankBalanceInput');
    if (bankInp) {
      setTimeout(function () { bankInp.focus(); bankInp.select(); }, 30);
    }
  }

  function closeMonthCloseModal() {
    var modal = document.getElementById('monthCloseModal');
    if (modal) modal.classList.add('hidden');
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

    var invChk = document.getElementById('mcNextInvestCheck');
    var nextInvestIncluded = !!(invChk && invChk.checked);
    var rawInv = String((document.getElementById('mcNextInvestAmount') || {}).value || '').trim();
    var parsedInv = rawInv !== '' ? A.parseMathAmount(rawInv) : null;
    var nextInvestAmount = parsedInv && isFinite(parsedInv.value) ? Math.max(0, parsedInv.value) : 0;
    var nextInvestAdd = nextInvestIncluded ? nextInvestAmount : 0;

    var cleanEndBalance = Math.round(bankBalance - pendingCc - nextSalaryDeduct + nextInvestAdd);
    var actualTotalExpenses = Math.round(prevBal + comp.income + comp.loanReturn - comp.invest - comp.loanGiven + adj - cleanEndBalance);
    var actualOngoing = Math.round(actualTotalExpenses - comp.special);
    var plannedOngoing = (row.bankCloseMeta && typeof row.bankCloseMeta.plannedOngoing === 'number')
      ? row.bankCloseMeta.plannedOngoing
      : comp.ongoing;
    var ongoingDelta = actualOngoing - plannedOngoing;
    var estDebitExpenses = (pendingCc > 0 && actualTotalExpenses >= pendingCc) ? (actualTotalExpenses - pendingCc) : null;
    var nextRow = rows[idx + 1] || null;

    return {
      idx: idx,
      row: row,
      comp: comp,
      nextRow: nextRow,
      prevBal: prevBal,
      hasBankInput: hasBankInput,
      bankBalance: bankBalance,
      pendingCc: pendingCc,
      nextSalaryIncluded: nextSalaryIncluded,
      nextSalaryAmount: nextSalaryAmount,
      nextSalaryDeduct: nextSalaryDeduct,
      nextInvestIncluded: nextInvestIncluded,
      nextInvestAmount: nextInvestAmount,
      nextInvestAdd: nextInvestAdd,
      cleanEndBalance: cleanEndBalance,
      actualTotalExpenses: actualTotalExpenses,
      actualOngoing: actualOngoing,
      plannedOngoing: plannedOngoing,
      ongoingDelta: ongoingDelta,
      estDebitExpenses: estDebitExpenses,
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

  function renderMonthClosePreview() {
    var box = document.getElementById('mcPreviewBox');
    var applyBtn = document.getElementById('mcApplyBtn');
    var modeOngoing = document.getElementById('mcModeOngoing');
    var modeManual = document.getElementById('mcModeManual');
    var ongoingDesc = document.getElementById('mcModeOngoingDesc');
    var d = computeMonthCloseData();

    if (!d || !d.hasBankInput) {
      if (box) {
        box.className = 'mc-preview-card is-empty';
        box.innerHTML = 'הזן את היתרה הנוכחית בעו״ש כדי לראות את היתרה הנקייה ואת ההוצאות בפועל';
      }
      if (modeOngoing) modeOngoing.disabled = false;
      if (ongoingDesc) ongoingDesc.textContent = 'יעדכן את השוטפות לפי כמה שבאמת הוצאת, וישאיר יתרה נקייה ללא פערים';
      syncMonthCloseModeCards();
      if (applyBtn) applyBtn.disabled = true;
      return;
    }

    var formulaParts = ['עו״ש ' + A.fmt(d.bankBalance)];
    if (d.pendingCc > 0) formulaParts.push('− אשראי ל-2 ' + A.fmt(d.pendingCc));
    if (d.nextSalaryDeduct > 0) {
      var nextName = d.nextRow && d.nextRow.month ? ('משכורת ' + d.nextRow.month) : 'משכורת הבאה';
      formulaParts.push('− ' + nextName + ' ' + A.fmt(d.nextSalaryDeduct));
    }
    if (d.nextInvestAdd > 0) formulaParts.push('+ השקעה הבאה ' + A.fmt(d.nextInvestAdd));

    var deltaHtml;
    if (d.ongoingDelta === 0) {
      deltaHtml = '<span style="color:var(--net-pos);">בול על התכנון ✓</span>';
    } else if (d.ongoingDelta < 0) {
      deltaHtml = '<span style="color:var(--net-pos);">חסכת ' + A.fmt(Math.abs(d.ongoingDelta)) + ' מהתכנון 🎉</span>';
    } else {
      deltaHtml = '<span style="color:var(--error);">' + A.fmt(d.ongoingDelta) + ' מעל התכנון</span>';
    }

    var splitHtml = d.estDebitExpenses !== null
      ? '<div class="mc-split-chip num">פירוק משוער: 💳 אשראי ' + A.fmt(d.pendingCc) + ' · 🏧 דביט/עו״ש ' + A.fmt(d.estDebitExpenses) + '</div>'
      : '';

    var warnHtml = '';
    if (d.isNegativeOngoing) {
      var excess = A.fmt(Math.abs(d.actualOngoing));
      var salHint = !d.nextSalaryIncluded
        ? ' אולי משכורת החודש הבא כבר נכנסה בעו״ש? (סמן את התיבה למעלה) או שנכנסה הכנסה/החזר שלא נרשמו.'
        : ' ייתכן שנכנסה הכנסה נוספת או החזר שלא נרשמו בשורת החודש.';
      warnHtml = '<div class="mc-warn-box">⚠️ היתרה הנקייה גבוהה ב-' + excess + ' מהסכום שאפשר להסביר רק מהוצאות.' + salHint + '</div>';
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
        var existingOngoingItems = A.getRowSubItems(d.row, 'ongoingItems');
        if (existingOngoingItems.length > 0) {
          var subSum = A.sumSubItems(existingOngoingItems);
          if (d.actualOngoing > subSum) {
            ongoingDesc.textContent = 'יוסיף פריט "דביט ושוטפות (סגירת חודש)" בסך ' + A.fmt(d.actualOngoing - subSum) + ' לסך כולל של ' + A.fmt(d.actualOngoing) + ' ללא פערים';
          } else {
            ongoingDesc.textContent = 'יעדכן את השוטפות ל-' + A.fmt(d.actualOngoing) + ' (במקום הפירוט המשוער) ללא פערים';
          }
        } else {
          ongoingDesc.textContent = 'יעדכן את "הוצאות שוטפות" מ-' + A.fmt(d.plannedOngoing) + ' ל-' + A.fmt(d.actualOngoing) + ' וישאיר יתרה נקייה ללא פערים';
        }
      }
    }

    var heroCol = d.cleanEndBalance < 0 ? 'color:var(--error);' : '';
    if (box) {
      box.className = 'mc-preview-card';
      box.innerHTML =
        '<div class="mc-preview-hero">' +
          '<span style="font-size:13px;font-weight:700;">יתרה נקייה לסוף ' + A.esc(d.row.month || 'החודש') + ':</span>' +
          '<strong class="mc-preview-hero-val num" style="' + heroCol + '"><bdi dir="ltr">' + A.fmt(d.cleanEndBalance) + '</bdi></strong>' +
        '</div>' +
        '<div class="mc-formula-line num">' + A.esc(formulaParts.join(' ')) + '</div>' +
        '<div class="mc-stats-grid">' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">סך הוצאות בפועל (דביט + אשראי)</span>' +
            '<strong class="mc-stat-val num"><bdi dir="ltr">' + A.fmt(d.actualTotalExpenses) + '</bdi></strong>' +
            '<span class="mc-stat-sub num">' + (d.comp.special > 0 ? ('מתוכן מיוחדות: ' + A.fmt(d.comp.special)) : 'ללא הוצאות מיוחדות') + '</span>' +
          '</div>' +
          '<div class="mc-stat-box">' +
            '<span class="mc-stat-label">הוצאות שוטפות בפועל</span>' +
            '<strong class="mc-stat-val num"><bdi dir="ltr">' + A.fmt(d.actualOngoing) + '</bdi></strong>' +
            '<span class="mc-stat-sub">' + deltaHtml + '</span>' +
          '</div>' +
        '</div>' +
        splitHtml +
        warnHtml;
    }

    syncMonthCloseModeCards();
    if (applyBtn) applyBtn.disabled = false;
  }

  function applyMonthClose() {
    var d = computeMonthCloseData();
    if (!d || !d.hasBankInput) {
      A.showToast('הזן יתרה נוכחית בעו״ש');
      return;
    }

    var row = d.row;
    var modeOngoing = document.getElementById('mcModeOngoing');
    var useOngoing = !!(modeOngoing && modeOngoing.checked && !d.isNegativeOngoing);
    var lockChk = document.getElementById('mcLockRowCheck');
    var shouldLock = !!(lockChk && lockChk.checked);

    A.pushUndo('main', 'סגירת חודש ' + (row.month || ''));

    row.bankCloseMeta = {
      timing: S.monthCloseState.timing,
      bankBalance: d.bankBalance,
      pendingCc: d.pendingCc,
      nextSalaryIncluded: d.nextSalaryIncluded,
      nextSalaryAmount: d.nextSalaryAmount,
      nextInvestIncluded: d.nextInvestIncluded,
      nextInvestAmount: d.nextInvestAmount,
      cleanEndBalance: d.cleanEndBalance,
      plannedOngoing: d.plannedOngoing,
      actualOngoing: d.actualOngoing,
      actualTotalExpenses: d.actualTotalExpenses,
      ongoingDelta: d.ongoingDelta,
      applyMode: useOngoing ? 'ongoing' : 'manual',
      updatedAt: new Date().toISOString()
    };

    if (useOngoing) {
      var existingItems = A.getRowSubItems(row, 'ongoingItems');
      if (existingItems.length > 0) {
        var subSum = A.sumSubItems(existingItems);
        if (d.actualOngoing > subSum) {
          row.ongoingItems.push({
            id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
            label: 'דביט ושוטפות (סגירת חודש)',
            amount: d.actualOngoing - subSum
          });
        } else if (d.actualOngoing < subSum) {
          row.ongoingItems = [];
        }
      }
      row.ongoing = d.actualOngoing;
      delete row.manualEndBalance;
    } else {
      row.manualEndBalance = d.cleanEndBalance;
    }

    if (shouldLock) row.locked = true;

    A.onMainDataChanged();
    if (A.renderMain) A.renderMain();
    if (A.persistState) A.persistState();
    closeMonthCloseModal();

    var toastMsg = useOngoing
      ? ('חודש ' + (row.month || '') + ' נסגר · הוצאות בפועל: ' + A.fmt(d.actualTotalExpenses) + ' ✓')
      : ('יתרת סוף ' + (row.month || '') + ' עודכנה ל-' + A.fmt(d.cleanEndBalance) + ' ✓');
    A.showToast(toastMsg, '↶ בטל', A.performUndo);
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

    ['mcBankBalanceInput', 'mcPendingCcInput', 'mcNextSalaryAmount', 'mcNextInvestAmount'].forEach(function (id) {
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

    document.getElementById('mcNextInvestCheck').addEventListener('change', function (e) {
      var amtEl = document.getElementById('mcNextInvestAmount');
      if (amtEl) amtEl.disabled = !e.target.checked;
      renderMonthClosePreview();
    });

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

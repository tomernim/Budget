(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== LOANS MANAGER (PER-SIDE SMART LOCKING) ====================
  function getLoanCtx(scope) {
    A.ensurePayloadIntegrity(S.appPayload);
    if (scope === 'main') {
      return {
        scope: 'main',
        prefix: 'main',
        rows: S.appPayload.mainData.v2Rows,
        loans: S.appPayload.mainData.v2Loans,
        isCollapsed: function () { return !!S.appPayload.mainData.v2LoansCollapsed; },
        setCollapsed: function (val) { S.appPayload.mainData.v2LoansCollapsed = !!val; }
      };
    }
    return {
      scope: 'simulator',
      prefix: 'sim',
      rows: S.appPayload.simulatorData.rows,
      loans: S.appPayload.simulatorData.loans,
      isCollapsed: function () { return !!S.appPayload.simulatorData.loansCollapsed; },
      setCollapsed: function (val) { S.appPayload.simulatorData.loansCollapsed = !!val; }
    };
  }

  function buildMonthOptionsHtml(rows, selectedId, includeNone, noneLabel, allowSelectedEvenIfLocked) {
    var html = '';
    if (includeNone) {
      html += '<option value=""' + (!selectedId ? ' selected' : '') + '>' + A.esc(noneLabel || 'ללא ניכוי מחודש') + '</option>';
    }
    rows.forEach(function (r) {
      var isSel = selectedId && r.id === selectedId;
      var dis = (r.locked && !(allowSelectedEvenIfLocked && isSel)) ? ' disabled' : '';
      html += '<option value="' + A.esc(r.id) + '"' + (isSel ? ' selected' : '') + dis + '>' + A.esc(r.month) + (r.locked ? ' (נעול)' : '') + '</option>';
    });
    return html;
  }

  var LOAN_INSTALLMENT_OPTIONS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24];

  function buildInstallmentsOptionsHtml(selectedCount) {
    var val = Math.min(24, Math.max(1, Math.round(Number(selectedCount) || 1)));
    var opts = LOAN_INSTALLMENT_OPTIONS.slice();
    if (opts.indexOf(val) === -1) {
      opts.push(val);
      opts.sort(function (a, b) { return a - b; });
    }
    return opts.map(function (n) {
      var lbl = n === 1 ? 'תשלום 1 (מלא)' : (n + ' תשלומים');
      return '<option value="' + n + '"' + (n === val ? ' selected' : '') + '>' + lbl + '</option>';
    }).join('');
  }

  function updateLoanFormDirectionLabels(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var dirEl = document.getElementById(p + 'LoanNewDirection');
    var giveLbl = document.getElementById(p + 'LoanNewGiveLabel');
    var retLbl = document.getElementById(p + 'LoanNewReturnLabel');
    var giveSel = document.getElementById(p + 'LoanNewGiveMonth');
    var isBorrowed = dirEl && dirEl.value === 'borrowed';
    if (giveLbl) {
      giveLbl.textContent = isBorrowed ? 'חודש קבלת ההלוואה (מתווסף)' : 'חודש מתן ההלוואה (מנוכה)';
    }
    if (retLbl) {
      retLbl.textContent = isBorrowed ? 'חודש התחלת ההחזר שלי' : 'חודש התחלת ההחזר אליי';
    }
    if (giveSel && giveSel.options.length > 0 && giveSel.options[0].value === '') {
      giveSel.options[0].textContent = isBorrowed ? 'ללא הוספה לחודש (כבר נכנס)' : 'ללא ניכוי מחודש (כבר ירד)';
    }
  }

  function renderLoansSection(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var body = document.getElementById(p + 'LoansBody');
    var toggleBtn = document.getElementById(p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn');
    var summaryEl = document.getElementById(p + 'LoansSummary');
    var listEl = document.getElementById(p + 'LoansList');
    var dirSel = document.getElementById(p + 'LoanNewDirection');
    var giveSel = document.getElementById(p + 'LoanNewGiveMonth');
    var retSel = document.getElementById(p + 'LoanNewReturnMonth');
    if (!body || !toggleBtn || !summaryEl || !listEl || !giveSel || !retSel) return;

    var collapsed = ctx.isCollapsed();
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var openLent = 0, openBorrowed = 0, openCount = 0, repaidCount = 0;
    ctx.loans.forEach(function (it) {
      var amt = Math.max(0, Number(it.amount) || 0);
      if (it.repaid) {
        repaidCount++;
      } else {
        openCount++;
        if (it.direction === 'borrowed') openBorrowed += amt;
        else openLent += amt;
      }
    });
    var pills = [];
    if (ctx.loans.length > 0) {
      if (openLent > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-in);">ממתין להחזר אליי: ' + A.fmt(openLent) + '</span>');
      }
      if (openBorrowed > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-out);">נותר לי להחזיר: ' + A.fmt(openBorrowed) + '</span>');
      }
      if (openCount === 0 && repaidCount > 0) {
        pills.push('<span class="note-tag" style="color:var(--net-pos);">✓ הכל הוחזר (' + repaidCount + ')</span>');
      } else {
        var cntText = openCount + ' פתוחות' + (repaidCount > 0 ? ' · ' + repaidCount + ' הוחזרו' : '');
        pills.push('<span class="note-tag">' + cntText + '</span>');
      }
    }
    summaryEl.innerHTML = pills.join('');

    var rowMap = {};
    var unlockedRows = [];
    ctx.rows.forEach(function (r) {
      rowMap[r.id] = r;
      if (!r.locked) unlockedRows.push(r);
    });

    var isNewBorrowed = dirSel && dirSel.value === 'borrowed';
    var curGive = giveSel.value;
    var giveValid = curGive === '' || (rowMap[curGive] && !rowMap[curGive].locked);
    if (!giveValid) curGive = '';
    var noneGiveLbl = isNewBorrowed ? 'ללא הוספה לחודש (כבר נכנס)' : 'ללא ניכוי מחודש (כבר ירד)';
    giveSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curGive, true, noneGiveLbl, false);

    var curRet = retSel.value;
    var retValid = curRet && rowMap[curRet] && !rowMap[curRet].locked;
    if (!retValid) {
      curRet = unlockedRows.length ? unlockedRows[Math.min(1, unlockedRows.length - 1)].id : '';
    }
    retSel.innerHTML = buildMonthOptionsHtml(ctx.rows, curRet, false, '', false);
    updateLoanFormDirectionLabels(scope);

    if (!ctx.loans.length) {
      listEl.innerHTML = '<div class="gn-empty">אין עדיין הלוואות. ניתן להוסיף הלוואה שנתת או הלוואה שלקחת, לפרוס החזר למספר תשלומים ולסמן כשהוחזרה.</div>';
      return;
    }

    listEl.innerHTML = ctx.loans.map(function (loan, idx) {
      var isBorrowed = loan.direction === 'borrowed';
      var isRepaid = !!loan.repaid;
      var instCount = Math.min(24, Math.max(1, Math.round(Number(loan.installments) || 1)));
      var sched = A.getLoanInstallmentSchedule(loan, ctx.rows);
      var gRow = loan.giveMonthId ? rowMap[loan.giveMonthId] : null;
      var rRow = loan.returnMonthId ? rowMap[loan.returnMonthId] : null;
      var giveLocked = !!(gRow && gRow.locked);
      var retLocked = sched.parts.some(function (part) { return part.locked; }) || !!(rRow && rRow.locked);
      var anyLocked = giveLocked || retLocked;
      var allLocked = (loan.giveMonthId ? giveLocked : true) && (loan.returnMonthId ? retLocked : true) && anyLocked;

      var amtTitle = anyLocked ? 'לא ניתן לשנות סכום כשחודש מקושר נעול (בטל נעילת החודש כדי לערוך)' : 'סכום הלוואה (ניתן להקליד גם חישוב)';
      var giveLabelText = isBorrowed ? 'חודש קבלה (+)' : 'חודש מתן (-)';
      var giveNoneText = isBorrowed ? 'ללא הוספה (כבר נכנס)' : 'ללא ניכוי (כבר ירד)';
      var retLabelText = isBorrowed ? (instCount > 1 ? 'החזר שלי החל מ-' : 'חודש החזר שלי (-)') : (instCount > 1 ? 'החזר אליי החל מ-' : 'חודש החזר אליי (+)');

      var repaidText = isRepaid
        ? (isBorrowed ? '✓ שולם' : '✓ הוחזר')
        : (isBorrowed ? 'סמן כשולם' : 'סמן כהוחזר');

      var metaPills = [];
      if (instCount > 1 && sched.parts.length > 0) {
        var firstM = sched.parts[0].month;
        var lastM = sched.parts[sched.parts.length - 1].month;
        var perMonthApprox = Math.round((Number(loan.amount) || 0) / instCount);
        var rangeTxt = sched.parts.length > 1 ? (firstM + ' ← ' + lastM) : firstM;
        metaPills.push('<span class="loan-schedule-pill num">📅 ' + instCount + ' תשלומים (~' + A.fmt(perMonthApprox) + '/ח׳) · ' + A.esc(rangeTxt) + '</span>');
        if (sched.scheduledCount < sched.totalCount) {
          var missing = sched.totalCount - sched.scheduledCount;
          var addMoreTxt = missing === 1 ? 'הוסף עוד חודש אחד בטבלה' : ('הוסף עוד ' + missing + ' חודשים בטבלה');
          metaPills.push('<span class="loan-schedule-pill is-warn">⚠️ נפרס על ' + sched.scheduledCount + ' מתוך ' + sched.totalCount + ' חודשים קיימים (' + addMoreTxt + ')</span>');
        }
      }

      var cardCls = 'loan-card' + (isBorrowed ? ' is-borrowed' : '') + (isRepaid ? ' is-repaid' : '');

      return '<div class="' + cardCls + '" data-loan-item="' + idx + '">' +
        '<div class="loan-card-top">' +
          '<select class="input loan-item-dir" data-loan-idx="' + idx + '" data-loan-field="direction" aria-label="סוג הלוואה" title="' + (anyLocked ? 'לא ניתן לשנות סוג הלוואה כשחודש מקושר נעול' : 'סוג הלוואה') + '"' + (anyLocked ? ' disabled' : '') + '>' +
            '<option value="lent"' + (!isBorrowed ? ' selected' : '') + '>📤 נתתי</option>' +
            '<option value="borrowed"' + (isBorrowed ? ' selected' : '') + '>📥 לקחתי</option>' +
          '</select>' +
          '<input class="input num loan-item-amount" type="text" inputmode="decimal" data-loan-math="1" data-loan-idx="' + idx + '" data-loan-field="amount" value="' + A.esc(loan.amount) + '" placeholder="סכום ₪" title="' + A.esc(amtTitle) + '"' + (anyLocked ? ' disabled' : '') + '/>' +
          '<input class="input loan-item-note" type="text" data-loan-idx="' + idx + '" data-loan-field="note" value="' + A.esc(loan.note || '') + '" placeholder="תיאור (למי / ממי / על מה)"' + (allLocked ? ' disabled' : '') + '/>' +
          '<button type="button" class="btn btn-outlined loan-repaid-btn' + (isRepaid ? ' is-repaid' : '') + '" data-loan-toggle-repaid="' + idx + '" aria-pressed="' + (isRepaid ? 'true' : 'false') + '" title="' + (isRepaid ? 'לחץ להחזרה לסטטוס פתוח' : 'סמן כהלוואה שהוחזרה (שומר על היסטוריית התזרים בטבלה)') + '">' + repaidText + '</button>' +
          (anyLocked
            ? '<span class="note-tag loan-item-end" title="' + A.esc(giveLocked && !retLocked ? 'חודש המתן/קבלה נעול — עדיין ניתן לעדכן תיאור, חודש החזר, תשלומים וסטטוס' : 'אחד החודשים המקושרים נעול') + '">🔒 ' + (allLocked ? 'נעול' : 'חלקי') + '</span>'
            : '<button type="button" class="btn loan-item-end" style="padding:6px 10px;" data-loan-del="' + idx + '" aria-label="מחק הלוואה" title="מחק הלוואה">✕</button>') +
        '</div>' +
        '<div class="loan-card-schedule">' +
          '<div class="loan-field loan-sched-give">' +
            '<label class="loan-field-label">' + giveLabelText + '</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="giveMonthId" aria-label="' + giveLabelText + '"' + (giveLocked ? ' disabled' : '') + '>' +
              buildMonthOptionsHtml(ctx.rows, loan.giveMonthId || '', true, giveNoneText, true) +
            '</select>' +
          '</div>' +
          '<div class="loan-field">' +
            '<label class="loan-field-label">' + retLabelText + '</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="returnMonthId" aria-label="' + retLabelText + '"' + (retLocked ? ' disabled' : '') + '>' +
              buildMonthOptionsHtml(ctx.rows, loan.returnMonthId || '', !loan.returnMonthId || !rRow, 'בחר חודש...', true) +
            '</select>' +
          '</div>' +
          '<div class="loan-field">' +
            '<label class="loan-field-label">פריסה לתשלומים</label>' +
            '<select class="input" data-loan-idx="' + idx + '" data-loan-field="installments" aria-label="מספר תשלומים"' + (retLocked ? ' disabled' : '') + '>' +
              buildInstallmentsOptionsHtml(instCount) +
            '</select>' +
          '</div>' +
        '</div>' +
        (metaPills.length ? '<div class="loan-card-meta">' + metaPills.join('') + '</div>' : '') +
      '</div>';
    }).join('');
  }

  function addLoanFromForm(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var dirEl = document.getElementById(p + 'LoanNewDirection');
    var amtEl = document.getElementById(p + 'LoanNewAmount');
    var noteEl = document.getElementById(p + 'LoanNewNote');
    var giveEl = document.getElementById(p + 'LoanNewGiveMonth');
    var retEl = document.getElementById(p + 'LoanNewReturnMonth');
    var instEl = document.getElementById(p + 'LoanNewInstallments');

    var direction = (dirEl && dirEl.value === 'borrowed') ? 'borrowed' : 'lent';
    var parsedAmt = A.parseMathAmount(amtEl.value);
    var amount = parsedAmt ? parsedAmt.value : 0;
    var returnMonthId = retEl.value;
    var giveMonthId = giveEl.value || '';
    var installments = Math.min(24, Math.max(1, Math.round(Number(instEl && instEl.value) || 1)));

    if (amount <= 0) {
      amtEl.focus();
      A.showToast('נא להזין סכום הלוואה תקין');
      return;
    }
    if (!returnMonthId) { retEl.focus(); return; }

    var rowMap = {};
    ctx.rows.forEach(function (r) { rowMap[r.id] = r; });
    if (giveMonthId && rowMap[giveMonthId] && rowMap[giveMonthId].locked) {
      A.showToast('החודש שנבחר נעול — בטל נעילה או בחר חודש אחר');
      return;
    }
    var candidate = { amount: amount, returnMonthId: returnMonthId, installments: installments };
    var candSched = A.getLoanInstallmentSchedule(candidate, ctx.rows);
    if ((rowMap[returnMonthId] && rowMap[returnMonthId].locked) || candSched.parts.some(function (pt) { return pt.locked; })) {
      A.showToast('אחד החודשים בפריסת התשלומים נעול — בחר חודש התחלה אחר');
      return;
    }

    A.pushUndo(scope, direction === 'borrowed' ? 'הוספת הלוואה שנלקחה' : 'הוספת הלוואה');
    ctx.loans.push({
      id: 'loan-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      direction: direction,
      amount: amount,
      note: noteEl.value.trim(),
      giveMonthId: giveMonthId,
      returnMonthId: returnMonthId,
      installments: installments,
      repaid: false
    });
    amtEl.value = '';
    noteEl.value = '';
    if (instEl) instEl.value = '1';
    if (scope === 'main') {
      A.onMainDataChanged();
      if (A.renderMain) A.renderMain();
    } else {
      S.appPayload.simulatorData.isCustomized = true;
      if (A.renderSimulator) A.renderSimulator();
    }
    if (A.persistState) A.persistState();
    var msg = direction === 'borrowed' ? 'הלוואה שנלקחה נוספה ✓' : 'הלוואה נוספה ✓';
    if (installments > 1) msg += ' (' + installments + ' תשלומים)';
    A.showToast(msg);
  }

  function setupLoanScopeHandlers(scope) {
    var ctx = getLoanCtx(scope);
    var p = ctx.prefix;
    var toggleBtnId = p === 'main' ? 'toggleMainLoansBtn' : 'toggleSimLoansBtn';
    var addBtnId = p + 'LoanAddBtn';
    var dirEl = document.getElementById(p + 'LoanNewDirection');
    var amtEl = document.getElementById(p + 'LoanNewAmount');
    var noteEl = document.getElementById(p + 'LoanNewNote');
    var giveEl = document.getElementById(p + 'LoanNewGiveMonth');
    var retEl = document.getElementById(p + 'LoanNewReturnMonth');
    var listEl = document.getElementById(p + 'LoansList');

    document.getElementById(toggleBtnId).addEventListener('click', function () {
      var c = getLoanCtx(scope);
      c.setCollapsed(!c.isCollapsed());
      renderLoansSection(scope);
      if (A.persistState) A.persistState();
    });

    if (dirEl) {
      dirEl.addEventListener('change', function () {
        updateLoanFormDirectionLabels(scope);
      });
    }

    giveEl.addEventListener('change', function () {
      if (!giveEl.value) return;
      if (retEl.value === giveEl.value) {
        var c = getLoanCtx(scope);
        var gIdx = -1;
        for (var i = 0; i < c.rows.length; i++) {
          if (c.rows[i].id === giveEl.value) { gIdx = i; break; }
        }
        if (gIdx >= 0) {
          for (var j = gIdx + 1; j < c.rows.length; j++) {
            if (!c.rows[j].locked) { retEl.value = c.rows[j].id; break; }
          }
        }
      }
    });

    document.getElementById(addBtnId).addEventListener('click', function () { addLoanFromForm(scope); });
    amtEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(scope); } });
    noteEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(scope); } });

    listEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.loanMath === '1') {
        e.preventDefault();
        e.target.blur();
      }
    });

    listEl.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || el.dataset.loanField == null) return;
      var c = getLoanCtx(scope);
      var idx = Number(el.dataset.loanIdx);
      var field = el.dataset.loanField;
      var loan = c.loans[idx];
      if (!loan) return;

      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      var curSched = A.getLoanInstallmentSchedule(loan, c.rows);
      var giveLocked = !!(loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked);
      var retLocked = curSched.parts.some(function (pt) { return pt.locked; }) || !!(loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked);

      if ((field === 'amount' || field === 'direction') && (giveLocked || retLocked)) { renderLoansSection(scope); return; }
      if (field === 'giveMonthId' && (giveLocked || (el.value && rowMap[el.value] && rowMap[el.value].locked))) { renderLoansSection(scope); return; }
      if (field === 'returnMonthId' || field === 'installments') {
        if (retLocked) { renderLoansSection(scope); return; }
        var nextRetId = field === 'returnMonthId' ? (el.value || '') : loan.returnMonthId;
        var nextInst = field === 'installments' ? Math.min(24, Math.max(1, Math.round(Number(el.value) || 1))) : (loan.installments || 1);
        var nextSched = A.getLoanInstallmentSchedule({ amount: loan.amount, returnMonthId: nextRetId, installments: nextInst }, c.rows);
        if ((nextRetId && rowMap[nextRetId] && rowMap[nextRetId].locked) || nextSched.parts.some(function (pt) { return pt.locked; })) {
          renderLoansSection(scope);
          A.showToast('אחד החודשים בפריסת התשלומים נעול');
          return;
        }
      }
      if (field === 'note' && giveLocked && retLocked) { renderLoansSection(scope); return; }

      var calcToast = null;
      if (field === 'amount') {
        var parsed = A.parseMathAmount(el.value);
        if (!parsed || parsed.value < 0) {
          renderLoansSection(scope);
          A.showToast('סכום הלוואה לא תקין');
          return;
        }
        A.pushUndo(scope, 'עריכת הלוואה');
        loan.amount = parsed.value;
        if (parsed.wasExpression) calcToast = 'חושב: ' + A.fmt(parsed.value);
      } else {
        A.pushUndo(scope, 'עריכת הלוואה');
        if (field === 'direction') loan.direction = el.value === 'borrowed' ? 'borrowed' : 'lent';
        else if (field === 'note') loan.note = el.value;
        else if (field === 'giveMonthId') loan.giveMonthId = el.value || '';
        else if (field === 'returnMonthId') loan.returnMonthId = el.value || '';
        else if (field === 'installments') loan.installments = Math.min(24, Math.max(1, Math.round(Number(el.value) || 1)));
      }

      if (scope === 'main') {
        A.onMainDataChanged();
        if (A.renderMain) A.renderMain();
      } else {
        S.appPayload.simulatorData.isCustomized = true;
        if (A.renderSimulator) A.renderSimulator();
      }
      if (A.persistState) A.persistState();
      if (calcToast) A.showToast(calcToast);
    });

    listEl.addEventListener('click', function (e) {
      var repaidBtn = e.target.closest ? e.target.closest('[data-loan-toggle-repaid]') : null;
      if (repaidBtn) {
        var cRep = getLoanCtx(scope);
        var rIdx = Number(repaidBtn.dataset.loanToggleRepaid);
        var rLoan = cRep.loans[rIdx];
        if (!rLoan) return;
        A.pushUndo(scope, rLoan.repaid ? 'החזרת הלוואה לסטטוס פתוח' : 'סימון הלוואה כהוחזרה');
        rLoan.repaid = !rLoan.repaid;
        renderLoansSection(scope);
        if (A.persistState) A.persistState();
        var doneLbl = rLoan.direction === 'borrowed' ? 'סומן כשולם ✓' : 'סומן כהוחזר ✓';
        A.showToast(rLoan.repaid ? doneLbl : 'הוחזר לסטטוס פתוח');
        return;
      }

      var btn = e.target.closest ? e.target.closest('[data-loan-del]') : null;
      if (!btn) return;
      var c = getLoanCtx(scope);
      var idx = Number(btn.dataset.loanDel);
      var loan = c.loans[idx];
      if (!loan) return;
      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      var sched = A.getLoanInstallmentSchedule(loan, c.rows);
      if ((loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked) ||
          (loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked) ||
          sched.parts.some(function (pt) { return pt.locked; })) {
        return;
      }
      A.pushUndo(scope, 'מחיקת הלוואה');
      c.loans.splice(idx, 1);
      if (scope === 'main') {
        A.onMainDataChanged();
        if (A.renderMain) A.renderMain();
      } else {
        S.appPayload.simulatorData.isCustomized = true;
        if (A.renderSimulator) A.renderSimulator();
      }
      if (A.persistState) A.persistState();
      A.showToast('ההלוואה נמחקה', '↶ בטל', A.performUndo);
    });
  }

  A.renderLoansSection = renderLoansSection;
  A.setupLoanScopeHandlers = setupLoanScopeHandlers;
})();

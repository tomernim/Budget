(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== LOANS MANAGER (PER-SIDE SMART LOCKING) ====================
  function getLoanCtx() {
    A.ensurePayloadIntegrity(S.appPayload);
    return {
      scope: 'main',
      prefix: 'main',
      rows: S.appPayload.mainData.v2Rows,
      loans: S.appPayload.mainData.v2Loans,
      isCollapsed: function () { return !!S.appPayload.mainData.v2LoansCollapsed; },
      setCollapsed: function (val) { S.appPayload.mainData.v2LoansCollapsed = !!val; }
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

  function findRowIdxById(rows, id) {
    if (!id) return -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].id === id) return i;
    }
    return -1;
  }

  function updateLoanFormDirectionLabels() {
    var dirEl = document.getElementById('mainLoanNewDirection');
    var giveLbl = document.getElementById('mainLoanNewGiveLabel');
    var retLbl = document.getElementById('mainLoanNewReturnLabel');
    var giveSel = document.getElementById('mainLoanNewGiveMonth');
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

  function renderLoansSection() {
    var ctx = getLoanCtx();
    var body = document.getElementById('mainLoansBody');
    var emptyEl = document.getElementById('mainLoansEmpty');
    var toggleBtn = document.getElementById('toggleMainLoansBtn');
    var summaryEl = document.getElementById('mainLoansSummary');
    var listEl = document.getElementById('mainLoansList');
    var dirSel = document.getElementById('mainLoanNewDirection');
    var giveSel = document.getElementById('mainLoanNewGiveMonth');
    var retSel = document.getElementById('mainLoanNewReturnMonth');
    if (!body || !toggleBtn || !summaryEl || !listEl || !giveSel || !retSel) return;

    var hasLoans = ctx.loans.length > 0;
    var showCompactEmpty = !hasLoans && !S.loansFormOpen;

    if (emptyEl) emptyEl.classList.toggle('hidden', !showCompactEmpty);
    if (showCompactEmpty) {
      body.classList.add('hidden');
      toggleBtn.classList.add('hidden');
      summaryEl.classList.add('hidden');
      summaryEl.innerHTML = '';
      listEl.innerHTML = '';
      return;
    }

    toggleBtn.classList.remove('hidden');
    var collapsed = hasLoans ? ctx.isCollapsed() : false;
    body.classList.toggle('hidden', collapsed);
    var chevIcon = A.ICONS ? '<span class="icon icon-xs">' + (collapsed ? A.ICONS.chevronDown : A.ICONS.chevronUp) + '</span>' : '';
    toggleBtn.innerHTML = !hasLoans ? 'סגור' : ('<span>' + (collapsed ? 'הצג' : 'הסתר') + '</span>' + chevIcon);
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    var openLent = 0, openBorrowed = 0, openCount = 0, repaidCount = 0;
    ctx.loans.forEach(function (it) {
      var amt = Math.max(0, Number(it.amount) || 0);
      if (amt <= 0) return;
      if (it.repaid) {
        repaidCount++;
      } else {
        openCount++;
        if (it.direction === 'borrowed') openBorrowed += amt;
        else openLent += amt;
      }
    });

    // Header summary tags: shown ONLY when collapsed
    summaryEl.classList.toggle('hidden', !collapsed);
    if (collapsed) {
      var pills = [];
      if (openLent > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-in);">ממתין להחזר אליי: ' + A.fmt(openLent) + '</span>');
      }
      if (openBorrowed > 0) {
        pills.push('<span class="note-tag num" style="color:var(--c-loan-out);">נותר לי להחזיר: ' + A.fmt(openBorrowed) + '</span>');
      }
      if (openCount > 0) pills.push('<span class="note-tag">' + openCount + ' פתוחות</span>');
      else if (repaidCount > 0) pills.push('<span class="note-tag">' + repaidCount + ' הוחזרו</span>');
      summaryEl.innerHTML = pills.join('');
    } else {
      summaryEl.innerHTML = '';
    }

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
    updateLoanFormDirectionLabels();

    if (!hasLoans) {
      listEl.innerHTML = '';
      return;
    }

    var lockIconHtml = A.ICONS ? '<span class="icon icon-xs">' + A.ICONS.lock + '</span>' : '';

    function renderLoanCard(loan, idx) {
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
        ? (isBorrowed ? 'שולם' : 'הוחזר')
        : (isBorrowed ? 'סמן כשולם' : 'סמן כהוחזר');

      var metaPills = [];
      if (instCount > 1 && sched.parts.length > 0) {
        var firstM = sched.parts[0].month;
        var lastM = sched.parts[sched.parts.length - 1].month;
        var perMonthApprox = Math.round((Number(loan.amount) || 0) / instCount);
        var rangeTxt = sched.parts.length > 1 ? (firstM + ' עד ' + lastM) : firstM;
        metaPills.push('<span class="muted num">' + instCount + ' תשלומים (~' + A.fmt(perMonthApprox) + '/ח׳)</span>');
        metaPills.push('<span class="muted">' + A.esc(rangeTxt) + '</span>');
        if (sched.scheduledCount < sched.totalCount) {
          var missing = sched.totalCount - sched.scheduledCount;
          var addMoreTxt = missing === 1 ? 'הוסף עוד חודש אחד בטבלה' : ('הוסף עוד ' + missing + ' חודשים בטבלה');
          metaPills.push('<span class="loan-schedule-pill is-warn">נפרס על ' + sched.scheduledCount + ' מתוך ' + sched.totalCount + ' חודשים קיימים (' + addMoreTxt + ')</span>');
        }
      }

      var cardCls = 'loan-card' + (isBorrowed ? ' is-borrowed' : '') + (isRepaid ? ' is-repaid' : '');

      return '<div class="' + cardCls + '" data-loan-item="' + idx + '">' +
        '<div class="loan-card-top">' +
          '<select class="input loan-item-dir" data-loan-idx="' + idx + '" data-loan-field="direction" aria-label="סוג הלוואה" title="' + (anyLocked ? 'לא ניתן לשנות סוג הלוואה כשחודש מקושר נעול' : 'סוג הלוואה') + '"' + (anyLocked ? ' disabled' : '') + '>' +
            '<option value="lent"' + (!isBorrowed ? ' selected' : '') + '>נתתי</option>' +
            '<option value="borrowed"' + (isBorrowed ? ' selected' : '') + '>לקחתי</option>' +
          '</select>' +
          '<input class="input num loan-item-amount" dir="ltr" type="text" inputmode="decimal" data-loan-math="1" data-loan-idx="' + idx + '" data-loan-field="amount" value="' + A.esc(loan.amount) + '" placeholder="סכום ₪" aria-label="סכום הלוואה בשקלים" title="' + A.esc(amtTitle) + '"' + (anyLocked ? ' disabled' : '') + '/>' +
          '<input class="input loan-item-note" type="text" data-loan-idx="' + idx + '" data-loan-field="note" value="' + A.esc(loan.note || '') + '" placeholder="תיאור (למי / ממי / על מה)" aria-label="תיאור הלוואה"' + (allLocked ? ' disabled' : '') + '/>' +
          '<button type="button" class="btn btn-outlined loan-repaid-btn' + (isRepaid ? ' is-repaid' : '') + '" data-loan-toggle-repaid="' + idx + '" aria-pressed="' + (isRepaid ? 'true' : 'false') + '" title="' + (isRepaid ? 'לחץ להחזרה לסטטוס פתוח' : 'סמן כהלוואה שהוחזרה (שומר על היסטוריית התזרים בטבלה)') + '">' + repaidText + '</button>' +
          (anyLocked
            ? '<span class="note-tag loan-item-end" title="' + A.esc(giveLocked && !retLocked ? 'חודש המתן/קבלה נעול — עדיין ניתן לעדכן תיאור, חודש החזר, תשלומים וסטטוס' : 'אחד החודשים המקושרים נעול') + '">' + lockIconHtml + (allLocked ? 'נעול' : 'חלקי') + '</span>'
            : '<button type="button" class="btn btn-outlined loan-del-btn loan-item-end" data-loan-del="' + idx + '" aria-label="מחק הלוואה" title="מחק הלוואה">✕</button>') +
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
    }

    var openEntries = [];
    var repaidEntries = [];
    ctx.loans.forEach(function (loan, idx) {
      if (loan.repaid) repaidEntries.push({ loan: loan, idx: idx });
      else openEntries.push({ loan: loan, idx: idx });
    });

    var outHtml = openEntries.map(function (e) { return renderLoanCard(e.loan, e.idx); }).join('');
    if (repaidEntries.length > 0) {
      outHtml += '<div class="list-toggle-bar">' +
        (!openEntries.length ? '<span class="muted">אין הלוואות פתוחות</span>' : '') +
        '<button type="button" class="btn btn-outlined" data-toggle-repaid-loans="1">' +
          (S.showRepaidLoans ? ('הסתר הלוואות שהוחזרו (' + repaidEntries.length + ')') : ('הצג הלוואות שהוחזרו (' + repaidEntries.length + ')')) +
        '</button>' +
      '</div>';
      if (S.showRepaidLoans) {
        outHtml += repaidEntries.map(function (e) { return renderLoanCard(e.loan, e.idx); }).join('');
      }
    }
    listEl.innerHTML = outHtml;
  }

  var loanAdding = false;

  function setLoanFormError(msg) {
    var box = document.getElementById('loanFormErrorBox');
    if (!box) return;
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  function saveLoanFormDraft() {
    if (!A.saveFormDraft) return;
    var dirEl = document.getElementById('mainLoanNewDirection');
    var amtEl = document.getElementById('mainLoanNewAmount');
    var noteEl = document.getElementById('mainLoanNewNote');
    var instEl = document.getElementById('mainLoanNewInstallments');
    A.saveFormDraft('loanAdd', {
      direction: dirEl ? dirEl.value : 'lent',
      amount: amtEl ? amtEl.value : '',
      note: noteEl ? noteEl.value : '',
      installments: instEl ? instEl.value : '1'
    });
  }

  function addLoanFromForm() {
    if (loanAdding) return;
    var ctx = getLoanCtx();
    var dirEl = document.getElementById('mainLoanNewDirection');
    var amtEl = document.getElementById('mainLoanNewAmount');
    var noteEl = document.getElementById('mainLoanNewNote');
    var giveEl = document.getElementById('mainLoanNewGiveMonth');
    var retEl = document.getElementById('mainLoanNewReturnMonth');
    var instEl = document.getElementById('mainLoanNewInstallments');
    var addBtn = document.getElementById('mainLoanAddBtn');

    var direction = (dirEl && dirEl.value === 'borrowed') ? 'borrowed' : 'lent';
    var parsedAmt = A.parseMathAmount(amtEl.value);
    var amount = parsedAmt ? parsedAmt.value : 0;
    var returnMonthId = retEl.value;
    var giveMonthId = giveEl.value || '';
    var installments = Math.min(24, Math.max(1, Math.round(Number(instEl && instEl.value) || 1)));

    if (amount <= 0) {
      setLoanFormError('נא להזין סכום הלוואה תקין הגדול מ-0 (לדוגמה: 1500).');
      amtEl.focus();
      A.showToast('נא להזין סכום הלוואה תקין (גדול מ-0)');
      return;
    }
    if (!returnMonthId) {
      setLoanFormError('אין חודש פתוח להחזר — בטל נעילה של חודש או הוסף חודש בטבלה.');
      retEl.focus();
      A.showToast('אין חודש פתוח להחזר — בטל נעילה של חודש או הוסף חודש בטבלה');
      return;
    }

    var rowMap = {};
    ctx.rows.forEach(function (r) { rowMap[r.id] = r; });
    if (giveMonthId && rowMap[giveMonthId] && rowMap[giveMonthId].locked) {
      setLoanFormError('החודש שנבחר נעול — בטל נעילה או בחר חודש פתוח אחר.');
      A.showToast('החודש שנבחר נעול — בטל נעילה או בחר חודש אחר');
      return;
    }
    var gIdx = findRowIdxById(ctx.rows, giveMonthId);
    var rIdx = findRowIdxById(ctx.rows, returnMonthId);
    if (gIdx >= 0 && rIdx >= 0 && rIdx < gIdx) {
      setLoanFormError('חודש ההחזר לא יכול להיות לפני חודש המתן/קבלה.');
      retEl.focus();
      A.showToast('חודש ההחזר לא יכול להיות לפני חודש המתן/קבלה');
      return;
    }

    var candidate = { amount: amount, returnMonthId: returnMonthId, installments: installments };
    var candSched = A.getLoanInstallmentSchedule(candidate, ctx.rows);
    if ((rowMap[returnMonthId] && rowMap[returnMonthId].locked) || candSched.parts.some(function (pt) { return pt.locked; })) {
      setLoanFormError('אחד החודשים בפריסת התשלומים נעול — בחר חודש התחלה אחר.');
      A.showToast('אחד החודשים בפריסת התשלומים נעול — בחר חודש התחלה אחר');
      return;
    }

    loanAdding = true;
    if (addBtn) addBtn.disabled = true;
    try {
      setLoanFormError('');
      A.pushUndo('main', direction === 'borrowed' ? 'הוספת הלוואה שנלקחה' : 'הוספת הלוואה');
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
      if (A.clearFormDraft) A.clearFormDraft('loanAdd');
      S.loansFormOpen = false;
      A.onMainDataChanged();
      if (A.renderMain) A.renderMain();
      if (A.persistState) A.persistState();
      var msg = direction === 'borrowed' ? 'הלוואה שנלקחה נוספה' : 'הלוואה נוספה';
      if (installments > 1) msg += ' (' + installments + ' תשלומים)';
      A.showToast(msg);
    } finally {
      setTimeout(function () {
        loanAdding = false;
        if (addBtn) addBtn.disabled = false;
      }, 250);
    }
  }

  function setupLoanScopeHandlers() {
    var toggleBtn = document.getElementById('toggleMainLoansBtn');
    var showFormBtn = document.getElementById('mainLoansShowFormBtn');
    var addBtn = document.getElementById('mainLoanAddBtn');
    var dirEl = document.getElementById('mainLoanNewDirection');
    var amtEl = document.getElementById('mainLoanNewAmount');
    var noteEl = document.getElementById('mainLoanNewNote');
    var giveEl = document.getElementById('mainLoanNewGiveMonth');
    var retEl = document.getElementById('mainLoanNewReturnMonth');
    var listEl = document.getElementById('mainLoansList');
    if (!toggleBtn || !addBtn || !listEl) return;

    if (showFormBtn) {
      showFormBtn.addEventListener('click', function () {
        var c = getLoanCtx();
        S.loansFormOpen = true;
        c.setCollapsed(false);
        renderLoansSection();
        if (amtEl) amtEl.focus();
      });
    }

    function toggleLoansCard() {
      var c = getLoanCtx();
      if (!c.loans.length) {
        S.loansFormOpen = !S.loansFormOpen;
        renderLoansSection();
        return;
      }
      c.setCollapsed(!c.isCollapsed());
      renderLoansSection();
      if (A.persistState) A.persistState();
    }

    toggleBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleLoansCard();
    });

    var loansHeader = document.querySelector('#mainLoansCard [data-collapse-card="loans"]');
    if (loansHeader) {
      loansHeader.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('button, a, input, select')) return;
        toggleLoansCard();
      });
    }

    if (dirEl) {
      dirEl.addEventListener('change', function () {
        updateLoanFormDirectionLabels();
      });
    }

    giveEl.addEventListener('change', function () {
      if (!giveEl.value) return;
      var c = getLoanCtx();
      var gIdx = findRowIdxById(c.rows, giveEl.value);
      var rIdx = findRowIdxById(c.rows, retEl.value);
      if (gIdx >= 0 && (rIdx < 0 || rIdx <= gIdx)) {
        for (var j = gIdx + 1; j < c.rows.length; j++) {
          if (!c.rows[j].locked) { retEl.value = c.rows[j].id; break; }
        }
      }
    });

    var loanDraft = A.loadFormDraft ? A.loadFormDraft('loanAdd') : null;
    if (loanDraft && typeof loanDraft === 'object') {
      if (dirEl && (loanDraft.direction === 'lent' || loanDraft.direction === 'borrowed')) dirEl.value = loanDraft.direction;
      if (amtEl && loanDraft.amount) amtEl.value = loanDraft.amount;
      if (noteEl && loanDraft.note) noteEl.value = loanDraft.note;
      var instRestore = document.getElementById('mainLoanNewInstallments');
      if (instRestore && loanDraft.installments) instRestore.value = loanDraft.installments;
    }

    [dirEl, amtEl, noteEl, document.getElementById('mainLoanNewInstallments')].forEach(function (inp) {
      if (!inp) return;
      inp.addEventListener('input', function () {
        setLoanFormError('');
        saveLoanFormDraft();
      });
      inp.addEventListener('change', function () {
        setLoanFormError('');
        saveLoanFormDraft();
      });
    });

    addBtn.addEventListener('click', function () { addLoanFromForm(); });
    amtEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(); } });
    noteEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLoanFromForm(); } });

    listEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.loanMath === '1') {
        e.preventDefault();
        e.target.blur();
      }
    });

    listEl.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || el.dataset.loanField == null) return;
      var c = getLoanCtx();
      var idx = Number(el.dataset.loanIdx);
      var field = el.dataset.loanField;
      var loan = c.loans[idx];
      if (!loan) return;

      var rowMap = {};
      c.rows.forEach(function (r) { rowMap[r.id] = r; });
      var curSched = A.getLoanInstallmentSchedule(loan, c.rows);
      var giveLocked = !!(loan.giveMonthId && rowMap[loan.giveMonthId] && rowMap[loan.giveMonthId].locked);
      var retLocked = curSched.parts.some(function (pt) { return pt.locked; }) || !!(loan.returnMonthId && rowMap[loan.returnMonthId] && rowMap[loan.returnMonthId].locked);
      var anyLocked = giveLocked || retLocked;
      var allLocked = (loan.giveMonthId ? giveLocked : true) && (loan.returnMonthId ? retLocked : true) && anyLocked;

      if ((field === 'amount' || field === 'direction') && anyLocked) { renderLoansSection(); return; }
      if (field === 'giveMonthId') {
        if (giveLocked || (el.value && rowMap[el.value] && rowMap[el.value].locked)) { renderLoansSection(); return; }
        var newGIdx = findRowIdxById(c.rows, el.value);
        var curRIdx = findRowIdxById(c.rows, loan.returnMonthId);
        if (newGIdx >= 0 && curRIdx >= 0 && curRIdx < newGIdx) {
          renderLoansSection();
          A.showToast('חודש המתן/קבלה לא יכול להיות אחרי חודש ההחזר');
          return;
        }
      }
      if (field === 'returnMonthId' || field === 'installments') {
        if (retLocked) { renderLoansSection(); return; }
        var nextRetId = field === 'returnMonthId' ? (el.value || '') : loan.returnMonthId;
        var nextInst = field === 'installments' ? Math.min(24, Math.max(1, Math.round(Number(el.value) || 1))) : (loan.installments || 1);
        var curGIdx = findRowIdxById(c.rows, loan.giveMonthId);
        var newRIdx = findRowIdxById(c.rows, nextRetId);
        if (curGIdx >= 0 && newRIdx >= 0 && newRIdx < curGIdx) {
          renderLoansSection();
          A.showToast('חודש ההחזר לא יכול להיות לפני חודש המתן/קבלה');
          return;
        }
        var nextSched = A.getLoanInstallmentSchedule({ amount: loan.amount, returnMonthId: nextRetId, installments: nextInst }, c.rows);
        if ((nextRetId && rowMap[nextRetId] && rowMap[nextRetId].locked) || nextSched.parts.some(function (pt) { return pt.locked; })) {
          renderLoansSection();
          A.showToast('אחד החודשים בפריסת התשלומים נעול');
          return;
        }
      }
      if (field === 'note' && allLocked) { renderLoansSection(); return; }

      var calcToast = null;
      if (field === 'amount') {
        var parsed = A.parseMathAmount(el.value);
        if (!parsed || parsed.value <= 0) {
          renderLoansSection();
          A.showToast('סכום הלוואה חייב להיות גדול מ-0');
          return;
        }
        A.pushUndo('main', 'עריכת הלוואה');
        loan.amount = parsed.value;
        if (parsed.wasExpression) calcToast = 'חושב: ' + A.fmt(parsed.value);
      } else {
        A.pushUndo('main', 'עריכת הלוואה');
        if (field === 'direction') loan.direction = el.value === 'borrowed' ? 'borrowed' : 'lent';
        else if (field === 'note') loan.note = el.value;
        else if (field === 'giveMonthId') loan.giveMonthId = el.value || '';
        else if (field === 'returnMonthId') loan.returnMonthId = el.value || '';
        else if (field === 'installments') loan.installments = Math.min(24, Math.max(1, Math.round(Number(el.value) || 1)));
      }

      A.onMainDataChanged();
      if (A.renderMain) A.renderMain();
      if (A.persistState) A.persistState();
      if (calcToast) A.showToast(calcToast);
    });

    listEl.addEventListener('click', function (e) {
      var toggleRepaid = e.target.closest ? e.target.closest('[data-toggle-repaid-loans]') : null;
      if (toggleRepaid) {
        S.showRepaidLoans = !S.showRepaidLoans;
        renderLoansSection();
        return;
      }

      var repaidBtn = e.target.closest ? e.target.closest('[data-loan-toggle-repaid]') : null;
      if (repaidBtn) {
        var cRep = getLoanCtx();
        var rIdx = Number(repaidBtn.dataset.loanToggleRepaid);
        var rLoan = cRep.loans[rIdx];
        if (!rLoan) return;
        A.pushUndo('main', rLoan.repaid ? 'החזרת הלוואה לסטטוס פתוח' : 'סימון הלוואה כהוחזרה');
        rLoan.repaid = !rLoan.repaid;
        A.onMainDataChanged();
        if (A.renderMain) A.renderMain();
        else renderLoansSection();
        if (A.persistState) A.persistState();
        var doneLbl = rLoan.direction === 'borrowed' ? 'סומן כשולם' : 'סומן כהוחזר';
        A.showToast(rLoan.repaid ? doneLbl : 'הוחזר לסטטוס פתוח', 'בטל', A.performUndo);
        return;
      }

      var btn = e.target.closest ? e.target.closest('[data-loan-del]') : null;
      if (!btn) return;
      var c = getLoanCtx();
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
      A.pushUndo('main', 'מחיקת הלוואה');
      c.loans.splice(idx, 1);
      if (!c.loans.length) S.loansFormOpen = false;
      A.onMainDataChanged();
      if (A.renderMain) A.renderMain();
      if (A.persistState) A.persistState();
      A.showToast('ההלוואה נמחקה', 'בטל', A.performUndo);
    });
  }

  A.renderLoansSection = renderLoansSection;
  A.setupLoanScopeHandlers = setupLoanScopeHandlers;
})();

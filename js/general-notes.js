(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== GENERAL NOTES & UNSCHEDULED ITEMS ====================
  function getGeneralNoteDot(kind) {
    if (kind === 'income') return 'var(--c1)';
    if (kind === 'expense') return 'var(--c3)';
    return 'var(--primary)';
  }

  function computeGeneralNotesWhatIf() {
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
    var pricedCount = 0, includedCount = 0, incCount = 0, expCount = 0;
    var pendingInc = 0, pendingExp = 0, totalPendingInc = 0, totalPendingExp = 0;
    gn.items.forEach(function (it, idx) {
      if (!it.id) it.id = 'gn-' + idx + '-' + Date.now();
      var amt = Math.max(0, Math.round(Number(it.amount) || 0));
      if (amt > 0 && (it.kind === 'income' || it.kind === 'expense')) {
        pricedCount++;
        if (it.kind === 'income') totalPendingInc += amt;
        else totalPendingExp += amt;
        if (!S.gnWhatIfExcluded[it.id]) {
          includedCount++;
          if (it.kind === 'income') {
            pendingInc += amt;
            incCount++;
          } else {
            pendingExp += amt;
            expCount++;
          }
        }
      }
    });
    return {
      pricedCount: pricedCount,
      includedCount: includedCount,
      incCount: incCount,
      expCount: expCount,
      pendingInc: pendingInc,
      pendingExp: pendingExp,
      netImpact: pendingInc - pendingExp,
      totalPendingInc: totalPendingInc,
      totalPendingExp: totalPendingExp
    };
  }

  function renderGeneralNotesWhatIfBanner() {
    var banner = document.getElementById('gnWhatIfBanner');
    var toggleBtn = document.getElementById('gnWhatIfToggleBtn');
    if (!banner || !toggleBtn) return;

    var wi = computeGeneralNotesWhatIf();
    var hasPriced = wi.pricedCount > 0;
    toggleBtn.classList.toggle('hidden', !hasPriced);
    var active = S.gnWhatIfEnabled && hasPriced;
    toggleBtn.classList.toggle('is-active', active);
    toggleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    toggleBtn.textContent = active ? 'מצב "מה אם" פעיל' : 'מה אם הכל יקרה?';

    if (!active) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }

    var curBal = S.lastMainEndBalance;
    var tabLbl = 'בתקציב';
    var projBal = Math.round(curBal + wi.netImpact);
    var projColor = projBal < 0 ? 'var(--error)' : 'var(--net-pos)';

    banner.classList.remove('hidden');
    banner.innerHTML =
      '<div class="gn-whatif-head">' +
        '<div class="gn-whatif-title">תצוגת "מה אם" — אם ' + (wi.includedCount === wi.pricedCount ? 'כל הפריטים האפשריים' : (wi.includedCount + ' מתוך ' + wi.pricedCount + ' פריטים')) + ' יקרו</div>' +
        '<button type="button" class="btn btn-outlined gn-mini-btn" data-gn-whatif-close="1">כבה תצוגה ✕</button>' +
      '</div>' +
      '<div class="gn-whatif-grid">' +
        '<div class="gn-whatif-stat"><span>יתרה נוכחית (' + tabLbl + ')</span><strong class="num"><bdi dir="ltr">' + A.fmt(curBal) + '</bdi></strong></div>' +
        '<div class="gn-whatif-stat"><span>הכנסות אפשריות (' + wi.incCount + ')</span><strong class="num" style="color:var(--net-pos);">' + (wi.pendingInc > 0 ? A.fmtSigned(wi.pendingInc) : '<bdi dir="ltr">' + A.fmt(0) + '</bdi>') + '</strong></div>' +
        '<div class="gn-whatif-stat"><span>הוצאות אפשריות (' + wi.expCount + ')</span><strong class="num" style="color:var(--error);">' + (wi.pendingExp > 0 ? A.fmtSigned(-wi.pendingExp) : '<bdi dir="ltr">' + A.fmt(0) + '</bdi>') + '</strong></div>' +
        '<div class="gn-whatif-stat is-highlight"><span>יתרה משוערת בתרחיש זה</span><strong class="num" style="color:' + projColor + ';"><bdi dir="ltr">' + A.fmt(projBal) + '</bdi></strong><span style="font-size:10px;">שינוי נטו: ' + A.fmtSigned(wi.netImpact) + '</span></div>' +
      '</div>';
  }

  function renderGeneralNotesSummary() {
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
    var summaryEl = document.getElementById('generalNotesSummary');
    if (!summaryEl) return;
    var hasContent = gn.items.length > 0 || !!(gn.freeText && gn.freeText.trim());
    var isCollapsed = !!(hasContent && gn.collapsed);
    summaryEl.classList.toggle('hidden', !isCollapsed);
    if (isCollapsed) {
      var wi = computeGeneralNotesWhatIf();
      var pills = [];
      if (wi.totalPendingInc > 0) {
        pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c1);"></span>הכנסות אפשריות: ~' + A.fmt(wi.totalPendingInc) + '</span>');
      }
      if (wi.totalPendingExp > 0) {
        pills.push('<span class="note-tag"><span class="dot" style="width:7px;height:7px;background:var(--c3);"></span>הוצאות אפשריות: ~' + A.fmt(wi.totalPendingExp) + '</span>');
      }
      if (gn.items.length > 0) {
        pills.push('<span class="note-tag">' + gn.items.length + ' פריטים</span>');
      } else if (gn.freeText && gn.freeText.trim()) {
        pills.push('<span class="note-tag">יש הערה חופשית</span>');
      }
      summaryEl.innerHTML = pills.join('');
    } else {
      summaryEl.innerHTML = '';
    }
    renderGeneralNotesWhatIfBanner();
  }

  function getActiveScopeRows() {
    A.ensurePayloadIntegrity(S.appPayload);
    return S.appPayload.mainData.v2Rows || [];
  }

  function scheduleGeneralNoteToMonth(idx, rowId, catField) {
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
    var item = gn.items[idx];
    if (!item) return;

    var rows = getActiveScopeRows();
    var rowIdx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === rowId) { rowIdx = i; break; }
    }
    if (rowIdx < 0) return;
    var row = rows[rowIdx];
    if (row.locked) {
      A.showToast('החודש שנבחר נעול — בטל נעילה כדי לשבץ');
      return;
    }

    var cat = A.getCategoryByValueField(catField);
    if (!cat) return;

    var amt = Math.max(0, Math.round(Number(item.amount) || 0));
    var text = String(item.text || '').trim();
    if (!text && amt <= 0) return;

    A.pushUndo('main', 'שיבוץ פריט לחודש ' + (row.month || ''));

    if (amt > 0) {
      var existingItems = A.getRowSubItems(row, cat.itemsField);
      var existingVal = Math.max(0, Math.round(Number(row[cat.valueField]) || 0));
      var newSubLabel = text || cat.short;

      if (existingItems.length > 0 || existingVal === 0) {
        if (!Array.isArray(row[cat.itemsField])) row[cat.itemsField] = [];
        row[cat.itemsField].push({
          id: 'it-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          label: newSubLabel,
          amount: amt
        });
        A.syncRowCategoryFromSubItems(row, cat);
      } else if (cat.valueField !== 'ongoing') {
        var existingComment = String(row[cat.field] || '').trim();
        var existingLabel = existingComment && existingComment.length <= 42
          ? existingComment
          : (cat.valueField === 'income' ? 'הכנסה קיימת' : 'סכום קודם');
        if (existingComment && existingComment.length <= 42) {
          row[cat.field] = '';
        }
        row[cat.itemsField] = [
          { id: 'it-' + Date.now() + '-a-' + Math.random().toString(36).slice(2, 5), label: existingLabel, amount: existingVal },
          { id: 'it-' + Date.now() + '-b-' + Math.random().toString(36).slice(2, 5), label: newSubLabel, amount: amt }
        ];
        A.syncRowCategoryFromSubItems(row, cat);
      } else {
        row.ongoing = existingVal + amt;
        var chunk = newSubLabel + ' ' + amt.toLocaleString('he-IL') + '₪';
        var prevComment = String(row[cat.field] || '').trim();
        row[cat.field] = prevComment ? (prevComment + ', ' + chunk) : chunk;
      }
    } else if (text) {
      var curComment = String(row[cat.field] || '').trim();
      row[cat.field] = curComment ? (curComment + ', ' + text) : text;
    }

    if (item.id) delete S.gnWhatIfExcluded[item.id];
    S.gnOpenScheduleId = null;
    gn.items.splice(idx, 1);

    S.expandedNotes.main[A.getRowKey(row, rowIdx)] = true;

    A.onMainDataChanged();
    if (A.renderAll) A.renderAll();
    if (A.persistState) A.persistState();
    A.showToast('שובץ ב-' + (row.month || 'חודש') + ' (' + cat.label + ')', 'בטל', A.performUndo);
  }

  function renderGeneralNotes() {
    A.ensurePayloadIntegrity(S.appPayload);
    var gn = S.appPayload.generalNotes;
    var body = document.getElementById('generalNotesBody');
    var emptyEl = document.getElementById('generalNotesEmpty');
    var toggleBtn = document.getElementById('toggleGeneralNotesBtn');
    var freeEl = document.getElementById('generalNotesFreeText');
    var listEl = document.getElementById('generalNotesList');
    if (!body || !toggleBtn || !freeEl || !listEl) return;

    var hasFreeText = !!(gn.freeText && gn.freeText.trim());
    var hasContent = gn.items.length > 0 || hasFreeText;
    var showCompactEmpty = !hasContent && !S.gnFormOpen;

    if (emptyEl) emptyEl.classList.toggle('hidden', !showCompactEmpty);
    if (showCompactEmpty) {
      body.classList.add('hidden');
      toggleBtn.classList.add('hidden');
      renderGeneralNotesSummary();
      listEl.innerHTML = '';
      if (document.activeElement !== freeEl) freeEl.value = '';
      return;
    }

    toggleBtn.classList.remove('hidden');
    var collapsed = hasContent ? !!gn.collapsed : false;
    body.classList.toggle('hidden', collapsed);
    var chevIcon = A.ICONS ? '<span class="icon icon-xs">' + (collapsed ? A.ICONS.chevronDown : A.ICONS.chevronUp) + '</span>' : '';
    toggleBtn.innerHTML = !hasContent ? 'סגור' : ('<span>' + (collapsed ? 'הצג' : 'הסתר') + '</span>' + chevIcon);
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (document.activeElement !== freeEl) {
      freeEl.value = gn.freeText || '';
    }

    renderGeneralNotesSummary();

    if (!gn.items.length) {
      S.gnOpenScheduleId = null;
      listEl.innerHTML = '';
      return;
    }

    var scopeRows = getActiveScopeRows();
    var unlockedRows = scopeRows.filter(function (r) { return !r.locked; });
    var tabLabel = 'תקציב';
    var GN_CAP = 6;
    var visibleGn = (!S.showAllGeneralNotes && gn.items.length > GN_CAP) ? gn.items.slice(0, GN_CAP) : gn.items;
    var hiddenGnCount = gn.items.length - visibleGn.length;

    listEl.innerHTML = visibleGn.map(function (it, idx) {
      if (!it.id) it.id = 'gn-' + idx + '-' + Date.now();
      var kind = it.kind || 'note';
      var amt = (it.amount !== '' && it.amount != null) ? it.amount : '';
      var amtNum = Math.max(0, Math.round(Number(amt) || 0));
      var isPriced = (kind === 'income' || kind === 'expense') && amtNum > 0;
      var isExcluded = S.gnWhatIfEnabled && isPriced && !!S.gnWhatIfExcluded[it.id];
      var isSchedOpen = S.gnOpenScheduleId === it.id;

      var leadHtml = '<span class="gn-lead">' +
        (S.gnWhatIfEnabled && isPriced
          ? '<input type="checkbox" class="gn-whatif-check" data-gn-whatif-id="' + A.esc(it.id) + '"' + (isExcluded ? '' : ' checked') + ' aria-label="כלול בתצוגת מה אם" title="כלול פריט זה בתצוגת מה אם"/>'
          : '') +
        '<span class="dot gn-item-dot" style="background:' + getGeneralNoteDot(kind) + ';"></span>' +
      '</span>';

      var schedulePanelHtml = '';
      if (isSchedOpen) {
        if (!unlockedRows.length) {
          schedulePanelHtml = '<div class="gn-schedule-panel">' +
            '<span class="gn-schedule-label">כל החודשים ב' + tabLabel + ' נעולים — בטל נעילה של חודש בטבלה כדי לשבץ.</span>' +
            '<div class="gn-schedule-actions"><button type="button" class="btn btn-outlined gn-mini-btn" data-gn-sched-cancel="1">סגור</button></div>' +
          '</div>';
        } else {
          var monthOpts = unlockedRows.map(function (r) {
            return '<option value="' + A.esc(r.id) + '">' + A.esc(r.month) + '</option>';
          }).join('');
          var defaultCat = kind === 'income' ? 'income' : 'special';
          schedulePanelHtml = '<div class="gn-schedule-panel">' +
            '<span class="gn-schedule-label">שיבוץ ב' + tabLabel + ':</span>' +
            '<select class="input" data-gn-sched-month="' + idx + '" aria-label="בחר חודש לשיבוץ">' + monthOpts + '</select>' +
            '<select class="input" data-gn-sched-cat="' + idx + '" aria-label="בחר קטגוריה">' +
              '<option value="income"' + (defaultCat === 'income' ? ' selected' : '') + '>הכנסות צפויות</option>' +
              '<option value="special"' + (defaultCat === 'special' ? ' selected' : '') + '>הוצאות מיוחדות</option>' +
              '<option value="ongoing"' + (defaultCat === 'ongoing' ? ' selected' : '') + '>הוצאות שוטפות</option>' +
            '</select>' +
            '<div class="gn-schedule-actions">' +
              '<button type="button" class="btn btn-outlined gn-mini-btn" data-gn-sched-confirm="' + idx + '">שבץ</button>' +
              '<button type="button" class="btn btn-outlined gn-mini-btn" data-gn-sched-cancel="1">ביטול</button>' +
            '</div>' +
          '</div>';
        }
      }

      var wrapCls = 'gn-item-wrap' + (isSchedOpen ? ' is-scheduling' : '') + (isExcluded ? ' gn-item-excluded' : '');
      return '<div class="' + wrapCls + '" data-gn-wrap="' + idx + '">' +
        '<div class="gn-item" data-gn-idx="' + idx + '">' +
          leadHtml +
          '<select class="input gn-item-kind" data-gn-idx="' + idx + '" data-gn-field="kind" aria-label="סוג">' +
            '<option value="note"' + (kind === 'note' ? ' selected' : '') + '>הערה כללית</option>' +
            '<option value="income"' + (kind === 'income' ? ' selected' : '') + '>הכנסה אפשרית</option>' +
            '<option value="expense"' + (kind === 'expense' ? ' selected' : '') + '>הוצאה אפשרית</option>' +
          '</select>' +
          '<input class="input gn-item-text" type="text" data-gn-idx="' + idx + '" data-gn-field="text" value="' + A.esc(it.text || '') + '" placeholder="תיאור הפריט או ההערה..." aria-label="תיאור הערה או פריט"/>' +
          '<input class="input num gn-item-amount" dir="ltr" type="text" inputmode="decimal" data-gn-math="1" data-gn-idx="' + idx + '" data-gn-field="amount" value="' + A.esc(amt) + '" placeholder="₪ / חישוב" aria-label="סכום בשקלים" title="ניתן להקליד גם חישוב (למשל 650+630)"/>' +
          '<button type="button" class="btn btn-outlined gn-schedule-btn' + (isSchedOpen ? ' is-open' : '') + '" data-gn-schedule-toggle="' + A.esc(it.id) + '" title="שבץ פריט זה לחודש בטבלה">' + (isSchedOpen ? 'סגור' : 'שבץ בחודש') + '</button>' +
          '<button type="button" class="btn btn-outlined gn-item-del" data-gn-del="' + idx + '" aria-label="מחק הערה">✕</button>' +
        '</div>' +
        schedulePanelHtml +
      '</div>';
    }).join('') +
    (gn.items.length > GN_CAP
      ? '<div class="list-toggle-bar"><button type="button" class="btn btn-outlined" data-gn-toggle-show-all="1">' +
          (hiddenGnCount > 0 ? ('הצג עוד (' + hiddenGnCount + ' נוספים)') : 'הצג פחות') +
        '</button></div>'
      : '');
  }

  function setupGeneralNotesHandlers() {
    var showFormBtn = document.getElementById('gnShowFormBtn');
    if (showFormBtn) {
      showFormBtn.addEventListener('click', function () {
        A.ensurePayloadIntegrity(S.appPayload);
        S.gnFormOpen = true;
        S.appPayload.generalNotes.collapsed = false;
        renderGeneralNotes();
        var textEl = document.getElementById('gnNewText');
        if (textEl) textEl.focus();
      });
    }

    function toggleNotesCard() {
      A.ensurePayloadIntegrity(S.appPayload);
      var gn = S.appPayload.generalNotes;
      var hasContent = gn.items.length > 0 || !!(gn.freeText && gn.freeText.trim());
      if (!hasContent) {
        S.gnFormOpen = !S.gnFormOpen;
        renderGeneralNotes();
        return;
      }
      gn.collapsed = !gn.collapsed;
      renderGeneralNotes();
      if (A.persistState) A.persistState();
    }

    document.getElementById('toggleGeneralNotesBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleNotesCard();
    });

    var notesHeader = document.querySelector('#generalNotesCard [data-collapse-card="notes"]');
    if (notesHeader) {
      notesHeader.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('button, a, input, select')) return;
        toggleNotesCard();
      });
    }

    document.getElementById('gnWhatIfToggleBtn').addEventListener('click', function () {
      A.ensurePayloadIntegrity(S.appPayload);
      S.gnWhatIfEnabled = !S.gnWhatIfEnabled;
      if (S.gnWhatIfEnabled && S.appPayload.generalNotes.collapsed) {
        S.appPayload.generalNotes.collapsed = false;
        if (A.persistState) A.persistState();
      }
      if (A.renderAll) A.renderAll();
    });

    document.getElementById('gnWhatIfBanner').addEventListener('click', function (e) {
      var closeBtn = e.target.closest ? e.target.closest('[data-gn-whatif-close]') : null;
      if (!closeBtn) return;
      S.gnWhatIfEnabled = false;
      if (A.renderAll) A.renderAll();
    });

    var gnAdding = false;

    function setGnFormError(msg) {
      var box = document.getElementById('gnFormErrorBox');
      if (!box) return;
      if (!msg) {
        box.textContent = '';
        box.classList.add('hidden');
      } else {
        box.textContent = msg;
        box.classList.remove('hidden');
      }
    }

    function saveGnDraft() {
      if (!A.saveFormDraft) return;
      var kEl = document.getElementById('gnNewKind');
      var tEl = document.getElementById('gnNewText');
      var aEl = document.getElementById('gnNewAmount');
      A.saveFormDraft('gnAdd', {
        kind: kEl ? kEl.value : 'note',
        text: tEl ? tEl.value : '',
        amount: aEl ? aEl.value : ''
      });
    }

    var gnDraft = A.loadFormDraft ? A.loadFormDraft('gnAdd') : null;
    if (gnDraft && typeof gnDraft === 'object') {
      var kInit = document.getElementById('gnNewKind');
      var tInit = document.getElementById('gnNewText');
      var aInit = document.getElementById('gnNewAmount');
      if (kInit && (gnDraft.kind === 'note' || gnDraft.kind === 'income' || gnDraft.kind === 'expense')) kInit.value = gnDraft.kind;
      if (tInit && gnDraft.text) tInit.value = gnDraft.text;
      if (aInit && gnDraft.amount) aInit.value = gnDraft.amount;
    }

    ['gnNewKind', 'gnNewText', 'gnNewAmount'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () { setGnFormError(''); saveGnDraft(); });
      el.addEventListener('change', function () { setGnFormError(''); saveGnDraft(); });
    });

    function addGeneralNoteFromInputs() {
      if (gnAdding) return;
      A.ensurePayloadIntegrity(S.appPayload);
      var kindEl = document.getElementById('gnNewKind');
      var textEl = document.getElementById('gnNewText');
      var amountEl = document.getElementById('gnNewAmount');
      var addBtn = document.getElementById('gnAddBtn');
      var text = textEl.value.trim();
      var rawAmt = amountEl.value.trim();
      if (!text && !rawAmt) {
        setGnFormError('נא להזין תיאור או סכום לפני ההוספה.');
        textEl.focus();
        return;
      }
      var parsedAmt = '';
      var calcToast = null;
      if (rawAmt !== '') {
        var res = A.parseMathAmount(rawAmt);
        if (!res || res.value < 0) {
          setGnFormError('סכום לא תקין — הזן מספר חיובי או חישוב (למשל 650+630).');
          amountEl.focus();
          A.showToast('סכום לא תקין');
          return;
        }
        parsedAmt = res.value;
        if (res.wasExpression) calcToast = 'חושב ונוסף: ' + A.fmt(res.value);
      }
      gnAdding = true;
      if (addBtn) addBtn.disabled = true;
      try {
        setGnFormError('');
        A.pushUndo('main', 'הוספת הערה כללית');
        S.appPayload.generalNotes.items.push({
          id: 'gn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          kind: kindEl.value || 'note',
          text: text,
          amount: parsedAmt
        });
        textEl.value = '';
        amountEl.value = '';
        if (A.clearFormDraft) A.clearFormDraft('gnAdd');
        if (S.gnWhatIfEnabled && A.renderAll) A.renderAll();
        else renderGeneralNotes();
        if (A.persistState) A.persistState();
        if (calcToast) A.showToast(calcToast);
        textEl.focus();
      } finally {
        setTimeout(function () {
          gnAdding = false;
          if (addBtn) addBtn.disabled = false;
        }, 250);
      }
    }

    document.getElementById('gnAddBtn').addEventListener('click', addGeneralNoteFromInputs);
    document.getElementById('gnNewText').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });
    document.getElementById('gnNewAmount').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addGeneralNoteFromInputs(); }
    });

    document.getElementById('generalNotesList').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.gnMath === '1') {
        e.preventDefault();
        e.target.blur();
      }
    });

    document.getElementById('generalNotesList').addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.dataset) return;

      if (el.dataset.gnWhatifId) {
        var wid = el.dataset.gnWhatifId;
        if (el.checked) delete S.gnWhatIfExcluded[wid];
        else S.gnWhatIfExcluded[wid] = true;
        if (A.renderAll) A.renderAll();
        return;
      }

      if (el.dataset.gnField == null) return;
      A.ensurePayloadIntegrity(S.appPayload);
      var idx = Number(el.dataset.gnIdx);
      var field = el.dataset.gnField;
      var item = S.appPayload.generalNotes.items[idx];
      if (!item) return;

      var wasPriced = (item.kind === 'income' || item.kind === 'expense') && (Number(item.amount) || 0) > 0;
      var calcToast = null;
      if (field === 'amount') {
        var trimmed = String(el.value).trim();
        if (trimmed === '') {
          A.pushUndo('main', 'עריכת הערה כללית');
          item.amount = '';
        } else {
          var res = A.parseMathAmount(trimmed);
          if (!res || res.value < 0) {
            el.value = (item.amount !== '' && item.amount != null) ? String(item.amount) : '';
            A.showToast('סכום לא תקין');
            return;
          }
          A.pushUndo('main', 'עריכת הערה כללית');
          item.amount = res.value;
          el.value = String(res.value);
          if (res.wasExpression) calcToast = 'חושב: ' + A.fmt(res.value);
        }
      } else if (field === 'kind') {
        A.pushUndo('main', 'עריכת הערה כללית');
        item.kind = el.value;
      } else if (field === 'text') {
        A.pushUndo('main', 'עריכת הערה כללית');
        item.text = el.value;
      } else {
        return;
      }

      var isPricedNow = (item.kind === 'income' || item.kind === 'expense') && (Number(item.amount) || 0) > 0;
      // Avoid rebuilding generalNotesList DOM on text/amount blur (which swallows clicks on sibling buttons)
      // unless kind changed or What-If checkbox presence toggled
      if (field === 'kind' || (S.gnWhatIfEnabled && wasPriced !== isPricedNow)) {
        if (S.gnWhatIfEnabled && A.renderAll) A.renderAll();
        else renderGeneralNotes();
      } else {
        renderGeneralNotesSummary();
      }
      if (A.persistState) A.persistState();
      if (calcToast) A.showToast(calcToast);
    });

    document.getElementById('generalNotesList').addEventListener('click', function (e) {
      var showMoreGn = e.target.closest ? e.target.closest('[data-gn-toggle-show-all]') : null;
      if (showMoreGn) {
        S.showAllGeneralNotes = !S.showAllGeneralNotes;
        renderGeneralNotes();
        return;
      }

      var toggleSched = e.target.closest ? e.target.closest('[data-gn-schedule-toggle]') : null;
      if (toggleSched) {
        var sid = toggleSched.dataset.gnScheduleToggle;
        S.gnOpenScheduleId = S.gnOpenScheduleId === sid ? null : sid;
        renderGeneralNotes();
        return;
      }

      var cancelSched = e.target.closest ? e.target.closest('[data-gn-sched-cancel]') : null;
      if (cancelSched) {
        S.gnOpenScheduleId = null;
        renderGeneralNotes();
        return;
      }

      var confirmSched = e.target.closest ? e.target.closest('[data-gn-sched-confirm]') : null;
      if (confirmSched) {
        var sIdx = Number(confirmSched.dataset.gnSchedConfirm);
        var wrap = confirmSched.closest ? confirmSched.closest('.gn-item-wrap') : null;
        var monthSel = wrap ? wrap.querySelector('[data-gn-sched-month]') : null;
        var catSel = wrap ? wrap.querySelector('[data-gn-sched-cat]') : null;
        if (monthSel && catSel) {
          scheduleGeneralNoteToMonth(sIdx, monthSel.value, catSel.value);
        }
        return;
      }

      var btn = e.target.closest ? e.target.closest('[data-gn-del]') : null;
      if (!btn) return;
      A.ensurePayloadIntegrity(S.appPayload);
      var idx = Number(btn.dataset.gnDel);
      var removed = S.appPayload.generalNotes.items[idx];
      A.pushUndo('main', 'מחיקת הערה כללית');
      if (removed && removed.id) {
        if (S.gnOpenScheduleId === removed.id) S.gnOpenScheduleId = null;
        delete S.gnWhatIfExcluded[removed.id];
      }
      S.appPayload.generalNotes.items.splice(idx, 1);
      if (!S.appPayload.generalNotes.items.length && !(S.appPayload.generalNotes.freeText && S.appPayload.generalNotes.freeText.trim())) {
        S.gnFormOpen = false;
      }
      if (S.gnWhatIfEnabled && A.renderAll) A.renderAll();
      else renderGeneralNotes();
      if (A.persistState) A.persistState();
      A.showToast('הפריט נמחק', 'בטל', A.performUndo);
    });

    var freeTextEl = document.getElementById('generalNotesFreeText');
    var freeTextTimer = null;
    var freeTextUndoArmed = true;
    function commitFreeText(val) {
      A.ensurePayloadIntegrity(S.appPayload);
      if (S.appPayload.generalNotes.freeText === val) return;
      if (freeTextUndoArmed) {
        A.pushUndo('main', 'עריכת הערות חופשיות');
        freeTextUndoArmed = false;
      }
      S.appPayload.generalNotes.freeText = val;
      renderGeneralNotesSummary();
      if (A.persistState) A.persistState();
    }
    if (freeTextEl) {
      freeTextEl.addEventListener('input', function (e) {
        var v = e.target.value;
        if (freeTextTimer) clearTimeout(freeTextTimer);
        freeTextTimer = setTimeout(function () {
          freeTextTimer = null;
          commitFreeText(v);
        }, 450);
      });
      freeTextEl.addEventListener('change', function (e) {
        if (freeTextTimer) { clearTimeout(freeTextTimer); freeTextTimer = null; }
        commitFreeText(e.target.value);
        freeTextUndoArmed = true;
      });
      freeTextEl.addEventListener('blur', function () {
        freeTextUndoArmed = true;
      });
    }
  }

  A.computeGeneralNotesWhatIf = computeGeneralNotesWhatIf;
  A.renderGeneralNotesWhatIfBanner = renderGeneralNotesWhatIfBanner;
  A.renderGeneralNotesSummary = renderGeneralNotesSummary;
  A.renderGeneralNotes = renderGeneralNotes;
  A.setupGeneralNotesHandlers = setupGeneralNotesHandlers;
})();

(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;
  var C = A.CONSTANTS;

  var UPCOMING_DAYS_AHEAD = 60;
  var OVERDUE_DAYS_BACK = 30;
  var DUE_SOON_DAYS = 3;

  var recurringUiState = {
    formOpen: false,
    editingTemplateId: null,
    editingOccId: null
  };

  function getMoney() {
    return window.BudgetMoney || (A && A.Money) || null;
  }

  function ensureRecurringArrays() {
    A.ensurePayloadIntegrity(S.appPayload);
    if (!Array.isArray(S.appPayload.recurring)) S.appPayload.recurring = [];
    if (!Array.isArray(S.appPayload.recurringInstances)) S.appPayload.recurringInstances = [];
    return {
      templates: S.appPayload.recurring,
      instances: S.appPayload.recurringInstances
    };
  }

  var dateDisplayFmt = null;
  function formatYmdDisplay(ymd) {
    var M = getMoney();
    if (!M || !ymd) return String(ymd || '');
    var p = M.parseYMD(ymd);
    if (!p) return String(ymd);
    try {
      if (!dateDisplayFmt) {
        dateDisplayFmt = new Intl.DateTimeFormat('he-IL', {
          timeZone: 'Asia/Jerusalem',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        });
      }
      var dt = new Date(Date.UTC(p.y, p.m - 1, p.d, 12, 0, 0));
      if (!isNaN(dt.getTime())) return dateDisplayFmt.format(dt);
    } catch (e) {}
    var dd = p.d < 10 ? '0' + p.d : String(p.d);
    var mm = p.m < 10 ? '0' + p.m : String(p.m);
    return dd + '.' + mm + '.' + p.y;
  }

  function formatMoneyAgorot(agorotInt) {
    var M = getMoney();
    if (M && typeof M.formatAgorot === 'function') {
      return M.formatAgorot(agorotInt, { bidiWrap: true });
    }
    return A.fmt((Number(agorotInt) || 0) / 100);
  }

  function getRecurringWindow(todayYMD) {
    var M = getMoney();
    var today = todayYMD || (M ? M.todayYMDJerusalem() : A.formatIsraelDateYmd());
    var monthKey = M ? M.monthKeyOfYMD(today) : today.slice(0, 7);
    var bounds = M ? M.monthBoundariesJerusalem(monthKey) : null;
    var back30 = M ? M.addDaysYMD(today, -OVERDUE_DAYS_BACK) : today;
    var startYMD = (bounds && bounds.startYMD < back30) ? bounds.startYMD : back30;
    var endYMD = M ? M.addDaysYMD(today, UPCOMING_DAYS_AHEAD) : today;
    return { todayYMD: today, fromYMD: startYMD, toYMD: endYMD };
  }

  function computeResolvedWindow() {
    var M = getMoney();
    if (!M) {
      return { todayYMD: '', occurrences: [], dueAlerts: [], overdueCount: 0, dueSoonCount: 0, nearestDueDate: null };
    }
    var data = ensureRecurringArrays();
    var win = getRecurringWindow();
    return M.resolveRecurringOccurrences(
      data.templates,
      data.instances,
      win.fromYMD,
      win.toYMD,
      win.todayYMD,
      { dueSoonDays: DUE_SOON_DAYS }
    );
  }

  function describeSchedule(tmpl) {
    var months = (C && C.HEBREW_MONTHS) || [
      'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
      'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
    ];
    if (tmpl.frequency === 'yearly') {
      var mIdx = Math.min(11, Math.max(0, (Number(tmpl.monthOfYear) || 1) - 1));
      return 'שנתי · ' + (Number(tmpl.dayOfMonth) || 1) + ' ב' + months[mIdx];
    }
    if (tmpl.frequency === 'weekly') {
      var w = Math.max(1, Math.floor(Number(tmpl.intervalWeeks) || 1));
      return w === 1 ? 'שבועי · כל שבוע' : ('שבועי · כל ' + w + ' שבועות');
    }
    return 'חודשי · יום ' + (Number(tmpl.dayOfMonth) || 1) + ' בחודש';
  }

  function describeDaysFromToday(days) {
    if (days < -1) return 'באיחור של ' + Math.abs(days) + ' ימים';
    if (days === -1) return 'באיחור (אתמול)';
    if (days === 0) return 'היום';
    if (days === 1) return 'מחר';
    return 'בעוד ' + days + ' ימים';
  }

  function upsertInstanceOverride(templateId, occurrenceDate, updater) {
    var M = getMoney();
    if (!M || !templateId || !occurrenceDate) return;
    var data = ensureRecurringArrays();
    var instId = M.occurrenceInstanceId(templateId, occurrenceDate);
    var idx = -1;
    for (var i = 0; i < data.instances.length; i++) {
      if (data.instances[i] && data.instances[i].id === instId) {
        idx = i;
        break;
      }
    }
    var current = idx >= 0
      ? A.clone(data.instances[idx])
      : {
          id: instId,
          templateId: templateId,
          occurrenceDate: occurrenceDate,
          status: 'pending',
          amountAgorot: null,
          note: '',
          paidAt: null
        };
    var next = updater(current);
    if (!next) {
      if (idx >= 0) data.instances.splice(idx, 1);
    } else if (next.status === 'pending' && next.amountAgorot === null && (!next.note || !next.note.trim()) && !next.paidAt) {
      // No effective override left — remove record cleanly
      if (idx >= 0) data.instances.splice(idx, 1);
    } else {
      if (idx >= 0) data.instances[idx] = next;
      else data.instances.push(next);
    }
  }

  // ==================== DUE-SOON BANNER & BADGE ====================
  function renderRecurringAlertsBanner() {
    var container = document.getElementById('mainRecurringAlerts');
    var badge = document.getElementById('recurringDueBadge');
    var res = computeResolvedWindow();
    var alertCount = res.dueAlerts.length;

    if (badge) {
      if (alertCount > 0) {
        badge.textContent = String(alertCount);
        badge.classList.remove('hidden');
        badge.classList.toggle('is-overdue', res.overdueCount > 0);
      } else {
        badge.textContent = '';
        badge.classList.add('hidden');
        badge.classList.remove('is-overdue');
      }
    }

    if (!container) return;
    if (alertCount === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    var nearestStr = res.nearestDueDate ? formatYmdDisplay(res.nearestDueDate) : '';
    var hasOverdue = res.overdueCount > 0;
    var countText = alertCount === 1 ? 'תנועה קבועה אחת' : (alertCount + ' תנועות קבועות');
    var detailText = hasOverdue
      ? (res.overdueCount === 1
          ? ('כולל 1 באיחור · הקרובה: ' + nearestStr)
          : ('כולל ' + res.overdueCount + ' באיחור · הקרובה: ' + nearestStr))
      : ('ב-' + DUE_SOON_DAYS + ' הימים הקרובים · הקרובה: ' + nearestStr);

    var bannerCls = hasOverdue ? 'alert-banner alert-warn recurring-banner is-overdue' : 'alert-banner alert-gap recurring-banner';
    container.classList.remove('hidden');
    container.innerHTML =
      '<div class="' + bannerCls + '" role="button" tabindex="0" data-open-recurring-banner="1" aria-label="פתח ניהול תנועות קבועות">' +
        '<div class="alert-main">' +
          '<span class="alert-title">' + (hasOverdue ? 'תנועות קבועות לטיפול:' : 'תנועות קבועות בקרוב:') + '</span>' +
          '<span>' + A.esc(countText) + ' (' + A.esc(detailText) + ')</span>' +
        '</div>' +
        '<div class="alert-chips">' +
          '<span class="alert-month-chip">לצפייה ועדכון</span>' +
        '</div>' +
      '</div>';
  }

  // ==================== MODAL RENDERING ====================
  function syncFormFrequencyFields() {
    var freqSel = document.getElementById('recFormFreq');
    if (!freqSel) return;
    var freq = freqSel.value || 'monthly';
    var domWrap = document.getElementById('recFormDayWrap');
    var moyWrap = document.getElementById('recFormMonthWrap');
    var wkWrap = document.getElementById('recFormWeeksWrap');
    if (domWrap) domWrap.classList.toggle('hidden', freq === 'weekly');
    if (moyWrap) moyWrap.classList.toggle('hidden', freq !== 'yearly');
    if (wkWrap) wkWrap.classList.toggle('hidden', freq !== 'weekly');
  }

  function resetRecurringForm() {
    var M = getMoney();
    recurringUiState.editingTemplateId = null;
    var titleEl = document.getElementById('recFormTitle');
    var saveBtn = document.getElementById('recFormSaveBtn');
    var nameEl = document.getElementById('recFormName');
    var kindEl = document.getElementById('recFormKind');
    var amtEl = document.getElementById('recFormAmount');
    var catEl = document.getElementById('recFormCategory');
    var freqEl = document.getElementById('recFormFreq');
    var domEl = document.getElementById('recFormDayOfMonth');
    var moyEl = document.getElementById('recFormMonthOfYear');
    var wkEl = document.getElementById('recFormIntervalWeeks');
    var startEl = document.getElementById('recFormStartDate');
    var endEl = document.getElementById('recFormEndDate');
    var activeEl = document.getElementById('recFormActive');
    var noteEl = document.getElementById('recFormNote');

    var today = M ? M.todayYMDJerusalem() : A.formatIsraelDateYmd();
    var p = M ? M.parseYMD(today) : null;

    if (titleEl) titleEl.textContent = 'תבנית קבועה חדשה';
    if (saveBtn) saveBtn.textContent = 'הוסף תבנית';
    if (nameEl) nameEl.value = '';
    if (kindEl) kindEl.value = 'expense';
    if (amtEl) amtEl.value = '';
    if (catEl) catEl.value = '';
    if (freqEl) freqEl.value = 'monthly';
    if (domEl) domEl.value = String(p ? p.d : 1);
    if (moyEl) moyEl.value = String(p ? p.m : 1);
    if (wkEl) wkEl.value = '1';
    if (startEl) startEl.value = today;
    if (endEl) endEl.value = '';
    if (activeEl) activeEl.checked = true;
    if (noteEl) noteEl.value = '';
    syncFormFrequencyFields();
  }

  function loadTemplateIntoForm(tmpl) {
    var M = getMoney();
    if (!tmpl) return;
    recurringUiState.formOpen = true;
    recurringUiState.editingTemplateId = tmpl.id;

    var formWrap = document.getElementById('recTemplateFormWrap');
    if (formWrap) formWrap.classList.remove('hidden');

    var titleEl = document.getElementById('recFormTitle');
    var saveBtn = document.getElementById('recFormSaveBtn');
    if (titleEl) titleEl.textContent = 'עריכת תבנית: ' + (tmpl.name || '');
    if (saveBtn) saveBtn.textContent = 'שמור שינויים';

    document.getElementById('recFormName').value = tmpl.name || '';
    document.getElementById('recFormKind').value = tmpl.kind === 'income' ? 'income' : 'expense';
    document.getElementById('recFormAmount').value = M ? String(M.fromAgorot(tmpl.amountAgorot)) : String((Number(tmpl.amountAgorot) || 0) / 100);
    document.getElementById('recFormCategory').value = tmpl.category || '';
    document.getElementById('recFormFreq').value = tmpl.frequency || 'monthly';
    document.getElementById('recFormDayOfMonth').value = String(tmpl.dayOfMonth || 1);
    document.getElementById('recFormMonthOfYear').value = String(tmpl.monthOfYear || 1);
    document.getElementById('recFormIntervalWeeks').value = String(tmpl.intervalWeeks || 1);
    document.getElementById('recFormStartDate').value = tmpl.startDate || '';
    document.getElementById('recFormEndDate').value = tmpl.endDate || '';
    document.getElementById('recFormActive').checked = tmpl.active !== false;
    document.getElementById('recFormNote').value = tmpl.note || '';
    syncFormFrequencyFields();

    var nameEl = document.getElementById('recFormName');
    if (nameEl) nameEl.focus();
  }

  function renderRecurringModal() {
    var occListEl = document.getElementById('recOccurrencesList');
    var tmplListEl = document.getElementById('recTemplatesList');
    var formWrap = document.getElementById('recTemplateFormWrap');
    var toggleFormBtn = document.getElementById('recToggleAddFormBtn');
    var occCountBadge = document.getElementById('recUpcomingCountBadge');
    var tmplCountBadge = document.getElementById('recTemplatesCountBadge');
    if (!occListEl || !tmplListEl) return;

    var data = ensureRecurringArrays();
    var res = computeResolvedWindow();
    var M = getMoney();

    if (formWrap) formWrap.classList.toggle('hidden', !recurringUiState.formOpen);
    if (toggleFormBtn) {
      toggleFormBtn.textContent = recurringUiState.formOpen ? 'סגור טופס' : 'תבנית חדשה';
    }

    if (occCountBadge) {
      var pendingCount = res.occurrences.filter(function (o) { return o.status === 'pending'; }).length;
      occCountBadge.textContent = res.occurrences.length > 0
        ? (pendingCount + ' ממתינות מתוך ' + res.occurrences.length)
        : '';
    }

    if (!res.occurrences.length) {
      occListEl.innerHTML = '<div class="trash-empty">אין מופעים קרובים ב-' + UPCOMING_DAYS_AHEAD + ' הימים הקרובים. הוסף תבנית קבועה למעקב.</div>';
    } else {
      occListEl.innerHTML = res.occurrences.map(function (occ) {
        var statusLabel = occ.status === 'paid' ? 'שולם' : (occ.status === 'skipped' ? 'דולג' : 'ממתין');
        var statusCls = 'recurring-status-pill is-' + occ.status;
        var kindCls = occ.kind === 'income' ? 'is-income' : 'is-expense';
        var urgencyHtml = '';
        if (occ.status === 'pending') {
          var urgText = describeDaysFromToday(occ.daysFromToday);
          var urgCls = occ.isOverdue ? 'is-overdue' : (occ.isDueSoon ? 'is-soon' : '');
          urgencyHtml = '<span class="recurring-urgency ' + urgCls + '">' + A.esc(urgText) + '</span>';
        }
        var overridePill = occ.hasAmountOverride
          ? '<span class="trash-badge trash-badge-conflict">סכום מותאם</span>'
          : '';
        var catPill = occ.category
          ? '<span class="trash-badge"><bdi>' + A.esc(occ.category) + '</bdi></span>'
          : '';
        var signPrefix = occ.kind === 'income' ? '+' : '-';
        var amtDisplay = signPrefix + formatMoneyAgorot(occ.amountAgorot);
        var isEditingAmt = recurringUiState.editingOccId === occ.id;

        var editRowHtml = '';
        if (isEditingAmt) {
          var curShekels = M ? M.fromAgorot(occ.amountAgorot) : (occ.amountAgorot / 100);
          editRowHtml =
            '<div class="recurring-inline-edit">' +
              '<input type="text" inputmode="decimal" dir="ltr" class="input num" data-rec-occ-amt-input="' + A.esc(occ.id) + '" value="' + A.esc(curShekels) + '" aria-label="סכום מותאם למופע" placeholder="סכום ₪" />' +
              '<button type="button" class="btn btn-primary" data-rec-occ-save-amt="1" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '" data-occ-id="' + A.esc(occ.id) + '">שמור סכום</button>' +
              (occ.hasAmountOverride
                ? '<button type="button" class="btn btn-outlined" data-rec-occ-reset-amt="1" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '">איפוס לברירת מחדל</button>'
                : '') +
              '<button type="button" class="btn btn-outlined" data-rec-occ-cancel-amt="1">ביטול</button>' +
            '</div>';
        }

        return '<div class="recurring-occ-row status-' + occ.status + (occ.isOverdue ? ' is-overdue' : (occ.isDueSoon ? ' is-soon' : '')) + '" data-occ-id="' + A.esc(occ.id) + '">' +
          '<div class="recurring-occ-main">' +
            '<div class="recurring-occ-info">' +
              '<div class="recurring-occ-title-row">' +
                '<strong class="recurring-occ-name"><bdi>' + A.esc(occ.name || 'תנועה קבועה') + '</bdi></strong>' +
                '<span class="' + statusCls + '">' + statusLabel + '</span>' +
                catPill +
                overridePill +
              '</div>' +
              '<div class="recurring-occ-meta">' +
                '<span class="num">' + A.esc(formatYmdDisplay(occ.dateYMD)) + '</span>' +
                urgencyHtml +
                (occ.note ? ('<span>· <bdi>' + A.esc(occ.note) + '</bdi></span>') : '') +
              '</div>' +
            '</div>' +
            '<div class="recurring-occ-amount num ' + kindCls + '"><bdi dir="ltr">' + amtDisplay + '</bdi></div>' +
          '</div>' +
          '<div class="recurring-occ-actions">' +
            (occ.status === 'paid'
              ? '<button type="button" class="btn btn-outlined" data-rec-occ-status="pending" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '">החזר לממתין</button>'
              : '<button type="button" class="btn btn-outlined" data-rec-occ-status="paid" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '">סמן כשולם</button>') +
            (occ.status === 'skipped'
              ? '<button type="button" class="btn btn-outlined" data-rec-occ-status="pending" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '">בטל דילוג</button>'
              : '<button type="button" class="btn btn-outlined" data-rec-occ-status="skipped" data-tmpl-id="' + A.esc(occ.templateId) + '" data-occ-date="' + A.esc(occ.dateYMD) + '">דלג</button>') +
            '<button type="button" class="btn btn-outlined" data-rec-occ-edit-amt="' + A.esc(occ.id) + '">ערוך סכום</button>' +
          '</div>' +
          editRowHtml +
        '</div>';
      }).join('');
    }

    if (tmplCountBadge) {
      tmplCountBadge.textContent = data.templates.length > 0 ? (data.templates.length + ' תבניות') : '';
    }

    if (!data.templates.length) {
      tmplListEl.innerHTML = '<div class="empty-state-cta-wrap"><span>עדיין לא נוספו תנועות קבועות — הוסף תבנית כדי לעקוב אחר שכירות, מינויים או משכורת.</span><button type="button" class="btn btn-primary" data-rec-empty-add="1">הוסף תבנית ראשונה</button></div>';
    } else {
      tmplListEl.innerHTML = data.templates.map(function (tmpl) {
        var isActive = tmpl.active !== false;
        var kindLbl = tmpl.kind === 'income' ? 'הכנסה' : 'הוצאה';
        var kindCls = tmpl.kind === 'income' ? 'is-income' : 'is-expense';
        var rangeText = 'החל מ-' + formatYmdDisplay(tmpl.startDate) + (tmpl.endDate ? (' עד ' + formatYmdDisplay(tmpl.endDate)) : '');
        return '<div class="recurring-card' + (isActive ? '' : ' is-paused') + '" data-tmpl-id="' + A.esc(tmpl.id) + '">' +
          '<div class="recurring-card-top">' +
            '<div class="recurring-card-info">' +
              '<div class="recurring-occ-title-row">' +
                '<strong class="recurring-occ-name"><bdi>' + A.esc(tmpl.name || 'תנועה קבועה') + '</bdi></strong>' +
                '<span class="trash-badge">' + kindLbl + '</span>' +
                (tmpl.category ? ('<span class="trash-badge"><bdi>' + A.esc(tmpl.category) + '</bdi></span>') : '') +
                (!isActive ? '<span class="trash-badge">מושהה</span>' : '') +
              '</div>' +
              '<div class="recurring-occ-meta">' +
                '<span>' + A.esc(describeSchedule(tmpl)) + '</span>' +
                '<span>· ' + A.esc(rangeText) + '</span>' +
                (tmpl.note ? ('<span>· <bdi>' + A.esc(tmpl.note) + '</bdi></span>') : '') +
              '</div>' +
            '</div>' +
            '<div class="recurring-occ-amount num ' + kindCls + '"><bdi dir="ltr">' + (tmpl.kind === 'income' ? '+' : '-') + formatMoneyAgorot(tmpl.amountAgorot) + '</bdi></div>' +
          '</div>' +
          '<div class="recurring-occ-actions">' +
            '<button type="button" class="btn btn-outlined" data-rec-tmpl-edit="' + A.esc(tmpl.id) + '">ערוך</button>' +
            '<button type="button" class="btn btn-outlined" data-rec-tmpl-toggle="' + A.esc(tmpl.id) + '">' + (isActive ? 'השהה' : 'הפעל') + '</button>' +
            '<button type="button" class="btn btn-danger-outline" data-rec-tmpl-del="' + A.esc(tmpl.id) + '">מחק</button>' +
          '</div>' +
        '</div>';
      }).join('');
    }
  }

  function openRecurringModal(openNewForm) {
    var modal = document.getElementById('recurringModal');
    if (!modal) return;
    recurringUiState.editingOccId = null;
    if (openNewForm) {
      recurringUiState.formOpen = true;
      resetRecurringForm();
    }
    renderRecurringModal();
    if (A.openModalA11y) A.openModalA11y(modal, document.getElementById('closeRecurringModalBtn'));
    else modal.classList.remove('hidden');
  }

  function closeRecurringModal() {
    var modal = document.getElementById('recurringModal');
    recurringUiState.editingOccId = null;
    if (A.closeModalA11y) A.closeModalA11y(modal);
    else if (modal) modal.classList.add('hidden');
  }

  var recSaving = false;

  function setRecFormError(msg) {
    var box = document.getElementById('recFormErrorBox');
    if (!box) return;
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  function saveRecAddDraft() {
    if (recurringUiState.editingTemplateId || !A.saveFormDraft) return;
    A.saveFormDraft('recAdd', {
      name: (document.getElementById('recFormName') || {}).value || '',
      kind: (document.getElementById('recFormKind') || {}).value || 'expense',
      amount: (document.getElementById('recFormAmount') || {}).value || '',
      category: (document.getElementById('recFormCategory') || {}).value || '',
      frequency: (document.getElementById('recFormFreq') || {}).value || 'monthly',
      note: (document.getElementById('recFormNote') || {}).value || ''
    });
  }

  function restoreRecAddDraft() {
    if (recurringUiState.editingTemplateId || !A.loadFormDraft) return;
    var draft = A.loadFormDraft('recAdd');
    if (!draft || typeof draft !== 'object') return;
    if (draft.name) document.getElementById('recFormName').value = draft.name;
    if (draft.kind === 'income' || draft.kind === 'expense') document.getElementById('recFormKind').value = draft.kind;
    if (draft.amount) document.getElementById('recFormAmount').value = draft.amount;
    if (draft.category) document.getElementById('recFormCategory').value = draft.category;
    if (draft.frequency === 'monthly' || draft.frequency === 'yearly' || draft.frequency === 'weekly') {
      document.getElementById('recFormFreq').value = draft.frequency;
    }
    if (draft.note) document.getElementById('recFormNote').value = draft.note;
    syncFormFrequencyFields();
  }

  function saveTemplateFromForm() {
    if (recSaving) return;
    var M = getMoney();
    if (!M) return;
    if (S.isBootSyncPending) {
      setRecFormError('ממתין להשלמת הסנכרון מהענן...');
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
      return;
    }

    var saveBtn = document.getElementById('recFormSaveBtn');
    var name = String(document.getElementById('recFormName').value || '').trim();
    var kind = document.getElementById('recFormKind').value === 'income' ? 'income' : 'expense';
    var rawAmt = String(document.getElementById('recFormAmount').value || '').trim();
    var category = String(document.getElementById('recFormCategory').value || '').trim();
    var frequency = document.getElementById('recFormFreq').value || 'monthly';
    var dayOfMonth = Math.min(31, Math.max(1, Math.floor(Number(document.getElementById('recFormDayOfMonth').value) || 1)));
    var monthOfYear = Math.min(12, Math.max(1, Math.floor(Number(document.getElementById('recFormMonthOfYear').value) || 1)));
    var intervalWeeks = Math.min(52, Math.max(1, Math.floor(Number(document.getElementById('recFormIntervalWeeks').value) || 1)));
    var startDate = String(document.getElementById('recFormStartDate').value || '').trim();
    var endDateRaw = String(document.getElementById('recFormEndDate').value || '').trim();
    var active = !!document.getElementById('recFormActive').checked;
    var note = String(document.getElementById('recFormNote').value || '').trim();

    if (!name) {
      setRecFormError('נא להזין שם לתנועה הקבועה (לדוגמה: שכירות או ספוטיפיי).');
      document.getElementById('recFormName').focus();
      A.showToast('נא להזין שם לתנועה הקבועה');
      return;
    }

    var parsedMath = A.parseMathAmount ? A.parseMathAmount(rawAmt, { decimals: 2, commaAsDecimal: false }) : null;
    var amountAgorot = parsedMath ? M.toAgorot(parsedMath.value) : M.toAgorotOrNull(rawAmt);
    if (amountAgorot === null || amountAgorot < 0) {
      setRecFormError('נא להזין סכום תקין בשקלים (לדוגמה: 3500).');
      document.getElementById('recFormAmount').focus();
      A.showToast('נא להזין סכום תקין');
      return;
    }

    if (!M.parseYMD(startDate)) {
      startDate = M.todayYMDJerusalem();
    }
    var endDate = endDateRaw ? (M.parseYMD(endDateRaw) ? endDateRaw : null) : null;
    if (endDate && endDate < startDate) {
      setRecFormError('תאריך הסיום לא יכול להיות לפני תאריך ההתחלה.');
      document.getElementById('recFormEndDate').focus();
      A.showToast('תאריך הסיום לא יכול להיות לפני תאריך ההתחלה');
      return;
    }

    recSaving = true;
    if (saveBtn) saveBtn.disabled = true;
    try {
      setRecFormError('');
      var data = ensureRecurringArrays();
      var editingId = recurringUiState.editingTemplateId;

      A.pushUndo('main', editingId ? 'עריכת תנועה קבועה' : 'הוספת תנועה קבועה');

      var tmplObj = {
        id: editingId || ('rec-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
        name: name,
        kind: kind,
        amountAgorot: Math.max(0, amountAgorot),
        category: category,
        frequency: (frequency === 'yearly' || frequency === 'weekly' || frequency === 'monthly') ? frequency : 'monthly',
        dayOfMonth: dayOfMonth,
        monthOfYear: monthOfYear,
        intervalWeeks: intervalWeeks,
        startDate: startDate,
        endDate: endDate,
        active: active,
        note: note
      };

      if (editingId) {
        var foundIdx = -1;
        for (var i = 0; i < data.templates.length; i++) {
          if (data.templates[i] && data.templates[i].id === editingId) { foundIdx = i; break; }
        }
        if (foundIdx >= 0) data.templates[foundIdx] = tmplObj;
        else data.templates.push(tmplObj);
      } else {
        data.templates.push(tmplObj);
        if (A.clearFormDraft) A.clearFormDraft('recAdd');
      }

      recurringUiState.formOpen = false;
      resetRecurringForm();
      if (A.renderAll) A.renderAll();
      else {
        renderRecurringAlertsBanner();
        renderRecurringModal();
      }
      if (A.persistState) A.persistState();
      A.showToast(editingId ? 'התבנית עודכנה' : 'התבנית נוספה', 'בטל', A.performUndo);
    } finally {
      setTimeout(function () {
        recSaving = false;
        if (saveBtn) saveBtn.disabled = false;
      }, 250);
    }
  }

  function setupRecurringHandlers() {
    var openBtn = document.getElementById('openRecurringBtn');
    if (openBtn) {
      openBtn.addEventListener('click', function () {
        openRecurringModal(false);
      });
    }

    var openFromSettingsBtn = document.getElementById('openRecurringFromSettingsBtn');
    if (openFromSettingsBtn) {
      openFromSettingsBtn.addEventListener('click', function () {
        var cloudModal = document.getElementById('cloudModal');
        if (cloudModal) {
          if (A.closeModalA11y) A.closeModalA11y(cloudModal);
          else cloudModal.classList.add('hidden');
        }
        openRecurringModal(false);
      });
    }

    var alertsContainer = document.getElementById('mainRecurringAlerts');
    if (alertsContainer) {
      alertsContainer.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('[data-open-recurring-banner]')) {
          openRecurringModal(false);
        }
      });
      alertsContainer.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest && e.target.closest('[data-open-recurring-banner]')) {
          e.preventDefault();
          openRecurringModal(false);
        }
      });
    }

    var modalEl = document.getElementById('recurringModal');
    if (!modalEl) return;

    var closeBtn = document.getElementById('closeRecurringModalBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeRecurringModal);
    modalEl.addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeRecurringModal();
    });

    var toggleAddBtn = document.getElementById('recToggleAddFormBtn');
    if (toggleAddBtn) {
      toggleAddBtn.addEventListener('click', function () {
        setRecFormError('');
        if (recurringUiState.formOpen) {
          recurringUiState.formOpen = false;
          resetRecurringForm();
        } else {
          recurringUiState.formOpen = true;
          resetRecurringForm();
          restoreRecAddDraft();
        }
        renderRecurringModal();
        if (recurringUiState.formOpen) {
          var nameEl = document.getElementById('recFormName');
          if (nameEl) nameEl.focus();
        }
      });
    }

    var cancelFormBtn = document.getElementById('recFormCancelBtn');
    if (cancelFormBtn) {
      cancelFormBtn.addEventListener('click', function () {
        setRecFormError('');
        if (!recurringUiState.editingTemplateId && A.clearFormDraft) A.clearFormDraft('recAdd');
        recurringUiState.formOpen = false;
        resetRecurringForm();
        renderRecurringModal();
      });
    }

    ['recFormName', 'recFormKind', 'recFormAmount', 'recFormCategory', 'recFormFreq', 'recFormNote'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () { setRecFormError(''); saveRecAddDraft(); });
      el.addEventListener('change', function () { setRecFormError(''); saveRecAddDraft(); });
    });

    var freqSel = document.getElementById('recFormFreq');
    if (freqSel) {
      freqSel.addEventListener('change', syncFormFrequencyFields);
    }

    var saveBtn = document.getElementById('recFormSaveBtn');
    if (saveBtn) {
      saveBtn.addEventListener('click', saveTemplateFromForm);
    }

    var occListEl = document.getElementById('recOccurrencesList');
    if (occListEl) {
      occListEl.addEventListener('click', function (e) {
        var M = getMoney();
        if (!M) return;

        var statusBtn = e.target.closest ? e.target.closest('[data-rec-occ-status]') : null;
        if (statusBtn) {
          if (S.isBootSyncPending) { A.showToast('ממתין להשלמת הסנכרון מהענן...'); return; }
          var nextStatus = statusBtn.dataset.recOccStatus;
          var tId = statusBtn.dataset.tmplId;
          var occDate = statusBtn.dataset.occDate;
          A.pushUndo('main', 'עדכון סטטוס מופע קבוע');
          upsertInstanceOverride(tId, occDate, function (cur) {
            cur.status = nextStatus;
            cur.paidAt = nextStatus === 'paid' ? new Date().toISOString() : null;
            return cur;
          });
          if (A.renderAll) A.renderAll();
          else { renderRecurringAlertsBanner(); renderRecurringModal(); }
          if (A.persistState) A.persistState();
          var toastTxt = nextStatus === 'paid' ? 'סומן כשולם (מעקב בלבד)' : (nextStatus === 'skipped' ? 'המופע סומן כדילוג' : 'הוחזר לממתין');
          A.showToast(toastTxt, 'בטל', A.performUndo);
          return;
        }

        var editAmtBtn = e.target.closest ? e.target.closest('[data-rec-occ-edit-amt]') : null;
        if (editAmtBtn) {
          recurringUiState.editingOccId = editAmtBtn.dataset.recOccEditAmt;
          renderRecurringModal();
          var inp = occListEl.querySelector('[data-rec-occ-amt-input]');
          if (inp) { inp.focus(); inp.select(); }
          return;
        }

        var cancelAmtBtn = e.target.closest ? e.target.closest('[data-rec-occ-cancel-amt]') : null;
        if (cancelAmtBtn) {
          recurringUiState.editingOccId = null;
          renderRecurringModal();
          return;
        }

        var saveAmtBtn = e.target.closest ? e.target.closest('[data-rec-occ-save-amt]') : null;
        if (saveAmtBtn) {
          if (S.isBootSyncPending) { A.showToast('ממתין להשלמת הסנכרון מהענן...'); return; }
          var oId = saveAmtBtn.dataset.occId;
          var amtInput = occListEl.querySelector('[data-rec-occ-amt-input="' + A.cssEscapeValue(oId) + '"]');
          var rawVal = amtInput ? String(amtInput.value || '').trim() : '';
          var parsedMath = A.parseMathAmount ? A.parseMathAmount(rawVal, { decimals: 2, commaAsDecimal: false }) : null;
          var newAg = parsedMath ? M.toAgorot(parsedMath.value) : M.toAgorotOrNull(rawVal);
          if (newAg === null || newAg < 0) {
            A.showToast('סכום לא תקין');
            if (amtInput) amtInput.focus();
            return;
          }
          A.pushUndo('main', 'עריכת סכום למופע בודד');
          upsertInstanceOverride(saveAmtBtn.dataset.tmplId, saveAmtBtn.dataset.occDate, function (cur) {
            cur.amountAgorot = Math.max(0, newAg);
            return cur;
          });
          recurringUiState.editingOccId = null;
          if (A.renderAll) A.renderAll();
          else { renderRecurringAlertsBanner(); renderRecurringModal(); }
          if (A.persistState) A.persistState();
          A.showToast('סכום המופע עודכן (התבנית לא שונתה)', 'בטל', A.performUndo);
          return;
        }

        var resetAmtBtn = e.target.closest ? e.target.closest('[data-rec-occ-reset-amt]') : null;
        if (resetAmtBtn) {
          if (S.isBootSyncPending) { A.showToast('ממתין להשלמת הסנכרון מהענן...'); return; }
          A.pushUndo('main', 'איפוס סכום למופע בודד');
          upsertInstanceOverride(resetAmtBtn.dataset.tmplId, resetAmtBtn.dataset.occDate, function (cur) {
            cur.amountAgorot = null;
            return cur;
          });
          recurringUiState.editingOccId = null;
          if (A.renderAll) A.renderAll();
          else { renderRecurringAlertsBanner(); renderRecurringModal(); }
          if (A.persistState) A.persistState();
          A.showToast('הסכום אופס לברירת המחדל של התבנית', 'בטל', A.performUndo);
        }
      });

      occListEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.recOccAmtInput) {
          e.preventDefault();
          var row = e.target.closest('.recurring-inline-edit');
          var saveBtnEl = row && row.querySelector('[data-rec-occ-save-amt]');
          if (saveBtnEl) saveBtnEl.click();
        }
      });
    }

    var tmplListEl = document.getElementById('recTemplatesList');
    if (tmplListEl) {
      tmplListEl.addEventListener('click', function (e) {
        var emptyAddBtn = e.target.closest ? e.target.closest('[data-rec-empty-add]') : null;
        if (emptyAddBtn) {
          setRecFormError('');
          recurringUiState.formOpen = true;
          resetRecurringForm();
          restoreRecAddDraft();
          renderRecurringModal();
          var nameFocus = document.getElementById('recFormName');
          if (nameFocus) nameFocus.focus();
          return;
        }
        var data = ensureRecurringArrays();
        var editBtn = e.target.closest ? e.target.closest('[data-rec-tmpl-edit]') : null;
        if (editBtn) {
          var editId = editBtn.dataset.recTmplEdit;
          var found = data.templates.find(function (t) { return t && t.id === editId; });
          if (found) loadTemplateIntoForm(found);
          return;
        }

        var toggleBtn = e.target.closest ? e.target.closest('[data-rec-tmpl-toggle]') : null;
        if (toggleBtn) {
          if (S.isBootSyncPending) { A.showToast('ממתין להשלמת הסנכרון מהענן...'); return; }
          var toggleId = toggleBtn.dataset.recTmplToggle;
          var tIdx = data.templates.findIndex(function (t) { return t && t.id === toggleId; });
          if (tIdx < 0) return;
          A.pushUndo('main', 'שינוי מצב תנועה קבועה');
          data.templates[tIdx].active = data.templates[tIdx].active === false;
          if (A.renderAll) A.renderAll();
          else { renderRecurringAlertsBanner(); renderRecurringModal(); }
          if (A.persistState) A.persistState();
          A.showToast(data.templates[tIdx].active ? 'התבנית הופעלה' : 'התבנית הושהתה', 'בטל', A.performUndo);
          return;
        }

        var delBtn = e.target.closest ? e.target.closest('[data-rec-tmpl-del]') : null;
        if (delBtn) {
          if (S.isBootSyncPending) { A.showToast('ממתין להשלמת הסנכרון מהענן...'); return; }
          var delId = delBtn.dataset.recTmplDel;
          var dIdx = data.templates.findIndex(function (t) { return t && t.id === delId; });
          if (dIdx < 0) return;
          var delName = data.templates[dIdx].name || 'תבנית';
          A.pushUndo('main', 'מחיקת תנועה קבועה: ' + delName);
          data.templates.splice(dIdx, 1);
          if (recurringUiState.editingTemplateId === delId) {
            recurringUiState.formOpen = false;
            resetRecurringForm();
          }
          if (A.renderAll) A.renderAll();
          else { renderRecurringAlertsBanner(); renderRecurringModal(); }
          if (A.persistState) A.persistState();
          A.showToast('התבנית הועברה לסל המחזור', 'בטל', A.performUndo);
        }
      });
    }
  }

  A.renderRecurringAlertsBanner = renderRecurringAlertsBanner;
  A.renderRecurringModal = renderRecurringModal;
  A.openRecurringModal = openRecurringModal;
  A.closeRecurringModal = closeRecurringModal;
  A.setupRecurringHandlers = setupRecurringHandlers;
})();

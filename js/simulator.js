(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  // ==================== RUNTIME SIMULATOR STATE ====================
  var simState = {
    loading: false,
    followupLoading: false,
    error: '',
    promptText: '',
    followupDraft: '',
    lastFailedFollowup: '',
    currentPlan: null,
    selectedOptionIdx: 0,
    modelUsed: '',
    isLocalFallback: false,
    thread: [],      // [{ role: 'user' | 'model', text: '...' }]
    apiContents: [], // Gemini REST multi-turn contents array
    abortCtrl: null,
    reqSeq: 0
  };

  function getEffectiveRowCatAmount(row, valueField) {
    if (!row) return 0;
    var cat = A.getCategoryByValueField ? A.getCategoryByValueField(valueField) : null;
    if (cat) {
      var items = A.getRowSubItems(row, cat.itemsField);
      if (items.length > 0) return A.sumSubItems(items);
    }
    return Math.round(Number(row[valueField]) || 0);
  }

  function findRowIndexById(rows, rowId) {
    if (!rowId || !Array.isArray(rows)) return -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].id === rowId) return i;
    }
    return -1;
  }

  function findHebrewMonthInText(text, months) {
    var src = String(text || '');
    for (var i = 0; i < months.length; i++) {
      var mName = months[i];
      if (!mName) continue;
      var re = new RegExp('(?:^|[\\s,.;:\\-״"\'()\\/])(?:[בלמוהכש])?' + mName + '(?=$|[\\s,.;:\\-״"\'()\\/\\d])');
      if (re.test(src)) return mName;
    }
    return '';
  }

  var QUICK_EXAMPLES = [
    {
      label: 'חופשה בארה״ב באוגוסט (20,000 ₪)',
      text: 'אני רוצה לצאת לחופשה בארצות הברית בחודש אוגוסט למשך חודש ואני צריך תקציב של 20,000 שקלים'
    },
    {
      label: 'מחשב חדש בעוד 3 חודשים (7,500 ₪)',
      text: 'אני רוצה לקנות מחשב חדש בעוד 3 חודשים בתקציב של 7,500 שקלים בלי לפגוע בכרית הביטחון'
    },
    {
      label: 'קניית רכב תוך חצי שנה (35,000 ₪)',
      text: 'אני רוצה לחסוך 35,000 שקלים לקניית רכב תוך 6 חודשים — מה הדרכים הכי נוחות לקצץ?'
    },
    {
      label: 'טיול קיץ ביולי (12,000 ₪)',
      text: 'אני מתכנן טיול לחו״ל בחודש יולי וצריך לחסוך 12,000 שקלים עד אז'
    }
  ];

  var FOLLOWUP_CHIPS = [
    'אל תיגע באחוז ההשקעה בכלל',
    'תשאיר את החודש הקרוב בלי קיצוץ',
    'דחה את היעד בחודשיים כדי שיהיה נוח יותר',
    'הקטן את תקציב היעד ב-20%',
    'תוסיף לי הכנסה נוספת של 3,000 ₪ בחודש הבא'
  ];

  // ==================== GEMINI STRUCTURED OUTPUT SCHEMA ====================
  var GOAL_PLAN_SCHEMA = {
    type: 'OBJECT',
    properties: {
      coachReply: { type: 'STRING', description: 'Direct conversational Hebrew reply (1-2 sentences) acknowledging the user request or follow-up adjustment and explaining what changed' },
      goalTitle: { type: 'STRING', description: 'Short Hebrew title of the user goal (e.g. חופשה בארצות הברית)' },
      goalAmount: { type: 'INTEGER', description: 'Total target budget needed in ILS (positive integer)' },
      targetMonthIdx: { type: 'INTEGER', description: '0-based index in months[] of the target month, or -1 if target month is beyond the current table' },
      targetMonthLabel: { type: 'STRING', description: 'Hebrew name of the target month or timeframe (e.g. אוגוסט)' },
      extraMonthsBeyondTable: { type: 'INTEGER', description: '0 if targetMonthIdx is inside months[]; otherwise how many additional months after the last month in months[] until the target month' },
      feasibility: { type: 'STRING', enum: ['already_covered', 'comfortable', 'achievable', 'tight'] },
      feasibilityHeadline: { type: 'STRING', description: 'One concise Hebrew sentence summarizing how much needs to be saved and whether it is realistic' },
      extraContextNote: { type: 'STRING', description: 'Optional short Hebrew note about nuances mentioned by user (e.g., trip duration, lost income, existing surplus)' },
      options: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            id: { type: 'STRING' },
            title: { type: 'STRING', description: 'Clear Hebrew option title (e.g. מסלול מאוזן)' },
            badge: { type: 'STRING', description: 'Short pill label (e.g. מומלץ, ללא פגיעה בהשקעות, נוח ביום-יום)' },
            difficulty: { type: 'STRING', enum: ['easy', 'medium', 'hard'] },
            strategyType: { type: 'STRING', enum: ['balanced', 'expenses_only', 'invest_flex', 'combined'] },
            summary: { type: 'STRING', description: '1-2 sentence Hebrew explanation of how this cutback plan reaches the exact goal' },
            categoryCuts: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  label: { type: 'STRING', description: 'Hebrew expense category or item to cut' },
                  monthlyCut: { type: 'INTEGER', description: 'Positive monthly savings in ILS' },
                  note: { type: 'STRING', description: 'Concrete Hebrew explanation of the cut' }
                },
                required: ['label', 'monthlyCut', 'note']
              }
            },
            monthlyAdjustments: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  rowIdx: { type: 'INTEGER', description: 'Exact 0-based idx from months[] (or extended virtual index) of any relevant month to adjust — locked months ARE allowed in the simulator' },
                  month: { type: 'STRING' },
                  ongoingDelta: { type: 'INTEGER', description: 'Change to ongoing expenses in ILS (negative = cut expenses, e.g. -800)' },
                  specialDelta: { type: 'INTEGER', description: 'Change to special expenses in ILS (negative = cut/defer special expense, 0 if unchanged)' },
                  incomeDelta: { type: 'INTEGER', description: 'Change to income in ILS (usually 0, or negative if unpaid leave / positive if extra shifts)' },
                  newInvestPct: { type: 'INTEGER', description: 'New investment % of income (0-100), or -1 to leave investment % unchanged' },
                  reason: { type: 'STRING', description: 'Short Hebrew reason for this month adjustment' }
                },
                required: ['rowIdx', 'month', 'ongoingDelta', 'specialDelta', 'incomeDelta', 'newInvestPct', 'reason']
              }
            },
            tips: {
              type: 'ARRAY',
              items: { type: 'STRING' }
            }
          },
          required: ['id', 'title', 'badge', 'difficulty', 'strategyType', 'summary', 'categoryCuts', 'monthlyAdjustments', 'tips']
        }
      }
    },
    required: ['coachReply', 'goalTitle', 'goalAmount', 'targetMonthIdx', 'targetMonthLabel', 'extraMonthsBeyondTable', 'feasibility', 'feasibilityHeadline', 'extraContextNote', 'options']
  };

  var SIM_SYSTEM_PROMPT = [
    'אתה יועץ פיננסי אישי חד ומדויק בעברית לאפליקציית ניהול תקציב ישראלית (בשקלים ₪).',
    'המשתמש מתכנן יעד פיננסי במלל חופשי ויכול להמשיך לדבר איתך ולהגיב להצעות שנתת כדי לשנות אילוצים (למשל לא לקצץ בחודש מסוים, לשמור על השקעה, להוסיף הכנסה, לשנות תאריך או תקציב).',
    'כללים קריטיים:',
    '1. חשוב מאוד: הסימולטור מבודד ואינו משנה את התקציב הראשי ללא אישור — לכן מותר ורצוי להציע שינויים והתאמות גם בחודשים שמסומנים כ-locked: true! לעולם אל תסרב להציע שינוי בגלל ש-locked הוא true, ולעולם אל תכתוב למשתמש שאי אפשר לשנות חודשים נעולים. הימנע רק משינוי חודשי עבר שכבר חלפו (idx < currentMonthIdx), אלא אם המשתמש ביקש אחרת.',
    '2. אם חודש היעד קיים במערך months[], תן את ה-idx המדויק שלו ב-targetMonthIdx ו-extraMonthsBeyondTable: 0. אם חודש היעד מאוחר מהחודש האחרון בטבלה, תן targetMonthIdx: -1 ואת מספר החודשים הנוספים ב-extraMonthsBeyondTable (ותוכל לתת rowIdx גם עבור החודשים הווירטואליים ההמשכיים החל מ-months.length).',
    '3. ודא שהסכום המצטבר של הקיצוצים/התאמות ההשקעה בכל אפשרות סוגר במדויק את הפער הנדרש (goalAmount פחות העודף הפנוי מעל safetyCushion בחודש היעד). אם כבר יש לו מספיק כסף מעל כרית הביטחון — ציין feasibility: "already_covered" והצע גם אפשרות ללא קיצוץ וגם אפשרויות לשמירה על כרית גדולה יותר.',
    '4. הצע 3 אסטרטגיות מובחנות ופרקטיות (או עדכן אותן במדויק לפי תגובת ההמשך של המשתמש).',
    '5. אם קיים closedCategoryStats (אוכל, אוכל מזדמן, תרבות, קניות, כללי), פרט ב-categoryCuts קיצוצים ריאליים ומדויקים לפי הקטגוריות האמיתיות שלו.',
    '6. בשדה coachReply כתוב תגובה אישית וקצרה (1–2 משפטים) שמתייחסת ישירות למה שהמשתמש ביקש/הגיב עכשיו.',
    '7. כתוב הכל בעברית טבעית, חדה, תמציתית וללא מליצות.'
  ].join('\n');

  // ==================== DETERMINISTIC MATH VERIFICATION ENGINE ====================
  function buildExtendedRows(baseRows, extraMonthsCount, fallbackIncome, fallbackOngoing, fallbackInvestPct) {
    var rows = A.clone(baseRows || []);
    var extra = Math.min(24, Math.max(0, Math.round(Number(extraMonthsCount) || 0)));
    for (var i = 0; i < extra; i++) {
      var prev = rows[rows.length - 1] || null;
      var nextRow = A.buildNewRowFromPrevious(rows, 'vsim', fallbackInvestPct);
      if (!prev) {
        nextRow.income = fallbackIncome;
        nextRow.ongoing = fallbackOngoing;
        nextRow.investPct = fallbackInvestPct;
        nextRow.invest = Math.round(fallbackIncome * (fallbackInvestPct / 100));
      }
      nextRow._virtual = true;
      rows.push(nextRow);
    }
    return rows;
  }

  function verifyAndEnrichPlan(rawPlan) {
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var baseRows = m.v2Rows || [];
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var safetyCushion = Math.max(0, Number(m.v2SafetyCushion) || 0);
    var baseSeries = A.computeSeries(m.v2StartBalance, baseRows, novAdj, m.v2Loans);
    var curIdx = A.findCurrentMonthIndex(baseSeries.rows);
    var startPlanIdx = curIdx >= 0 ? curIdx : 0;

    var goalAmount = Math.max(0, Math.round(Number(rawPlan.goalAmount) || 0));
    var extraMonths = Math.min(24, Math.max(0, Math.round(Number(rawPlan.extraMonthsBeyondTable) || 0)));
    var targetIdx = typeof rawPlan.targetMonthIdx === 'number' ? Math.round(rawPlan.targetMonthIdx) : -1;

    var avgInc = baseRows.length ? Math.round(baseSeries.totalIncome / baseRows.length) : 8000;
    var avgOng = baseRows.length ? Math.round(baseSeries.totalOngoing / baseRows.length) : 3200;
    var lastInvPct = baseRows.length ? A.getRowInvestPct(baseRows[baseRows.length - 1]) : 30;

    var extendedBaseRows = extraMonths > 0
      ? buildExtendedRows(baseRows, extraMonths, avgInc, avgOng, lastInvPct)
      : A.clone(baseRows);

    if (targetIdx < 0 || targetIdx >= extendedBaseRows.length) {
      targetIdx = Math.max(0, extendedBaseRows.length - 1);
    }

    var extBaselineSeries = A.computeSeries(m.v2StartBalance, extendedBaseRows, novAdj, m.v2Loans);
    var baselineAtTarget = extBaselineSeries.rows[targetIdx] ? extBaselineSeries.rows[targetIdx].endBalance : extBaselineSeries.endBalance;
    var baselineMinFromTarget = Infinity;
    for (var b = targetIdx; b < extBaselineSeries.rows.length; b++) {
      if (extBaselineSeries.rows[b].endBalance < baselineMinFromTarget) {
        baselineMinFromTarget = extBaselineSeries.rows[b].endBalance;
      }
    }
    if (!isFinite(baselineMinFromTarget)) baselineMinFromTarget = baselineAtTarget;

    // Include any existing shortfall below safetyCushion so saving exactGapNeeded lands on >= safetyCushion
    var exactGapNeeded = Math.max(0, Math.round(goalAmount - (baselineMinFromTarget - safetyCushion)));

    // Saving window: ALL months from current month through target month (locked months ARE included in Simulator!)
    var savingMonthsCount = Math.max(1, targetIdx - startPlanIdx + 1);
    var targetRowObj = extendedBaseRows[targetIdx] || null;
    var targetRowId = (targetRowObj && !targetRowObj._virtual && targetRowObj.id) ? targetRowObj.id : '';

    var rawOptions = Array.isArray(rawPlan.options) ? rawPlan.options : [];
    var verifiedOptions = rawOptions.map(function (opt, optIdx) {
      var simRows = A.clone(extendedBaseRows);
      var appliedAdjustments = [];
      var totalOngoingCut = 0;
      var totalSpecialCut = 0;
      var totalInvestDiff = 0;
      var totalIncomeDiff = 0;

      var adjs = Array.isArray(opt.monthlyAdjustments) ? opt.monthlyAdjustments : [];
      var touchedMap = {};

      adjs.forEach(function (adj) {
        var rIdx = typeof adj.rowIdx === 'number' ? Math.round(adj.rowIdx) : -1;
        if (rIdx < 0 || rIdx >= simRows.length) return;
        if (touchedMap[rIdx]) return;
        var row = simRows[rIdx];
        if (!row) return;
        touchedMap[rIdx] = true;

        var origIncome = getEffectiveRowCatAmount(row, 'income');
        var origOngoing = getEffectiveRowCatAmount(row, 'ongoing');
        var origSpecial = getEffectiveRowCatAmount(row, 'special');
        var origInvest = Math.round(Number(row.invest) || 0);
        var origInvestPct = A.getRowInvestPct(row);

        var incDelta = Math.round(Number(adj.incomeDelta) || 0);
        var ongDelta = Math.round(Number(adj.ongoingDelta) || 0);
        var specDelta = Math.round(Number(adj.specialDelta) || 0);

        var nextIncome = Math.max(0, origIncome + incDelta);
        var nextOngoing = Math.max(0, origOngoing + ongDelta);
        var nextSpecial = Math.max(0, origSpecial + specDelta);
        var nextInvestPct = (typeof adj.newInvestPct === 'number' && adj.newInvestPct >= 0 && adj.newInvestPct <= 100)
          ? Math.round(adj.newInvestPct)
          : origInvestPct;
        var nextInvest = Math.round(nextIncome * (nextInvestPct / 100));

        // Update sub-item arrays safely when present so computeSeries never ignores simulator adjustments
        if (nextIncome !== origIncome) {
          A.applyCategoryTargetToRow(row, 'income', nextIncome, 'התאמת הכנסה (סימולטור)', 'sim_adjust');
        }
        if (nextOngoing !== origOngoing) {
          A.applyCategoryTargetToRow(row, 'ongoing', nextOngoing, 'התאמת שוטפות (סימולטור)', 'sim_adjust');
        }
        if (nextSpecial !== origSpecial) {
          A.applyCategoryTargetToRow(row, 'special', nextSpecial, 'התאמת מיוחדות (סימולטור)', 'sim_adjust');
        }
        row.investPct = nextInvestPct;
        row.invest = nextInvest;

        // Clear any manualEndBalance override in the simulation copy so changes flow cleanly into endBalance!
        delete row.manualEndBalance;

        var realOngDelta = nextOngoing - origOngoing;
        var realSpecDelta = nextSpecial - origSpecial;
        var realInvDelta = nextInvest - origInvest;
        var realIncDelta = nextIncome - origIncome;

        if (realOngDelta !== 0 || realSpecDelta !== 0 || realInvDelta !== 0 || realIncDelta !== 0) {
          totalOngoingCut += Math.max(0, -realOngDelta);
          totalSpecialCut += Math.max(0, -realSpecDelta);
          totalInvestDiff += realInvDelta;
          totalIncomeDiff += realIncDelta;
          appliedAdjustments.push({
            rowIdx: rIdx,
            rowId: (!row._virtual && row.id) ? row.id : '',
            isVirtual: !!row._virtual,
            wasLocked: !!row.locked,
            month: row.month || adj.month || ('חודש ' + (rIdx + 1)),
            origIncome: origIncome,
            nextIncome: nextIncome,
            origOngoing: origOngoing,
            nextOngoing: nextOngoing,
            origSpecial: origSpecial,
            nextSpecial: nextSpecial,
            origInvestPct: origInvestPct,
            nextInvestPct: nextInvestPct,
            origInvest: origInvest,
            nextInvest: nextInvest,
            monthlyFreed: (realIncDelta - realOngDelta - realSpecDelta - realInvDelta),
            reason: adj.reason || ''
          });
        }
      });

      var simNoGoalSeries = A.computeSeries(m.v2StartBalance, simRows, novAdj, m.v2Loans);

      // Apply the goal expense itself in targetIdx to verify post-goal balance curve (preserving existing specialItems!)
      var simWithGoalRows = A.clone(simRows);
      if (simWithGoalRows[targetIdx] && goalAmount > 0) {
        var tGoalRow = simWithGoalRows[targetIdx];
        var existingSpecItems = A.getRowSubItems(tGoalRow, 'specialItems');
        if (existingSpecItems.length > 0) {
          tGoalRow.specialItems.push({
            id: 'it-sim-goal',
            label: rawPlan.goalTitle || 'יעד חיסכון',
            amount: goalAmount
          });
          tGoalRow.special = A.sumSubItems(tGoalRow.specialItems);
        } else {
          tGoalRow.special = Math.round((Number(tGoalRow.special) || 0) + goalAmount);
        }
        delete tGoalRow.manualEndBalance;
      }
      var simWithGoalSeries = A.computeSeries(m.v2StartBalance, simWithGoalRows, novAdj, m.v2Loans);

      var noGoalAtTarget = simNoGoalSeries.rows[targetIdx] ? simNoGoalSeries.rows[targetIdx].endBalance : simNoGoalSeries.endBalance;
      var withGoalAtTarget = simWithGoalSeries.rows[targetIdx] ? simWithGoalSeries.rows[targetIdx].endBalance : simWithGoalSeries.endBalance;
      var minAfterGoal = Infinity;
      for (var j = targetIdx; j < simWithGoalSeries.rows.length; j++) {
        if (simWithGoalSeries.rows[j].endBalance < minAfterGoal) {
          minAfterGoal = simWithGoalSeries.rows[j].endBalance;
        }
      }
      if (!isFinite(minAfterGoal)) minAfterGoal = withGoalAtTarget;

      var totalFreed = Math.round(noGoalAtTarget - baselineAtTarget);
      var monthsTouched = Math.max(1, appliedAdjustments.length);
      var avgMonthlyFreed = appliedAdjustments.length ? Math.round(totalFreed / monthsTouched) : 0;
      var coversGoal = minAfterGoal >= safetyCushion && withGoalAtTarget >= 0;
      var remainingShortfall = Math.max(0, Math.round(Math.max(0, safetyCushion) - minAfterGoal));

      return {
        id: opt.id || ('opt-' + optIdx),
        title: opt.title || ('אפשרות ' + (optIdx + 1)),
        badge: opt.badge || '',
        difficulty: opt.difficulty || 'medium',
        strategyType: opt.strategyType || 'balanced',
        summary: opt.summary || '',
        categoryCuts: Array.isArray(opt.categoryCuts) ? opt.categoryCuts : [],
        tips: Array.isArray(opt.tips) ? opt.tips : [],
        adjustments: appliedAdjustments,
        verified: {
          totalFreed: totalFreed,
          avgMonthlyFreed: avgMonthlyFreed,
          totalOngoingCut: totalOngoingCut,
          totalSpecialCut: totalSpecialCut,
          totalInvestReduced: Math.max(0, -totalInvestDiff),
          totalIncomeDiff: totalIncomeDiff,
          endBalanceAtTargetAfterGoal: withGoalAtTarget,
          minBalanceFromTargetAfterGoal: minAfterGoal,
          coversGoal: coversGoal,
          remainingShortfall: remainingShortfall,
          simWithGoalRows: simWithGoalSeries.rows,
          baselineRows: extBaselineSeries.rows
        }
      };
    });

    return {
      prompt: rawPlan.prompt || simState.promptText,
      coachReply: rawPlan.coachReply || '',
      goalTitle: rawPlan.goalTitle || 'יעד חיסכון',
      goalAmount: goalAmount,
      targetMonthIdx: targetIdx,
      targetRowId: targetRowId,
      targetMonthLabel: (extendedBaseRows[targetIdx] && extendedBaseRows[targetIdx].month) || rawPlan.targetMonthLabel || 'חודש היעד',
      targetInTable: targetIdx < baseRows.length,
      extraMonthsBeyondTable: extraMonths,
      savingMonthsCount: savingMonthsCount,
      baselineAtTarget: baselineAtTarget,
      baselineMinFromTarget: baselineMinFromTarget,
      safetyCushion: safetyCushion,
      exactGapNeeded: exactGapNeeded,
      feasibility: rawPlan.feasibility || (exactGapNeeded <= 0 ? 'already_covered' : 'achievable'),
      feasibilityHeadline: rawPlan.feasibilityHeadline || '',
      extraContextNote: rawPlan.extraContextNote || '',
      options: verifiedOptions,
      createdAt: new Date().toISOString()
    };
  }

  // ==================== LOCAL FALLBACK PARSER (NO API KEY NEEDED) ====================
  function parsePromptLocally(promptText, ctxPack) {
    var txt = String(promptText || '').trim();
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];
    var curIdx = ctxPack.curIdx >= 0 ? ctxPack.curIdx : 0;

    // 1. Parse target amount (e.g. "20,000", "20000", "20 אלף", "20K"), ignoring bare 4-digit years (2020-2039)
    var amount = 0;
    var kMatch = txt.match(/(\d+(?:[.,]\d+)?)\s*(?:אלף|k|K)/);
    if (kMatch) {
      amount = Math.round(Number(kMatch[1].replace(',', '.')) * 1000);
    } else {
      var nums = txt.match(/\d[\d,]{2,}/g);
      if (nums && nums.length) {
        var parsedNums = nums.filter(function (s) {
          var n = Number(s.replace(/,/g, ''));
          if (!isFinite(n) || n < 100) return false;
          if (s.indexOf(',') < 0 && n >= 2020 && n <= 2039) return false;
          return true;
        }).map(function (s) { return Number(s.replace(/,/g, '')); });
        if (parsedNums.length) amount = Math.max.apply(null, parsedNums);
      }
    }
    if (amount <= 0) amount = 10000;

    // 2. Parse target month name (word-bounded so "מאיפה" != "מאי") or "בעוד X חודשים" / "חצי שנה" / "שנה"
    var targetIdx = -1;
    var extraMonths = 0;
    var targetLabel = '';
    var heMonths = C.HEBREW_MONTHS || [];
    var foundMonthName = findHebrewMonthInText(txt, heMonths);

    if (foundMonthName) {
      targetLabel = foundMonthName;
      for (var ri = curIdx; ri < rows.length; ri++) {
        if (String(rows[ri].month || '').indexOf(foundMonthName) >= 0) {
          targetIdx = ri;
          break;
        }
      }
      if (targetIdx < 0) {
        var wantedMonth = heMonths.indexOf(foundMonthName);
        var lastRow = rows.length ? rows[rows.length - 1] : null;
        var lastRowMonthIdx = -1;
        if (lastRow && lastRow.month) {
          for (var lm = 0; lm < heMonths.length; lm++) {
            if (String(lastRow.month).indexOf(heMonths[lm]) >= 0) { lastRowMonthIdx = lm; break; }
          }
        }
        if (lastRowMonthIdx >= 0 && wantedMonth >= 0) {
          var diffFromLast = wantedMonth > lastRowMonthIdx
            ? (wantedMonth - lastRowMonthIdx)
            : (12 - lastRowMonthIdx + wantedMonth);
          extraMonths = Math.min(18, Math.max(1, diffFromLast));
          targetIdx = Math.max(0, rows.length - 1) + extraMonths;
        } else {
          var nowMonth = new Date().getMonth();
          var monthsFromNow = wantedMonth >= nowMonth ? (wantedMonth - nowMonth) : (12 - nowMonth + wantedMonth);
          if (monthsFromNow === 0) monthsFromNow = 12;
          var desiredIdx = curIdx + monthsFromNow;
          if (desiredIdx < rows.length) {
            targetIdx = desiredIdx;
          } else {
            extraMonths = Math.min(18, desiredIdx - Math.max(0, rows.length - 1));
            targetIdx = Math.max(0, rows.length - 1) + extraMonths;
          }
        }
      }
    } else {
      var inMonthsMatch = txt.match(/(?:בעוד|תוך)\s*(\d+)\s*חודש/);
      var monthsAhead = inMonthsMatch
        ? Math.max(1, Number(inMonthsMatch[1]))
        : (txt.indexOf('חצי שנה') >= 0 ? 6 : (txt.indexOf('שנה') >= 0 ? 12 : 4));
      var desired = curIdx + monthsAhead;
      if (desired < rows.length) {
        targetIdx = desired;
        targetLabel = rows[desired].month;
      } else {
        extraMonths = Math.min(18, desired - (rows.length - 1));
        targetIdx = rows.length - 1 + extraMonths;
        targetLabel = 'בעוד ' + monthsAhead + ' חודשים';
      }
    }

    var avgInc = rows.length ? Math.round(ctxPack.series.totalIncome / rows.length) : 8000;
    var avgOng = rows.length ? Math.round(ctxPack.series.totalOngoing / rows.length) : 3200;
    var lastInvPct = rows.length ? A.getRowInvestPct(rows[rows.length - 1]) : 30;
    var extRows = extraMonths > 0 ? buildExtendedRows(rows, extraMonths, avgInc, avgOng, lastInvPct) : A.clone(rows);
    var novAdj = m.v2NovRoundingAdj != null ? Number(m.v2NovRoundingAdj) : 0;
    var extSeries = A.computeSeries(m.v2StartBalance, extRows, novAdj, m.v2Loans);
    var safeTarget = Math.min(Math.max(0, targetIdx), extRows.length - 1);
    var cushion = ctxPack.safetyCushion || 0;

    var minFromTarget = Infinity;
    for (var k = safeTarget; k < extSeries.rows.length; k++) {
      if (extSeries.rows[k].endBalance < minFromTarget) minFromTarget = extSeries.rows[k].endBalance;
    }
    if (!isFinite(minFromTarget)) minFromTarget = extSeries.endBalance;
    var gap = Math.max(0, Math.round(amount - (minFromTarget - cushion)));

    // Include ALL months from curIdx through safeTarget (including locked rows!)
    var planIndices = [];
    for (var oi = curIdx; oi <= safeTarget && oi < extRows.length; oi++) {
      planIndices.push(oi);
    }
    if (!planIndices.length && extRows.length) planIndices.push(safeTarget);

    var nMonths = Math.max(1, planIndices.length);
    var perMonthGap = Math.ceil(gap / nMonths);

    function buildCategoryCuts(monthlyCutAmt) {
      if (monthlyCutAmt <= 0) return [];
      var stats = ctxPack.context.closedCategoryStats;
      if (stats && stats.categories && stats.categories.length) {
        var disc = stats.categories.filter(function (c) { return c.discretionary && c.avgMonthlyShekels > 0; });
        var pool = disc.length ? disc : stats.categories.filter(function (c) { return c.avgMonthlyShekels > 0; });
        var poolSum = pool.reduce(function (acc, c) { return acc + c.avgMonthlyShekels; }, 0);
        if (poolSum > 0) {
          var remain = monthlyCutAmt;
          var picked = pool.slice(0, 3);
          var outCuts = [];
          picked.forEach(function (c, i) {
            if (remain <= 0) return;
            var maxRealisticCut = Math.max(1, Math.round(c.avgMonthlyShekels * 0.8));
            var rawShare = i === picked.length - 1 ? remain : Math.round((c.avgMonthlyShekels / poolSum) * monthlyCutAmt);
            var share = Math.min(remain, maxRealisticCut, Math.max(0, rawShare));
            if (share <= 0) return;
            remain = Math.max(0, remain - share);
            outCuts.push({
              label: c.label,
              monthlyCut: share,
              note: 'צמצום מ-' + A.fmt(c.avgMonthlyShekels) + ' ל-' + A.fmt(Math.max(0, c.avgMonthlyShekels - share)) + ' בחודש'
            });
          });
          if (remain > 0) {
            outCuts.push({
              label: 'הוצאות שוטפות נוספות',
              monthlyCut: remain,
              note: 'השלמת החיסכון משאר סעיפי ההוצאות השוטפות'
            });
          }
          if (outCuts.length) return outCuts;
        }
      }
      return [{ label: 'הוצאות שוטפות', monthlyCut: monthlyCutAmt, note: 'הפחתה חודשית מתונה בהוצאות השוטפות לאורך ' + nMonths + ' חודשים' }];
    }

    var options = [];
    if (gap <= 0) {
      options.push({
        id: 'covered',
        title: 'אפשר לממן מהיתרה הקיימת (בלי קיצוץ)',
        badge: 'מומלץ',
        difficulty: 'easy',
        strategyType: 'balanced',
        summary: 'היתרה החזויה שלך כבר מכסה את כל הסכום (' + A.fmt(amount) + ') ונשארת מעל כרית הביטחון בלי צורך בקיצוץ חודשי.',
        categoryCuts: [],
        monthlyAdjustments: [],
        tips: ['כדאי לסמן את הסכום בצד כהוצאה מיוחדת בחודש היעד כדי לעקוב במדויק.']
      });
    } else {
      // Option 1: Balanced
      var balAdj = planIndices.map(function (rIdx) {
        var r = extRows[rIdx];
        var inc = Math.max(0, getEffectiveRowCatAmount(r, 'income'));
        var curOng = Math.max(0, getEffectiveRowCatAmount(r, 'ongoing'));
        var curPct = A.getRowInvestPct(r);
        var invShare = Math.round(perMonthGap * 0.45);
        var dropPct = inc > 0 ? Math.min(curPct, Math.ceil((invShare / inc) * 100)) : 0;
        var nextPct = Math.max(0, curPct - dropPct);
        var actualInvSaved = inc > 0 ? Math.round(inc * ((curPct - nextPct) / 100)) : 0;
        var ongCut = Math.min(curOng, Math.max(0, perMonthGap - actualInvSaved));
        return {
          rowIdx: rIdx,
          month: r.month,
          ongoingDelta: -ongCut,
          specialDelta: 0,
          incomeDelta: 0,
          newInvestPct: nextPct !== curPct ? nextPct : -1,
          reason: (ongCut > 0 ? ('קיצוץ ' + A.fmt(ongCut) + ' בשוטפות') : '') + (nextPct !== curPct ? ((ongCut > 0 ? ' + ' : '') + 'השקעה מ-' + curPct + '% ל-' + nextPct + '%') : '')
        };
      });
      var avgBalOng = Math.round(balAdj.reduce(function (a, x) { return a + Math.abs(x.ongoingDelta); }, 0) / nMonths);
      options.push({
        id: 'balanced',
        title: 'מסלול מאוזן (קיצוץ מתון + גמישות בהשקעה)',
        badge: 'מומלץ',
        difficulty: 'medium',
        strategyType: 'balanced',
        summary: 'שילוב של קיצוץ נוח בשוטפות והקטנה זמנית של אחוז ההשקעה עד חודש היעד — מגיע ליעד בלי להכביד מדי על היום-יום.',
        categoryCuts: buildCategoryCuts(avgBalOng),
        monthlyAdjustments: balAdj,
        tips: ['אחרי חודש היעד מחזירים את אחוז ההשקעה לרמה הרגילה.']
      });

      // Option 2: Expenses Only
      var expAdj = planIndices.map(function (rIdx) {
        var r = extRows[rIdx];
        var curOng = Math.max(0, getEffectiveRowCatAmount(r, 'ongoing'));
        var ongCut = Math.min(curOng, perMonthGap);
        return {
          rowIdx: rIdx,
          month: r.month,
          ongoingDelta: -ongCut,
          specialDelta: 0,
          incomeDelta: 0,
          newInvestPct: -1,
          reason: 'קיצוץ ' + A.fmt(ongCut) + ' בשוטפות (ללא פגיעה בהשקעות)'
        };
      });
      var avgExpOng = Math.round(expAdj.reduce(function (a, x) { return a + Math.abs(x.ongoingDelta); }, 0) / nMonths);
      options.push({
        id: 'expenses_only',
        title: 'קיצוץ הוצאות בלבד (ההשקעות נשארות מלאות)',
        badge: 'שומר על ההשקעות',
        difficulty: perMonthGap > 1500 ? 'hard' : 'medium',
        strategyType: 'expenses_only',
        summary: 'שומר על 100% מההפקדות להשקעה ומגיע ל-' + A.fmt(gap) + ' דרך התייעלות בשוטפות (' + A.fmt(avgExpOng) + '/ח׳).',
        categoryCuts: buildCategoryCuts(avgExpOng),
        monthlyAdjustments: expAdj,
        tips: ['מתאים במיוחד אם חשוב לך לא לעצור את קצב הריבית דריבית.']
      });

      // Option 3: Protect Lifestyle
      var flexAdj = planIndices.map(function (rIdx) {
        var r = extRows[rIdx];
        var inc = Math.max(0, getEffectiveRowCatAmount(r, 'income'));
        var curOng = Math.max(0, getEffectiveRowCatAmount(r, 'ongoing'));
        var curPct = A.getRowInvestPct(r);
        var dropPct = inc > 0 ? Math.min(curPct, Math.ceil((perMonthGap / inc) * 100)) : 0;
        var nextPct = Math.max(0, curPct - dropPct);
        var actualInvSaved = inc > 0 ? Math.round(inc * ((curPct - nextPct) / 100)) : 0;
        var remOngCut = Math.min(curOng, Math.max(0, perMonthGap - actualInvSaved));
        var parts = [];
        if (nextPct !== curPct) parts.push('השקעה זמנית מ-' + curPct + '% ל-' + nextPct + '%');
        if (remOngCut > 0) parts.push('קיצוץ ' + A.fmt(remOngCut) + ' בשוטפות');
        return {
          rowIdx: rIdx,
          month: r.month,
          ongoingDelta: -remOngCut,
          specialDelta: 0,
          incomeDelta: 0,
          newInvestPct: nextPct !== curPct ? nextPct : -1,
          reason: parts.join(' + ') || 'ללא שינוי בחודש זה'
        };
      });
      var avgFlexOng = Math.round(flexAdj.reduce(function (a, x) { return a + Math.abs(x.ongoingDelta); }, 0) / nMonths);
      options.push({
        id: 'invest_flex',
        title: 'שמירה על רמת החיים (האטה זמנית בהשקעות)',
        badge: 'הכי נוח ביום-יום',
        difficulty: 'easy',
        strategyType: 'invest_flex',
        summary: 'מפנה חלק מהפרשת ההשקעה החודשית לטובת היעד עד ' + targetLabel + ', עם מינימום פגיעה בשוטפות.',
        categoryCuts: buildCategoryCuts(avgFlexOng),
        monthlyAdjustments: flexAdj,
        tips: ['מושלם ליעד חד-פעמי חשוב כשלא רוצים להרגיש קיצוץ חד בשוטפות.']
      });
    }

    var headline = gap <= 0
      ? ('יש לך כבר יתרה מספקת לכיסוי ' + A.fmt(amount) + ' מעל כרית הביטחון!')
      : ('כדי לחסוך בדיוק ' + A.fmt(gap) + ' עד ' + (targetLabel || 'היעד') + ' נדרש לשחרר כ-' + A.fmt(perMonthGap) + ' בחודש לאורך ' + nMonths + ' חודשים.');

    return {
      prompt: txt,
      coachReply: headline,
      goalTitle: txt.length > 48 ? (txt.slice(0, 48).trim() + '…') : txt,
      goalAmount: amount,
      targetMonthIdx: safeTarget,
      targetMonthLabel: targetLabel || (extRows[safeTarget] && extRows[safeTarget].month) || 'חודש היעד',
      extraMonthsBeyondTable: extraMonths,
      feasibility: gap <= 0 ? 'already_covered' : (perMonthGap <= 1000 ? 'comfortable' : (perMonthGap <= 2500 ? 'achievable' : 'tight')),
      feasibilityHeadline: headline,
      extraContextNote: 'חישוב מקומי בסיסי — חבר מפתח Gemini בהגדרות כדי לשוחח בחופשיות ולקבל התאמה אישית.',
      options: options
    };
  }

  // ==================== GEMINI GOAL SIMULATION & MULTI-TURN FOLLOW-UP ====================
  function buildCompactPlanEcho(plan) {
    return JSON.stringify({
      coachReply: plan.coachReply,
      goalTitle: plan.goalTitle,
      goalAmount: plan.goalAmount,
      targetMonthIdx: plan.targetMonthIdx,
      targetMonthLabel: plan.targetMonthLabel,
      extraMonthsBeyondTable: plan.extraMonthsBeyondTable,
      exactGapNeeded: plan.exactGapNeeded,
      options: (plan.options || []).map(function (o) {
        return {
          id: o.id,
          title: o.title,
          summary: o.summary,
          totalFreed: o.verified && o.verified.totalFreed,
          endBalanceAtTargetAfterGoal: o.verified && o.verified.endBalanceAtTargetAfterGoal,
          adjustments: (o.adjustments || []).map(function (a) {
            return {
              rowIdx: a.rowIdx,
              month: a.month,
              ongoingDelta: a.nextOngoing - a.origOngoing,
              specialDelta: a.nextSpecial - a.origSpecial,
              incomeDelta: a.nextIncome - a.origIncome,
              newInvestPct: a.nextInvestPct
            };
          })
        };
      })
    });
  }

  function cancelGoalSimulation() {
    simState.reqSeq++;
    if (simState.abortCtrl) {
      try { simState.abortCtrl.abort(); } catch (e) {}
      simState.abortCtrl = null;
    }
    var wasFollowup = simState.followupLoading;
    if (simState.loading || simState.followupLoading) {
      simState.loading = false;
      simState.followupLoading = false;
      simState.error = '';
      if (wasFollowup && simState.thread.length && simState.thread[simState.thread.length - 1].role === 'user') {
        var popped = simState.thread.pop();
        if (popped && popped.text && !simState.followupDraft) {
          simState.followupDraft = popped.text;
        }
      }
      renderSimulator();
      A.showToast('בקשת הסימולטור בוטלה');
    }
  }

  function runGoalSimulation(useLocalOnly) {
    if (simState.loading || simState.followupLoading) return;
    var inp = document.getElementById('aiSimPromptInput');
    var promptText = inp ? inp.value.trim() : simState.promptText.trim();
    if (!promptText) {
      A.showToast('כתוב קודם מה היעד שלך (למשל: חופשה באוגוסט בתקציב 20,000 ₪)');
      if (inp) inp.focus();
      return;
    }

    simState.promptText = promptText;
    simState.error = '';
    simState.lastFailedFollowup = '';
    simState.thread = [{ role: 'user', text: promptText }];
    simState.apiContents = [];

    var ctxPack = A.buildBudgetAiContext();
    if (useLocalOnly || !A.hasGeminiApiKey()) {
      var localRaw = parsePromptLocally(promptText, ctxPack);
      simState.currentPlan = verifyAndEnrichPlan(localRaw);
      simState.selectedOptionIdx = 0;
      simState.modelUsed = '';
      simState.isLocalFallback = true;
      simState.loading = false;
      simState.thread.push({ role: 'model', text: simState.currentPlan.coachReply || simState.currentPlan.feasibilityHeadline });
      saveGoalToHistory(simState.currentPlan);
      renderSimulator();
      return;
    }

    var mySeq = ++simState.reqSeq;
    simState.abortCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    simState.loading = true;
    simState.isLocalFallback = false;
    renderSimulator();

    var firstUserTurnText = 'בקשת המשתמש:\n"' + promptText + '"\n\nנתוני התקציב הנוכחיים של המשתמש (JSON):\n' + JSON.stringify(ctxPack.context);
    var firstContents = [{ role: 'user', parts: [{ text: firstUserTurnText }] }];

    A.callGeminiJson({
      systemPrompt: SIM_SYSTEM_PROMPT,
      contents: firstContents,
      responseSchema: GOAL_PLAN_SCHEMA,
      thinkingLevel: 'low',
      maxOutputTokens: 16384,
      signal: simState.abortCtrl ? simState.abortCtrl.signal : null
    }).then(function (res) {
      if (mySeq !== simState.reqSeq) return;
      simState.abortCtrl = null;
      var raw = res.data || {};
      raw.prompt = promptText;
      var verified = verifyAndEnrichPlan(raw);
      simState.currentPlan = verified;
      simState.selectedOptionIdx = 0;
      simState.modelUsed = res.modelUsed || A.getGeminiModel();
      simState.isLocalFallback = false;
      simState.loading = false;
      simState.error = '';
      simState.thread.push({ role: 'model', text: verified.coachReply || verified.feasibilityHeadline });
      simState.apiContents = [
        { role: 'user', parts: [{ text: firstUserTurnText }] },
        { role: 'model', parts: [{ text: buildCompactPlanEcho(verified) }] }
      ];
      saveGoalToHistory(verified);
      renderSimulator();
    }).catch(function (err) {
      if (mySeq !== simState.reqSeq) return;
      simState.abortCtrl = null;
      simState.loading = false;
      if (err && (err.aborted || err.code === 'ABORTED')) {
        simState.error = '';
        renderSimulator();
        return;
      }
      simState.error = (err && err.message) ? err.message : 'שגיאה בלתי צפויה בקריאה ל-Gemini';
      renderSimulator();
    });
  }

  function runGoalFollowup(explicitText) {
    if (simState.loading || simState.followupLoading) return;
    var inp = document.getElementById('aiSimFollowupInput');
    var followupText = (explicitText != null ? String(explicitText) : (inp ? inp.value : simState.followupDraft)).trim();
    if (!followupText) {
      if (inp) inp.focus();
      return;
    }
    if (!simState.currentPlan) {
      if (document.getElementById('aiSimPromptInput')) {
        document.getElementById('aiSimPromptInput').value = followupText;
      }
      runGoalSimulation(false);
      return;
    }

    if (!A.hasGeminiApiKey()) {
      A.showToast('לשיחת המשך והתאמות חופשיות חבר מפתח Gemini בהגדרות (חינמי)');
      if (A.openGeminiSettingsModal) A.openGeminiSettingsModal();
      return;
    }

    if (inp) inp.value = '';
    simState.followupDraft = '';
    simState.lastFailedFollowup = '';
    simState.error = '';
    var mySeq = ++simState.reqSeq;
    simState.abortCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    simState.followupLoading = true;
    simState.thread.push({ role: 'user', text: followupText });
    renderSimulator();

    // Always inject the latest live budget JSON into turn 1 so edits made in Main reflect immediately
    var ctxPack = A.buildBudgetAiContext();
    var freshFirstTurnText = 'בקשת המשתמש הראשונית:\n"' + (simState.currentPlan.prompt || simState.promptText) + '"\n\nנתוני התקציב העדכניים ביותר (JSON):\n' + JSON.stringify(ctxPack.context);
    var baseContents = simState.apiContents.slice();
    if (!baseContents.length) {
      baseContents = [
        { role: 'user', parts: [{ text: freshFirstTurnText }] },
        { role: 'model', parts: [{ text: buildCompactPlanEcho(simState.currentPlan) }] }
      ];
    } else {
      baseContents[0] = { role: 'user', parts: [{ text: freshFirstTurnText }] };
    }

    // Keep context window compact (first turn with fresh budget JSON + latest 6 turns)
    if (baseContents.length > 8) {
      baseContents = baseContents.slice(0, 2).concat(baseContents.slice(-6));
    }

    var followupTurnText =
      'תגובת המשתמש להצעות שלך:\n"' + followupText + '"\n\n' +
      'עדכן את התוכנית ואת 3 האפשרויות כך שיתחשבו בדיוק בבקשה/אילוץ החדש של המשתמש. ' +
      'זכור שמותר להציע התאמות גם בחודשים נעולים (locked: true) כי זה סימולטור. ' +
      'השב ל-coachReply ישירות למה שכתב, והחזר את ה-JSON המעודכן המלא.';

    var nextContents = baseContents.concat([{ role: 'user', parts: [{ text: followupTurnText }] }]);

    A.callGeminiJson({
      systemPrompt: SIM_SYSTEM_PROMPT,
      contents: nextContents,
      responseSchema: GOAL_PLAN_SCHEMA,
      thinkingLevel: 'low',
      maxOutputTokens: 16384,
      signal: simState.abortCtrl ? simState.abortCtrl.signal : null
    }).then(function (res) {
      if (mySeq !== simState.reqSeq) return;
      simState.abortCtrl = null;
      var raw = res.data || {};
      raw.prompt = simState.currentPlan ? simState.currentPlan.prompt : simState.promptText;
      var verified = verifyAndEnrichPlan(raw);
      simState.currentPlan = verified;
      simState.selectedOptionIdx = 0;
      simState.modelUsed = res.modelUsed || A.getGeminiModel();
      simState.isLocalFallback = false;
      simState.followupLoading = false;
      simState.error = '';
      simState.lastFailedFollowup = '';
      simState.thread.push({ role: 'model', text: verified.coachReply || verified.feasibilityHeadline });
      simState.apiContents = nextContents.concat([{ role: 'model', parts: [{ text: buildCompactPlanEcho(verified) }] }]);
      renderSimulator();
      A.showToast('ההצעות עודכנו לפי התגובה שלך');
    }).catch(function (err) {
      if (mySeq !== simState.reqSeq) return;
      simState.abortCtrl = null;
      simState.followupLoading = false;
      // Pop the failed user bubble and restore draft so the user can retry or edit cleanly
      if (simState.thread.length && simState.thread[simState.thread.length - 1].role === 'user') {
        simState.thread.pop();
      }
      simState.followupDraft = followupText;
      if (err && (err.aborted || err.code === 'ABORTED')) {
        simState.error = '';
        renderSimulator();
        return;
      }
      simState.lastFailedFollowup = followupText;
      simState.error = (err && err.message) ? err.message : 'שגיאה בעדכון ההצעות מול Gemini';
      renderSimulator();
    });
  }

  function resetGoalConversation() {
    simState.reqSeq++;
    if (simState.abortCtrl) {
      try { simState.abortCtrl.abort(); } catch (e) {}
      simState.abortCtrl = null;
    }
    simState.loading = false;
    simState.followupLoading = false;
    simState.error = '';
    simState.lastFailedFollowup = '';
    simState.currentPlan = null;
    simState.selectedOptionIdx = 0;
    simState.thread = [];
    simState.apiContents = [];
    simState.followupDraft = '';
    var inp = document.getElementById('aiSimPromptInput');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    simState.promptText = '';
    renderSimulator();
  }

  function saveGoalToHistory(plan) {
    if (!plan || !plan.prompt) return;
    A.ensurePayloadIntegrity(S.appPayload);
    var hist = S.appPayload.aiGoalHistory || [];
    var slim = {
      id: 'goal-' + Date.now(),
      prompt: plan.prompt,
      goalTitle: plan.goalTitle,
      goalAmount: plan.goalAmount,
      targetMonthLabel: plan.targetMonthLabel,
      createdAt: plan.createdAt
    };
    hist = hist.filter(function (h) { return h && h.prompt !== plan.prompt; });
    hist.unshift(slim);
    if (hist.length > 5) hist = hist.slice(0, 5);
    S.appPayload.aiGoalHistory = hist;
    if (A.persistState) A.persistState();
  }

  // ==================== APPLY OPTION TO MAIN BUDGET ====================
  function resolveLiveRow(rows, rowId, fallbackIdx) {
    if (rowId) {
      var byIdIdx = findRowIndexById(rows, rowId);
      if (byIdIdx >= 0) return { idx: byIdIdx, row: rows[byIdIdx] };
      return { idx: -1, row: null };
    }
    if (typeof fallbackIdx === 'number' && rows[fallbackIdx]) {
      return { idx: fallbackIdx, row: rows[fallbackIdx] };
    }
    return { idx: -1, row: null };
  }

  function applyOptionToMainBudget(optIdx) {
    if (S.isBootSyncPending) {
      A.showToast('ממתין להשלמת הסנכרון מהענן...');
      return;
    }
    var plan = simState.currentPlan;
    if (!plan || !plan.options || !plan.options[optIdx]) return;
    var opt = plan.options[optIdx];
    var m = A.ensureMainSettings(S.appPayload.mainData);
    var rows = m.v2Rows || [];

    var resolvedAdjs = [];
    (opt.adjustments || []).forEach(function (a) {
      if (a.isVirtual) return;
      var found = resolveLiveRow(rows, a.rowId, a.rowIdx);
      if (found.row) resolvedAdjs.push({ adj: a, liveRow: found.row, liveIdx: found.idx });
    });

    var lockedTouchedMap = {};
    resolvedAdjs.forEach(function (item) {
      if (item.liveRow.locked) lockedTouchedMap[item.liveRow.id || item.liveIdx] = true;
    });

    var targetResolved = plan.targetInTable ? resolveLiveRow(rows, plan.targetRowId, plan.targetMonthIdx) : { idx: -1, row: null };
    var canAddGoalExpense = !!(plan.targetInTable && plan.goalAmount > 0 && targetResolved.row);
    if (canAddGoalExpense && targetResolved.row.locked) {
      lockedTouchedMap[targetResolved.row.id || targetResolved.idx] = true;
    }
    var lockedTouchedCount = Object.keys(lockedTouchedMap).length;

    var lines = [];
    if (resolvedAdjs.length) {
      resolvedAdjs.slice(0, 6).forEach(function (item) {
        var a = item.adj;
        var changes = [];
        if (a.nextOngoing !== a.origOngoing) changes.push('שוטפות מ-' + A.fmt(a.origOngoing) + ' ל-' + A.fmt(a.nextOngoing));
        if (a.nextInvestPct !== a.origInvestPct) changes.push('השקעה מ-' + a.origInvestPct + '% ל-' + a.nextInvestPct + '%');
        if (a.nextSpecial !== a.origSpecial) changes.push('מיוחדות מ-' + A.fmt(a.origSpecial) + ' ל-' + A.fmt(a.nextSpecial));
        if (a.nextIncome !== a.origIncome) changes.push('הכנסות מ-' + A.fmt(a.origIncome) + ' ל-' + A.fmt(a.nextIncome));
        var lockTag = item.liveRow.locked ? ' (נעול)' : '';
        if (changes.length) lines.push((item.liveRow.month || a.month) + lockTag + ': ' + changes.join(', '));
      });
      if (resolvedAdjs.length > 6) lines.push('ועוד ' + (resolvedAdjs.length - 6) + ' חודשים');
    }
    if (canAddGoalExpense) {
      lines.push('יתווסף פריט "' + plan.goalTitle + '" (' + A.fmt(plan.goalAmount) + ') להוצאות מיוחדות ב' + (targetResolved.row.month || plan.targetMonthLabel) + '.');
    }
    if (lockedTouchedCount > 0) {
      lines.push('כולל ' + lockedTouchedCount + (lockedTouchedCount === 1 ? ' חודש נעול שיעודכן ויישאר נעול.' : ' חודשים נעולים שיעודכנו ויישארו נעולים.'));
    }
    if (!resolvedAdjs.length && !canAddGoalExpense) {
      A.showToast('החודשים בתוכנית הם מעבר לסוף הטבלה הנוכחית — הוסף חודשים בטבלה כדי להחיל');
      return;
    }

    var bodyHtml = '<div class="stack" style="gap:6px;line-height:1.5;">' +
      '<div>להחיל את <strong>' + A.esc(opt.title) + '</strong> על התקציב? (תמיד אפשר לבטל בלחיצה על ביטול)</div>' +
      (resolvedAdjs.length ? '<div class="muted" style="font-size:12px;">יעודכנו ' + resolvedAdjs.length + ' חודשים בטבלה:</div>' : '') +
      '<ul class="confirm-changes-list">' + lines.map(function (l) { return '<li>' + A.esc(l) + '</li>'; }).join('') + '</ul>' +
    '</div>';

    A.openConfirmModal(
      'החלת תוכנית חיסכון על התקציב',
      bodyHtml,
      'החל על התקציב',
      function () {
        var liveM = A.ensureMainSettings(S.appPayload.mainData);
        var liveRows = liveM.v2Rows || [];
        A.pushUndo('main', 'החלת תוכנית חיסכון: ' + plan.goalTitle);
        resolvedAdjs.forEach(function (item) {
          var a = item.adj;
          var found = resolveLiveRow(liveRows, a.rowId, a.rowIdx);
          var r = found.row;
          if (!r) return;
          if (a.nextIncome !== a.origIncome) {
            A.applyCategoryTargetToRow(r, 'income', a.nextIncome, 'התאמת הכנסה (סימולטור)');
          }
          if (a.nextOngoing !== a.origOngoing) {
            A.applyCategoryTargetToRow(r, 'ongoing', a.nextOngoing, 'התאמת שוטפות (סימולטור)');
          }
          if (a.nextSpecial !== a.origSpecial) {
            A.applyCategoryTargetToRow(r, 'special', a.nextSpecial, 'התאמת מיוחדות (סימולטור)');
          }
          var effInc = getEffectiveRowCatAmount(r, 'income');
          r.investPct = a.nextInvestPct;
          r.invest = Math.round(effInc * (r.investPct / 100));
          delete r.manualEndBalance;
        });
        if (canAddGoalExpense) {
          var tFound = resolveLiveRow(liveRows, plan.targetRowId, plan.targetMonthIdx);
          var tRow = tFound.row;
          if (tRow) {
            if (!Array.isArray(tRow.specialItems)) tRow.specialItems = [];
            var prevVal = Math.round(Number(tRow.special) || 0);
            if (tRow.specialItems.length === 0 && prevVal > 0) {
              var promotedComment = (tRow.specialComment && tRow.specialComment.trim().length <= 40) ? tRow.specialComment.trim() : '';
              tRow.specialItems.push({
                id: 'it-' + Date.now() + '-prev',
                label: promotedComment || 'מיוחדות קיימות',
                amount: prevVal
              });
              if (promotedComment) tRow.specialComment = '';
            }
            tRow.specialItems.push({
              id: 'it-' + Date.now() + '-goal',
              label: plan.goalTitle,
              amount: plan.goalAmount
            });
            tRow.special = A.sumSubItems(tRow.specialItems);
            delete tRow.manualEndBalance;
          }
        }
        A.onMainDataChanged();
        if (A.persistState) A.persistState();
        if (A.switchTab) A.switchTab('main');
        else if (A.renderMain) A.renderMain();
        A.showToast('תוכנית "' + opt.title + '" הוחלה על התקציב', 'בטל', A.performUndo, 8000);
      },
      { isHtml: true, tone: 'primary' }
    );
  }

  // ==================== RENDERING ====================
  function difficultyLabel(diff) {
    if (diff === 'hard') return '<span class="insight-pill is-bad">מאתגר</span>';
    if (diff === 'easy') return '<span class="muted">רמת קושי: קל</span>';
    return '<span class="muted">רמת קושי: בינוני</span>';
  }

  function renderFollowupCardHtml() {
    var hasKey = A.hasGeminiApiKey && A.hasGeminiApiKey();
    var geminiIcon = A.ICONS && A.ICONS.gemini ? '<span class="icon icon-xs">' + A.ICONS.gemini + '</span>' : '';
    var threadHtml = '';
    if (simState.thread.length > 0) {
      threadHtml = '<div class="ai-thread-list">' +
        simState.thread.map(function (msg) {
          var isUser = msg.role === 'user';
          return '<div class="ai-thread-msg ' + (isUser ? 'is-user' : 'is-model') + '">' +
            '<span class="ai-thread-role">' + (isUser ? 'אתה' : (geminiIcon + '<span>Gemini</span>')) + '</span>' +
            '<div class="ai-thread-text">' + A.esc(msg.text) + '</div>' +
          '</div>';
        }).join('') +
        (simState.followupLoading
          ? '<div class="ai-thread-msg is-model is-typing"><span class="ai-thread-role">' + geminiIcon + '<span>Gemini</span></span><div class="ai-thread-text">מעדכן את 3 ההצעות לפי ההערה שלך...</div></div>'
          : '') +
      '</div>';
    }

    var chipsHtml = '<div class="ai-followup-chips">' +
      FOLLOWUP_CHIPS.map(function (c, i) {
        return '<button type="button" class="ai-example-chip" data-ai-followup-chip="' + i + '"' + (simState.followupLoading ? ' disabled' : '') + '>' + A.esc(c) + '</button>';
      }).join('') +
    '</div>';

    var errBanner = (simState.error && simState.currentPlan)
      ? '<div class="ai-error-card" style="padding:12px 14px;">' +
          '<div>' + A.esc(simState.error) + '</div>' +
          (simState.lastFailedFollowup
            ? '<button type="button" class="btn btn-outlined insight-action-btn" data-ai-followup-retry="1">נסה שוב</button>'
            : '') +
        '</div>'
      : '';

    return '<div id="aiSimFollowupSection" class="card ai-followup-card stack">' +
      '<div class="between" style="gap:8px;flex-wrap:wrap;">' +
        '<h3 style="margin:0;font-size:1.02rem;">המשך שיחה והתאמת ההצעות</h3>' +
        '<div class="row" style="gap:6px;">' +
          (simState.followupLoading ? '<button type="button" class="btn btn-outlined" data-ai-sim-cancel="1">ביטול</button>' : '') +
          '<button id="aiSimResetBtn" type="button" class="btn btn-outlined" data-ai-sim-reset="1">יעד חדש</button>' +
        '</div>' +
      '</div>' +
      threadHtml +
      errBanner +
      chipsHtml +
      '<div class="ai-followup-input-row">' +
        '<textarea id="aiSimFollowupInput" class="ai-followup-textarea" rows="2" placeholder="' + (hasKey ? 'לדוגמה: באפריל יש לי חתונה אז אל תקצץ שם, ותשאיר את ההשקעה על 25% לפחות...' : 'חבר מפתח Gemini בהגדרות כדי להגיב בחופשיות ולדייק את ההצעות...') + '" aria-label="תגובה להצעות הסימולטור"' + (simState.followupLoading ? ' disabled' : '') + '>' + A.esc(simState.followupDraft || '') + '</textarea>' +
        '<button id="aiSimFollowupSendBtn" type="button" class="btn btn-outlined ai-followup-send-btn" data-ai-followup-send="1"' + (simState.followupLoading ? ' disabled' : '') + '>' +
          (simState.followupLoading ? 'מעדכן...' : (hasKey ? 'עדכן הצעות' : 'חבר Gemini')) +
        '</button>' +
      '</div>' +
    '</div>';
  }

  function renderResultsSection() {
    var outEl = document.getElementById('aiSimResults');
    var chartCard = document.getElementById('aiSimChartCard');
    if (!outEl) return;

    if (simState.loading) {
      if (chartCard) chartCard.classList.add('hidden');
      outEl.innerHTML =
        '<div class="card ai-goal-summary-card" role="status" aria-live="polite">' +
          '<div class="between" style="gap:10px;flex-wrap:wrap;">' +
            '<div class="stack" style="gap:6px;flex:1;">' +
              '<div class="skel-block skel-line-md"></div>' +
              '<div class="skel-block skel-line-full"></div>' +
            '</div>' +
            '<button type="button" class="btn btn-outlined" data-ai-sim-cancel="1">ביטול</button>' +
          '</div>' +
          '<div class="ai-goal-metrics">' +
            '<div class="ai-goal-metric"><div class="skel-block skel-line-sm"></div><div class="skel-block skel-line-md"></div></div>' +
            '<div class="ai-goal-metric"><div class="skel-block skel-line-sm"></div><div class="skel-block skel-line-md"></div></div>' +
            '<div class="ai-goal-metric"><div class="skel-block skel-line-sm"></div><div class="skel-block skel-line-md"></div></div>' +
            '<div class="ai-goal-metric"><div class="skel-block skel-line-sm"></div><div class="skel-block skel-line-md"></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="ai-options-grid">' +
          '<div class="ai-option-card skel-opt-card"><div class="skel-block skel-line-md"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-btn" style="width:100%;margin-top:auto;"></div></div>' +
          '<div class="ai-option-card skel-opt-card"><div class="skel-block skel-line-md"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-btn" style="width:100%;margin-top:auto;"></div></div>' +
          '<div class="ai-option-card skel-opt-card"><div class="skel-block skel-line-md"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-line-full"></div><div class="skel-block skel-btn" style="width:100%;margin-top:auto;"></div></div>' +
        '</div>';
      return;
    }

    if (simState.error && !simState.currentPlan) {
      if (chartCard) chartCard.classList.add('hidden');
      outEl.innerHTML =
        '<div class="ai-error-card">' +
          '<div class="stack" style="gap:6px;">' +
            '<strong>לא הצלחנו להפיק תוכנית מ-Gemini</strong>' +
            '<div>' + A.esc(simState.error) + '</div>' +
          '</div>' +
          '<div class="row" style="gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="btn btn-outlined" data-ai-sim-retry="1">נסה שוב עם Gemini</button>' +
            '<button type="button" class="btn btn-outlined" data-ai-sim-local="1">חשב מקומית ללא Gemini</button>' +
            '<button type="button" class="btn btn-outlined" data-open-gemini-settings="1">הגדרות Gemini</button>' +
          '</div>' +
        '</div>';
      return;
    }

    var plan = simState.currentPlan;
    if (!plan) {
      if (chartCard) chartCard.classList.add('hidden');
      outEl.innerHTML = '';
      return;
    }

    var selIdx = Math.min(Math.max(0, simState.selectedOptionIdx), Math.max(0, plan.options.length - 1));
    simState.selectedOptionIdx = selIdx;

    var geminiIcon = A.ICONS && A.ICONS.gemini ? '<span class="icon icon-xs">' + A.ICONS.gemini + '</span>' : '';
    var feasPill = plan.feasibility === 'tight'
      ? '<span class="insight-pill is-bad">יעד מאתגר</span>'
      : (plan.feasibility === 'achievable' ? '<span class="muted">אפשרי עם תכנון</span>' : '');

    var sourceBadge = simState.isLocalFallback
      ? '<span class="muted">חישוב מקומי</span>'
      : '<span class="muted row" style="gap:4px;">' + geminiIcon + '<span>Gemini</span></span>';

    var summaryHtml =
      '<div class="card ai-goal-summary-card">' +
        '<div class="between" style="gap:10px;flex-wrap:wrap;">' +
          '<div class="stack" style="gap:4px;">' +
            '<div class="row" style="gap:8px;flex-wrap:wrap;">' +
              '<h2 style="margin:0;">' + A.esc(plan.goalTitle) + '</h2>' +
              feasPill +
              sourceBadge +
            '</div>' +
            '<div class="ai-goal-headline">' + A.esc(plan.feasibilityHeadline) + '</div>' +
            (plan.extraContextNote ? '<div class="muted" style="font-size:12.5px;">' + A.esc(plan.extraContextNote) + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<div class="ai-goal-metrics">' +
          '<div class="ai-goal-metric">' +
            '<span class="mc-stat-label">תקציב היעד</span>' +
            '<strong class="num">' + A.fmt(plan.goalAmount) + '</strong>' +
          '</div>' +
          '<div class="ai-goal-metric">' +
            '<span class="mc-stat-label">מועד היעד</span>' +
            '<strong>' + A.esc(plan.targetMonthLabel) + (plan.extraMonthsBeyondTable > 0 ? (' (+' + plan.extraMonthsBeyondTable + ' ח׳ מעבר לטבלה)') : '') + '</strong>' +
          '</div>' +
          '<div class="ai-goal-metric">' +
            '<span class="mc-stat-label">חודשים עד היעד</span>' +
            '<strong class="num">' + plan.savingMonthsCount + ' חודשים</strong>' +
          '</div>' +
          '<div class="ai-goal-metric is-highlight">' +
            '<span class="mc-stat-label">' + (plan.safetyCushion > 0 ? 'פער מדויק לחיסכון (מעל כרית)' : 'פער מדויק לחיסכון') + '</span>' +
            '<strong class="num" style="color:' + (plan.exactGapNeeded > 0 ? 'var(--primary)' : 'var(--net-pos)') + ';">' + (plan.exactGapNeeded > 0 ? A.fmt(plan.exactGapNeeded) : '0 ₪ (מכוסה)') + '</strong>' +
          '</div>' +
        '</div>' +
      '</div>';

    var optionsHtml = plan.options.map(function (opt, idx) {
      var isSel = idx === selIdx;
      var v = opt.verified;
      var endCol = v.endBalanceAtTargetAfterGoal < 0
        ? 'var(--error)'
        : (plan.safetyCushion > 0 && v.minBalanceFromTargetAfterGoal < plan.safetyCushion ? 'var(--warning)' : 'var(--net-pos)');
      var endBalStr = v.endBalanceAtTargetAfterGoal < 0
        ? ('\u200E-' + A.fmt(Math.abs(v.endBalanceAtTargetAfterGoal)))
        : A.fmt(v.endBalanceAtTargetAfterGoal);

      var cutsHtml = (opt.categoryCuts && opt.categoryCuts.length)
        ? '<div class="ai-cuts-list">' +
            '<div class="ai-sub-lbl">איפה מקצצים בחודש:</div>' +
            opt.categoryCuts.map(function (cut) {
              return '<div class="ai-cut-row">' +
                '<div class="ai-cut-info"><strong>' + A.esc(cut.label) + '</strong>' + (cut.note ? ('<span class="muted">' + A.esc(cut.note) + '</span>') : '') + '</div>' +
                '<span class="ai-cut-amt num">−' + A.fmt(cut.monthlyCut) + '/ח׳</span>' +
              '</div>';
            }).join('') +
          '</div>'
        : '';

      var monthlyDetailsHtml = (opt.adjustments && opt.adjustments.length)
        ? '<details class="ai-month-details">' +
            '<summary>פירוט התאמות לפי חודש (' + opt.adjustments.length + ' חודשים)</summary>' +
            '<div class="ai-month-list">' +
              opt.adjustments.map(function (a) {
                var tags = [];
                if (a.nextOngoing !== a.origOngoing) {
                  tags.push('<span>שוטפות: מ-' + A.fmt(a.origOngoing) + ' ל-<strong>' + A.fmt(a.nextOngoing) + '</strong></span>');
                }
                if (a.nextInvestPct !== a.origInvestPct) {
                  tags.push('<span>השקעה: מ-' + a.origInvestPct + '% ל-<strong>' + a.nextInvestPct + '%</strong></span>');
                }
                if (a.nextSpecial !== a.origSpecial) {
                  tags.push('<span>מיוחדות: מ-' + A.fmt(a.origSpecial) + ' ל-<strong>' + A.fmt(a.nextSpecial) + '</strong></span>');
                }
                if (a.nextIncome !== a.origIncome) {
                  tags.push('<span>הכנסה: מ-' + A.fmt(a.origIncome) + ' ל-<strong>' + A.fmt(a.nextIncome) + '</strong></span>');
                }
                var statusSuffix = a.isVirtual ? ' (המשך חזוי)' : (a.wasLocked ? ' (נעול)' : '');
                return '<div class="ai-month-row">' +
                  '<div class="between" style="gap:6px;">' +
                    '<strong>' + A.esc(a.month) + statusSuffix + '</strong>' +
                    '<span class="num" style="color:var(--net-pos);font-weight:700;">' + (a.monthlyFreed >= 0 ? ('+' + A.fmt(a.monthlyFreed)) : A.fmtSigned(a.monthlyFreed)) + '</span>' +
                  '</div>' +
                  '<div class="ai-month-tags num">' + tags.join('') + '</div>' +
                  (a.reason ? '<div class="muted" style="font-size:11.5px;">' + A.esc(a.reason) + '</div>' : '') +
                '</div>';
              }).join('') +
            '</div>' +
          '</details>'
        : '';

      var tipsHtml = (opt.tips && opt.tips.length)
        ? '<ul class="ai-tips-list">' + opt.tips.slice(0, 3).map(function (t) {
            return '<li>' + A.esc(t) + '</li>';
          }).join('') + '</ul>'
        : '';

      var coverageNote = v.coversGoal
        ? '<span class="muted num">' + (plan.safetyCushion > 0 ? 'עומד ביעד ובכרית הביטחון' : 'עומד ביעד ושומר על יתרה חיובית') + '</span>'
        : '<span class="insight-pill is-warn num">חסרים עוד ' + A.fmt(v.remainingShortfall) + (plan.safetyCushion > 0 ? ' לשמירה מלאה על הכרית' : ' לשמירה על יתרה חיובית') + '</span>';

      return '<article class="ai-option-card' + (isSel ? ' is-selected' : '') + '" data-ai-opt-card="' + idx + '">' +
        '<div class="ai-opt-head">' +
          '<div class="between" style="gap:6px;">' +
            '<div class="row" style="gap:8px;flex-wrap:wrap;">' +
              '<button type="button" class="ai-opt-radio-cue' + (isSel ? ' is-selected' : '') + '" data-ai-select-opt="' + idx + '" aria-pressed="' + (isSel ? 'true' : 'false') + '">' +
                '<span class="ai-opt-radio-dot" aria-hidden="true"></span>' +
                '<span>' + (isSel ? 'מסלול נבחר' : 'בחר להשוואה') + '</span>' +
              '</button>' +
              difficultyLabel(opt.difficulty) +
            '</div>' +
            (opt.badge ? '<span class="muted">' + A.esc(opt.badge) + '</span>' : '') +
          '</div>' +
          '<h3 class="ai-opt-title">' + A.esc(opt.title) + '</h3>' +
          '<p class="ai-opt-summary">' + A.esc(opt.summary) + '</p>' +
        '</div>' +
        '<div class="ai-opt-kpis">' +
          '<div class="ai-opt-kpi">' +
            '<span class="mc-stat-label">נחסך/שוחרר עד היעד</span>' +
            '<strong class="num">' + A.fmt(v.totalFreed) + '</strong>' +
            '<span class="mc-stat-sub num">' + (v.avgMonthlyFreed > 0 ? ('ממוצע ' + A.fmt(v.avgMonthlyFreed) + '/ח׳') : 'ללא קיצוץ נדרש') + '</span>' +
          '</div>' +
          '<div class="ai-opt-kpi">' +
            '<span class="mc-stat-label">יתרה בסוף חודש היעד</span>' +
            '<strong class="num" style="color:' + endCol + ';">' + endBalStr + '</strong>' +
            '<span class="mc-stat-sub num">' + (v.totalInvestReduced > 0 ? ('הפחתת השקעה: ' + A.fmt(v.totalInvestReduced)) : 'השקעות ללא פגיעה') + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="kpi-sub-chips">' + coverageNote + '</div>' +
        cutsHtml +
        monthlyDetailsHtml +
        tipsHtml +
        '<div class="ai-opt-actions">' +
          '<button type="button" class="btn ' + (isSel ? 'btn-primary' : 'btn-outlined') + '" data-ai-apply-opt="' + idx + '">החל על התקציב</button>' +
        '</div>' +
      '</article>';
    }).join('');

    outEl.innerHTML =
      summaryHtml +
      '<div class="ai-options-grid' + (simState.followupLoading ? ' is-updating' : '') + '">' + optionsHtml + '</div>' +
      renderFollowupCardHtml();

    // Render comparison chart for selected option, or hide when no options exist
    var activeOpt = plan.options[selIdx];
    if (chartCard) {
      if (activeOpt && activeOpt.verified && window.BudgetCharts && window.BudgetCharts.renderSimCompareChart) {
        chartCard.classList.remove('hidden');
        var chartTitle = document.getElementById('aiSimChartSubtitle');
        if (chartTitle) {
          chartTitle.textContent = 'מציג את "' + activeOpt.title + '" (כולל הוצאת ' + A.fmt(plan.goalAmount) + ' ב' + plan.targetMonthLabel + ') מול המסלול הנוכחי שלך';
        }
        window.BudgetCharts.renderSimCompareChart(activeOpt.verified.baselineRows, activeOpt.verified.simWithGoalRows, {
          safetyCushion: plan.safetyCushion,
          targetIdx: plan.targetMonthIdx
        });
      } else {
        chartCard.classList.add('hidden');
      }
    }
  }

  function renderSimulator() {
    var panel = document.getElementById('panel-simulator');
    if (!panel) return;

    var ctxPack = A.buildBudgetAiContext();
    var sum = ctxPack.context.summary;
    var hasKey = A.hasGeminiApiKey();

    var statusPill = document.getElementById('aiSimKeyStatusPill');
    var geminiIconSm = A.ICONS && A.ICONS.gemini ? '<span class="icon icon-sm">' + A.ICONS.gemini + '</span>' : '';
    if (statusPill) {
      if (hasKey) {
        statusPill.innerHTML = geminiIconSm + '<span>Gemini מחובר</span>';
        statusPill.className = 'hero-pill';
      } else {
        statusPill.innerHTML = geminiIconSm + '<span>חבר Gemini בהגדרות</span>';
        statusPill.className = 'hero-pill ai-pill-action';
      }
    }

    var contextLine = document.getElementById('aiSimContextLine');
    if (contextLine) {
      contextLine.innerHTML =
        '<span>חודשים בטבלה: <strong>' + sum.totalMonths + '</strong> (' + sum.futureMonthsFromCurrentCount + ' מהחודש והלאה)</span>' +
        '<span>יתרה בסוף התקופה: <strong class="num">' + A.fmt(sum.endOfPlanBalance) + '</strong></span>' +
        '<span>כרית ביטחון: <strong class="num">' + (sum.safetyCushion > 0 ? A.fmt(sum.safetyCushion) : 'לא הוגדרה') + '</strong></span>';
    }

    var noKeyBanner = document.getElementById('aiSimNoKeyBanner');
    if (noKeyBanner) {
      noKeyBanner.classList.toggle('hidden', hasKey);
    }

    var examplesWrap = document.getElementById('aiSimExamples');
    if (examplesWrap && examplesWrap.dataset.built !== '1') {
      examplesWrap.dataset.built = '1';
      examplesWrap.innerHTML = QUICK_EXAMPLES.map(function (ex, idx) {
        return '<button type="button" class="ai-example-chip" data-ai-example="' + idx + '">' + A.esc(ex.label) + '</button>';
      }).join('');
    }

    var hasActiveOptions = !!(simState.currentPlan && Array.isArray(simState.currentPlan.options) && simState.currentPlan.options.length > 0 && !simState.loading);
    var runBtn = document.getElementById('aiSimRunBtn');
    if (runBtn) {
      runBtn.disabled = simState.loading || simState.followupLoading;
      runBtn.classList.toggle('btn-primary', !hasActiveOptions);
      runBtn.classList.toggle('btn-outlined', hasActiveOptions);
      runBtn.textContent = simState.loading ? 'מנתח...' : 'חשב אפשרויות חיסכון';
    }

    var histWrap = document.getElementById('aiSimHistoryWrap');
    var histList = document.getElementById('aiSimHistoryList');
    var hist = (S.appPayload && S.appPayload.aiGoalHistory) || [];
    if (histWrap && histList) {
      histWrap.classList.toggle('hidden', !hist.length);
      histList.innerHTML = hist.map(function (h, i) {
        return '<button type="button" class="ai-history-chip" data-ai-history-idx="' + i + '" title="' + A.esc(h.prompt) + '">' +
          '<span>' + A.esc(h.goalTitle || h.prompt) + '</span>' +
          (h.goalAmount ? ('<strong class="num">' + A.fmt(h.goalAmount) + '</strong>') : '') +
        '</button>';
      }).join('');
    }

    renderResultsSection();
  }

  // ==================== EVENT HANDLERS ====================
  function setupSimulatorHandlers() {
    var panel = document.getElementById('panel-simulator');
    if (!panel) return;

    var promptInp = document.getElementById('aiSimPromptInput');
    var runBtn = document.getElementById('aiSimRunBtn');

    if (runBtn) {
      runBtn.addEventListener('click', function () {
        runGoalSimulation(false);
      });
    }

    if (promptInp) {
      promptInp.addEventListener('input', function () {
        simState.promptText = promptInp.value;
      });
      promptInp.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          runGoalSimulation(false);
        }
      });
    }

    panel.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'aiSimFollowupInput') {
        simState.followupDraft = e.target.value;
      }
    });

    panel.addEventListener('keydown', function (e) {
      if (e.target && e.target.id === 'aiSimFollowupInput') {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          runGoalFollowup();
        }
      }
    });

    panel.addEventListener('click', function (e) {
      var cancelBtn = e.target.closest ? e.target.closest('[data-ai-sim-cancel]') : null;
      if (cancelBtn) {
        cancelGoalSimulation();
        return;
      }

      var openKeyBtn = e.target.closest ? e.target.closest('[data-open-gemini-settings]') : null;
      if (openKeyBtn) {
        if (A.openGeminiSettingsModal) A.openGeminiSettingsModal();
        return;
      }

      var pillBtn = e.target.closest ? e.target.closest('#aiSimKeyStatusPill') : null;
      if (pillBtn) {
        if (A.openGeminiSettingsModal) A.openGeminiSettingsModal();
        return;
      }

      var exBtn = e.target.closest ? e.target.closest('[data-ai-example]') : null;
      if (exBtn) {
        var ex = QUICK_EXAMPLES[Number(exBtn.dataset.aiExample)];
        if (ex && promptInp) {
          promptInp.value = ex.text;
          simState.promptText = ex.text;
          promptInp.focus();
        }
        return;
      }

      var histBtn = e.target.closest ? e.target.closest('[data-ai-history-idx]') : null;
      if (histBtn) {
        var hist = (S.appPayload && S.appPayload.aiGoalHistory) || [];
        var hItem = hist[Number(histBtn.dataset.aiHistoryIdx)];
        if (hItem && promptInp) {
          promptInp.value = hItem.prompt;
          simState.promptText = hItem.prompt;
          runGoalSimulation(false);
        }
        return;
      }

      var followupRetry = e.target.closest ? e.target.closest('[data-ai-followup-retry]') : null;
      if (followupRetry) {
        if (simState.lastFailedFollowup) runGoalFollowup(simState.lastFailedFollowup);
        else runGoalFollowup();
        return;
      }

      var followupSend = e.target.closest ? e.target.closest('[data-ai-followup-send]') : null;
      if (followupSend) {
        runGoalFollowup();
        return;
      }

      var followupChip = e.target.closest ? e.target.closest('[data-ai-followup-chip]') : null;
      if (followupChip) {
        var chipText = FOLLOWUP_CHIPS[Number(followupChip.dataset.aiFollowupChip)];
        if (chipText) {
          var fInp = document.getElementById('aiSimFollowupInput');
          if (fInp) {
            fInp.value = chipText;
            simState.followupDraft = chipText;
            fInp.focus();
          }
          if (A.hasGeminiApiKey && A.hasGeminiApiKey()) {
            runGoalFollowup(chipText);
          }
        }
        return;
      }

      var resetBtn = e.target.closest ? e.target.closest('[data-ai-sim-reset]') : null;
      if (resetBtn) {
        resetGoalConversation();
        return;
      }

      var retryBtn = e.target.closest ? e.target.closest('[data-ai-sim-retry]') : null;
      if (retryBtn) {
        runGoalSimulation(false);
        return;
      }

      var localBtn = e.target.closest ? e.target.closest('[data-ai-sim-local]') : null;
      if (localBtn) {
        runGoalSimulation(true);
        return;
      }

      var applyBtn = e.target.closest ? e.target.closest('[data-ai-apply-opt]') : null;
      if (applyBtn) {
        applyOptionToMainBudget(Number(applyBtn.dataset.aiApplyOpt) || 0);
        return;
      }

      var selBtn = e.target.closest ? e.target.closest('[data-ai-select-opt]') : null;
      if (selBtn) {
        simState.selectedOptionIdx = Number(selBtn.dataset.aiSelectOpt) || 0;
        renderResultsSection();
        return;
      }

      var optCard = e.target.closest ? e.target.closest('[data-ai-opt-card]') : null;
      if (optCard && !(e.target.closest && e.target.closest('button, a, input, select, summary, details'))) {
        var cardIdx = Number(optCard.dataset.aiOptCard) || 0;
        if (cardIdx !== simState.selectedOptionIdx) {
          simState.selectedOptionIdx = cardIdx;
          renderResultsSection();
        }
        return;
      }
    });
  }

  A.renderSimulator = renderSimulator;
  A.setupSimulatorHandlers = setupSimulatorHandlers;
  A.cancelGoalSimulation = cancelGoalSimulation;
  A.verifyAndEnrichPlan = verifyAndEnrichPlan;
  A.parsePromptLocally = parsePromptLocally;
})();

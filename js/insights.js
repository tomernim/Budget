(function () {
  'use strict';

  var A = window.BudgetApp;
  var C = A.CONSTANTS;
  var S = A.state;

  // ==================== RUNTIME AI INSIGHTS STATE ====================
  var INSIGHTS_PROMPT_VERSION = 2;

  var FOCUS_LENSES = [
    {
      id: 'hidden',
      label: '🧠 הפתעות ודפוסים נסתרים',
      instruction: 'מצא את 3–4 הממצאים הכי מפתיעים ולא מובנים מאליהם בכל הנתונים: פער תכנון מול מציאות והשלכתו על סוף השנה, כסף רדום שמפסיד תשואה, עלויות שנתיות מצטברות של הרגלים קטנים, וסיכונים צולבים.'
    },
    {
      id: 'bias',
      label: '🔎 פער תכנון מול מציאות',
      instruction: 'התמקד בניתוח דיוק התכנון של המשתמש (forecastBias, ongoingVelocity, vsPlannedDelta): האם הוא מתכנן אופטימי מדי או שמרני מדי, מה תהיה היתרה האמיתית בסוף השנה אם הפער יימשך, ובאיזה קטגוריות או חודשים התכנון נשבר.'
    },
    {
      id: 'wealth',
      label: '💸 כסף רדום וריבית דריבית',
      instruction: 'התמקד באופטימיזציה של צבירת הון (idleCashOpportunity, trueSavingsRatePct, categoryDeepMetrics): כמה מזומן יושב ללא תועלת מעל הכרית, כמה רווח ריבית דריבית ל-5 ו-10 שנים מוותרים עליו, ואילו מהלכים קטנים יניבו את הקפיצה הגדולה ביותר בהון.'
    },
    {
      id: 'leaks',
      label: '🕵️ דליפות, הלוואות והפתעות',
      instruction: 'התמקד בנקודות עיוורון וסיכונים נסתרים (debitLeakage, combinedShockRisk, topSpecialClusters, generalNotes, openLoans): הוצאות דביט/ביט מחוץ לאשראי, שטח אפור ב"כל השאר", הוצאות מיוחדות שחוזרות במסווה, חשיפת הלוואות ומבחן עמידות לפריטים ללא תאריך.'
    }
  ];

  var aiInsightsState = {
    loading: false,
    error: '',
    activeLens: 'hidden',
    customFocus: '',
    abortCtrl: null,
    reqSeq: 0,
    lensSyncedFromCache: false
  };

  var INSIGHTS_SCHEMA = {
    type: 'OBJECT',
    properties: {
      headline: { type: 'STRING', description: 'One sharp, non-obvious Hebrew takeaway citing the biggest hidden number or projection (NO generic praise or restating table totals)' },
      statusLabel: { type: 'STRING', description: 'Short Hebrew analytical tag (2-4 words, e.g. פער תכנון חבוי, מזומן לא מנוצל, פוטנציאל צמיחה)' },
      statusTone: { type: 'STRING', enum: ['good', 'warn', 'bad', 'info'] },
      cards: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            icon: { type: 'STRING', description: 'Single relevant emoji' },
            title: { type: 'STRING', description: 'Intriguing, concrete Hebrew headline revealing a non-obvious discovery (3-7 words)' },
            impactBadge: { type: 'STRING', description: 'Quantified impact pill (e.g. -2,900 ₪ עד סוף השנה, +14,500 ₪ ב-5 שנים, 38% בדביט/ביט)' },
            tone: { type: 'STRING', enum: ['good', 'warn', 'bad', 'info'] },
            finding: { type: 'STRING', description: '1-2 sharp Hebrew sentences explaining the NON-OBVIOUS discovery that the user would not spot just by glancing at their table' },
            mathProof: { type: 'STRING', description: 'Concise transparent calculation proving the finding with real numbers from the JSON (e.g. +380 ₪/ח׳ חריגה × 6 חודשים = -2,280 ₪)' },
            concreteMove: { type: 'STRING', description: 'One hyper-specific actionable move with exact ₪, % or month name (NEVER vague clichés)' }
          },
          required: ['icon', 'title', 'impactBadge', 'tone', 'finding', 'mathProof', 'concreteMove']
        }
      }
    },
    required: ['headline', 'statusLabel', 'statusTone', 'cards']
  };

  // ==================== HELPERS ====================
  function formatMonths(val) {
    if (!isFinite(val) || val <= 0) return '0';
    if (val >= 24) return '24+';
    var rounded = Math.round(val * 10) / 10;
    return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1);
  }

  function formatAiTimestamp(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      var now = new Date();
      var sameDay = d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      var t = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
      if (sameDay) return 'היום ב-' + t;
      return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' }) + ' ב-' + t;
    } catch (e) {
      return '';
    }
  }

  function getCachedAiInsights() {
    if (S.appPayload && S.appPayload.aiInsightsCache && S.appPayload.aiInsightsCache.data && Array.isArray(S.appPayload.aiInsightsCache.data.cards)) {
      return S.appPayload.aiInsightsCache;
    }
    try {
      var raw = A.safeLocGet(C.AI_INSIGHTS_CACHE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.data && Array.isArray(parsed.data.cards)) return parsed;
      }
    } catch (e) {}
    return null;
  }

  function saveCachedAiInsights(entry) {
    A.ensurePayloadIntegrity(S.appPayload);
    S.appPayload.aiInsightsCache = entry;
    try {
      A.safeLocSet(C.AI_INSIGHTS_CACHE_KEY, JSON.stringify(entry));
    } catch (e) {}
    if (A.persistState) A.persistState();
  }

  // ==================== CORE DETERMINISTIC MATH ENGINE ====================
  function computeCoreInsights(fullData, viewData, currentMonthIdx, safetyCushion) {
    var allRows = (fullData && fullData.rows) || [];
    var viewRows = (viewData && viewData.rows) || [];
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    var futureRows = (currentMonthIdx >= 0 && currentMonthIdx < allRows.length)
      ? allRows.slice(currentMonthIdx)
      : viewRows.slice();
    if (!futureRows.length) futureRows = allRows.slice();

    var closedActualRows = allRows.filter(function (r) {
      return !!(r.bankCloseMeta && r.bankCloseMeta.applyMode !== 'manual' && (Number(r.ongoing) || 0) > 0);
    });
    var actualRows = closedActualRows.length > 0
      ? closedActualRows
      : allRows.filter(function (r) { return !!(r.locked && (Number(r.ongoing) || 0) > 0); });
    var avgActualOngoing = 0;
    if (actualRows.length > 0) {
      var sumAct = 0;
      actualRows.forEach(function (r) { sumAct += Number(r.ongoing) || 0; });
      avgActualOngoing = Math.round(sumAct / actualRows.length);
    }
    var avgPlannedOngoing = viewRows.length > 0
      ? Math.round((Number(viewData.totalOngoing) || 0) / viewRows.length)
      : 0;
    var avgSpecial = viewRows.length > 0
      ? Math.round((Number(viewData.totalSpecial) || 0) / viewRows.length)
      : 0;
    var avgIncome = viewRows.length > 0
      ? Math.round((Number(viewData.totalIncome) || 0) / viewRows.length)
      : 0;

    // 1. חודשי ביטחון (Runway)
    var hasCurRow = currentMonthIdx >= 0 && allRows[currentMonthIdx];
    var refBalance = hasCurRow ? allRows[currentMonthIdx].endBalance : (Number(viewData.endBalance) || 0);
    var refBalanceMonth = hasCurRow ? (allRows[currentMonthIdx].month || 'החודש') : 'סוף התקופה';
    var burnOngoing = (actualRows.length > 0 && avgActualOngoing > 0) ? avgActualOngoing : avgPlannedOngoing;
    var burnSource = (actualRows.length > 0 && avgActualOngoing > 0)
      ? ('ממוצע שוטפות בפועל מ-' + actualRows.length + (actualRows.length === 1 ? ' חודש סגור' : ' חודשים סגורים'))
      : 'ממוצע שוטפות מתוכנן';
    var fullBurn = burnOngoing + avgSpecial;
    var runwayOngoing = (burnOngoing > 0 && refBalance > 0) ? (refBalance / burnOngoing) : 0;
    var runwayFull = (fullBurn > 0 && refBalance > 0) ? (refBalance / fullBurn) : 0;

    var securityMonths = {
      refBalance: refBalance,
      refBalanceMonth: refBalanceMonth,
      burnOngoing: burnOngoing,
      burnSource: burnSource,
      fullBurn: fullBurn,
      avgSpecial: avgSpecial,
      runwayOngoing: runwayOngoing,
      runwayFull: runwayFull,
      cushion: cushion
    };

    // 2. Safe-to-Spend ("כמה מותר לי להוציא עכשיו?")
    var minFutureRow = futureRows.length ? futureRows[0] : null;
    futureRows.forEach(function (r) {
      if (!minFutureRow || r.endBalance < minFutureRow.endBalance) minFutureRow = r;
    });
    var minFutureBal = minFutureRow ? minFutureRow.endBalance : 0;
    var safeToSpendVal = Math.round(minFutureBal - cushion);
    var safeToSpend = {
      hasData: !!minFutureRow,
      amount: safeToSpendVal,
      minRow: minFutureRow,
      minBalance: minFutureBal,
      cushion: cushion
    };

    // 3. Stress Month ("חודש הלחץ הקרוב" + 1-click adjust)
    var stressRow = null;
    futureRows.forEach(function (r) {
      if (!stressRow) {
        stressRow = r;
        return;
      }
      var rRisk = (r.endBalance < cushion ? (cushion - r.endBalance) * 2 : 0) + (r.net < 0 ? Math.abs(r.net) : 0);
      var sRisk = (stressRow.endBalance < cushion ? (cushion - stressRow.endBalance) * 2 : 0) + (stressRow.net < 0 ? Math.abs(stressRow.net) : 0);
      if (rRisk > sRisk || (rRisk === sRisk && r.net < stressRow.net)) {
        stressRow = r;
      }
    });

    var stressDrivers = [];
    var stressSuggestion = null;
    if (stressRow) {
      if (stressRow.special > 0) {
        var specItems = Array.isArray(stressRow.specialItems) ? stressRow.specialItems : [];
        var topSpecItem = null;
        specItems.forEach(function (it) {
          if (!topSpecItem || (Number(it.amount) || 0) > (Number(topSpecItem.amount) || 0)) topSpecItem = it;
        });
        var specLbl = (topSpecItem && topSpecItem.label)
          ? ('מיוחדות (' + topSpecItem.label + (specItems.length > 1 ? ' ועוד' : '') + '): ' + A.fmt(stressRow.special))
          : ('הוצאות מיוחדות: ' + A.fmt(stressRow.special));
        stressDrivers.push({ val: stressRow.special, text: specLbl });
      }
      if (stressRow.loanGiven > 0) {
        stressDrivers.push({ val: stressRow.loanGiven, text: 'הלוואה יוצאת: ' + A.fmt(stressRow.loanGiven) });
      }
      if (stressRow.invest > 0 && stressRow.net < 0) {
        stressDrivers.push({ val: stressRow.invest, text: 'השקעה (' + stressRow.investPct + '%): ' + A.fmt(stressRow.invest) });
      }
      if (avgIncome > 0 && stressRow.income < avgIncome * 0.85) {
        stressDrivers.push({ val: avgIncome - stressRow.income, text: 'הכנסה נמוכה מהממוצע ב-' + A.fmt(avgIncome - stressRow.income) });
      }
      stressDrivers.sort(function (a, b) { return b.val - a.val; });

      var isUnderPressure = stressRow.net < 0 || stressRow.endBalance < cushion;
      if (isUnderPressure && !stressRow.locked && stressRow.invest > 0 && stressRow.income > 0) {
        var needed = stressRow.endBalance < cushion
          ? Math.max(cushion - stressRow.endBalance, stressRow.net < 0 ? Math.abs(stressRow.net) : 0)
          : Math.abs(stressRow.net);
        var targetInvest = Math.max(0, stressRow.invest - needed);
        var rawTargetPct = Math.floor(((targetInvest / stressRow.income) * 100) / 5) * 5;
        var suggestedPct = Math.max(0, Math.min(stressRow.investPct - 5, rawTargetPct));
        if (suggestedPct < stressRow.investPct) {
          var newInv = Math.round(stressRow.income * (suggestedPct / 100));
          var freed = Math.max(0, stressRow.invest - newInv);
          if (freed > 0) {
            stressSuggestion = {
              rowIdx: stressRow.origIdx,
              month: stressRow.month || 'החודש',
              fromPct: stressRow.investPct,
              toPct: suggestedPct,
              freed: freed,
              coversFully: freed >= needed
            };
          }
        }
      }
    }
    var stressMonth = {
      row: stressRow,
      isUnderPressure: !!(stressRow && (stressRow.net < 0 || stressRow.endBalance < cushion)),
      drivers: stressDrivers.slice(0, 2),
      suggestion: stressSuggestion
    };

    // 4. Spending Categories Visual Analytics (from Month Close)
    var spendCats = (C && C.SPEND_CATEGORIES) || [];
    var catMonths = [];
    allRows.forEach(function (r) {
      var bd = A.getRowCategoryBreakdown ? A.getRowCategoryBreakdown(r) : null;
      if (!bd) return;
      var meta = r.bankCloseMeta || {};
      catMonths.push({
        id: r.id || ('idx-' + r.origIdx),
        origIdx: r.origIdx,
        month: r.month || ('חודש ' + (r.origIdx + 1)),
        bd: bd,
        ongoingDelta: typeof meta.ongoingDelta === 'number' ? meta.ongoingDelta : 0,
        actualTotalExpenses: bd.baseAmount
      });
    });

    var categoryAnalytics = { hasData: false, months: [], byKey: {}, ranked: [] };
    if (catMonths.length > 0 && spendCats.length > 0) {
      var totalCatBase = 0;
      catMonths.forEach(function (m) { totalCatBase += m.bd.baseAmount; });
      var avgCatBase = Math.round(totalCatBase / catMonths.length);

      var byKey = {};
      spendCats.forEach(function (cat) {
        var totalAmt = 0, sumPct = 0, minPct = Infinity, maxPct = -Infinity;
        catMonths.forEach(function (m) {
          var p = m.bd.pcts[cat.key] || 0;
          var a = m.bd.amounts[cat.key] || 0;
          totalAmt += a;
          sumPct += p;
          if (p < minPct) minPct = p;
          if (p > maxPct) maxPct = p;
        });
        var avgPct = A.roundPct1(sumPct / catMonths.length);
        var weightedPct = totalCatBase > 0 ? A.roundPct1((totalAmt / totalCatBase) * 100) : avgPct;
        var avgAmt = Math.round(totalAmt / catMonths.length);
        byKey[cat.key] = {
          cat: cat,
          key: cat.key,
          totalAmt: Math.round(totalAmt),
          avgAmt: avgAmt,
          annualAmt: avgAmt * 12,
          weightedPct: weightedPct,
          avgPct: avgPct,
          minPct: isFinite(minPct) ? minPct : 0,
          maxPct: isFinite(maxPct) ? maxPct : 0,
          spread: (isFinite(maxPct) && isFinite(minPct)) ? A.roundPct1(maxPct - minPct) : 0
        };
      });

      var ranked = spendCats.map(function (c) { return byKey[c.key]; })
        .sort(function (a, b) {
          if (b.weightedPct !== a.weightedPct) return b.weightedPct - a.weightedPct;
          return b.totalAmt - a.totalAmt;
        });
      var namedRanked = ranked.filter(function (x) { return !x.cat.auto && x.weightedPct > 0; });

      var mostVolatile = null;
      var mostStable = null;
      if (catMonths.length >= 2) {
        var activeNamed = namedRanked.filter(function (x) { return x.avgPct >= 3; });
        activeNamed.forEach(function (x) {
          if (!mostVolatile || x.spread > mostVolatile.spread) mostVolatile = x;
          if (!mostStable || x.spread < mostStable.spread) mostStable = x;
        });
        if (mostVolatile && mostVolatile.spread < 4) mostVolatile = null;
        if (mostStable && mostVolatile && mostStable.key === mostVolatile.key) mostStable = null;
      }

      categoryAnalytics = {
        hasData: true,
        months: catMonths,
        totalBase: Math.round(totalCatBase),
        avgBase: avgCatBase,
        byKey: byKey,
        ranked: ranked,
        topNamed: namedRanked[0] || ranked[0] || null,
        mostVolatile: mostVolatile,
        mostStable: mostStable
      };
    }

    return {
      securityMonths: securityMonths,
      safeToSpend: safeToSpend,
      stressMonth: stressMonth,
      categoryAnalytics: categoryAnalytics
    };
  }

  // ==================== GEMINI AI DEEP INSIGHTS FETCH ====================
  function findLens(id) {
    for (var i = 0; i < FOCUS_LENSES.length; i++) {
      if (FOCUS_LENSES[i].id === id) return FOCUS_LENSES[i];
    }
    return FOCUS_LENSES[0];
  }

  function cancelGeminiInsights() {
    aiInsightsState.reqSeq++;
    if (aiInsightsState.abortCtrl) {
      try { aiInsightsState.abortCtrl.abort(); } catch (e) {}
      aiInsightsState.abortCtrl = null;
    }
    if (aiInsightsState.loading) {
      aiInsightsState.loading = false;
      aiInsightsState.error = '';
      if (A.renderMain) A.renderMain();
      A.showToast('בקשת התובנות בוטלה');
    }
  }

  function refreshGeminiInsights(lensOverride, customQuestionOverride) {
    if (aiInsightsState.loading) return;
    if (!A.hasGeminiApiKey || !A.hasGeminiApiKey()) {
      if (A.openGeminiSettingsModal) A.openGeminiSettingsModal();
      return;
    }

    if (lensOverride) aiInsightsState.activeLens = lensOverride;
    var customInp = document.getElementById('aiInsightsCustomInput');
    var customQ = customQuestionOverride != null
      ? String(customQuestionOverride).trim()
      : (customInp ? customInp.value.trim() : aiInsightsState.customFocus.trim());
    aiInsightsState.customFocus = customQ;
    aiInsightsState.lensSyncedFromCache = true;

    var lens = findLens(aiInsightsState.activeLens);
    var ctxPack = A.buildBudgetAiContext();
    var mySeq = ++aiInsightsState.reqSeq;
    aiInsightsState.abortCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    aiInsightsState.loading = true;
    aiInsightsState.error = '';
    if (A.renderMain) A.renderMain();

    var systemPrompt = [
      'אתה אנליסט פיננסי אישי חד ברמת "חוקר נתונים" (Data Detective) בעברית. המשתמש כבר מכיר את הטבלה שלו בעל-פה, ושונא תובנות גנריות או מובנות מאליהן.',
      'המטרה היחידה שלך: להציף בדיוק 3 עד 4 תגליות **מסדר שני** (second-order insights) שהוא לא היה מחשב בראש לבד ממבט בטבלה.',
      '',
      'איסורים מוחלטים (אם תכתוב אחד מאלה — נכשלת):',
      '❌ אסור לדווח עובדות גלויות מהטבלה או מהכרטיסים למעלה (כמו "המשכורת שלך היא X", "הוצאות השוטפות הן Y", "בחודש Z יש הוצאה מיוחדת גדולה", "היתרה הסופית היא W").',
      '❌ אסור לחזור על 3 המדדים שכבר מוצגים מעליך (חודשי ביטחון, פנוי להוצאה עכשיו, חודש הלחץ הקרוב).',
      '❌ אסור קלישאות וחנופה ("כל הכבוד על ההתמדה", "אתה בדרך הנכונה", "מומלץ להמשיך לחסוך", "כדאי להגדיר כרית ביטחון", "שים לב להוצאות הפנאי").',
      '',
      'מה חובה להציף (השתמש ב-deepAnalytics שחושבו במדויק ובקשרים צולבים בין כל השדות):',
      '✅ השלכת פער תכנון מול מציאות קדימה (forecastBias): אם בחודשים שנסגרו הייתה סטייה חודשית ממוצעת, כמה שקלים היא באמת תגרע או תוסיף ליתרה בסוף השנה לעומת מה שמופיע בטבלה.',
      '✅ עלות אלטרנטיבית של מזומן רדום (idleCashOpportunity): כסף שיושב קבוע מעבר לכרית — כמה רווח ריבית דריבית ב-5 וב-10 שנים הולך לאיבוד אם לא מושקע.',
      '✅ מכפילים שנתיים וריבית דריבית של דפוסים "קטנים" (ongoingVelocity, categoryDeepMetrics, debitLeakage): למשל כמה בשנה נעלם בדביט/ביט מחוץ לאשראי, מה יחס אוכל מזדמן מסך המזון, או כמה שווה קיצוץ 25% בפנאי בעוד 5 שנים.',
      '✅ הצלבת סיכונים והערות (combinedShockRisk, topSpecialClusters, generalNotes, openLoans, notes): שילוב הוצאות מיוחדות דומות שחוזרות בחודשים שונים, חשיפת הלוואות מנזילות, או פגיעה צולבת מהערות ללא תאריך.',
      '✅ בכל כרטיס חובה למלא mathProof עם חישוב מספרי שקוף ומדויק מתוך הנתונים, ו-concreteMove קונקרטי עם סכום/אחוז/חודש ספציפי (בלי מליצות).',
      '✅ שמור על טקסט חד וקצר בכל שדה (1–2 משפטים), והשתמש בסימן ₪ במקום ש"ח.',
      '✅ אל תמציא שום מספר שלא קיים או לא נגזר מתמטית מה-JSON.'
    ].join('\n');

    var focusBlock = customQ
      ? ('שאלת המיקוד הספציפית של המשתמש לניתוח הזה:\n"' + customQ + '"\nענה עליה לעומק בעזרת המספרים האמיתיים שלו, ושלב ממצאים לא מובנים מאליהם סביבה.')
      : ('זווית החקירה שנבחרה (' + lens.label + '):\n' + lens.instruction);

    var userPrompt = focusBlock + '\n\nנתוני התקציב והאנליטיקה המעמיקה (JSON):\n' + JSON.stringify(ctxPack.context);

    A.callGeminiJson({
      systemPrompt: systemPrompt,
      userPrompt: userPrompt,
      responseSchema: INSIGHTS_SCHEMA,
      thinkingLevel: 'medium',
      maxOutputTokens: 16384,
      signal: aiInsightsState.abortCtrl ? aiInsightsState.abortCtrl.signal : null
    }).then(function (res) {
      if (mySeq !== aiInsightsState.reqSeq) return;
      aiInsightsState.abortCtrl = null;
      aiInsightsState.loading = false;
      if (!res || !res.data || !Array.isArray(res.data.cards) || res.data.cards.length === 0) {
        aiInsightsState.error = 'התקבלה תשובה חלקית או ריקה מ-Gemini — נסה שוב';
        if (A.renderMain) A.renderMain();
        return;
      }
      aiInsightsState.error = '';
      saveCachedAiInsights({
        promptVersion: INSIGHTS_PROMPT_VERSION,
        lensId: customQ ? 'custom' : lens.id,
        lensLabel: customQ ? ('שאלה: ' + customQ) : lens.label,
        data: res.data,
        modelUsed: res.modelUsed || A.getGeminiModel(),
        dataHash: ctxPack.dataHash,
        updatedAt: new Date().toISOString()
      });
      if (A.renderMain) A.renderMain();
      A.showToast('ניתוח העומק של Gemini AI עודכן ✓');
    }).catch(function (err) {
      if (mySeq !== aiInsightsState.reqSeq) return;
      aiInsightsState.abortCtrl = null;
      aiInsightsState.loading = false;
      if (err && (err.aborted || err.code === 'ABORTED')) {
        aiInsightsState.error = '';
        if (A.renderMain) A.renderMain();
        return;
      }
      aiInsightsState.error = (err && err.message) ? err.message : 'שגיאה בקבלת תובנות מ-Gemini';
      if (A.renderMain) A.renderMain();
    });
  }

  // ==================== RENDERING ====================
  function renderAiInsightsSection(currentDataHash) {
    var hasKey = A.hasGeminiApiKey && A.hasGeminiApiKey();
    var cached = getCachedAiInsights();
    if (!aiInsightsState.lensSyncedFromCache && cached && cached.lensId && cached.lensId !== 'custom') {
      aiInsightsState.activeLens = cached.lensId;
      aiInsightsState.lensSyncedFromCache = true;
    }
    var isStaleData = !!(cached && cached.dataHash && currentDataHash && cached.dataHash !== currentDataHash);
    var isOldVersion = !!(cached && Number(cached.promptVersion || 1) < INSIGHTS_PROMPT_VERSION);

    var headerActionHtml = '';
    if (!hasKey) {
      headerActionHtml = '<button type="button" class="btn btn-primary insight-action-btn" data-insight-open-gemini="1">🔑 הגדר מפתח Gemini</button>';
    } else if (aiInsightsState.loading) {
      headerActionHtml = '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-cancel-gemini="1">✕ ביטול</button>';
    } else {
      headerActionHtml = '<button type="button" class="btn ' + (cached && !isStaleData && !isOldVersion ? 'btn-outlined' : 'btn-primary') + ' insight-action-btn" data-insight-run-gemini="1">' +
        (cached ? '↻ רענן ניתוח עומק' : '✨ הפק ניתוח עומק AI') +
      '</button>';
    }

    var metaChips = [];
    if (cached && cached.updatedAt) {
      metaChips.push('<span class="note-tag">עודכן ' + A.esc(formatAiTimestamp(cached.updatedAt)) + (cached.modelUsed ? (' · ' + A.esc(cached.modelUsed)) : '') + '</span>');
    }
    if (cached && cached.lensLabel) {
      metaChips.push('<span class="note-tag" style="color:var(--primary);">' + A.esc(cached.lensLabel) + '</span>');
    }
    if (isOldVersion) {
      metaChips.push('<span class="insight-pill is-warn">מנוע עומק חדש זמין — לחץ לרענון</span>');
    } else if (isStaleData) {
      metaChips.push('<span class="insight-pill is-warn">התקציב עודכן מאז הניתוח האחרון</span>');
    }

    var lensBarHtml = hasKey
      ? '<div class="ai-lens-controls">' +
          '<div class="ai-lens-chips" role="group" aria-label="בחר זווית ניתוח עומק">' +
            FOCUS_LENSES.map(function (l) {
              var isAct = aiInsightsState.activeLens === l.id && !aiInsightsState.customFocus;
              return '<button type="button" class="ai-lens-chip' + (isAct ? ' is-active' : '') + '" data-insight-lens="' + l.id + '"' + (aiInsightsState.loading ? ' disabled' : '') + '>' + A.esc(l.label) + '</button>';
            }).join('') +
          '</div>' +
          '<div class="ai-lens-ask-row">' +
            '<input id="aiInsightsCustomInput" type="text" class="input ai-lens-input" value="' + A.esc(aiInsightsState.customFocus || '') + '" placeholder="או שאל שאלה חופשית על המספרים שלך (למשל: איפה אני מדמם כסף בלי לשים לב?)" aria-label="שאלה חופשית לניתוח התקציב"' + (aiInsightsState.loading ? ' disabled' : '') + ' />' +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-ask-custom="1"' + (aiInsightsState.loading ? ' disabled' : '') + '>🔍 חקור</button>' +
          '</div>' +
        '</div>'
      : '';

    var innerHtml = '';
    if (aiInsightsState.loading) {
      innerHtml =
        '<div class="ai-loading-card ai-loading-compact">' +
          '<div class="ai-spinner" aria-hidden="true"></div>' +
          '<div class="stack" style="gap:2px;flex:1;">' +
            '<strong>Gemini AI מריץ ניתוח עומק על המספרים שלך...</strong>' +
            '<span class="muted" style="font-size:12px;">בודק פערי תכנון מול מציאות, מזומן רדום, דליפות דביט/ביט, קטגוריות והשלכות ל-5 שנים</span>' +
          '</div>' +
          '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-cancel-gemini="1">ביטול</button>' +
        '</div>';
    } else if (aiInsightsState.error) {
      innerHtml =
        '<div class="ai-error-card">' +
          '<div><strong>⚠️ שגיאה בקבלת תובנות Gemini:</strong> ' + A.esc(aiInsightsState.error) + '</div>' +
          '<div class="row" style="gap:8px;">' +
            '<button type="button" class="btn btn-primary insight-action-btn" data-insight-run-gemini="1">↻ נסה שוב</button>' +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-open-gemini="1">🔑 בדוק מפתח</button>' +
          '</div>' +
        '</div>';
    } else if (!hasKey && !cached) {
      innerHtml =
        '<div class="ai-setup-callout">' +
          '<div class="stack" style="gap:4px;">' +
            '<strong>🔬 ניתוח עומק לא מובן מאליו עם Gemini AI</strong>' +
            '<div class="muted" style="font-size:13px;">חבר פעם אחת מפתח Gemini API (חינמי ב-Google AI Studio) כדי לגלות פערי תכנון נסתרים, עלות מזומן רדום בריבית דריבית, דליפות דביט/ביט והצלבות בין הלוואות לקטגוריות.</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" data-insight-open-gemini="1">🔑 חבר מפתח Gemini בהגדרות</button>' +
        '</div>';
    } else if (!cached) {
      innerHtml =
        '<div class="ai-setup-callout">' +
          '<div class="stack" style="gap:4px;">' +
            '<strong>🔬 Gemini AI מוכן לחקור דפוסים נסתרים בתקציב שלך</strong>' +
            '<div class="muted" style="font-size:13px;">בחר זווית חקירה למעלה או לחץ על "הפק ניתוח עומק AI" כדי לגלות תובנות מסדר שני עם הוכחות מתמטיות.</div>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" data-insight-run-gemini="1">✨ הפק ניתוח עומק AI</button>' +
        '</div>';
    } else {
      var d = cached.data || {};
      var stTone = d.statusTone === 'good' ? 'is-good' : (d.statusTone === 'bad' ? 'is-bad' : (d.statusTone === 'warn' ? 'is-warn' : 'is-neutral'));
      var cards = Array.isArray(d.cards) ? d.cards : [];
      var cardsHtml = cards.map(function (c) {
        var toneCls = c.tone === 'good' ? 'is-good' : (c.tone === 'bad' ? 'is-bad' : (c.tone === 'warn' ? 'is-warn' : 'is-neutral'));
        var isAlert = c.tone === 'bad' || c.tone === 'warn';
        var pillTxt = c.impactBadge || c.badge || '';
        var mainTxt = c.finding || c.body || '';
        var moveTxt = c.concreteMove || c.actionTip || '';
        var proofTxt = c.mathProof || '';
        return '<div class="insight-tile' + (isAlert ? ' is-alert' : '') + '">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">' + A.esc(c.icon || '🔬') + ' ' + A.esc(c.title || '') + '</span>' +
            (pillTxt ? '<span class="insight-pill ' + toneCls + ' num">' + A.esc(pillTxt) + '</span>' : '') +
          '</div>' +
          '<div class="insight-explain">' + A.esc(mainTxt) + '</div>' +
          (proofTxt ? '<div class="ai-math-proof num">📐 ' + A.esc(proofTxt) + '</div>' : '') +
          (moveTxt ? '<div class="insight-tip-box">⚡ <strong>מהלך מומלץ:</strong> ' + A.esc(moveTxt) + '</div>' : '') +
        '</div>';
      }).join('');

      innerHtml =
        (d.headline
          ? '<div class="ai-insights-headline-bar">' +
              '<span class="insight-pill ' + stTone + '">' + A.esc(d.statusLabel || 'ממצא מרכזי') + '</span>' +
              '<span>' + A.esc(d.headline) + '</span>' +
            '</div>'
          : '') +
        '<div class="insights-extra-grid">' + cardsHtml + '</div>';
    }

    return '<div class="ai-insights-panel">' +
      '<div class="ai-insights-panel-head">' +
        '<div class="row" style="gap:8px;flex-wrap:wrap;">' +
          '<span class="insight-tile-title">🔬 ניתוח עומק וממצאים נסתרים (Gemini AI)</span>' +
          metaChips.join('') +
        '</div>' +
        headerActionHtml +
      '</div>' +
      lensBarHtml +
      innerHtml +
    '</div>';
  }

  function renderMainInsights(fullData, viewData, currentMonthIdx, safetyCushion) {
    var body = document.getElementById('mainInsightsBody');
    var toggleBtn = document.getElementById('toggleMainInsightsBtn');
    var summaryEl = document.getElementById('mainInsightsSummary');
    if (!body || !toggleBtn || !summaryEl) return;

    var m = A.ensureMainSettings(S.appPayload.mainData);
    var collapsed = !!m.v2InsightsCollapsed;
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    var ins = computeCoreInsights(fullData, viewData, currentMonthIdx, safetyCushion);

    // Header summary pills
    var headerPills = [];
    if (ins.securityMonths.burnOngoing > 0) {
      headerPills.push('<span class="note-tag num">🛡️ ' + formatMonths(ins.securityMonths.runwayOngoing) + ' חודשי ביטחון</span>');
    }
    if (ins.safeToSpend.hasData) {
      var stCol = ins.safeToSpend.amount > 0 ? 'var(--net-pos)' : (ins.safeToSpend.amount === 0 ? 'var(--c-loan-out)' : 'var(--error)');
      headerPills.push('<span class="note-tag num" style="color:' + stCol + ';">🎯 פנוי להוצאה: ' + A.fmt(Math.max(0, ins.safeToSpend.amount)) + '</span>');
    }
    if (ins.categoryAnalytics.hasData && ins.categoryAnalytics.topNamed) {
      var tn = ins.categoryAnalytics.topNamed;
      headerPills.push('<span class="note-tag num">' + tn.cat.icon + ' מובילה: ' + A.esc(tn.cat.label) + ' (' + A.formatPct(tn.weightedPct) + ')</span>');
    }
    if (A.hasGeminiApiKey && A.hasGeminiApiKey()) {
      headerPills.push('<span class="note-tag" style="color:var(--primary);">✨ Gemini AI</span>');
    }
    summaryEl.innerHTML = headerPills.join('');

    // Skip heavy AI context hashing and DOM rebuild while panel is collapsed
    if (collapsed) return;

    var ctxPack = A.buildBudgetAiContext ? A.buildBudgetAiContext() : { dataHash: '' };

    // ==================== HERO ROW (3 INSTANT MATH CARDS) ====================
    var sm = ins.securityMonths;
    var smCls = sm.runwayOngoing >= 3 ? 'is-good' : (sm.runwayOngoing >= 1 ? 'is-warn' : 'is-bad');
    var smBadge = sm.burnOngoing <= 0
      ? 'ללא הוצאות שוטפות'
      : (sm.runwayOngoing >= 6 ? '🛡️ כרית מלאה (6+ ח׳)' : (sm.runwayOngoing >= 3 ? '✅ טווח בריא (3–6 ח׳)' : (sm.runwayOngoing >= 1 ? '⚠️ גבולי (1–3 ח׳)' : '🔴 מתחת לחודש')));
    var smColor = sm.runwayOngoing >= 3 ? 'var(--net-pos)' : (sm.runwayOngoing >= 1 ? 'var(--c-loan-out)' : 'var(--error)');
    var smBarW = Math.max(0, Math.min(100, Math.round((sm.runwayOngoing / 6) * 100)));

    var smFormulaHtml = sm.burnOngoing > 0
      ? '<div class="insight-formula num">יתרת ' + A.esc(sm.refBalanceMonth) + ' (' + A.fmt(sm.refBalance) + ') ÷ שוטפות (' + A.fmt(sm.burnOngoing) + '/ח׳) = <strong>' + formatMonths(sm.runwayOngoing) + ' חודשים</strong></div>'
      : '';
    var smChips = ['<span class="kpi-chip">' + A.esc(sm.burnSource) + '</span>'];
    if (sm.avgSpecial > 0 && sm.fullBurn > sm.burnOngoing) {
      smChips.push('<span class="kpi-chip num">כולל מיוחדות (' + A.fmt(sm.fullBurn) + '/ח׳): <strong>' + formatMonths(sm.runwayFull) + ' ח׳</strong></span>');
    }
    if (sm.cushion > 0) {
      var aboveC = Math.round(sm.refBalance - sm.cushion);
      smChips.push('<span class="kpi-chip num" style="color:' + (aboveC >= 0 ? 'var(--net-pos)' : 'var(--error)') + ';">מול כרית (' + A.fmt(sm.cushion) + '): ' + A.fmtSigned(aboveC) + '</span>');
    }

    var heroSecurityHtml =
      '<div class="insight-tile insight-hero-tile">' +
        '<div class="insight-tile-top">' +
          '<span class="insight-tile-title">🛡️ חודשי ביטחון</span>' +
          '<span class="insight-pill ' + smCls + '">' + smBadge + '</span>' +
        '</div>' +
        '<div class="insight-explain">אם מחר ההכנסות נעצרות — כמה חודשים הכסף שלך בעו״ש יחזיק אותך בלי להסתמך על הכנסה חדשה.</div>' +
        '<div class="insight-big-val num" style="color:' + smColor + ';">' + (sm.burnOngoing > 0 ? (formatMonths(sm.runwayOngoing) + ' חודשים') : '—') +
          '<span class="insight-unit">של מחיה שוטפת</span>' +
        '</div>' +
        '<div class="insight-bar-track" title="יעד מומלץ לכרית מלאה: 6 חודשי מחיה">' +
          '<div class="insight-bar-seg" style="width:' + smBarW + '%;background:' + smColor + ';"></div>' +
        '</div>' +
        smFormulaHtml +
        '<div class="kpi-sub-chips">' + smChips.join('') + '</div>' +
      '</div>';

    var sts = ins.safeToSpend;
    var stsCls = sts.amount > 1000 ? 'is-good' : (sts.amount >= 0 ? 'is-warn' : 'is-bad');
    var stsColor = sts.amount > 0 ? 'var(--net-pos)' : (sts.amount === 0 ? 'var(--c-loan-out)' : 'var(--error)');
    var stsBadge = !sts.hasData
      ? 'אין נתונים'
      : (sts.amount > 0 ? '✓ פנוי ללא פגיעה בכרית' : (sts.amount === 0 ? '⚖️ בדיוק על כרית הביטחון' : '🔴 מתחת ליעד הביטחון'));
    var stsUnit = sts.amount > 0
      ? 'פנויים לחלוטין'
      : (sts.amount === 0 ? 'בדיוק על רצפת הכרית' : 'חסר לכרית הביטחון');
    var stsExplain = sts.cushion > 0
      ? ('כמה כסף חופשי לגמרי יש לך להוצאה או השקעה חד-פעמית בלי לרדת מתחת לכרית (' + A.fmt(sts.cushion) + ') באף חודש קדימה.')
      : 'כמה כסף חופשי לגמרי יש לך להוצאה חד-פעמית בלי להיכנס למינוס באף חודש קדימה (מומלץ להגדיר כרית ביטחון).';
    var stsChips = [];
    if (sts.minRow) {
      stsChips.push(
        '<button type="button" class="kpi-chip kpi-chip-btn num" data-insight-jump-row="' + sts.minRow.origIdx + '" title="לחץ לקפיצה לחודש השפל">נקודת השפל: ' + A.esc(sts.minRow.month) + ' (' + A.fmt(sts.minBalance) + ') ↗</button>'
      );
      if (sts.cushion > 0) {
        stsChips.push('<span class="kpi-chip num">כרית שמורה: ' + A.fmt(sts.cushion) + '</span>');
      }
    }
    var stsAmtText = sts.hasData
      ? (sts.amount >= 0 ? A.fmt(sts.amount) : ('\u200E-' + A.fmt(Math.abs(sts.amount))))
      : '—';
    var heroSafeHtml =
      '<div class="insight-tile insight-hero-tile">' +
        '<div class="insight-tile-top">' +
          '<span class="insight-tile-title">🎯 כמה מותר לי להוציא עכשיו?</span>' +
          '<span class="insight-pill ' + stsCls + '">' + stsBadge + '</span>' +
        '</div>' +
        '<div class="insight-explain">' + stsExplain + '</div>' +
        '<div class="insight-big-val num" style="color:' + stsColor + ';">' + stsAmtText +
          '<span class="insight-unit">' + stsUnit + '</span>' +
        '</div>' +
        '<div class="kpi-sub-chips">' + stsChips.join('') + '</div>' +
      '</div>';

    var st = ins.stressMonth;
    var heroStressHtml = '';
    if (st.row) {
      var stRow = st.row;
      var stCls = stRow.endBalance < 0 ? 'is-bad' : (st.isUnderPressure ? 'is-warn' : 'is-good');
      var stBadge = stRow.endBalance < 0
        ? '🔴 סכנת מינוס'
        : (st.isUnderPressure ? '⚠️ חודש צפוף' : '✅ כל החודשים חיוביים');
      var driverLine = st.drivers.length
        ? ('גורמים עיקריים: ' + st.drivers.map(function (d) { return d.text; }).join(' · '))
        : 'החודש בעל התזרים הנמוך ביותר קדימה.';
      var recHtml = '';
      var recActionHtml = '';
      if (st.suggestion) {
        var sg = st.suggestion;
        recHtml = '<div class="insight-tip-box">💡 <strong>המלצה:</strong> הורדה זמנית של ההשקעה ב<strong>' + A.esc(sg.month) + '</strong> מ-' + sg.fromPct + '% ל-' + sg.toPct + '% תשחרר <strong class="num">' + A.fmt(sg.freed) + '</strong>' + (sg.coversFully ? ' ותאזן את החודש.' : '.') + '</div>';
        recActionHtml = '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-fix-invest="' + sg.rowIdx + '" data-insight-fix-pct="' + sg.toPct + '">התאם השקעה ב' + A.esc(sg.month) + ' ל-' + sg.toPct + '%</button>';
      }
      heroStressHtml =
        '<div class="insight-tile insight-hero-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🚨 חודש הלחץ הקרוב</span>' +
            '<span class="insight-pill ' + stCls + '">' + stBadge + '</span>' +
          '</div>' +
          '<div class="insight-big-val">' + A.esc(stRow.month) +
            '<span class="insight-unit num" style="color:' + (stRow.net >= 0 ? 'var(--net-pos)' : 'var(--error)') + ';">תזרים ' + A.fmtSigned(stRow.net) + '</span>' +
          '</div>' +
          '<div class="insight-explain">' + A.esc(driverLine) + '</div>' +
          recHtml +
          '<div class="insight-actions-row">' +
            recActionHtml +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-jump-row="' + stRow.origIdx + '">קפוץ ל' + A.esc(stRow.month) + ' ↗</button>' +
          '</div>' +
        '</div>';
    } else {
      heroStressHtml =
        '<div class="insight-tile insight-hero-tile">' +
          '<div class="insight-tile-top"><span class="insight-tile-title">🚨 חודש הלחץ הקרוב</span></div>' +
          '<div class="insight-explain">הוסף חודשים לטבלה כדי לזהות מראש צווארי בקבוק תזרימיים.</div>' +
        '</div>';
    }

    // ==================== CATEGORY BREAKDOWN VISUAL SPOTLIGHT ====================
    var ca = ins.categoryAnalytics;
    var categorySpotlightHtml = '';
    if (ca && ca.hasData) {
      var activeFilter = S.insightsCatMonthFilter || 'all';
      var selectedMonth = null;
      if (activeFilter !== 'all') {
        for (var cmi = 0; cmi < ca.months.length; cmi++) {
          if (ca.months[cmi].id === activeFilter) {
            selectedMonth = ca.months[cmi];
            break;
          }
        }
        if (!selectedMonth) {
          activeFilter = 'all';
          S.insightsCatMonthFilter = 'all';
        }
      }

      var monthPillsHtml = '';
      if (ca.months.length >= 2) {
        monthPillsHtml = '<div class="cat-month-pills" role="group" aria-label="בחירת חודש לפילוח קטגוריות">' +
          '<button type="button" class="cat-month-pill" data-cat-month-filter="all" aria-pressed="' + (activeFilter === 'all' ? 'true' : 'false') + '">ממוצע (' + ca.months.length + ' ח׳)</button>' +
          ca.months.map(function (mo) {
            var isSel = activeFilter === mo.id;
            return '<button type="button" class="cat-month-pill" data-cat-month-filter="' + A.esc(mo.id) + '" aria-pressed="' + (isSel ? 'true' : 'false') + '">' + A.esc(mo.month) + '</button>';
          }).join('') +
        '</div>';
      } else {
        monthPillsHtml = '<span class="insight-pill is-neutral num">לפי ' + A.esc(ca.months[0].month) + '</span>';
      }

      var displayBase = selectedMonth ? selectedMonth.bd.baseAmount : ca.avgBase;
      var displayRows = (C.SPEND_CATEGORIES || []).map(function (cat) {
        var avgInfo = ca.byKey[cat.key];
        var pct = selectedMonth ? (selectedMonth.bd.pcts[cat.key] || 0) : (avgInfo ? avgInfo.weightedPct : 0);
        var amt = selectedMonth ? (selectedMonth.bd.amounts[cat.key] || 0) : (avgInfo ? avgInfo.avgAmt : 0);
        var avgPct = avgInfo ? avgInfo.weightedPct : 0;
        var diffVsAvg = selectedMonth ? A.roundSignedPct1(pct - avgPct) : 0;
        return {
          cat: cat,
          pct: pct,
          amt: amt,
          annualAmt: amt * 12,
          diffVsAvg: diffVsAvg
        };
      }).filter(function (x) { return x.pct > 0; })
        .sort(function (a, b) {
          if (b.pct !== a.pct) return b.pct - a.pct;
          return b.amt - a.amt;
        });

      var stackedSegsHtml = displayRows.map(function (x) {
        return '<div class="cat-stacked-seg" style="width:' + x.pct + '%;background:' + x.cat.color + ';" title="' + A.esc(x.cat.icon + ' ' + x.cat.label + ': ' + A.formatPct(x.pct) + ' (' + A.fmt(x.amt) + ')') + '"></div>';
      }).join('');

      var maxRowPct = displayRows.length ? Math.max(displayRows[0].pct, 1) : 100;
      var barsListHtml = displayRows.map(function (x) {
        var fillW = Math.max(4, Math.min(100, Math.round((x.pct / maxRowPct) * 100)));
        var deltaTag = '';
        if (selectedMonth && Math.abs(x.diffVsAvg) >= 1) {
          var isHigher = x.diffVsAvg > 0;
          var dCol = isHigher ? 'var(--error)' : 'var(--net-pos)';
          deltaTag = '<span class="cat-delta-badge num" style="color:' + dCol + ';">' + (isHigher ? '+' : '\u200E-') + A.formatPct(Math.abs(x.diffVsAvg)) + '</span>';
        }
        var rightSub = selectedMonth
          ? A.fmt(x.amt)
          : (A.fmt(x.amt) + '/ח׳ <span class="muted">(' + A.fmt(x.annualAmt) + '/שנה)</span>');
        return '<div class="cat-bar-row">' +
          '<div class="cat-bar-meta">' +
            '<span class="cat-bar-name"><span class="mc-cat-dot" style="background:' + x.cat.color + ';"></span>' + x.cat.icon + ' <strong>' + A.esc(x.cat.label) + '</strong>' + deltaTag + '</span>' +
            '<span class="cat-bar-vals num"><strong>' + A.formatPct(x.pct) + '</strong> · ' + rightSub + '</span>' +
          '</div>' +
          '<div class="cat-bar-track"><div class="cat-bar-fill" style="width:' + fillW + '%;background:' + x.cat.color + ';"></div></div>' +
        '</div>';
      }).join('');

      var contextLine = selectedMonth
        ? ('חודש <strong>' + A.esc(selectedMonth.month) + '</strong> · סך הוצאות בפועל: <strong class="num">' + A.fmt(displayBase) + '</strong>')
        : ('ממוצע חודשי: <strong class="num">' + A.fmt(ca.avgBase) + '</strong> (מבוסס על ' + ca.months.length + (ca.months.length === 1 ? ' חודש סגור' : ' חודשים סגורים') + ')');

      var footerChips = [];
      if (ca.mostStable) {
        footerChips.push('<span class="kpi-chip num">🏆 הכי יציבה: ' + ca.mostStable.cat.icon + ' ' + A.esc(ca.mostStable.cat.label) + ' (' + A.formatPct(ca.mostStable.minPct) + '–' + A.formatPct(ca.mostStable.maxPct) + ')</span>');
      }
      if (ca.mostVolatile) {
        footerChips.push('<span class="kpi-chip num">🎢 הכי תנודתית: ' + ca.mostVolatile.cat.icon + ' ' + A.esc(ca.mostVolatile.cat.label) + ' (' + A.formatPct(ca.mostVolatile.minPct) + '–' + A.formatPct(ca.mostVolatile.maxPct) + ')</span>');
      }
      if (selectedMonth) {
        footerChips.push('<button type="button" class="kpi-chip kpi-chip-btn" data-insight-jump-row="' + selectedMonth.origIdx + '">קפוץ לשורת ' + A.esc(selectedMonth.month) + ' ↗</button>');
      }
      footerChips.push('<button type="button" class="kpi-chip kpi-chip-btn" data-insight-open-mc="1">🏦 סגור חודש נוסף</button>');

      categorySpotlightHtml =
        '<div class="cat-insights-spotlight">' +
          '<div class="cat-spotlight-head">' +
            '<div class="cat-spotlight-title-wrap">' +
              '<span class="insight-tile-title">📊 לאן הולך הכסף? (פילוח קטגוריות מסגירת חודש)</span>' +
              '<div class="cat-spotlight-sub">' + contextLine + '</div>' +
            '</div>' +
            monthPillsHtml +
          '</div>' +
          '<div class="cat-col-bars">' +
            '<div class="cat-stacked-bar">' + stackedSegsHtml + '</div>' +
            '<div class="cat-bars-list cat-bars-grid">' + barsListHtml + '</div>' +
            '<div class="kpi-sub-chips">' + footerChips.join('') + '</div>' +
          '</div>' +
        '</div>';
    }

    // Preserve focus/caret if user is currently typing in #aiInsightsCustomInput
    var activeEl = document.activeElement;
    var wasCustomFocused = !!(activeEl && activeEl.id === 'aiInsightsCustomInput');
    var prevStart = wasCustomFocused ? activeEl.selectionStart : null;
    var prevEnd = wasCustomFocused ? activeEl.selectionEnd : null;

    // ==================== GEMINI AI DEEP INSIGHTS SECTION ====================
    var aiSectionHtml = renderAiInsightsSection(ctxPack.dataHash);

    body.innerHTML =
      '<div class="insights-hero-grid">' + heroSecurityHtml + heroSafeHtml + heroStressHtml + '</div>' +
      categorySpotlightHtml +
      aiSectionHtml;

    if (wasCustomFocused) {
      var nextCustomInp = document.getElementById('aiInsightsCustomInput');
      if (nextCustomInp && !nextCustomInp.disabled) {
        nextCustomInp.focus();
        if (prevStart != null && prevEnd != null && typeof nextCustomInp.setSelectionRange === 'function') {
          try { nextCustomInp.setSelectionRange(prevStart, prevEnd); } catch (e) {}
        }
      }
    }
  }

  // ==================== INTERACTIVE ACTIONS ====================
  function setupInsightsHandlers() {
    var toggleBtn = document.getElementById('toggleMainInsightsBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        var m = A.ensureMainSettings(S.appPayload.mainData);
        m.v2InsightsCollapsed = !m.v2InsightsCollapsed;
        if (A.renderMain) A.renderMain();
        if (A.persistState) A.persistState();
      });
    }

    var body = document.getElementById('mainInsightsBody');
    if (!body) return;

    body.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'aiInsightsCustomInput') {
        aiInsightsState.customFocus = e.target.value;
      }
    });

    body.addEventListener('keydown', function (e) {
      if (e.target && e.target.id === 'aiInsightsCustomInput' && e.key === 'Enter') {
        e.preventDefault();
        refreshGeminiInsights(null, e.target.value);
      }
    });

    body.addEventListener('click', function (e) {
      var cancelAi = e.target.closest ? e.target.closest('[data-insight-cancel-gemini]') : null;
      if (cancelAi) {
        cancelGeminiInsights();
        return;
      }

      var runAi = e.target.closest ? e.target.closest('[data-insight-run-gemini]') : null;
      if (runAi) {
        refreshGeminiInsights();
        return;
      }

      var askCustom = e.target.closest ? e.target.closest('[data-insight-ask-custom]') : null;
      if (askCustom) {
        var inp = document.getElementById('aiInsightsCustomInput');
        refreshGeminiInsights(null, inp ? inp.value : aiInsightsState.customFocus);
        return;
      }

      var lensBtn = e.target.closest ? e.target.closest('[data-insight-lens]') : null;
      if (lensBtn) {
        var chosenLens = lensBtn.dataset.insightLens || 'hidden';
        aiInsightsState.activeLens = chosenLens;
        aiInsightsState.customFocus = '';
        refreshGeminiInsights(chosenLens, '');
        return;
      }

      var openGemini = e.target.closest ? e.target.closest('[data-insight-open-gemini]') : null;
      if (openGemini) {
        if (A.openGeminiSettingsModal) A.openGeminiSettingsModal();
        return;
      }

      var catFilterBtn = e.target.closest ? e.target.closest('[data-cat-month-filter]') : null;
      if (catFilterBtn) {
        S.insightsCatMonthFilter = catFilterBtn.dataset.catMonthFilter || 'all';
        if (A.renderMain) A.renderMain();
        return;
      }

      var jumpRow = e.target.closest ? e.target.closest('[data-insight-jump-row]') : null;
      if (jumpRow) {
        if (A.jumpToRow) A.jumpToRow('main', Number(jumpRow.dataset.insightJumpRow));
        return;
      }

      var openMc = e.target.closest ? e.target.closest('[data-insight-open-mc]') : null;
      if (openMc) {
        if (A.openMonthCloseModal) A.openMonthCloseModal();
        return;
      }

      var fixInv = e.target.closest ? e.target.closest('[data-insight-fix-invest]') : null;
      if (fixInv) {
        if (S.isBootSyncPending) {
          A.showToast('ממתין להשלמת הסנכרון מ-Firebase...');
          return;
        }
        var rIdx = Number(fixInv.dataset.insightFixInvest);
        var nextPct = Math.min(100, Math.max(0, Number(fixInv.dataset.insightFixPct) || 0));
        var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
        var row = rows[rIdx];
        if (!row || row.locked) return;
        A.pushUndo('main', 'התאמת אחוז השקעה ב-' + (row.month || 'חודש'));
        var incItems = A.getRowSubItems(row, 'incomeItems');
        var effIncome = incItems.length ? A.sumSubItems(incItems) : (Number(row.income) || 0);
        row.investPct = nextPct;
        row.invest = Math.round(effIncome * (nextPct / 100));
        delete row.manualEndBalance;
        A.onMainDataChanged();
        if (A.renderAll) A.renderAll();
        if (A.persistState) A.persistState();
        A.showToast('אחוז ההשקעה ב' + (row.month || 'חודש') + ' עודכן ל-' + nextPct + '% ✓', '↶ בטל', A.performUndo);
      }
    });
  }

  A.computeAllInsights = computeCoreInsights;
  A.renderMainInsights = renderMainInsights;
  A.refreshGeminiInsights = refreshGeminiInsights;
  A.cancelGeminiInsights = cancelGeminiInsights;
  A.setupInsightsHandlers = setupInsightsHandlers;
})();

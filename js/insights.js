(function () {
  'use strict';

  var A = window.BudgetApp;
  var S = A.state;

  // ==================== HELPERS ====================
  function formatMonths(val) {
    if (!isFinite(val) || val <= 0) return '0';
    if (val >= 24) return '24+';
    var rounded = Math.round(val * 10) / 10;
    return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1);
  }

  function normalizeItemLabel(raw) {
    return String(raw || '')
      .trim()
      .replace(/[0-9₪.,\-–—:()]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function monthsToTarget(startVal, monthlyContrib, annualReturnPct, targetVal) {
    if (startVal >= targetVal) return 0;
    if (monthlyContrib <= 0 && annualReturnPct <= 0) return null;
    var monthlyRate = Math.pow(1 + (Number(annualReturnPct) || 0) / 100, 1 / 12) - 1;
    var val = Math.max(0, startVal);
    for (var m = 1; m <= 600; m++) {
      val = (val + monthlyContrib) * (1 + monthlyRate);
      if (val >= targetVal) return m;
    }
    return null;
  }

  function futureValueAfterMonths(monthlyContrib, annualReturnPct, months) {
    var monthlyRate = Math.pow(1 + (Number(annualReturnPct) || 0) / 100, 1 / 12) - 1;
    var val = 0;
    for (var m = 0; m < months; m++) {
      val = (val + monthlyContrib) * (1 + monthlyRate);
    }
    return Math.round(val);
  }

  function formatDurationHebrew(months) {
    if (months == null) return '—';
    if (months <= 0) return 'הושג';
    if (months < 12) return months === 1 ? 'חודש אחד' : (months + ' חודשים');
    var yrs = Math.floor(months / 12);
    var rem = months % 12;
    var yrTxt = yrs === 1 ? 'שנה' : (yrs === 2 ? 'שנתיים' : (yrs + ' שנים'));
    if (rem === 0) return yrTxt;
    return yrTxt + ' ו-' + (rem === 1 ? 'חודש' : (rem + ' חודשים'));
  }

  // ==================== INSIGHTS COMPUTATION ENGINE ====================
  function computeAllInsights(fullData, viewData, currentMonthIdx, safetyCushion) {
    var allRows = (fullData && fullData.rows) || [];
    var viewRows = (viewData && viewData.rows) || [];
    var cushion = Math.max(0, Number(safetyCushion) || 0);
    var futureRows = (currentMonthIdx >= 0 && currentMonthIdx < allRows.length)
      ? allRows.slice(currentMonthIdx)
      : viewRows.slice();
    if (!futureRows.length) futureRows = allRows.slice();

    var actualRows = allRows.filter(function (r) { return !!(r.bankCloseMeta || r.locked); });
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

    // ---------------------------------------------------------
    // 0. חודשי ביטחון (Clear, plain-Hebrew Runway)
    // ---------------------------------------------------------
    var hasCurRow = currentMonthIdx >= 0 && allRows[currentMonthIdx];
    var refBalance = hasCurRow ? allRows[currentMonthIdx].endBalance : (Number(viewData.endBalance) || 0);
    var refBalanceMonth = hasCurRow ? (allRows[currentMonthIdx].month || 'החודש') : 'סוף התקופה';
    var burnOngoing = (actualRows.length > 0 && avgActualOngoing > 0) ? avgActualOngoing : avgPlannedOngoing;
    var burnSource = (actualRows.length > 0 && avgActualOngoing > 0)
      ? ('ממוצע שוטפות בפועל מ-' + actualRows.length + ' חודשים סגורים')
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

    // ---------------------------------------------------------
    // 1. Safe-to-Spend ("כמה מותר לי להוציא עכשיו?")
    // ---------------------------------------------------------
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

    // ---------------------------------------------------------
    // 2. Stress Month ("חודש הלחץ" + המלצת פתרון)
    // ---------------------------------------------------------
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
        var topSpecItem = null;
        (stressRow.specialItems || []).forEach(function (it) {
          if (!topSpecItem || (Number(it.amount) || 0) > (Number(topSpecItem.amount) || 0)) topSpecItem = it;
        });
        var specLbl = (topSpecItem && topSpecItem.label)
          ? ('מיוחדות (' + topSpecItem.label + ' ועוד): ' + A.fmt(stressRow.special))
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
        var maxFreed = stressRow.invest;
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
              coversFully: freed >= needed && maxFreed > 0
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

    // ---------------------------------------------------------
    // 3. Lifestyle Creep (זחילת הוצאות שוטפות)
    // ---------------------------------------------------------
    var creepSourceRows = actualRows.length >= 2 ? actualRows : allRows;
    var creepIsActual = actualRows.length >= 2;
    var creep = { hasData: false };
    if (creepSourceRows.length >= 2) {
      var win = Math.min(3, Math.floor(creepSourceRows.length / 2));
      var recentSlice = creepSourceRows.slice(creepSourceRows.length - win);
      var earlierSlice = creepSourceRows.slice(Math.max(0, creepSourceRows.length - win * 2), creepSourceRows.length - win);
      var sumRec = 0, sumEar = 0;
      recentSlice.forEach(function (r) { sumRec += Number(r.ongoing) || 0; });
      earlierSlice.forEach(function (r) { sumEar += Number(r.ongoing) || 0; });
      var recAvg = Math.round(sumRec / recentSlice.length);
      var earAvg = Math.round(sumEar / earlierSlice.length);
      var delta = recAvg - earAvg;
      var pct = earAvg > 0 ? Math.round((delta / earAvg) * 100) : 0;
      creep = {
        hasData: true,
        isActual: creepIsActual,
        windowSize: win,
        earlyAvg: earAvg,
        recentAvg: recAvg,
        delta: delta,
        pct: pct
      };
    }

    // ---------------------------------------------------------
    // 4. Credit Card vs Debit Split (מתוך סגירת חודש)
    // ---------------------------------------------------------
    var ccClosed = allRows.filter(function (r) {
      return r.bankCloseMeta && typeof r.bankCloseMeta === 'object' &&
        (Number(r.bankCloseMeta.pendingCc) > 0 || Number(r.bankCloseMeta.actualTotalExpenses) > 0);
    });
    var ccSplit = { hasData: false };
    if (ccClosed.length > 0) {
      var totalCc = 0, totalDebit = 0;
      var perMonth = ccClosed.map(function (r) {
        var meta = r.bankCloseMeta;
        var cc = Math.max(0, Number(meta.pendingCc) || 0);
        var tot = Number(meta.actualTotalExpenses);
        if (!isFinite(tot) || tot <= 0) tot = (Number(r.ongoing) || 0) + (Number(r.special) || 0);
        var deb = Math.max(0, tot - cc);
        totalCc += cc;
        totalDebit += deb;
        return { row: r, cc: cc, debit: deb, total: cc + deb };
      });
      var grand = totalCc + totalDebit;
      var ccPct = grand > 0 ? Math.round((totalCc / grand) * 100) : 0;
      var debPct = grand > 0 ? (100 - ccPct) : 0;
      var avgCc = Math.round(totalCc / perMonth.length);
      var avgDebit = Math.round(totalDebit / perMonth.length);

      var debitSpikeRow = null;
      var debitSpikePct = 0;
      if (perMonth.length >= 2) {
        var latest = perMonth[perMonth.length - 1];
        var priorSum = 0;
        for (var p = 0; p < perMonth.length - 1; p++) priorSum += perMonth[p].debit;
        var priorAvg = priorSum / (perMonth.length - 1);
        if (priorAvg > 0 && latest.debit >= priorAvg * 1.25 && (latest.debit - priorAvg) >= 250) {
          debitSpikeRow = latest;
          debitSpikePct = Math.round(((latest.debit - priorAvg) / priorAvg) * 100);
        }
      } else if (perMonth.length === 1 && perMonth[0].total > 0 && debPct >= 45 && perMonth[0].debit >= 500) {
        debitSpikeRow = perMonth[0];
      }

      ccSplit = {
        hasData: grand > 0,
        count: perMonth.length,
        ccPct: ccPct,
        debPct: debPct,
        avgCc: avgCc,
        avgDebit: avgDebit,
        debitSpikeRow: debitSpikeRow,
        debitSpikePct: debitSpikePct
      };
    }

    // ---------------------------------------------------------
    // 5. Silent Leak (דליפה שקטה מפערים ידניים)
    // ---------------------------------------------------------
    var negGapRows = [];
    var posGapRows = [];
    var totalLeak = 0;
    var totalSurplusGap = 0;
    allRows.forEach(function (r) {
      if (!r.isManualEndBalance || !r.manualGap) return;
      if (r.manualGap < 0) {
        negGapRows.push(r);
        totalLeak += Math.abs(r.manualGap);
      } else if (r.manualGap > 0) {
        posGapRows.push(r);
        totalSurplusGap += r.manualGap;
      }
    });
    var avgLeak = negGapRows.length ? Math.round(totalLeak / negGapRows.length) : 0;
    var silentLeak = {
      negCount: negGapRows.length,
      posCount: posGapRows.length,
      totalLeak: totalLeak,
      totalSurplusGap: totalSurplusGap,
      avgLeak: avgLeak,
      annualizedLeak: avgLeak * 12,
      negRows: negGapRows
    };

    // ---------------------------------------------------------
    // 6. Top Special Expenses & Secondary Income (תתי-פריטים)
    // ---------------------------------------------------------
    var specMap = {};
    var specItemCount = 0;
    viewRows.forEach(function (r) {
      var items = r.specialItems || [];
      if (items.length > 0) {
        items.forEach(function (it) {
          var amt = Math.max(0, Number(it && it.amount) || 0);
          if (amt <= 0) return;
          var lbl = normalizeItemLabel(it.label) || 'פריט ללא שם';
          specMap[lbl] = (specMap[lbl] || 0) + amt;
          specItemCount++;
        });
      } else if (r.special > 0 && r.specialComment && r.specialComment.trim().length <= 28) {
        var cLbl = normalizeItemLabel(r.specialComment);
        if (cLbl) {
          specMap[cLbl] = (specMap[cLbl] || 0) + r.special;
          specItemCount++;
        }
      }
    });
    var topSpecials = Object.keys(specMap).map(function (k) {
      return {
        label: k,
        amount: Math.round(specMap[k]),
        pct: viewData.totalSpecial > 0 ? Math.round((specMap[k] / viewData.totalSpecial) * 100) : 0
      };
    }).sort(function (a, b) { return b.amount - a.amount; }).slice(0, 3);

    var incMap = {};
    viewRows.forEach(function (r) {
      var items = r.incomeItems || [];
      items.forEach(function (it) {
        var amt = Math.max(0, Number(it && it.amount) || 0);
        if (amt <= 0) return;
        var lbl = normalizeItemLabel(it.label) || 'הכנסה';
        incMap[lbl] = (incMap[lbl] || 0) + amt;
      });
    });
    var incSources = Object.keys(incMap).map(function (k) {
      return { label: k, amount: Math.round(incMap[k]) };
    }).sort(function (a, b) { return b.amount - a.amount; });
    var sideIncomeTotal = 0;
    var sideIncomePct = 0;
    if (incSources.length >= 2) {
      for (var si = 1; si < incSources.length; si++) sideIncomeTotal += incSources[si].amount;
      var totalItemizedInc = incSources[0].amount + sideIncomeTotal;
      sideIncomePct = totalItemizedInc > 0 ? Math.round((sideIncomeTotal / totalItemizedInc) * 100) : 0;
    }

    var itemBreakdown = {
      topSpecials: topSpecials,
      specItemCount: specItemCount,
      primaryIncome: incSources[0] || null,
      sideIncomeTotal: sideIncomeTotal,
      sideIncomePct: sideIncomePct,
      hasSideIncome: incSources.length >= 2 && sideIncomeTotal > 0
    };

    // ---------------------------------------------------------
    // 7. Loan Exposure & Overdue Collection Reminder
    // ---------------------------------------------------------
    var loans = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Loans) || [];
    var rowIdxById = {};
    allRows.forEach(function (r) { if (r.id) rowIdxById[r.id] = r.origIdx; });
    var openLent = 0, openBorrowed = 0;
    var overdueLoans = [];
    loans.forEach(function (loan, loanIdx) {
      if (loan.repaid) return;
      var amt = Math.max(0, Number(loan.amount) || 0);
      if (amt <= 0) return;
      if (loan.direction === 'borrowed') {
        openBorrowed += amt;
        return;
      }
      openLent += amt;
      if (currentMonthIdx >= 0 && loan.returnMonthId) {
        var sched = A.getLoanInstallmentSchedule(loan, S.appPayload.mainData.v2Rows);
        var lastPart = sched.parts.length ? sched.parts[sched.parts.length - 1] : null;
        var lastIdx = lastPart && rowIdxById[lastPart.rowId] != null
          ? rowIdxById[lastPart.rowId]
          : (rowIdxById[loan.returnMonthId] != null ? rowIdxById[loan.returnMonthId] : -1);
        if (lastIdx >= 0 && lastIdx < currentMonthIdx) {
          overdueLoans.push({
            loanIdx: loanIdx,
            name: (loan.note && loan.note.trim()) ? loan.note.trim() : 'הלוואה ללא שם',
            amount: amt,
            dueMonth: (lastPart && lastPart.month) || (allRows[lastIdx] && allRows[lastIdx].month) || ''
          });
        }
      }
    });
    var liquidDenom = Math.max(0, refBalance) + openLent;
    var exposurePct = liquidDenom > 0 ? Math.round((openLent / liquidDenom) * 100) : 0;
    var loanInsights = {
      openLent: openLent,
      openBorrowed: openBorrowed,
      netLoans: openLent - openBorrowed,
      exposurePct: exposurePct,
      overdueLoans: overdueLoans
    };

    // ---------------------------------------------------------
    // 8. Next Milestone & +5% Investment Boost
    // ---------------------------------------------------------
    var simReturn = Number(S.appPayload && S.appPayload.simulatorData && S.appPayload.simulatorData.annualReturn);
    if (!isFinite(simReturn) || simReturn < 0) simReturn = 7;
    var avgMonthlyInvest = viewRows.length > 0
      ? Math.round((Number(viewData.totalInvest) || 0) / viewRows.length)
      : 0;
    var currentInvested = Math.max(0, Number(fullData.totalInvest) || 0);
    var milestones = [10000, 25000, 50000, 75000, 100000, 150000, 200000, 250000, 350000, 500000, 750000, 1000000];
    var nextTarget = milestones[milestones.length - 1];
    for (var mi = 0; mi < milestones.length; mi++) {
      if (milestones[mi] > currentInvested + 2000) {
        nextTarget = milestones[mi];
        break;
      }
    }
    var boostAdd = avgIncome > 0 ? Math.max(100, Math.round(avgIncome * 0.05)) : 300;
    var baseMonths = monthsToTarget(currentInvested, avgMonthlyInvest, simReturn, nextTarget);
    var boostedMonths = monthsToTarget(currentInvested, avgMonthlyInvest + boostAdd, simReturn, nextTarget);
    var monthsSaved = (baseMonths != null && boostedMonths != null) ? Math.max(0, baseMonths - boostedMonths) : 0;
    var extraIn5Y = futureValueAfterMonths(boostAdd, simReturn, 60);

    var milestone = {
      hasData: avgMonthlyInvest > 0 || avgIncome > 0,
      currentInvested: currentInvested,
      avgMonthlyInvest: avgMonthlyInvest,
      simReturn: simReturn,
      nextTarget: nextTarget,
      baseMonths: baseMonths,
      boostAdd: boostAdd,
      boostedMonths: boostedMonths,
      monthsSaved: monthsSaved,
      extraIn5Y: extraIn5Y
    };

    // ---------------------------------------------------------
    // 9. Unscheduled Items Stress Test (מבחן עמידות לפריטים ללא תאריך)
    // ---------------------------------------------------------
    var gnItems = (S.appPayload && S.appPayload.generalNotes && S.appPayload.generalNotes.items) || [];
    var gnInc = 0, gnExp = 0, gnIncCnt = 0, gnExpCnt = 0;
    gnItems.forEach(function (it) {
      var amt = Math.max(0, Math.round(Number(it && it.amount) || 0));
      if (amt <= 0) return;
      if (it.kind === 'income') { gnInc += amt; gnIncCnt++; }
      else if (it.kind === 'expense') { gnExp += amt; gnExpCnt++; }
    });
    var gnNetAfter = Math.round(minFutureBal + gnInc - gnExp);
    var gnWorstAfter = Math.round(minFutureBal - gnExp);
    var unscheduledTest = {
      hasData: gnExpCnt > 0 || gnIncCnt > 0,
      pendingInc: gnInc,
      pendingExp: gnExp,
      incCount: gnIncCnt,
      expCount: gnExpCnt,
      netAfter: gnNetAfter,
      worstAfter: gnWorstAfter,
      cushion: cushion,
      netBreaksCushion: gnNetAfter < cushion,
      worstBreaksCushion: gnWorstAfter < cushion,
      worstNegative: gnWorstAfter < 0
    };

    // ---------------------------------------------------------
    // 10. Spending Categories Analytics (פילוח קטגוריות מסגירת חודש)
    // ---------------------------------------------------------
    var spendCats = (A.CONSTANTS && A.CONSTANTS.SPEND_CATEGORIES) || [];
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

    var categoryAnalytics = { hasData: false, months: [], byKey: {}, ranked: [], insights: [], hasAlert: false };
    if (catMonths.length > 0 && spendCats.length > 0) {
      var totalCatBase = 0;
      catMonths.forEach(function (m) { totalCatBase += m.bd.baseAmount; });
      var avgCatBase = Math.round(totalCatBase / catMonths.length);

      var byKey = {};
      spendCats.forEach(function (cat) {
        var totalAmt = 0;
        var sumPct = 0;
        var minPct = Infinity;
        var maxPct = -Infinity;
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
      var topOverall = ranked[0] || null;
      var topNamed = namedRanked[0] || topOverall;
      var discretionaryRanked = namedRanked.filter(function (x) { return !!x.cat.discretionary && x.avgAmt >= 120; });
      var topActionable = discretionaryRanked[0] || topNamed;

      var smartItems = [];
      var hasAlert = false;

      // Insight A: Over-budget attribution & latest month spikes/improvements (2+ months)
      var latestM = catMonths[catMonths.length - 1];
      var biggestSpike = null;
      var biggestDrop = null;
      if (catMonths.length >= 2) {
        var priorCount = catMonths.length - 1;
        spendCats.forEach(function (cat) {
          var priorPctSum = 0;
          var priorAmtSum = 0;
          for (var pi = 0; pi < priorCount; pi++) {
            priorPctSum += catMonths[pi].bd.pcts[cat.key] || 0;
            priorAmtSum += catMonths[pi].bd.amounts[cat.key] || 0;
          }
          var priorPctAvg = A.roundPct1(priorPctSum / priorCount);
          var priorAmtAvg = Math.round(priorAmtSum / priorCount);
          var curPct = latestM.bd.pcts[cat.key] || 0;
          var curAmt = latestM.bd.amounts[cat.key] || 0;
          var pctDiff = A.roundPct1(curPct - priorPctAvg);
          var amtDiff = curAmt - priorAmtAvg;

          if (pctDiff >= 5 && (amtDiff >= 120 || pctDiff >= 7)) {
            if (!biggestSpike || pctDiff > biggestSpike.pctDiff) {
              biggestSpike = { cat: cat, priorPct: priorPctAvg, curPct: curPct, pctDiff: pctDiff, amtDiff: amtDiff };
            }
          }
          if (!cat.auto && pctDiff <= -4 && (Math.abs(amtDiff) >= 100 || pctDiff <= -6)) {
            if (!biggestDrop || pctDiff < biggestDrop.pctDiff) {
              biggestDrop = { cat: cat, priorPct: priorPctAvg, curPct: curPct, pctDiff: pctDiff, amtDiff: amtDiff };
            }
          }
        });
      }

      // Over-budget attribution connecting Month Close delta directly to top spiking category
      if (latestM.ongoingDelta >= 150 && biggestSpike && biggestSpike.amtDiff >= 100) {
        hasAlert = true;
        smartItems.push({
          priority: 0,
          tone: 'warn',
          icon: '🎯',
          title: 'למה הייתה חריגה ב' + latestM.month + '?',
          html: 'חרגת מהתכנון ב-<strong class="num">' + A.fmt(latestM.ongoingDelta) + '</strong> — והקפיצה המרכזית הייתה ב<strong>' + biggestSpike.cat.icon + ' ' + A.esc(biggestSpike.cat.label) + '</strong> (<span class="num">' + A.formatPct(biggestSpike.priorPct) + ' ← ' + A.formatPct(biggestSpike.curPct) + '</span>, <strong class="num">+' + A.fmt(biggestSpike.amtDiff) + '</strong> מעל הממוצע שלך).'
        });
      } else if (biggestSpike) {
        hasAlert = true;
        smartItems.push({
          priority: 1,
          tone: 'warn',
          icon: '📈',
          title: 'קפיצה ב' + latestM.month,
          html: '<strong>' + biggestSpike.cat.icon + ' ' + A.esc(biggestSpike.cat.label) + '</strong> קפץ מ-<span class="num">' + A.formatPct(biggestSpike.priorPct) + '</span> ל-<strong class="num">' + A.formatPct(biggestSpike.curPct) + '</strong>' + (biggestSpike.amtDiff > 0 ? (' (<strong class="num">+' + A.fmt(biggestSpike.amtDiff) + '</strong> מעל הממוצע שלך)') : '') + '.'
        });
      }

      // 3-month consecutive rising streak detection
      var streakCat = null;
      if (catMonths.length >= 3) {
        var m3a = catMonths[catMonths.length - 3];
        var m3b = catMonths[catMonths.length - 2];
        var m3c = catMonths[catMonths.length - 1];
        spendCats.forEach(function (cat) {
          if (cat.auto) return;
          var p1 = m3a.bd.pcts[cat.key] || 0;
          var p2 = m3b.bd.pcts[cat.key] || 0;
          var p3 = m3c.bd.pcts[cat.key] || 0;
          if (p1 < p2 && p2 < p3 && (p3 - p1) >= 5) {
            if (!streakCat || (p3 - p1) > streakCat.rise) {
              streakCat = { cat: cat, p1: p1, p2: p2, p3: p3, rise: A.roundPct1(p3 - p1) };
            }
          }
        });
      }
      if (streakCat) {
        hasAlert = true;
        smartItems.push({
          priority: 1,
          tone: 'warn',
          icon: '🔺',
          title: 'עלייה 3 חודשים ברציפות',
          html: '<strong>' + streakCat.cat.icon + ' ' + A.esc(streakCat.cat.label) + '</strong> מטפס בעקביות: <strong class="num">' + A.formatPct(streakCat.p1) + ' ← ' + A.formatPct(streakCat.p2) + ' ← ' + A.formatPct(streakCat.p3) + '</strong>.'
        });
      }

      // Insight B: Food vs Casual Food balance ratio (specifically tailored to user's 2 food categories!)
      var foodStat = byKey.food;
      var casualStat = byKey.casualFood;
      if (foodStat && casualStat && (foodStat.weightedPct > 0 || casualStat.weightedPct > 0)) {
        var totalFoodPct = A.roundPct1(foodStat.weightedPct + casualStat.weightedPct);
        var totalFoodAmt = foodStat.avgAmt + casualStat.avgAmt;
        var casualShare = totalFoodPct > 0 ? Math.round((casualStat.weightedPct / totalFoodPct) * 100) : 0;
        if (casualStat.weightedPct > foodStat.weightedPct && casualStat.weightedPct >= 10) {
          hasAlert = true;
          var shiftSave = Math.round(casualStat.avgAmt * 0.25);
          smartItems.push({
            priority: 1,
            tone: 'warn',
            icon: '🍔',
            title: 'אוכל מזדמן עוקף את האוכל הרגיל',
            html: '<strong class="num">' + casualShare + '%</strong> מתקציב המזון הולך למזדמן (<span class="num">' + A.fmt(casualStat.avgAmt) + '/ח׳</span> מול <span class="num">' + A.fmt(foodStat.avgAmt) + '/ח׳</span> באוכל רגיל · יחד <span class="num">' + A.formatPct(totalFoodPct) + '</span>).' + (shiftSave >= 80 ? (' העברת חלק לבישול/סופר יכולה לחסוך כ-<strong class="num">' + A.fmt(shiftSave) + '/ח׳</strong>.') : '')
          });
        } else if (casualShare >= 35 && casualStat.weightedPct >= 8) {
          smartItems.push({
            priority: 3,
            tone: 'info',
            icon: '🍽️',
            title: 'איזון אוכל (' + A.formatPct(totalFoodPct) + ' מההוצאות)',
            html: 'סך המזון הוא <strong class="num">' + A.fmt(totalFoodAmt) + '/ח׳</strong>: <span class="num">' + casualShare + '%</span> אוכל מזדמן (' + A.fmt(casualStat.avgAmt) + ') ו-<span class="num">' + (100 - casualShare) + '%</span> אוכל רגיל (' + A.fmt(foodStat.avgAmt) + ').'
          });
        } else if (foodStat.weightedPct > 0) {
          smartItems.push({
            priority: 4,
            tone: 'good',
            icon: '🥗',
            title: 'שליטה מעולה באוכל מזדמן',
            html: 'רק <strong class="num">' + casualShare + '%</strong> מתקציב המזון הולך למזדמן (<span class="num">' + A.fmt(casualStat.avgAmt) + '/ח׳</span>) לעומת <span class="num">' + A.fmt(foodStat.avgAmt) + '/ח׳</span> באוכל רגיל.'
          });
        }
      }

      // Insight C: Top controllable spend + 20% compound investment effect
      if (topActionable && topActionable.avgAmt >= 100) {
        var cut20 = Math.round(topActionable.avgAmt * 0.20);
        var cut20In5Y = futureValueAfterMonths(cut20, simReturn, 60);
        smartItems.push({
          priority: 2,
          tone: 'info',
          icon: '🔥',
          title: 'פוטנציאל חיסכון ב' + topActionable.cat.label,
          html: '<strong>' + topActionable.cat.icon + ' ' + A.esc(topActionable.cat.label) + '</strong> היא ההוצאה המובילה שלך (<span class="num">' + A.formatPct(topActionable.weightedPct) + ' · ' + A.fmt(topActionable.annualAmt) + '/שנה</span>). קיצוץ של 20% (<span class="num">' + A.fmt(cut20) + '/ח׳</span>) והשקעה ב-' + simReturn + '% שווים <strong class="num" style="color:var(--net-pos);">+' + A.fmt(cut20In5Y) + ' תוך 5 שנים</strong>.'
        });
      }

      // Insight D: Discretionary / Lifestyle Fun Index (casualFood + culture + shopping)
      var discPct = A.roundPct1(
        ((byKey.casualFood && byKey.casualFood.weightedPct) || 0) +
        ((byKey.culture && byKey.culture.weightedPct) || 0) +
        ((byKey.shopping && byKey.shopping.weightedPct) || 0)
      );
      var discAmt = ((byKey.casualFood && byKey.casualFood.avgAmt) || 0) +
        ((byKey.culture && byKey.culture.avgAmt) || 0) +
        ((byKey.shopping && byKey.shopping.avgAmt) || 0);
      if (discPct > 0) {
        if (discPct >= 50) {
          hasAlert = true;
          smartItems.push({
            priority: 2,
            tone: 'warn',
            icon: '🛍️',
            title: 'הוצאות פנאי ושופינג גבוהות',
            html: 'אוכל מזדמן + תרבות + קניות תופסים יחד <strong class="num">' + A.formatPct(discPct) + '</strong> (<strong class="num">' + A.fmt(discAmt) + '/ח׳</strong> · <span class="num">' + A.fmt(discAmt * 12) + '/שנה</span>) — יותר מחצי מההוצאות.'
          });
        } else {
          smartItems.push({
            priority: 4,
            tone: 'good',
            icon: '🎭',
            title: 'יחס פנאי ושופינג מאוזן',
            html: 'אוכל מזדמן + תרבות + קניות מהווים יחד <strong class="num">' + A.formatPct(discPct) + '</strong> (<span class="num">' + A.fmt(discAmt) + '/ח׳</span>) מול <span class="num">' + A.formatPct(Math.max(0, 100 - discPct)) + '</span> לצרכים בסיסיים וכללי.'
          });
        }
      }

      // Insight E: Unassigned "כל השאר" gray-zone monitor
      var otherStat = byKey.other;
      if (otherStat) {
        var latestOtherPct = latestM.bd.pcts.other || 0;
        if (otherStat.weightedPct >= 25 || latestOtherPct >= 30) {
          hasAlert = true;
          smartItems.push({
            priority: 2,
            tone: 'warn',
            icon: '✨',
            title: 'שטח אפור ב"כל השאר"',
            html: '<strong class="num">' + A.formatPct(otherStat.weightedPct) + '</strong> (<span class="num">' + A.fmt(otherStat.avgAmt) + '/ח׳</span>) לא שויכו לקטגוריה מוגדרת — שווה לבדוק מה מתחבא שם (מנויים, הוראות קבע, תחבורה וכו׳).'
          });
        } else if (otherStat.weightedPct <= 15) {
          smartItems.push({
            priority: 5,
            tone: 'good',
            icon: '✅',
            title: 'מעקב קטגוריות חד ומדויק',
            html: '<strong class="num">' + A.formatPct(Math.max(0, 100 - otherStat.weightedPct)) + '</strong> מההוצאות שלך משויכות במדויק לקטגוריות (רק <span class="num">' + A.formatPct(otherStat.weightedPct) + '</span> ב"כל השאר").'
          });
        }
      }

      // Insight F: Positive drop celebration
      if (biggestDrop) {
        smartItems.push({
          priority: 3,
          tone: 'good',
          icon: '🎉',
          title: 'שיפור ב' + latestM.month,
          html: '<strong>' + biggestDrop.cat.icon + ' ' + A.esc(biggestDrop.cat.label) + '</strong> ירד מ-<span class="num">' + A.formatPct(biggestDrop.priorPct) + '</span> ל-<strong class="num">' + A.formatPct(biggestDrop.curPct) + '</strong>' + (biggestDrop.amtDiff < 0 ? (' (חסכת <strong class="num">' + A.fmt(Math.abs(biggestDrop.amtDiff)) + '</strong> מהממוצע)') : '') + '.'
        });
      }

      smartItems.sort(function (a, b) { return a.priority - b.priority; });

      // Most volatile & most stable named categories (2+ months)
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
        topOverall: topOverall,
        topNamed: topNamed,
        discPct: discPct,
        discAmt: discAmt,
        mostVolatile: mostVolatile,
        mostStable: mostStable,
        insights: smartItems.slice(0, 5),
        hasAlert: hasAlert
      };
    }

    return {
      securityMonths: securityMonths,
      safeToSpend: safeToSpend,
      stressMonth: stressMonth,
      creep: creep,
      ccSplit: ccSplit,
      silentLeak: silentLeak,
      itemBreakdown: itemBreakdown,
      loanInsights: loanInsights,
      milestone: milestone,
      unscheduledTest: unscheduledTest,
      categoryAnalytics: categoryAnalytics
    };
  }

  // ==================== RENDERING ====================
  function renderMainInsights(fullData, viewData, currentMonthIdx, safetyCushion) {
    var body = document.getElementById('mainInsightsBody');
    var toggleBtn = document.getElementById('toggleMainInsightsBtn');
    var summaryEl = document.getElementById('mainInsightsSummary');
    if (!body || !toggleBtn || !summaryEl) return;

    var m = A.ensureMainSettings(S.appPayload.mainData);
    var collapsed = !!m.v2InsightsCollapsed;
    body.classList.toggle('hidden', collapsed);
    toggleBtn.textContent = collapsed ? 'הצג ▾' : 'הסתר ▴';

    var ins = computeAllInsights(fullData, viewData, currentMonthIdx, safetyCushion);

    // Header summary pills
    var headerPills = [];
    if (ins.securityMonths.burnOngoing > 0) {
      headerPills.push('<span class="note-tag num">🛡️ ' + formatMonths(ins.securityMonths.runwayOngoing) + ' חודשי ביטחון</span>');
    }
    if (ins.safeToSpend.hasData) {
      var stCol = ins.safeToSpend.amount > 0 ? 'var(--net-pos)' : 'var(--error)';
      headerPills.push('<span class="note-tag num" style="color:' + stCol + ';">🎯 פנוי להוצאה: ' + A.fmt(Math.max(0, ins.safeToSpend.amount)) + '</span>');
    }
    if (ins.categoryAnalytics.hasData && ins.categoryAnalytics.topNamed) {
      var tn = ins.categoryAnalytics.topNamed;
      headerPills.push('<span class="note-tag num">' + tn.cat.icon + ' מובילה: ' + A.esc(tn.cat.label) + ' (' + A.formatPct(tn.weightedPct) + ')</span>');
    }
    var alertCount = 0;
    if (ins.loanInsights.overdueLoans.length > 0) alertCount++;
    if (ins.unscheduledTest.hasData && ins.unscheduledTest.worstBreaksCushion) alertCount++;
    if (ins.silentLeak.negCount > 0) alertCount++;
    if (ins.creep.hasData && ins.creep.pct >= 8) alertCount++;
    if (ins.categoryAnalytics.hasData && ins.categoryAnalytics.hasAlert) alertCount++;
    if (alertCount > 0) {
      headerPills.push('<span class="note-tag" style="color:var(--error);border-color:var(--error);">⚠️ ' + alertCount + (alertCount === 1 ? ' נקודה לתשומת לב' : ' נקודות לתשומת לב') + '</span>');
    }
    summaryEl.innerHTML = headerPills.join('');

    // ==================== HERO ROW (3 CORE CARDS) ====================
    // HERO 1: חודשי ביטחון (Crystal-clear version)
    var sm = ins.securityMonths;
    var smCls = sm.runwayOngoing >= 3 ? 'is-good' : (sm.runwayOngoing >= 1 ? 'is-warn' : 'is-bad');
    var smBadge = sm.burnOngoing <= 0
      ? 'ללא הוצאות שוטפות'
      : (sm.runwayOngoing >= 6 ? '🛡️ כרית מלאה (6+ ח׳)' : (sm.runwayOngoing >= 3 ? '✅ טווח בריא (3–6 ח׳)' : (sm.runwayOngoing >= 1 ? '⚠️ גבולי (1–3 ח׳)' : '🔴 מתחת לחודש')));
    var smColor = sm.runwayOngoing >= 3 ? 'var(--net-pos)' : (sm.runwayOngoing >= 1 ? 'var(--c-loan-out)' : 'var(--error)');
    var smBarW = Math.max(0, Math.min(100, Math.round((sm.runwayOngoing / 6) * 100)));

    var smFormulaHtml = sm.burnOngoing > 0
      ? '<div class="insight-formula num">יתרת ' + A.esc(sm.refBalanceMonth) + ' (<bdi dir="ltr">' + A.fmt(sm.refBalance) + '</bdi>) ÷ שוטפות (' + A.fmt(sm.burnOngoing) + '/ח׳) = <strong>' + formatMonths(sm.runwayOngoing) + ' חודשים</strong></div>'
      : '';
    var smChips = [
      '<span class="kpi-chip">' + A.esc(sm.burnSource) + '</span>'
    ];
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

    // HERO 2: כמה מותר לי להוציא עכשיו? (Safe-to-Spend)
    var sts = ins.safeToSpend;
    var stsCls = sts.amount > 1000 ? 'is-good' : (sts.amount >= 0 ? 'is-warn' : 'is-bad');
    var stsColor = sts.amount > 0 ? 'var(--net-pos)' : 'var(--error)';
    var stsBadge = !sts.hasData
      ? 'אין נתונים'
      : (sts.amount > 0 ? '✓ פנוי ללא פגיעה בכרית' : '🔴 מתחת ליעד הביטחון');
    var stsExplain = sts.cushion > 0
      ? ('כמה כסף חופשי לגמרי יש לך להוצאה או השקעה חד-פעמית בלי לרדת מתחת לכרית (' + A.fmt(sts.cushion) + ') באף חודש קדימה.')
      : 'כמה כסף חופשי לגמרי יש לך להוצאה חד-פעמית בלי להיכנס למינוס באף חודש קדימה (מומלץ להגדיר כרית ביטחון).';
    var stsChips = [];
    if (sts.minRow) {
      stsChips.push(
        '<button type="button" class="kpi-chip kpi-chip-btn num" data-insight-jump-row="' + sts.minRow.origIdx + '" title="לחץ לקפיצה לחודש השפל">נקודת השפל: ' + A.esc(sts.minRow.month) + ' (<bdi dir="ltr">' + A.fmt(sts.minBalance) + '</bdi>) ↗</button>'
      );
      if (sts.cushion > 0) {
        stsChips.push('<span class="kpi-chip num">כרית שמורה: ' + A.fmt(sts.cushion) + '</span>');
      }
    }
    var heroSafeHtml =
      '<div class="insight-tile insight-hero-tile">' +
        '<div class="insight-tile-top">' +
          '<span class="insight-tile-title">🎯 כמה מותר לי להוציא עכשיו?</span>' +
          '<span class="insight-pill ' + stsCls + '">' + stsBadge + '</span>' +
        '</div>' +
        '<div class="insight-explain">' + stsExplain + '</div>' +
        '<div class="insight-big-val num" style="color:' + stsColor + ';">' +
          (sts.hasData ? (sts.amount >= 0 ? A.fmt(sts.amount) : ('<bdi dir="ltr">-' + A.fmt(Math.abs(sts.amount)) + '</bdi>')) : '—') +
          '<span class="insight-unit">' + (sts.amount >= 0 ? 'פנויים לחלוטין' : 'חסר לכרית הביטחון') + '</span>' +
        '</div>' +
        '<div class="kpi-sub-chips">' + stsChips.join('') + '</div>' +
      '</div>';

    // HERO 3: חודש הלחץ הקרוב והמלצת פתרון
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

    // ==================== EXTRA SMART INSIGHTS GRID (7 CARDS) ====================
    var extraCards = [];

    // 4. זחילת הוצאות (Lifestyle Creep)
    var cr = ins.creep;
    var crPriority = (cr.hasData && cr.pct >= 8) ? 1 : 3;
    var crHtml = '';
    if (cr.hasData) {
      var crCls = cr.pct >= 5 ? 'is-bad' : (cr.pct <= -5 ? 'is-good' : 'is-neutral');
      var crBadge = cr.pct >= 5 ? ('⚠️ עלייה של +' + cr.pct + '%') : (cr.pct <= -5 ? ('🎉 ירידה של ' + cr.pct + '%') : '✅ מגמה יציבה');
      var crBody = cr.pct >= 5
        ? ('ממוצע השוטפות עלה ב-<strong class="num">' + A.fmt(cr.delta) + '/ח׳</strong> בתקופה האחרונה.')
        : (cr.pct <= -5
            ? ('חסכת בממוצע <strong class="num">' + A.fmt(Math.abs(cr.delta)) + '/ח׳</strong> בשוטפות מול התקופה הקודמת.')
            : 'ההוצאות השוטפות שלך נשארות עקביות ללא זחילה משמעותית.');
      crHtml =
        '<div class="insight-tile' + (cr.pct >= 8 ? ' is-alert' : '') + '">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">📈 מגמת שוטפות (זחילת הוצאות)</span>' +
            '<span class="insight-pill ' + crCls + ' num">' + crBadge + '</span>' +
          '</div>' +
          '<div class="insight-explain">' + crBody + '</div>' +
          '<div class="kpi-sub-chips">' +
            '<span class="kpi-chip num">' + A.fmt(cr.earlyAvg) + ' ← ' + A.fmt(cr.recentAvg) + '/ח׳</span>' +
            '<span class="kpi-chip">' + (cr.isActual ? 'לפי חודשים סגורים' : 'לפי תכנון בטבלה') + '</span>' +
          '</div>' +
        '</div>';
    } else {
      crHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">📈 מגמת שוטפות (זחילת הוצאות)</span>' +
            '<span class="insight-pill">נדרשים 2+ חודשים</span>' +
          '</div>' +
          '<div class="insight-explain">ברגע שיהיו 2 חודשים סגורים ומעלה, האתר יזהה אוטומטית אם השוטפות במגמת עלייה או ירידה.</div>' +
        '</div>';
    }
    extraCards.push({ priority: crPriority, html: crHtml });

    // 5. יחס אשראי מול דביט/עו״ש (מתוך סגירת חודש)
    var cc = ins.ccSplit;
    var ccPriority = (cc.hasData && cc.debitSpikeRow) ? 1 : 3;
    var ccHtml = '';
    if (cc.hasData) {
      var ccBadge = cc.debitSpikeRow
        ? (cc.debitSpikePct > 0 ? ('⚠️ קפיצת דביט +' + cc.debitSpikePct + '%') : '⚠️ חלק דביט גבוה')
        : ('💳 ' + cc.ccPct + '% אשראי');
      var ccCls = cc.debitSpikeRow ? 'is-warn' : 'is-neutral';
      var spikeLine = cc.debitSpikeRow
        ? '<div class="insight-tip-box">⚠️ ב<strong>' + A.esc(cc.debitSpikeRow.row.month) + '</strong> הוצאות הדביט/עו״ש הגיעו ל-<strong class="num">' + A.fmt(cc.debitSpikeRow.debit) + '</strong> (שם לרוב "נעלם" כסף בביט/מזומן).</div>'
        : '<div class="insight-explain">חלוקת ההוצאות בפועל בין חיוב האשראי לבין משיכות, העברות וביט ישירות מהעו״ש.</div>';
      ccHtml =
        '<div class="insight-tile' + (cc.debitSpikeRow ? ' is-alert' : '') + '">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">💳 אשראי מול דביט/עו״ש</span>' +
            '<span class="insight-pill ' + ccCls + ' num">' + ccBadge + '</span>' +
          '</div>' +
          '<div class="insight-bar-track" title="אשראי ' + cc.ccPct + '% · דביט/עו״ש ' + cc.debPct + '%">' +
            '<div class="insight-bar-seg" style="width:' + cc.ccPct + '%;background:var(--primary);"></div>' +
            '<div class="insight-bar-seg" style="width:' + cc.debPct + '%;background:var(--c-loan-out);"></div>' +
          '</div>' +
          spikeLine +
          '<div class="kpi-sub-chips">' +
            '<span class="kpi-chip num"><span class="dot" style="width:6px;height:6px;background:var(--primary);"></span> אשראי ' + cc.ccPct + '% (' + A.fmt(cc.avgCc) + '/ח׳)</span>' +
            '<span class="kpi-chip num"><span class="dot" style="width:6px;height:6px;background:var(--c-loan-out);"></span> דביט ' + cc.debPct + '% (' + A.fmt(cc.avgDebit) + '/ח׳)</span>' +
          '</div>' +
        '</div>';
    } else {
      ccHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">💳 אשראי מול דביט/עו״ש</span>' +
            '<span class="insight-pill">ממתין לסגירת חודש</span>' +
          '</div>' +
          '<div class="insight-explain">כשתזין חיוב אשראי ב-<strong>🏦 סגירת חודש</strong>, יוצג כאן היחס בין אשראי לדביט והתראות על קפיצות במזומן/ביט.</div>' +
          '<div class="insight-actions-row">' +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-open-mc="1">🏦 פתח סגירת חודש</button>' +
          '</div>' +
        '</div>';
    }
    extraCards.push({ priority: ccPriority, html: ccHtml });

    // 6. דליפה שקטה מפערים ידניים
    var sl = ins.silentLeak;
    var slPriority = sl.negCount > 0 ? 1 : 4;
    var slHtml = '';
    if (sl.negCount > 0) {
      var leakChips = sl.negRows.slice(0, 3).map(function (r) {
        return '<button type="button" class="kpi-chip kpi-chip-btn num" data-insight-jump-row="' + r.origIdx + '" style="color:var(--error);">' + A.esc(r.month) + ': ' + A.fmtSigned(r.manualGap) + ' ↗</button>';
      }).join('');
      slHtml =
        '<div class="insight-tile is-alert">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🔍 "דליפה שקטה" (פערים ידניים)</span>' +
            '<span class="insight-pill is-bad num">-' + A.fmt(sl.totalLeak) + ' במצטבר</span>' +
          '</div>' +
          '<div class="insight-explain">ב-' + sl.negCount + (sl.negCount === 1 ? ' חודש' : ' חודשים') + ' היתרה בפועל הייתה נמוכה מהחישוב (ממוצע <strong class="num">' + A.fmt(sl.avgLeak) + '/ח׳</strong> · בקצב שנתי: <strong class="num">' + A.fmt(sl.annualizedLeak) + '</strong>).</div>' +
          '<div class="kpi-sub-chips">' + leakChips + '</div>' +
        '</div>';
    } else if (sl.posCount > 0) {
      slHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🔍 בדיקת פערים ידניים</span>' +
            '<span class="insight-pill is-good num">+' + A.fmt(sl.totalSurplusGap) + ' עודף</span>' +
          '</div>' +
          '<div class="insight-explain">אין דליפות שליליות! יש לך פער חיובי של <strong class="num">+' + A.fmt(sl.totalSurplusGap) + '</strong> ב-' + sl.posCount + ' חודשים (כנראה הכנסה קטנה או החזר שלא נרשמו).</div>' +
        '</div>';
    } else {
      slHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🔍 "דליפה שקטה" (פערים ידניים)</span>' +
            '<span class="insight-pill is-good">✓ נקי מפערים</span>' +
          '</div>' +
          '<div class="insight-explain">כל היתרות שלך תואמות במדויק את החישוב — אין הוצאות "נעלמות" לא מוסברות.</div>' +
        '</div>';
    }
    extraCards.push({ priority: slPriority, html: slHtml });

    // 7. זוללי מיוחדות ומקורות הכנסה (מתתי-הפריטים)
    var ib = ins.itemBreakdown;
    var ibHtml = '';
    if (ib.topSpecials.length > 0 || ib.hasSideIncome) {
      var specListHtml = ib.topSpecials.length
        ? '<div class="insight-rank-list">' + ib.topSpecials.map(function (it, idx) {
            return '<div class="insight-rank-row">' +
              '<span>' + (idx + 1) + '. ' + A.esc(it.label) + '</span>' +
              '<strong class="num">' + A.fmt(it.amount) + (it.pct > 0 ? ' <span class="muted">(' + it.pct + '%)</span>' : '') + '</strong>' +
            '</div>';
          }).join('') + '</div>'
        : '';
      var sideIncChip = ib.hasSideIncome
        ? '<div class="kpi-sub-chips"><span class="kpi-chip num" style="color:var(--net-pos);">💼 הכנסות נוספות מעבר ל-' + A.esc(ib.primaryIncome.label) + ': ' + A.fmt(ib.sideIncomeTotal) + ' (' + ib.sideIncomePct + '%)</span></div>'
        : '';
      ibHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🏷️ זוללי מיוחדות ומקורות הכנסה</span>' +
            '<span class="insight-pill">מתוך הפירוטים</span>' +
          '</div>' +
          specListHtml +
          sideIncChip +
        '</div>';
    } else {
      ibHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🏷️ זוללי מיוחדות ומקורות הכנסה</span>' +
            '<span class="insight-pill">ללא תתי-פריטים</span>' +
          '</div>' +
          '<div class="insight-explain">פרט הוצאות מיוחדות או הכנסות דרך <strong>+ פירוט / שורות</strong> בטבלה, והאתר ידרג כאן אוטומטית על מה הוצאת הכי הרבה.</div>' +
        '</div>';
    }
    extraCards.push({ priority: 3, html: ibHtml });

    // 8. חשיפת הלוואות ותזכורת גבייה
    var ln = ins.loanInsights;
    var lnPriority = ln.overdueLoans.length > 0 ? 0 : (ln.openLent > 0 || ln.openBorrowed > 0 ? 2 : 4);
    var lnHtml = '';
    if (ln.overdueLoans.length > 0 || ln.openLent > 0 || ln.openBorrowed > 0) {
      var lnCls = ln.overdueLoans.length > 0 ? 'is-bad' : (ln.exposurePct >= 20 ? 'is-warn' : 'is-neutral');
      var lnBadge = ln.overdueLoans.length > 0
        ? ('⏰ ' + ln.overdueLoans.length + ' באיחור החזר')
        : (ln.openLent > 0 ? (ln.exposurePct + '% מהנזילות אצל אחרים') : ('חוב פתוח: ' + A.fmt(ln.openBorrowed)));
      var overdueHtml = ln.overdueLoans.map(function (od) {
        return '<div class="insight-overdue-row">' +
          '<span>⏰ <strong>' + A.esc(od.name) + '</strong> (' + A.fmt(od.amount) + ', מ-' + A.esc(od.dueMonth) + ')</span>' +
          '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-mark-repaid="' + od.loanIdx + '">✓ סמן כהוחזר</button>' +
        '</div>';
      }).join('');
      var lnChips = [];
      if (ln.openLent > 0) lnChips.push('<span class="kpi-chip num" style="color:var(--c-loan-in);">חייבים לי: ' + A.fmt(ln.openLent) + ' (' + ln.exposurePct + '%)</span>');
      if (ln.openBorrowed > 0) lnChips.push('<span class="kpi-chip num" style="color:var(--c-loan-out);">אני חייב: ' + A.fmt(ln.openBorrowed) + '</span>');
      if (ln.openLent > 0 && ln.openBorrowed > 0) lnChips.push('<span class="kpi-chip num">נטו הלוואות: ' + A.fmtSigned(ln.netLoans) + '</span>');
      lnHtml =
        '<div class="insight-tile' + (ln.overdueLoans.length > 0 ? ' is-alert' : '') + '">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🤝 חשיפת הלוואות ותזכורת גבייה</span>' +
            '<span class="insight-pill ' + lnCls + '">' + lnBadge + '</span>' +
          '</div>' +
          overdueHtml +
          '<div class="kpi-sub-chips">' + lnChips.join('') + '</div>' +
        '</div>';
    } else {
      lnHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🤝 חשיפת הלוואות ותזכורת גבייה</span>' +
            '<span class="insight-pill is-good">✓ 0 ₪ פתוח</span>' +
          '</div>' +
          '<div class="insight-explain">אין כרגע הלוואות פתוחות או החזרים שעבר מועדם — 100% מהנזילות שלך נמצאת אצלך.</div>' +
        '</div>';
    }
    extraCards.push({ priority: lnPriority, html: lnHtml });

    // 9. אבן הדרך הבאה והשפעת +5% השקעה
    var ms = ins.milestone;
    var msHtml = '';
    if (ms.hasData && ms.baseMonths != null) {
      var boostLine = ms.monthsSaved > 0
        ? ('הגדלת ההשקעה ב-<strong>+5%</strong> (<span class="num">+' + A.fmt(ms.boostAdd) + '/ח׳</span>) תקצר את הדרך ב-<strong>' + formatDurationHebrew(ms.monthsSaved) + '</strong> ותוסיף <strong class="num" style="color:var(--net-pos);">+' + A.fmt(ms.extraIn5Y) + '</strong> ב-5 שנים.')
        : ('תוספת <strong>+5%</strong> להשקעה (<span class="num">+' + A.fmt(ms.boostAdd) + '/ח׳</span>) תוסיף לך <strong class="num" style="color:var(--net-pos);">+' + A.fmt(ms.extraIn5Y) + '</strong> תוך 5 שנים (בתשואה ' + ms.simReturn + '%).');
      msHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🚀 אבן הדרך הבאה בהשקעות</span>' +
            '<span class="insight-pill is-good num">יעד ' + A.fmt(ms.nextTarget) + '</span>' +
          '</div>' +
          '<div class="insight-explain">בקצב הנוכחי (<strong class="num">' + A.fmt(ms.avgMonthlyInvest) + '/ח׳</strong>, תשואה ' + ms.simReturn + '%) תגיע ל-<strong class="num">' + A.fmt(ms.nextTarget) + '</strong> בעוד <strong>' + formatDurationHebrew(ms.baseMonths) + '</strong>.</div>' +
          '<div class="insight-tip-box">⚡ ' + boostLine + '</div>' +
        '</div>';
    } else {
      msHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🚀 אבן הדרך הבאה בהשקעות</span>' +
            '<span class="insight-pill">ללא הפקדות</span>' +
          '</div>' +
          '<div class="insight-explain">הגדר הפרשה חודשית להשקעה כדי לראות מתי תחצה את אבן הדרך העגולה הבאה וכמה +5% יקצרו את הזמן.</div>' +
        '</div>';
    }
    extraCards.push({ priority: 3, html: msHtml });

    // 10. מבחן עמידות מול "פריטים ללא תאריך"
    var ut = ins.unscheduledTest;
    var utPriority = (ut.hasData && ut.worstBreaksCushion) ? 1 : 3;
    var utHtml = '';
    if (ut.hasData) {
      var utCls = ut.worstNegative ? 'is-bad' : (ut.worstBreaksCushion ? 'is-warn' : 'is-good');
      var utBadge = ut.worstNegative
        ? '🔴 סכנת מינוס בתרחיש מחמיר'
        : (ut.worstBreaksCushion ? '⚠️ עלול לרדת מתחת לכרית' : '✅ עמיד גם בתרחיש מחמיר');
      var utExplain = ut.worstBreaksCushion
        ? ('אם כל ההוצאות האפשריות (<strong class="num">' + A.fmt(ut.pendingExp) + '</strong>) יקרו ללא ההכנסות האפשריות, נקודת השפל תרד ל-<strong class="num" style="color:var(--error);"><bdi dir="ltr">' + A.fmt(ut.worstAfter) + '</bdi></strong>.')
        : ('גם אם כל ההוצאות האפשריות (<strong class="num">' + A.fmt(ut.pendingExp) + '</strong>) יקרו יחד בלי הכנסות נוספות, תישאר מעל כרית הביטחון (<strong class="num"><bdi dir="ltr">' + A.fmt(ut.worstAfter) + '</bdi></strong>).');
      utHtml =
        '<div class="insight-tile' + (ut.worstBreaksCushion ? ' is-alert' : '') + '">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🔮 מבחן עמידות לפריטים ללא תאריך</span>' +
            '<span class="insight-pill ' + utCls + '">' + utBadge + '</span>' +
          '</div>' +
          '<div class="insight-explain">' + utExplain + '</div>' +
          '<div class="kpi-sub-chips">' +
            (ut.pendingExp > 0 ? '<span class="kpi-chip num" style="color:var(--error);">הוצאות אפשריות: -' + A.fmt(ut.pendingExp) + '</span>' : '') +
            (ut.pendingInc > 0 ? '<span class="kpi-chip num" style="color:var(--net-pos);">הכנסות אפשריות: +' + A.fmt(ut.pendingInc) + '</span>' : '') +
            '<span class="kpi-chip num">נטו בשפל: <bdi dir="ltr">' + A.fmt(ut.netAfter) + '</bdi></span>' +
          '</div>' +
          '<div class="insight-actions-row">' +
            '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-jump-gn="1">📌 עבור לפריטים ללא תאריך</button>' +
          '</div>' +
        '</div>';
    } else {
      utHtml =
        '<div class="insight-tile">' +
          '<div class="insight-tile-top">' +
            '<span class="insight-tile-title">🔮 מבחן עמידות לפריטים ללא תאריך</span>' +
            '<span class="insight-pill is-good">אין פריטים ממתינים</span>' +
          '</div>' +
          '<div class="insight-explain">הוסף הוצאות או הכנסות אפשריות בהערות הכלליות למטה, והאתר יבדוק ברקע אם העו״ש עומד בהן.</div>' +
        '</div>';
    }
    extraCards.push({ priority: utPriority, html: utHtml });

    // 11. Category Analytics Spotlight (when data exists) or Empty-State Tile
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
        var recentMonths = ca.months.slice(-5);
        monthPillsHtml = '<div class="cat-month-pills" role="group" aria-label="בחירת חודש לפילוח קטגוריות">' +
          '<button type="button" class="cat-month-pill" data-cat-month-filter="all" aria-pressed="' + (activeFilter === 'all' ? 'true' : 'false') + '">ממוצע (' + ca.months.length + ' ח׳)</button>' +
          recentMonths.map(function (mo) {
            var isSel = activeFilter === mo.id;
            return '<button type="button" class="cat-month-pill" data-cat-month-filter="' + A.esc(mo.id) + '" aria-pressed="' + (isSel ? 'true' : 'false') + '">' + A.esc(mo.month) + '</button>';
          }).join('') +
        '</div>';
      } else {
        monthPillsHtml = '<span class="insight-pill is-neutral num">לפי ' + A.esc(ca.months[0].month) + '</span>';
      }

      var displayBase = selectedMonth ? selectedMonth.bd.baseAmount : ca.avgBase;
      var displayRows = (A.CONSTANTS.SPEND_CATEGORIES || []).map(function (cat) {
        var avgInfo = ca.byKey[cat.key];
        var pct = selectedMonth ? (selectedMonth.bd.pcts[cat.key] || 0) : (avgInfo ? avgInfo.weightedPct : 0);
        var amt = selectedMonth ? (selectedMonth.bd.amounts[cat.key] || 0) : (avgInfo ? avgInfo.avgAmt : 0);
        var avgPct = avgInfo ? avgInfo.weightedPct : 0;
        var diffVsAvg = selectedMonth ? A.roundPct1(pct - avgPct) : 0;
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
          deltaTag = '<span class="cat-delta-badge num" style="color:' + dCol + ';">' + (isHigher ? '+' : '-') + A.formatPct(Math.abs(x.diffVsAvg)) + '</span>';
        }
        var rightSub = selectedMonth
          ? (A.fmt(x.amt))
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
        ? ('חודש <strong>' + A.esc(selectedMonth.month) + '</strong> · סך הוצאות בפועל: <strong class="num">' + A.fmt(displayBase) + '</strong> (הפרש אחוזים מול הממוצע שלך)')
        : ('ממוצע חודשי: <strong class="num">' + A.fmt(ca.avgBase) + '</strong> (מבוסס על ' + ca.months.length + (ca.months.length === 1 ? ' חודש סגור' : ' חודשים סגורים') + ' · סה״כ <span class="num">' + A.fmt(ca.totalBase) + '</span>)');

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

      var smartBulletsHtml = ca.insights.map(function (item) {
        return '<div class="cat-smart-item tone-' + item.tone + '">' +
          '<div class="cat-smart-head"><span>' + item.icon + '</span><strong>' + A.esc(item.title) + '</strong></div>' +
          '<div class="cat-smart-body">' + item.html + '</div>' +
        '</div>';
      }).join('');

      categorySpotlightHtml =
        '<div class="cat-insights-spotlight' + (ca.hasAlert ? ' has-alert' : '') + '">' +
          '<div class="cat-spotlight-head">' +
            '<div class="cat-spotlight-title-wrap">' +
              '<span class="insight-tile-title">📊 לאן הולך הכסף? (פילוח קטגוריות מסגירת חודש)</span>' +
              '<div class="cat-spotlight-sub">' + contextLine + '</div>' +
            '</div>' +
            monthPillsHtml +
          '</div>' +
          '<div class="cat-insights-cols">' +
            '<div class="cat-col-bars">' +
              '<div class="cat-stacked-bar">' + stackedSegsHtml + '</div>' +
              '<div class="cat-bars-list">' + barsListHtml + '</div>' +
              '<div class="kpi-sub-chips">' + footerChips.join('') + '</div>' +
            '</div>' +
            '<div class="cat-col-smart">' +
              '<div class="cat-smart-section-lbl">🧠 תובנות חכמות מהקטגוריות שלך</div>' +
              '<div class="cat-smart-list">' + smartBulletsHtml + '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
    } else {
      extraCards.push({
        priority: 2,
        html:
          '<div class="insight-tile">' +
            '<div class="insight-tile-top">' +
              '<span class="insight-tile-title">📊 לאן הולך הכסף? (פילוח קטגוריות)</span>' +
              '<span class="insight-pill">ממתין לסגירת חודש</span>' +
            '</div>' +
            '<div class="insight-explain">הזן ב-<strong>🏦 סגירת חודש</strong> אחוזי הוצאה לפי <strong>אוכל, אוכל מזדמן, כללי, תרבות וקניות</strong> (והשאר יעבור ל"כל השאר") — ותקבל כאן ניתוח מלא: אוכל מזדמן מול סופר, קפיצות חודשיות, שטח אפור ופוטנציאל חיסכון ל-5 שנים.</div>' +
            '<div class="insight-actions-row">' +
              '<button type="button" class="btn btn-outlined insight-action-btn" data-insight-open-mc="1">🏦 פתח סגירת חודש</button>' +
            '</div>' +
          '</div>'
      });
    }

    // Sort extra cards so active alerts bubble cleanly to the front
    extraCards.sort(function (a, b) { return a.priority - b.priority; });

    body.innerHTML =
      '<div class="insights-hero-grid">' + heroSecurityHtml + heroSafeHtml + heroStressHtml + '</div>' +
      categorySpotlightHtml +
      '<div class="insights-section-sep"><span>עוד תובנות אוטומטיות מהנתונים שלך</span></div>' +
      '<div class="insights-extra-grid">' + extraCards.map(function (c) { return c.html; }).join('') + '</div>';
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

    body.addEventListener('click', function (e) {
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

      var jumpGn = e.target.closest ? e.target.closest('[data-insight-jump-gn]') : null;
      if (jumpGn) {
        A.ensurePayloadIntegrity(S.appPayload);
        if (S.appPayload.generalNotes.collapsed) {
          S.appPayload.generalNotes.collapsed = false;
          if (A.renderGeneralNotes) A.renderGeneralNotes();
          if (A.persistState) A.persistState();
        }
        var gnCard = document.getElementById('generalNotesCard');
        if (gnCard && gnCard.scrollIntoView) gnCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }

      var markRepaid = e.target.closest ? e.target.closest('[data-insight-mark-repaid]') : null;
      if (markRepaid) {
        var lIdx = Number(markRepaid.dataset.insightMarkRepaid);
        var loans = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Loans) || [];
        var loan = loans[lIdx];
        if (!loan || loan.repaid) return;
        A.pushUndo('main', 'סימון הלוואה כהוחזרה');
        loan.repaid = true;
        if (A.renderAll) A.renderAll();
        if (A.persistState) A.persistState();
        A.showToast('ההלוואה סומנה כהוחזרה ✓', '↶ בטל', A.performUndo);
        return;
      }

      var fixInv = e.target.closest ? e.target.closest('[data-insight-fix-invest]') : null;
      if (fixInv) {
        var rIdx = Number(fixInv.dataset.insightFixInvest);
        var nextPct = Math.min(100, Math.max(0, Number(fixInv.dataset.insightFixPct) || 0));
        var rows = (S.appPayload && S.appPayload.mainData && S.appPayload.mainData.v2Rows) || [];
        var row = rows[rIdx];
        if (!row || row.locked) return;
        A.pushUndo('main', 'התאמת אחוז השקעה ב-' + (row.month || 'חודש'));
        row.investPct = nextPct;
        row.invest = Math.round((Number(row.income) || 0) * (nextPct / 100));
        A.onMainDataChanged();
        if (A.renderAll) A.renderAll();
        if (A.persistState) A.persistState();
        A.showToast('אחוז ההשקעה ב' + (row.month || 'חודש') + ' עודכן ל-' + nextPct + '% ✓', '↶ בטל', A.performUndo);
      }
    });
  }

  A.computeAllInsights = computeAllInsights;
  A.renderMainInsights = renderMainInsights;
  A.setupInsightsHandlers = setupInsightsHandlers;
})();

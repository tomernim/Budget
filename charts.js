(function () {
  'use strict';

  var activeHitEl = null;
  var isTooltipPinned = false;

  function fmt(n) {
    var M = window.BudgetMoney;
    if (M && typeof M.formatAgorot === 'function') {
      var ag = M.toAgorot(n);
      var absStr = M.formatAgorot(Math.abs(ag), { currency: false });
      if (ag < 0) return '\u200E-' + absStr + '\u00A0₪\u200E';
      return absStr + '\u00A0₪';
    }
    var val = Math.round(Number(n) || 0);
    if (val < 0) return '\u200E-' + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪\u200E';
    return val.toLocaleString('he-IL') + '\u00A0₪';
  }

  function fmtSigned(n) {
    var M = window.BudgetMoney;
    if (M && typeof M.formatAgorot === 'function') {
      var ag = M.toAgorot(n);
      var absStr = M.formatAgorot(Math.abs(ag), { currency: false });
      return '<bdi dir="ltr" class="num nowrap">' + (ag >= 0 ? '+' : '-') + absStr + '\u00A0₪</bdi>';
    }
    var val = Math.round(Number(n) || 0);
    return '<bdi dir="ltr" class="num nowrap">' + (val >= 0 ? '+' : '-') + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪</bdi>';
  }

  var axisFmtDec = null;
  function fmtAxisK(val, allowDec) {
    var num = Number(val) || 0;
    if (Math.abs(num) < 50) return '0';
    var k = num / 1000;
    var str;
    if (allowDec) {
      var rounded = Math.abs(k % 1) < 0.05 ? Math.round(k) : (Math.round(k * 10) / 10);
      try {
        if (!axisFmtDec) axisFmtDec = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 });
        str = axisFmtDec.format(rounded);
      } catch (e) {
        str = k.toFixed(Math.abs(k % 1) < 0.05 ? 0 : 1).replace(/\.0$/, '');
      }
    } else {
      str = String(Math.round(k));
    }
    if (str === '-0' || str === '0') return '0';
    return str + 'k';
  }

  function niceAxisBounds(minVal, maxVal, tickCount) {
    var lo = Math.min(0, Number(minVal) || 0);
    var hi = Math.max(5000, Number(maxVal) || 0);
    var span = Math.max(1000, hi - lo);
    var rawStep = span / Math.max(1, tickCount || 4);
    var mag = Math.pow(10, Math.floor(Math.log(rawStep) / Math.LN10));
    var norm = rawStep / mag;
    var step = (norm <= 1 ? 1 : (norm <= 2 ? 2 : (norm <= 2.5 ? 2.5 : (norm <= 5 ? 5 : 10)))) * mag;
    var niceHi = Math.ceil(hi / step) * step;
    var niceLo = lo < 0 ? Math.floor(lo / step) * step : 0;
    return { min: niceLo, max: niceHi, step: step };
  }

  function esc(str) {
    if (window.BudgetEscape && typeof window.BudgetEscape.escapeHtml === 'function') {
      return window.BudgetEscape.escapeHtml(str);
    }
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTooltipEl() {
    return document.getElementById('chartTooltip');
  }

  function hideTooltip() {
    var tip = getTooltipEl();
    if (tip) tip.classList.add('hidden');
    if (activeHitEl) {
      activeHitEl.classList.remove('is-active');
      activeHitEl = null;
    }
    isTooltipPinned = false;
  }

  function positionTooltip(clientX, clientY) {
    var tip = getTooltipEl();
    if (!tip || tip.classList.contains('hidden')) return;
    var rect = tip.getBoundingClientRect();
    var pad = 12;
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    var left = clientX + 14;
    if (left + rect.width + pad > vw) {
      left = clientX - rect.width - 14;
    }
    left = Math.max(pad, Math.min(left, vw - rect.width - pad));

    var top = clientY - rect.height - 14;
    if (top < pad) {
      top = clientY + 18;
    }
    top = Math.max(pad, Math.min(top, vh - rect.height - pad));

    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function showTooltip(html, clientX, clientY, hitEl) {
    var tip = getTooltipEl();
    if (!tip) return;
    if (activeHitEl && activeHitEl !== hitEl) {
      activeHitEl.classList.remove('is-active');
    }
    activeHitEl = hitEl || null;
    if (activeHitEl) activeHitEl.classList.add('is-active');

    tip.innerHTML = html;
    tip.classList.remove('hidden');
    positionTooltip(clientX, clientY);
  }

  function bindInteractiveColumns(container, tooltipHtmlByIdx) {
    var svg = container.querySelector('svg');
    if (!svg) return;

    if (container && container.dataset && container.dataset.scrollTipBound !== '1') {
      container.dataset.scrollTipBound = '1';
      container.addEventListener('scroll', hideTooltip, { passive: true });
    }

    function showForColElement(col, pin) {
      var idx = Number(col.getAttribute('data-chart-idx'));
      var html = tooltipHtmlByIdx[idx];
      if (!html) return;
      var box = col.getBoundingClientRect();
      var x = box.left + box.width / 2;
      var y = box.top + 30;
      if (pin) isTooltipPinned = true;
      showTooltip(html, x, y, col);
    }

    svg.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' || isTooltipPinned) return;
      var col = e.target && e.target.closest ? e.target.closest('.chart-hit-col') : null;
      if (!col) {
        hideTooltip();
        return;
      }
      var idx = Number(col.getAttribute('data-chart-idx'));
      var html = tooltipHtmlByIdx[idx];
      if (!html) return;
      showTooltip(html, e.clientX, e.clientY, col);
    });

    svg.addEventListener('pointerleave', function () {
      if (!isTooltipPinned) hideTooltip();
    });

    svg.addEventListener('focusin', function (e) {
      var col = e.target && e.target.closest ? e.target.closest('.chart-hit-col') : null;
      if (!col) return;
      showForColElement(col, false);
    });

    svg.addEventListener('focusout', function () {
      if (!isTooltipPinned) hideTooltip();
    });

    svg.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var col = e.target && e.target.closest ? e.target.closest('.chart-hit-col') : null;
      if (!col) return;
      e.preventDefault();
      var tipEl = getTooltipEl();
      if (isTooltipPinned && activeHitEl === col && tipEl && !tipEl.classList.contains('hidden')) {
        hideTooltip();
        return;
      }
      showForColElement(col, true);
    });

    svg.addEventListener('click', function (e) {
      var col = e.target && e.target.closest ? e.target.closest('.chart-hit-col') : null;
      if (!col) {
        hideTooltip();
        return;
      }
      e.stopPropagation();
      var idx = Number(col.getAttribute('data-chart-idx'));
      var html = tooltipHtmlByIdx[idx];
      if (!html) return;
      var tipEl = getTooltipEl();
      if (isTooltipPinned && activeHitEl === col && tipEl && !tipEl.classList.contains('hidden')) {
        hideTooltip();
        return;
      }
      var x = e.clientX;
      var y = e.clientY;
      if (!x && !y) {
        var box = col.getBoundingClientRect();
        x = box.left + box.width / 2;
        y = box.top + 30;
      }
      isTooltipPinned = true;
      showTooltip(html, x, y, col);
    });
  }

  // Dismiss chart tooltip when clicking outside or scrolling (capture catches inner horizontal scroll containers)
  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest || !e.target.closest('.chart-stage')) {
      hideTooltip();
    }
  });
  window.addEventListener('scroll', hideTooltip, { passive: true, capture: true });
  window.addEventListener('resize', hideTooltip, { passive: true });

  function tooltipRow(label, valHtml, dotColor, valueColor) {
    return '<div class="chart-tooltip-row">' +
      '<span class="chart-tooltip-key">' +
        (dotColor ? '<span class="chart-tooltip-swatch" style="background:' + dotColor + ';"></span>' : '') +
        label +
      '</span>' +
      '<strong class="num nowrap" style="' + (valueColor ? 'color:' + valueColor + ';' : '') + '">' + valHtml + '</strong>' +
    '</div>';
  }

  function renderMainLegend(hasLoans, mode) {
    var legendEl = document.getElementById('mainChartLegend');
    if (!legendEl) return;
    var items = [
      { label: 'הכנסות', col: 'var(--c1)' }
    ];
    if (hasLoans) items.push({ label: 'הלוואה נכנסת', col: 'var(--c-loan-in)' });
    items.push(
      { label: 'השקעה', col: 'var(--c2)' },
      { label: 'מיוחדות', col: 'var(--c3)' },
      { label: 'שוטפות', col: 'var(--c4)' }
    );
    if (hasLoans) items.push({ label: 'הלוואה יוצאת', col: 'var(--c-loan-out)' });
    items.push({ label: 'יתרה', col: 'var(--success)' });

    var html = items.map(function (it) {
      return '<span class="legend-item"><span class="legend-swatch" style="background:' + it.col + ';"></span><span>' + esc(it.label) + '</span></span>';
    }).join('');
    if (mode === 'stacked') {
      html += '<span style="opacity:0.75;">(נכנסות מול יציאות מוערמות)</span>';
    }
    legendEl.innerHTML = html;
  }

  function renderMainChart(rows, options) {
    var opts = options || {};
    var mode = opts.mode === 'stacked' ? 'stacked' : 'grouped';
    var currentMonthIdx = typeof opts.currentMonthIdx === 'number' ? opts.currentMonthIdx : -1;
    var safetyCushion = Math.max(0, Number(opts.safetyCushion) || 0);
    var c = document.getElementById('mainChartContainer');
    if (!c) return;
    if (!rows || !rows.length) {
      renderMainLegend(false, mode);
      c.innerHTML = '<div class="muted">אין נתונים</div>';
      return;
    }

    var hasLoans = rows.some(function (r) { return r.loanReturn > 0 || r.loanGiven > 0; });
    renderMainLegend(hasLoans, mode);

    var w = Math.max(620, rows.length * 78);
    var h = 282;
    var pad = { t: 28, r: 20, b: 36, l: 56 };
    var iw = w - pad.l - pad.r;
    var ih = h - pad.t - pad.b;

    var maxV = Math.max(5000, safetyCushion);
    var minV = 0;
    rows.forEach(function (r) {
      if (mode === 'stacked') {
        var inSum = Math.max(0, r.income) + Math.max(0, r.loanReturn);
        var outSum = Math.max(0, r.invest) + Math.max(0, r.special) + Math.max(0, r.ongoing) + Math.max(0, r.loanGiven);
        maxV = Math.max(maxV, inSum, outSum, r.endBalance);
      } else {
        // Grouped bars sit side-by-side: scale by max individual series, not their sum
        maxV = Math.max(maxV, r.income, r.loanReturn, r.invest, r.special, r.ongoing, r.loanGiven, r.endBalance);
      }
      minV = Math.min(minV, r.endBalance);
    });

    var bounds = niceAxisBounds(minV, maxV, 4);
    minV = bounds.min;
    maxV = bounds.max;

    var yScale = function (v) {
      return pad.t + ih - ((v - minV) / (maxV - minV || 1)) * ih;
    };
    var zeroY = yScale(0);
    var stepX = iw / rows.length;

    var svg = '';
    for (var i = 0; i <= 4; i++) {
      var val = minV + ((maxV - minV) * i) / 4;
      var y = yScale(val);
      svg += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (w - pad.r) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="4 4"/>';
      svg += '<text x="' + (pad.l - 10) + '" y="' + (y + 4) + '" text-anchor="end" direction="ltr" fill="var(--muted)" font-size="11.5" font-weight="600">' + fmtAxisK(val, true) + '</text>';
    }

    if (minV < 0) {
      svg += '<line x1="' + pad.l + '" y1="' + zeroY + '" x2="' + (w - pad.r) + '" y2="' + zeroY + '" stroke="var(--error)" stroke-width="1.4" stroke-opacity="0.6"/>';
    }

    if (currentMonthIdx >= 0 && currentMonthIdx < rows.length) {
      var curColX = pad.l + stepX * currentMonthIdx;
      svg += '<rect x="' + (curColX + 3) + '" y="' + pad.t + '" width="' + Math.max(0, stepX - 6) + '" height="' + ih + '" fill="var(--md-primary-container)" fill-opacity="0.42"/>';
    }

    var pts = [];
    var tooltips = [];

    rows.forEach(function (r, idx) {
      var colX = pad.l + stepX * idx;
      var cx = colX + stepX / 2;
      var isCurrent = idx === currentMonthIdx;

      if (mode === 'stacked') {
        var stackBarW = Math.min(20, Math.max(11, (stepX - 18) / 2));
        var gap = 5;
        var inX = cx - stackBarW - gap / 2;
        var outX = cx + gap / 2;

        // Inflow stack: income + loanReturn
        var inSegs = [{ v: Math.max(0, r.income), col: 'var(--c1)' }];
        if (hasLoans && r.loanReturn > 0) inSegs.push({ v: Math.max(0, r.loanReturn), col: 'var(--c-loan-in)' });
        var curIn = 0;
        inSegs.forEach(function (seg) {
          if (seg.v <= 0) return;
          var yBot = yScale(curIn);
          var yTop = yScale(curIn + seg.v);
          svg += '<rect x="' + inX + '" y="' + yTop + '" width="' + stackBarW + '" height="' + Math.max(0, yBot - yTop) + '" fill="' + seg.col + '"/>';
          curIn += seg.v;
        });

        // Outflow stack: ongoing + special + invest + loanGiven
        var outSegs = [
          { v: Math.max(0, r.ongoing), col: 'var(--c4)' },
          { v: Math.max(0, r.special), col: 'var(--c3)' },
          { v: Math.max(0, r.invest), col: 'var(--c2)' }
        ];
        if (hasLoans && r.loanGiven > 0) outSegs.push({ v: Math.max(0, r.loanGiven), col: 'var(--c-loan-out)' });
        var curOut = 0;
        outSegs.forEach(function (seg) {
          if (seg.v <= 0) return;
          var yBot = yScale(curOut);
          var yTop = yScale(curOut + seg.v);
          svg += '<rect x="' + outX + '" y="' + yTop + '" width="' + stackBarW + '" height="' + Math.max(0, yBot - yTop) + '" fill="' + seg.col + '"/>';
          curOut += seg.v;
        });
      } else {
        var arr = [{ v: r.income, col: 'var(--c1)' }];
        if (hasLoans) arr.push({ v: r.loanReturn, col: 'var(--c-loan-in)' });
        arr.push(
          { v: r.invest, col: 'var(--c2)' },
          { v: r.special, col: 'var(--c3)' },
          { v: r.ongoing, col: 'var(--c4)' }
        );
        if (hasLoans) arr.push({ v: r.loanGiven, col: 'var(--c-loan-out)' });

        var barW = Math.min(13, Math.max(5.5, (stepX - 16) / arr.length));
        var sx = cx - (arr.length * barW + (arr.length - 1) * 2.5) / 2;
        arr.forEach(function (s, si) {
          var bx = sx + si * (barW + 2.5);
          var yt = yScale(Math.max(0, s.v));
          svg += '<rect x="' + bx + '" y="' + yt + '" width="' + barW + '" height="' + Math.max(0, zeroY - yt) + '" fill="' + s.col + '"/>';
        });
      }

      pts.push({ cx: cx, ly: yScale(r.endBalance), r: r });
      svg += '<text x="' + cx + '" y="' + (h - 10) + '" text-anchor="middle" direction="rtl" fill="' + (isCurrent ? 'var(--primary)' : 'var(--text)') + '" font-size="12" font-weight="' + (isCurrent ? '800' : '600') + '">' + esc(r.month) + '</text>';

      var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
      var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
      var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
      var endTipCol = r.endBalance < 0 ? 'var(--error)' : (safetyCushion > 0 && r.endBalance < safetyCushion ? 'var(--c-loan-out)' : null);
      var gapRow = (r.isManualEndBalance && r.manualGap)
        ? tooltipRow('פער לא מוסבר', fmtSigned(r.manualGap), null, r.manualGap < 0 ? 'var(--error)' : 'var(--c-loan-in)')
        : '';
      var tipMeta = (isCurrent ? '<span class="chart-tooltip-tag">החודש</span>' : '') + (r.locked ? '<span class="chart-tooltip-tag">נעול</span>' : '');
      var tipHtml = '<div class="chart-tooltip-title"><span>' + esc(r.month) + '</span>' + tipMeta + '</div>' +
        tooltipRow('הכנסות', fmt(r.income), 'var(--c1)') +
        (r.loanReturn > 0 ? tooltipRow('הלוואה נכנסת', '+' + fmt(r.loanReturn), 'var(--c-loan-in)', 'var(--c-loan-in)') : '') +
        tooltipRow('השקעה' + (r.investPct > 0 ? ' (' + r.investPct + '%)' : ''), fmt(r.invest), 'var(--c2)') +
        tooltipRow('מיוחדות', fmt(r.special), 'var(--c3)') +
        tooltipRow('שוטפות', fmt(r.ongoing), 'var(--c4)') +
        (r.loanGiven > 0 ? tooltipRow('הלוואה יוצאת', fmt(r.loanGiven), 'var(--c-loan-out)', 'var(--c-loan-out)') : '') +
        '<div style="border-top:1px solid var(--border);margin:5px 0;"></div>' +
        tooltipRow('תזרים נטו', fmtSigned(r.net), null, netCol) +
        tooltipRow('תזרים נטו + השקעות', fmtSigned(netWithInv), null, netInvCol) +
        tooltipRow('יתרה בסוף חודש', fmt(r.endBalance) + (r.isManualEndBalance ? ' (ידני)' : ''), 'var(--success)', endTipCol) +
        gapRow;
      tooltips.push(tipHtml);
    });

    if (safetyCushion > 0) {
      var cy = yScale(safetyCushion);
      var lblX = Math.max(pad.l + 68, w - pad.r - 72);
      var lblY = Math.max(pad.t + 11, cy - 6);
      svg += '<line x1="' + pad.l + '" y1="' + cy + '" x2="' + (w - pad.r) + '" y2="' + cy + '" stroke="var(--c-loan-out)" stroke-width="1.6" stroke-dasharray="6 4" stroke-opacity="0.85"/>';
      svg += '<text x="' + lblX + '" y="' + lblY + '" text-anchor="middle" direction="rtl" fill="var(--c-loan-out)" font-size="11" font-weight="700">כרית ' + fmt(safetyCushion) + '</text>';
    }

    if (pts.length > 1) {
      svg += '<polyline fill="none" stroke="var(--success)" stroke-width="2.8" stroke-linecap="butt" stroke-linejoin="miter" points="' +
        pts.map(function (p) { return p.cx + ',' + p.ly; }).join(' ') + '"/>';
    }

    pts.forEach(function (p) {
      var ptStroke = p.r.endBalance < 0 ? 'var(--error)' : (safetyCushion > 0 && p.r.endBalance < safetyCushion ? 'var(--c-loan-out)' : 'var(--success)');
      svg += '<rect x="' + (p.cx - 4.5) + '" y="' + (p.ly - 4.5) + '" width="9" height="9" fill="var(--card)" stroke="' + ptStroke + '" stroke-width="2.4"/>';
      svg += '<text x="' + p.cx + '" y="' + (p.ly - 11) + '" text-anchor="middle" direction="ltr" fill="' + (p.r.endBalance < 0 ? 'var(--error)' : 'var(--text)') + '" font-size="11.5" font-weight="700">' +
        fmtAxisK(p.r.endBalance, true) + '</text>';
    });

    // Interactive keyboard-accessible column hit targets on top
    rows.forEach(function (r, idx) {
      var colX = pad.l + stepX * idx;
      var ariaLbl = (r.month || ('חודש ' + (idx + 1))) + ': יתרה ' + fmt(r.endBalance) + ', הכנסות ' + fmt(r.income) + ', שוטפות ' + fmt(r.ongoing);
      svg += '<rect class="chart-hit-col" tabindex="0" role="button" aria-label="' + esc(ariaLbl) + '" data-chart-idx="' + idx + '" x="' + colX + '" y="' + pad.t + '" width="' + stepX + '" height="' + (h - pad.t - pad.b + 24) + '"/>';
    });

    var firstBal = rows[0].endBalance;
    var lastBal = rows[rows.length - 1].endBalance;
    var mainAria = 'גרף תזרים חודשי עבור ' + rows.length + ' חודשים. יתרה ראשונה ' + fmt(firstBal) + ', יתרה אחרונה ' + fmt(lastBal) + ', טווח יתרות מ-' + fmt(minV) + ' עד ' + fmt(maxV) + '.';
    var mainSrItems = rows.map(function (r) {
      return '<li>' + esc(r.month || '') + ': הכנסות ' + fmt(r.income) + ', שוטפות ' + fmt(r.ongoing) + ', מיוחדות ' + fmt(r.special) + ', השקעה ' + fmt(r.invest) + ', יתרה ' + fmt(r.endBalance) + '</li>';
    }).join('');
    c.innerHTML =
      '<svg role="img" aria-label="' + esc(mainAria) + '" direction="ltr" viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto;min-width:560px;direction:ltr;">' + svg + '</svg>' +
      '<div class="sr-only"><p>' + esc(mainAria) + '</p><ul>' + mainSrItems + '</ul></div>';
    bindInteractiveColumns(c, tooltips);
  }

  function renderSimCompareChart(mainRows, simRows, options) {
    var opts = options || {};
    var safetyCushion = Math.max(0, Number(opts.safetyCushion) || 0);
    var targetIdx = typeof opts.targetIdx === 'number' ? opts.targetIdx : -1;
    var c = document.getElementById('simCompareChart');
    if (!c) return;
    var mList = Array.isArray(mainRows) ? mainRows : [];
    var sList = Array.isArray(simRows) ? simRows : [];
    var count = Math.max(mList.length, sList.length);
    if (!count) {
      c.innerHTML = '<div class="muted">אין נתונים</div>';
      return;
    }

    var cw = Math.max(540, count * 68);
    var ch = 236;
    var pad = { t: 24, r: 22, b: 36, l: 56 };
    var iw = cw - pad.l - pad.r;
    var ih = ch - pad.t - pad.b;

    var maxV = Math.max(5000, safetyCushion);
    var minV = 0;
    mList.concat(sList).forEach(function (r) {
      if (!r) return;
      maxV = Math.max(maxV, r.endBalance);
      minV = Math.min(minV, r.endBalance);
    });
    var bounds = niceAxisBounds(minV, maxV, 4);
    minV = bounds.min;
    maxV = bounds.max;

    var innerLeft = pad.l + 24;
    var innerRight = cw - pad.r - 24;
    var xScale = function (i) {
      if (count <= 1) return pad.l + iw / 2;
      return innerLeft + ((innerRight - innerLeft) * i) / (count - 1);
    };
    var yScale = function (v) {
      return pad.t + ih * (1 - (v - minV) / (maxV - minV || 1));
    };

    var svg = '';
    for (var i = 0; i <= 4; i++) {
      var v = minV + ((maxV - minV) * i) / 4;
      var y = yScale(v);
      svg += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (cw - pad.r) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
      svg += '<text x="' + (pad.l - 10) + '" y="' + (y + 4) + '" text-anchor="end" direction="ltr" fill="var(--muted)" font-size="11.5" font-weight="600">' + fmtAxisK(v, true) + '</text>';
    }

    if (minV < 0) {
      var zeroY = yScale(0);
      svg += '<line x1="' + pad.l + '" y1="' + zeroY + '" x2="' + (cw - pad.r) + '" y2="' + zeroY + '" stroke="var(--error)" stroke-width="1.4" stroke-opacity="0.65"/>';
    }

    var step = count > 1 ? (innerRight - innerLeft) / (count - 1) : iw;

    if (targetIdx >= 0 && targetIdx < count) {
      var tCx = xScale(targetIdx);
      var bandW = Math.min(54, Math.max(28, step * 0.78));
      svg += '<rect x="' + (tCx - bandW / 2) + '" y="' + pad.t + '" width="' + bandW + '" height="' + ih + '" fill="var(--md-primary-container)" fill-opacity="0.48"/>';
      svg += '<text x="' + tCx + '" y="' + (pad.t - 6) + '" text-anchor="middle" direction="rtl" fill="var(--primary)" font-size="11" font-weight="700">חודש היעד</text>';
    }

    if (safetyCushion > 0) {
      var cy = yScale(safetyCushion);
      var lblX = Math.max(pad.l + 68, cw - pad.r - 72);
      var lblY = Math.max(pad.t + 12, cy - 6);
      svg += '<line x1="' + pad.l + '" y1="' + cy + '" x2="' + (cw - pad.r) + '" y2="' + cy + '" stroke="var(--c-loan-out)" stroke-width="1.5" stroke-dasharray="6 4" stroke-opacity="0.85"/>';
      svg += '<text x="' + lblX + '" y="' + lblY + '" text-anchor="middle" direction="rtl" fill="var(--c-loan-out)" font-size="10.5" font-weight="700">כרית ' + fmt(safetyCushion) + '</text>';
    }

    if (mList.length > 1) {
      svg += '<polyline fill="none" stroke="var(--c4)" stroke-width="2.2" stroke-linecap="butt" stroke-linejoin="miter" stroke-dasharray="5 4" points="' +
        mList.map(function (r, idx) { return xScale(idx) + ',' + yScale(r.endBalance); }).join(' ') + '"/>';
    }
    if (sList.length > 1) {
      svg += '<polyline fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-linecap="butt" stroke-linejoin="miter" points="' +
        sList.map(function (r, idx) { return xScale(idx) + ',' + yScale(r.endBalance); }).join(' ') + '"/>';
    }

    var tooltips = [];
    for (var idx = 0; idx < count; idx++) {
      var mRow = mList[idx];
      var sRow = sList[idx];
      var label = (sRow && sRow.month) || (mRow && mRow.month) || ('חודש ' + (idx + 1));
      var cx = xScale(idx);
      var isTarget = idx === targetIdx;
      if (mRow) {
        var my = yScale(mRow.endBalance);
        svg += '<rect x="' + (cx - 3.5) + '" y="' + (my - 3.5) + '" width="7" height="7" fill="var(--c4)"/>';
      }
      if (sRow) {
        var sy = yScale(sRow.endBalance);
        var sStroke = sRow.endBalance < 0 ? 'var(--error)' : 'var(--primary)';
        var sSize = isTarget ? 10 : 8;
        var sHalf = sSize / 2;
        svg += '<rect x="' + (cx - sHalf) + '" y="' + (sy - sHalf) + '" width="' + sSize + '" height="' + sSize + '" fill="var(--card)" stroke="' + sStroke + '" stroke-width="2.4"/>';
      }
      svg += '<text x="' + cx + '" y="' + (ch - 10) + '" text-anchor="middle" direction="rtl" fill="' + (isTarget ? 'var(--primary)' : 'var(--muted)') + '" font-size="11.5" font-weight="' + (isTarget ? '800' : '600') + '">' + esc(label) + '</text>';

      var tip = '<div class="chart-tooltip-title"><span>' + esc(label) + '</span>' + (isTarget ? '<span class="chart-tooltip-tag">חודש היעד</span>' : '') + '</div>';
      if (mRow) tip += tooltipRow('תוכנית נוכחית', fmt(mRow.endBalance), 'var(--c4)');
      if (sRow) tip += tooltipRow('מסלול החיסכון', fmt(sRow.endBalance), 'var(--primary)', sRow.endBalance < 0 ? 'var(--error)' : null);
      if (mRow && sRow) {
        var diff = sRow.endBalance - mRow.endBalance;
        tip += '<div style="border-top:1px solid var(--border);margin:5px 0;"></div>' +
          tooltipRow('הפרש', fmtSigned(diff), null, diff >= 0 ? 'var(--net-pos)' : 'var(--net-neg)');
      }
      tooltips.push(tip);

      var hitW = count > 1 ? Math.max(26, step) : Math.min(120, iw);
      var ariaSim = label + (mRow ? (', תוכנית נוכחית ' + fmt(mRow.endBalance)) : '') + (sRow ? (', מסלול החיסכון ' + fmt(sRow.endBalance)) : '');
      svg += '<rect class="chart-hit-col" tabindex="0" role="button" aria-label="' + esc(ariaSim) + '" data-chart-idx="' + idx + '" x="' + (cx - hitW / 2) + '" y="' + pad.t + '" width="' + hitW + '" height="' + (ih + 24) + '"/>';
    }

    var simAria = 'גרף השוואת יתרה בין תוכנית נוכחית למסלול החיסכון עבור ' + count + ' חודשים.';
    var simSrItems = [];
    for (var si = 0; si < count; si++) {
      var smRow = mList[si];
      var ssRow = sList[si];
      var sLbl = (ssRow && ssRow.month) || (smRow && smRow.month) || ('חודש ' + (si + 1));
      simSrItems.push(
        '<li>' + esc(sLbl) +
        (smRow ? (': תוכנית נוכחית ' + fmt(smRow.endBalance)) : '') +
        (ssRow ? (', מסלול החיסכון ' + fmt(ssRow.endBalance)) : '') +
        '</li>'
      );
    }
    c.innerHTML =
      '<svg role="img" aria-label="' + esc(simAria) + '" direction="ltr" viewBox="0 0 ' + cw + ' ' + ch + '" style="width:100%;height:auto;min-width:' + Math.min(cw, 540) + 'px;direction:ltr;">' + svg + '</svg>' +
      '<div class="sr-only"><p>' + esc(simAria) + '</p><ul>' + simSrItems.join('') + '</ul></div>';
    bindInteractiveColumns(c, tooltips);
  }

  window.BudgetCharts = {
    renderMainChart: renderMainChart,
    renderSimCompareChart: renderSimCompareChart,
    hideTooltip: hideTooltip
  };
})();

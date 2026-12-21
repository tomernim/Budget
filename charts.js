(function () {
  'use strict';

  var activeHitEl = null;
  var isTooltipPinned = false;

  function fmt(n) {
    return Math.round(Number(n) || 0).toLocaleString('he-IL') + '\u00A0₪';
  }

  function fmtSigned(n) {
    var val = Math.round(Number(n) || 0);
    return '<bdi dir="ltr" class="num nowrap">' + (val >= 0 ? '+' : '-') + Math.abs(val).toLocaleString('he-IL') + '\u00A0₪</bdi>';
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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
      if (isTooltipPinned && activeHitEl === col && !getTooltipEl().classList.contains('hidden')) {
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

  // Dismiss chart tooltip when clicking outside or scrolling
  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest || !e.target.closest('.chart-stage')) {
      hideTooltip();
    }
  });
  window.addEventListener('scroll', hideTooltip, { passive: true });
  window.addEventListener('resize', hideTooltip, { passive: true });

  function tooltipRow(label, valHtml, dotColor, valueColor) {
    return '<div class="chart-tooltip-row">' +
      '<span class="chart-tooltip-key">' +
        (dotColor ? '<span class="dot" style="width:7px;height:7px;background:' + dotColor + ';"></span>' : '') +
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
      return '<span class="legend-item"><span class="legend-swatch" style="background:' + it.col + ';"></span><span>' + it.label + '</span></span>';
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
    var pad = { t: 28, r: 20, b: 36, l: 54 };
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

    maxV = Math.ceil(maxV / 4000) * 4000;
    if (minV < 0) minV = Math.floor(minV / 4000) * 4000;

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
      svg += '<text x="' + (pad.l - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--muted)" font-size="11.5" font-weight="600">' + (val / 1000).toFixed(val % 1000 === 0 ? 0 : 1) + 'k</text>';
    }

    if (minV < 0) {
      svg += '<line x1="' + pad.l + '" y1="' + zeroY + '" x2="' + (w - pad.r) + '" y2="' + zeroY + '" stroke="var(--error)" stroke-width="1.4" stroke-opacity="0.6"/>';
    }

    if (currentMonthIdx >= 0 && currentMonthIdx < rows.length) {
      var curColX = pad.l + stepX * currentMonthIdx;
      svg += '<rect x="' + (curColX + 3) + '" y="' + pad.t + '" width="' + Math.max(0, stepX - 6) + '" height="' + ih + '" rx="14" fill="var(--md-primary-container)" fill-opacity="0.42"/>';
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
          svg += '<rect x="' + inX + '" y="' + yTop + '" width="' + stackBarW + '" height="' + Math.max(0, yBot - yTop) + '" rx="6" fill="' + seg.col + '"/>';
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
          svg += '<rect x="' + outX + '" y="' + yTop + '" width="' + stackBarW + '" height="' + Math.max(0, yBot - yTop) + '" rx="6" fill="' + seg.col + '"/>';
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
          svg += '<rect x="' + bx + '" y="' + yt + '" width="' + barW + '" height="' + Math.max(0, zeroY - yt) + '" rx="5.5" fill="' + s.col + '"/>';
        });
      }

      pts.push({ cx: cx, ly: yScale(r.endBalance), r: r });
      svg += '<text x="' + cx + '" y="' + (h - 10) + '" text-anchor="middle" fill="' + (isCurrent ? 'var(--primary)' : 'var(--text)') + '" font-size="12" font-weight="' + (isCurrent ? '800' : '600') + '">' + esc(r.month) + (isCurrent ? ' ●' : '') + '</text>';

      var netCol = r.net >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
      var netWithInv = r.netWithInvest != null ? r.netWithInvest : (r.net + r.invest);
      var netInvCol = netWithInv >= 0 ? 'var(--net-pos)' : 'var(--net-neg)';
      var endTipCol = r.endBalance < 0 ? 'var(--error)' : (safetyCushion > 0 && r.endBalance < safetyCushion ? 'var(--c-loan-out)' : null);
      var gapRow = (r.isManualEndBalance && r.manualGap)
        ? tooltipRow('פער לא מוסבר', fmtSigned(r.manualGap), null, r.manualGap < 0 ? 'var(--error)' : 'var(--c-loan-in)')
        : '';
      var tipHtml = '<div class="chart-tooltip-title">' + esc(r.month) + (isCurrent ? ' · החודש' : '') + (r.locked ? ' 🔒' : '') + '</div>' +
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
      var lblX = Math.max(pad.l + 64, w - pad.r - 68);
      var lblY = Math.max(pad.t + 11, cy - 6);
      svg += '<line x1="' + pad.l + '" y1="' + cy + '" x2="' + (w - pad.r) + '" y2="' + cy + '" stroke="var(--c-loan-out)" stroke-width="1.6" stroke-dasharray="6 4" stroke-opacity="0.85"/>';
      svg += '<text x="' + lblX + '" y="' + lblY + '" text-anchor="middle" fill="var(--c-loan-out)" font-size="11" font-weight="700">🛡️ כרית ' + fmt(safetyCushion) + '</text>';
    }

    svg += '<polyline fill="none" stroke="var(--success)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" points="' +
      pts.map(function (p) { return p.cx + ',' + p.ly; }).join(' ') + '"/>';

    pts.forEach(function (p) {
      var ptStroke = p.r.endBalance < 0 ? 'var(--error)' : (safetyCushion > 0 && p.r.endBalance < safetyCushion ? 'var(--c-loan-out)' : 'var(--success)');
      svg += '<circle cx="' + p.cx + '" cy="' + p.ly + '" r="4.8" fill="var(--card)" stroke="' + ptStroke + '" stroke-width="2.6"/>';
      svg += '<text x="' + p.cx + '" y="' + (p.ly - 11) + '" text-anchor="middle" fill="' + (p.r.endBalance < 0 ? 'var(--error)' : 'var(--text)') + '" font-size="11.5" font-weight="700">' +
        (p.r.endBalance / 1000).toFixed(1).replace(/\.0$/, '') + 'k</text>';
    });

    // Interactive column hit targets on top
    rows.forEach(function (r, idx) {
      var colX = pad.l + stepX * idx;
      svg += '<rect class="chart-hit-col" data-chart-idx="' + idx + '" x="' + colX + '" y="' + pad.t + '" width="' + stepX + '" height="' + (h - pad.t - pad.b + 24) + '" rx="12"/>';
    });

    c.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto;min-width:560px;">' + svg + '</svg>';
    bindInteractiveColumns(c, tooltips);
  }

  function renderSimCompareChart(mainRows, simRows) {
    var c = document.getElementById('simCompareChart');
    if (!c) return;
    var count = Math.max(mainRows.length, simRows.length);
    if (!count) {
      c.innerHTML = '<div class="muted">אין נתונים</div>';
      return;
    }

    var cw = 480;
    var ch = 220;
    var pad = { t: 20, r: 18, b: 32, l: 52 };
    var maxV = 5000;
    var minV = 0;
    mainRows.concat(simRows).forEach(function (r) {
      maxV = Math.max(maxV, r.endBalance);
      minV = Math.min(minV, r.endBalance);
    });
    maxV = Math.ceil(maxV / 2500) * 2500;
    if (minV < 0) minV = Math.floor(minV / 2500) * 2500;

    var xScale = function (i) {
      return pad.l + 14 + ((cw - pad.l - pad.r - 28) * i) / Math.max(1, count - 1);
    };
    var yScale = function (v) {
      return pad.t + (ch - pad.t - pad.b) * (1 - (v - minV) / (maxV - minV || 1));
    };

    var svg = '';
    for (var i = 0; i <= 3; i++) {
      var v = minV + ((maxV - minV) * i) / 3;
      var y = yScale(v);
      svg += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (cw - pad.r) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
      svg += '<text x="' + (pad.l - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--muted)" font-size="12">' + Math.round(v / 1000) + 'k</text>';
    }

    if (mainRows.length) {
      svg += '<polyline fill="none" stroke="var(--c4)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5 4" points="' +
        mainRows.map(function (r, idx) { return xScale(idx) + ',' + yScale(r.endBalance); }).join(' ') + '"/>';
    }
    if (simRows.length) {
      svg += '<polyline fill="none" stroke="var(--primary)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="' +
        simRows.map(function (r, idx) { return xScale(idx) + ',' + yScale(r.endBalance); }).join(' ') + '"/>';
    }

    var tooltips = [];
    var step = count > 1 ? (cw - pad.l - pad.r - 28) / (count - 1) : (cw - pad.l - pad.r);

    for (var idx = 0; idx < count; idx++) {
      var mRow = mainRows[idx];
      var sRow = simRows[idx];
      var label = (sRow && sRow.month) || (mRow && mRow.month) || ('חודש ' + (idx + 1));
      var cx = xScale(idx);
      if (mRow) {
        svg += '<circle cx="' + cx + '" cy="' + yScale(mRow.endBalance) + '" r="3.2" fill="var(--c4)"/>';
      }
      if (sRow) {
        svg += '<circle cx="' + cx + '" cy="' + yScale(sRow.endBalance) + '" r="4.2" fill="var(--card)" stroke="var(--primary)" stroke-width="2.5"/>';
      }
      svg += '<text x="' + cx + '" y="' + (ch - 10) + '" text-anchor="middle" fill="var(--muted)" font-size="11">' + esc(label) + '</text>';

      var tip = '<div class="chart-tooltip-title">' + esc(label) + '</div>';
      if (mRow) tip += tooltipRow('דף ראשי', fmt(mRow.endBalance), 'var(--c4)');
      if (sRow) tip += tooltipRow('סימולטור', fmt(sRow.endBalance), 'var(--primary)');
      if (mRow && sRow) {
        var diff = sRow.endBalance - mRow.endBalance;
        tip += '<div style="border-top:1px solid var(--border);margin:5px 0;"></div>' +
          tooltipRow('הפרש', fmtSigned(diff), null, diff >= 0 ? 'var(--net-pos)' : 'var(--net-neg)');
      }
      tooltips.push(tip);

      var hitW = Math.max(24, step);
      svg += '<rect class="chart-hit-col" data-chart-idx="' + idx + '" x="' + (cx - hitW / 2) + '" y="' + pad.t + '" width="' + hitW + '" height="' + (ch - pad.t - pad.b + 22) + '" rx="8"/>';
    }

    c.innerHTML = '<svg viewBox="0 0 ' + cw + ' ' + ch + '" style="width:100%;height:auto;">' + svg + '</svg>';
    bindInteractiveColumns(c, tooltips);
  }

  function renderSimPortfolioChart(points, years, finalVal) {
    var sub = document.getElementById('simPortfolioSubtitle');
    if (sub) sub.textContent = 'תחזית ל-' + years + ' שנים: ' + fmt(finalVal) + ' (רחף או לחץ על נקודה)';
    var c = document.getElementById('simPortfolioChart');
    if (!c) return;
    if (!points || !points.length) {
      c.innerHTML = '';
      return;
    }

    var cw = 480;
    var ch = 220;
    var pad = { t: 20, r: 18, b: 32, l: 56 };
    var maxP = 10000;
    points.forEach(function (p) { maxP = Math.max(maxP, p.val); });
    maxP = Math.ceil(maxP / 5000) * 5000;

    var xs = pad.l + 14;
    var xe = cw - pad.r - 10;
    var xScale = function (i) { return xs + ((xe - xs) * i) / Math.max(1, points.length - 1); };
    var yScale = function (v) { return pad.t + (ch - pad.t - pad.b) * (1 - v / (maxP || 1)); };

    var svg = '';
    for (var i = 0; i <= 3; i++) {
      var v = (maxP * i) / 3;
      var y = yScale(v);
      svg += '<line x1="' + pad.l + '" y1="' + y + '" x2="' + (cw - pad.r) + '" y2="' + y + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
      svg += '<text x="' + (pad.l - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--muted)" font-size="12">' + Math.round(v / 1000) + 'k</text>';
    }

    svg += '<polyline fill="none" stroke="var(--c2)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="4 3" points="' +
      points.map(function (p, i) { return xScale(i) + ',' + yScale(p.prin); }).join(' ') + '"/>';
    svg += '<polyline fill="none" stroke="var(--success)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="' +
      points.map(function (p, i) { return xScale(i) + ',' + yScale(p.val); }).join(' ') + '"/>';

    var tooltips = [];
    var step = points.length > 1 ? (xe - xs) / (points.length - 1) : (xe - xs);

    points.forEach(function (p, i) {
      var cx = xScale(i);
      svg += '<circle cx="' + cx + '" cy="' + yScale(p.val) + '" r="4.2" fill="var(--success)"/>';
      svg += '<text x="' + cx + '" y="' + (ch - 10) + '" text-anchor="middle" fill="var(--muted)" font-size="11">' + esc(p.lbl) + '</text>';

      var profit = p.val - p.prin;
      var tip = '<div class="chart-tooltip-title">' + esc(p.lbl) + '</div>' +
        tooltipRow('קרן שהופקדה', fmt(p.prin), 'var(--c2)') +
        tooltipRow('רווח ריבית דריבית', fmtSigned(profit), null, profit >= 0 ? 'var(--net-pos)' : 'var(--net-neg)') +
        '<div style="border-top:1px solid var(--border);margin:5px 0;"></div>' +
        tooltipRow('שווי תיק כולל', fmt(p.val), 'var(--success)');
      tooltips.push(tip);

      var hitW = Math.max(24, step);
      svg += '<rect class="chart-hit-col" data-chart-idx="' + i + '" x="' + (cx - hitW / 2) + '" y="' + pad.t + '" width="' + hitW + '" height="' + (ch - pad.t - pad.b + 22) + '" rx="8"/>';
    });

    c.innerHTML = '<svg viewBox="0 0 ' + cw + ' ' + ch + '" style="width:100%;height:auto;">' + svg + '</svg>';
    bindInteractiveColumns(c, tooltips);
  }

  window.BudgetCharts = {
    renderMainChart: renderMainChart,
    renderSimCompareChart: renderSimCompareChart,
    renderSimPortfolioChart: renderSimPortfolioChart,
    hideTooltip: hideTooltip
  };
})();

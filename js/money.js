/*
 * Pure money (integer agorot), Asia/Jerusalem date, and recurring schedule module for Budget.
 * No DOM, no Firebase, no localStorage dependencies.
 * Loadable both as a plain browser script (before js/schema.js and js/core.js) and in Node via CommonJS.
 *
 * ROUNDING POLICY (documented explicitly):
 *   - All monetary math uses integer agorot (1 shekel = 100 agorot).
 *   - Rounding mode: HALF AWAY FROM ZERO ("round half-up" for positives, symmetric for negatives):
 *       0.005  ->  1 agora   (0.01 ₪)
 *      -0.005  -> -1 agora  (-0.01 ₪)
 *       1.005  ->  101 agorot (1.01 ₪)
 *      -1.005  -> -101 agorot (-1.01 ₪)
 *   - Conversion and rate multiplication parse decimal strings and perform exact BigInt
 *     arithmetic where supported (with a pure-integer string fallback if BigInt is unavailable),
 *     completely avoiding IEEE-754 binary float traps such as `1.005 * 100 === 100.49999999999999`
 *     or `0.1 + 0.2 === 0.30000000000000004`.
 *   - Negative zero (-0) is always normalized to 0.
 *
 * DATE POLICY:
 *   - Date-only strings use strict ISO calendar format YYYY-MM-DD.
 *   - Current-date / month attribution uses Intl.DateTimeFormat with timeZone: 'Asia/Jerusalem'
 *     so UTC midnight offsets never shift an instant into the wrong month.
 *   - Calendar stepping (month clamping, leap years, weekly intervals, diffDays) uses pure
 *     UTC/integer calendar math on Y/M/D parts, making it 100% immune to DST transitions.
 */
(function (root) {
  'use strict';

  var DAY_MS = 86400000;
  var YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var YM_RE = /^(\d{4})-(\d{2})$/;
  var MAX_RECURRENCE_OCCURRENCES = 5000;
  var DEFAULT_DUE_SOON_DAYS = 3;

  function normalizeZero(n) {
    return (n === 0 || Object.is(n, -0)) ? 0 : n;
  }

  function coerceInt(val) {
    if (typeof val === 'number') {
      if (!isFinite(val)) return 0;
      return normalizeZero(Math.trunc(val));
    }
    var n = Number(val);
    if (!isFinite(n)) return 0;
    return normalizeZero(Math.trunc(n));
  }

  /*
   * Parses a finite number or decimal string (possibly with commas, whitespace, ₪, or
   * scientific notation) into exact { neg: boolean, digits: string, scale: number }
   * representing the value: (neg ? -1 : 1) * int(digits) * 10^(-scale).
   * Returns null if invalid/empty/non-finite.
   */
  function parseExactDecimal(value) {
    if (value === null || value === undefined || typeof value === 'boolean') return null;

    var raw;
    if (typeof value === 'number') {
      if (!isFinite(value)) return null;
      if (value === 0) return { neg: false, digits: '0', scale: 0 };
      raw = String(value);
    } else if (typeof value === 'string') {
      raw = value.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u00A0\s]/g, '');
      raw = raw.replace(/₪/g, '');
      raw = raw.replace(/,/g, '');
      if (!raw) return null;
    } else {
      return null;
    }

    var m = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
    if (!m) {
      // Allow leading dot like ".5" or "-.005"
      m = raw.match(/^([+-]?)()\.(\d+)(?:[eE]([+-]?\d+))?$/);
      if (!m) return null;
    }

    var neg = m[1] === '-';
    var intPart = m[2] || '0';
    var fracPart = m[3] || '';
    var exp = m[4] ? parseInt(m[4], 10) : 0;
    if (!isFinite(exp)) return null;

    var digits = (intPart + fracPart).replace(/^0+/, '');
    if (!digits) return { neg: false, digits: '0', scale: 0 };

    var scale = fracPart.length - exp;
    if (scale < 0) {
      digits += new Array(-scale + 1).join('0');
      scale = 0;
    }
    return { neg: neg, digits: digits, scale: scale };
  }

  function pow10BigInt(n) {
    var s = '1';
    for (var i = 0; i < n; i++) s += '0';
    return BigInt(s);
  }

  /*
   * Rounds exact decimal (neg, digits, scale) to nearest integer * 10^(-targetScale),
   * using half-away-from-zero rounding.
   */
  function roundDecimalToScaledInt(dec, targetScale) {
    if (!dec) return null;
    var shift = dec.scale - targetScale;
    if (shift <= 0) {
      var zeros = -shift;
      var scaledStr = dec.digits + (zeros > 0 ? new Array(zeros + 1).join('0') : '');
      var val = Number(scaledStr);
      if (!isFinite(val)) return null;
      return normalizeZero(dec.neg ? -val : val);
    }

    // shift > 0: we need to divide by 10^shift and round half away from zero
    var dStr = dec.digits;
    var cutIdx = dStr.length - shift;
    var qStr;
    var roundDigitChar;
    if (cutIdx <= 0) {
      qStr = '0';
      roundDigitChar = cutIdx === 0 ? dStr.charAt(0) : '0';
    } else {
      qStr = dStr.slice(0, cutIdx);
      roundDigitChar = dStr.charAt(cutIdx);
    }

    var shouldRoundUp = roundDigitChar >= '5';
    var intVal;
    if (typeof BigInt === 'function') {
      var bi = BigInt(qStr);
      if (shouldRoundUp) bi = bi + BigInt(1);
      intVal = Number(bi);
    } else {
      intVal = Number(qStr) + (shouldRoundUp ? 1 : 0);
    }
    if (!isFinite(intVal)) return null;
    return normalizeZero(dec.neg ? -intVal : intVal);
  }

  // ==================== MONEY CONVERSION & ARITHMETIC ====================
  function toAgorotOrNull(shekels) {
    var dec = parseExactDecimal(shekels);
    if (!dec) return null;
    return roundDecimalToScaledInt(dec, 2);
  }

  function toAgorot(shekels) {
    var res = toAgorotOrNull(shekels);
    return res === null ? 0 : res;
  }

  function fromAgorot(agorotInt) {
    var i = coerceInt(agorotInt);
    return normalizeZero(i / 100);
  }

  function addAgorot(a, b) {
    return normalizeZero(coerceInt(a) + coerceInt(b));
  }

  function sumAgorot(values) {
    var total = 0;
    if (Array.isArray(values)) {
      for (var i = 0; i < values.length; i++) {
        total = addAgorot(total, values[i]);
      }
      return total;
    }
    for (var j = 0; j < arguments.length; j++) {
      total = addAgorot(total, arguments[j]);
    }
    return total;
  }

  function mulAgorotByRate(agorotInt, rate) {
    var a = coerceInt(agorotInt);
    if (a === 0) return 0;
    var rateDec = parseExactDecimal(rate);
    if (!rateDec) return 0;
    if (rateDec.digits === '0') return 0;

    var neg = (a < 0) !== rateDec.neg;
    var absA = Math.abs(a);

    if (typeof BigInt === 'function') {
      var prod = BigInt(absA) * BigInt(rateDec.digits);
      var scale = rateDec.scale;
      if (scale <= 0) {
        var mult = scale < 0 ? pow10BigInt(-scale) : BigInt(1);
        var outExact = Number(prod * mult);
        return normalizeZero(neg ? -outExact : outExact);
      }
      var divisor = pow10BigInt(scale);
      var quotient = prod / divisor;
      var remainder = prod % divisor;
      if (remainder * BigInt(2) >= divisor) {
        quotient = quotient + BigInt(1);
      }
      var outNum = Number(quotient);
      return normalizeZero(neg ? -outNum : outNum);
    }

    // Fallback string decimal multiplication
    var rawProd = Number(absA) * Number(rateDec.digits) / Math.pow(10, rateDec.scale);
    var rounded = Math.floor(rawProd + 0.5);
    return normalizeZero(neg ? -rounded : rounded);
  }

  // ==================== FORMATTING (he-IL ILS) ====================
  var fmtCache = {};

  function getNumberFormatter(minDec, maxDec, useCurrency) {
    var key = (useCurrency ? 'ILS' : 'DEC') + ':' + minDec + ':' + maxDec;
    if (fmtCache[key]) return fmtCache[key];
    var opts = useCurrency
      ? {
          style: 'currency',
          currency: 'ILS',
          minimumFractionDigits: minDec,
          maximumFractionDigits: maxDec
        }
      : {
          style: 'decimal',
          minimumFractionDigits: minDec,
          maximumFractionDigits: maxDec
        };
    var formatter = new Intl.NumberFormat('he-IL', opts);
    fmtCache[key] = formatter;
    return formatter;
  }

  /*
   * Formats integer agorot for he-IL display.
   * Default: whole shekels -> 0 decimals (e.g. "1,200 ₪"), fractional agorot -> 2 decimals ("1,200.50 ₪").
   * Options:
   *   - forceDecimals (bool): always show 2 decimal places
   *   - roundToShekel (bool): round half-away-from-zero to whole shekels (0 decimals)
   *   - minimumFractionDigits / maximumFractionDigits (number): explicit Intl overrides
   *   - currency (bool, default true): set false for plain formatted number without ₪
   *   - signed (bool, default false): prepend '+' for >= 0 and '-' for < 0
   *   - bidiWrap (bool, default false): wrap negative values with LRM marks like core.js fmt()
   */
  function formatAgorot(agorotInt, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var ag = coerceInt(agorotInt);
    var useCurrency = o.currency !== false;
    var isNeg = ag < 0;
    var absAg = Math.abs(ag);

    var valueAg = absAg;
    var minDec;
    var maxDec;

    if (o.roundToShekel) {
      var roundedShekels = Math.floor((absAg + 50) / 100);
      valueAg = roundedShekels * 100;
      minDec = 0;
      maxDec = 0;
    } else if (typeof o.minimumFractionDigits === 'number' || typeof o.maximumFractionDigits === 'number') {
      minDec = typeof o.minimumFractionDigits === 'number' ? Math.max(0, Math.min(2, Math.floor(o.minimumFractionDigits))) : 0;
      maxDec = typeof o.maximumFractionDigits === 'number' ? Math.max(minDec, Math.min(2, Math.floor(o.maximumFractionDigits))) : 2;
    } else if (o.forceDecimals) {
      minDec = 2;
      maxDec = 2;
    } else if (absAg % 100 !== 0) {
      minDec = 2;
      maxDec = 2;
    } else {
      minDec = 0;
      maxDec = 0;
    }

    var num = valueAg / 100;
    var isEffectivelyZero = valueAg === 0;
    var formatter = getNumberFormatter(minDec, maxDec, useCurrency);
    var formattedAbs = formatter.format(num);

    if (o.signed) {
      var sign = isNeg && !isEffectivelyZero ? '-' : '+';
      if (o.bidiWrap) {
        return '\u200E' + sign + formattedAbs + '\u200E';
      }
      return sign + formattedAbs;
    }

    if (isNeg && !isEffectivelyZero) {
      if (o.bidiWrap) {
        return '\u200E-' + formattedAbs + '\u200E';
      }
      return '-' + formattedAbs;
    }

    return formattedAbs;
  }

  function formatShekels(shekels, opts) {
    return formatAgorot(toAgorot(shekels), opts);
  }

  // ==================== ASIA/JERUSALEM DATE HELPERS (DST-SAFE) ====================
  function isLeapYear(year) {
    var y = Number(year);
    return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
  }

  function daysInMonth(year, month1to12) {
    var m = Math.floor(Number(month1to12));
    if (m === 2) return isLeapYear(year) ? 29 : 28;
    if (m === 4 || m === 6 || m === 9 || m === 11) return 30;
    if (m >= 1 && m <= 12) return 31;
    return 0;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function pad4(n) {
    var s = String(n);
    while (s.length < 4) s = '0' + s;
    return s;
  }

  function formatYMD(y, m, d) {
    return pad4(y) + '-' + pad2(m) + '-' + pad2(d);
  }

  function parseYMD(ymd) {
    if (typeof ymd !== 'string') return null;
    var match = ymd.trim().match(YMD_RE);
    if (!match) return null;
    var y = parseInt(match[1], 10);
    var m = parseInt(match[2], 10);
    var d = parseInt(match[3], 10);
    if (m < 1 || m > 12) return null;
    var dim = daysInMonth(y, m);
    if (d < 1 || d > dim) return null;
    return { y: y, m: m, d: d };
  }

  function todayYMDJerusalem(now) {
    var d = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
    if (isNaN(d.getTime())) d = new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jerusalem',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(d);
      var y = '', m = '', day = '';
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === 'year') y = parts[i].value;
        else if (parts[i].type === 'month') m = parts[i].value;
        else if (parts[i].type === 'day') day = parts[i].value;
      }
      if (y && m && day) return y + '-' + m + '-' + day;
    } catch (e) {}
    return formatYMD(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  function monthKeyOfYMD(ymdOrDate) {
    if (typeof ymdOrDate === 'string') {
      var parsed = parseYMD(ymdOrDate);
      if (parsed) return formatYMD(parsed.y, parsed.m, parsed.d).slice(0, 7);
      if (YM_RE.test(ymdOrDate.trim())) {
        var ymParts = ymdOrDate.trim().match(YM_RE);
        var m = parseInt(ymParts[2], 10);
        if (m >= 1 && m <= 12) return ymdOrDate.trim();
      }
      // Fallback: try parsing ISO timestamp string in Asia/Jerusalem
      var dt = new Date(ymdOrDate);
      if (!isNaN(dt.getTime())) return todayYMDJerusalem(dt).slice(0, 7);
      return '';
    }
    if (ymdOrDate instanceof Date || typeof ymdOrDate === 'number') {
      return todayYMDJerusalem(ymdOrDate).slice(0, 7);
    }
    return '';
  }

  function monthBoundariesJerusalem(yyyyMm) {
    if (typeof yyyyMm !== 'string') return null;
    var match = yyyyMm.trim().match(YM_RE);
    if (!match) return null;
    var y = parseInt(match[1], 10);
    var m = parseInt(match[2], 10);
    if (m < 1 || m > 12) return null;
    var dim = daysInMonth(y, m);
    var key = pad4(y) + '-' + pad2(m);
    return {
      monthKey: key,
      startYMD: key + '-01',
      endYMD: key + '-' + pad2(dim),
      daysInMonth: dim
    };
  }

  function isYMDInMonth(ymd, yyyyMm) {
    var parsed = parseYMD(ymd);
    if (!parsed) return false;
    var b = monthBoundariesJerusalem(yyyyMm);
    if (!b) return false;
    return formatYMD(parsed.y, parsed.m, parsed.d).slice(0, 7) === b.monthKey;
  }

  function addDaysYMD(ymd, deltaDays) {
    var parsed = parseYMD(ymd);
    if (!parsed) return '';
    var delta = Math.trunc(Number(deltaDays) || 0);
    var utcMs = Date.UTC(parsed.y, parsed.m - 1, parsed.d + delta);
    var dt = new Date(utcMs);
    return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function diffDaysYMD(fromYMD, toYMD) {
    var a = parseYMD(fromYMD);
    var b = parseYMD(toYMD);
    if (!a || !b) return NaN;
    var msA = Date.UTC(a.y, a.m - 1, a.d);
    var msB = Date.UTC(b.y, b.m - 1, b.d);
    return normalizeZero(Math.round((msB - msA) / DAY_MS));
  }

  // ==================== RECURRING SCHEDULE GENERATION (B1) ====================
  function clampInt(val, min, max, fallback) {
    var n = Math.floor(Number(val));
    if (!isFinite(n)) return fallback;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function occurrenceInstanceId(templateId, dateYMD) {
    return String(templateId || '') + '@' + String(dateYMD || '');
  }

  /*
   * Generates sorted YYYY-MM-DD occurrence dates for a recurring template within [fromYMD, toYMD] inclusive.
   *   - Respects active flag (active === false -> []).
   *   - Respects startDate (inclusive) and endDate (inclusive, null/empty = open-ended).
   *   - monthly: clamps dayOfMonth to each month's length (never drifts: Jan 31 -> Feb 28/29 -> Mar 31).
   *   - yearly:  clamps dayOfMonth in monthOfYear (Feb 29 -> Feb 28 in non-leap years).
   *   - weekly:  every intervalWeeks (>= 1) * 7 days starting from startDate.
   */
  function generateOccurrences(template, fromYMD, toYMD) {
    if (!template || typeof template !== 'object') return [];
    if (template.active === false) return [];

    var winStart = parseYMD(fromYMD);
    var winEnd = parseYMD(toYMD);
    if (!winStart || !winEnd) return [];

    var winStartStr = formatYMD(winStart.y, winStart.m, winStart.d);
    var winEndStr = formatYMD(winEnd.y, winEnd.m, winEnd.d);
    if (winStartStr > winEndStr) return [];

    var tmplStart = template.startDate ? parseYMD(template.startDate) : null;
    var tmplEnd = template.endDate ? parseYMD(template.endDate) : null;

    var effStartStr = winStartStr;
    if (tmplStart) {
      var tsStr = formatYMD(tmplStart.y, tmplStart.m, tmplStart.d);
      if (tsStr > effStartStr) effStartStr = tsStr;
    }

    var effEndStr = winEndStr;
    if (tmplEnd) {
      var teStr = formatYMD(tmplEnd.y, tmplEnd.m, tmplEnd.d);
      if (teStr < effEndStr) effEndStr = teStr;
    }

    if (effStartStr > effEndStr) return [];

    var effStart = parseYMD(effStartStr);
    var effEnd = parseYMD(effEndStr);
    var freq = template.frequency || 'monthly';
    var results = [];

    if (freq === 'monthly') {
      var targetDay = clampInt(template.dayOfMonth, 1, 31, tmplStart ? tmplStart.d : 1);
      var y = effStart.y;
      var m = effStart.m;
      while (results.length < MAX_RECURRENCE_OCCURRENCES) {
        if (y > effEnd.y || (y === effEnd.y && m > effEnd.m)) break;
        var day = Math.min(targetDay, daysInMonth(y, m));
        var cand = formatYMD(y, m, day);
        if (cand >= effStartStr && cand <= effEndStr) {
          results.push(cand);
        }
        m++;
        if (m > 12) {
          m = 1;
          y++;
        }
      }
      return results;
    }

    if (freq === 'yearly') {
      var targetMonth = clampInt(template.monthOfYear, 1, 12, tmplStart ? tmplStart.m : 1);
      var targetYDay = clampInt(template.dayOfMonth, 1, 31, tmplStart ? tmplStart.d : 1);
      for (var yr = effStart.y; yr <= effEnd.y && results.length < MAX_RECURRENCE_OCCURRENCES; yr++) {
        var yDay = Math.min(targetYDay, daysInMonth(yr, targetMonth));
        var yCand = formatYMD(yr, targetMonth, yDay);
        if (yCand >= effStartStr && yCand <= effEndStr) {
          results.push(yCand);
        }
      }
      return results;
    }

    if (freq === 'weekly') {
      if (!tmplStart) return [];
      var intervalWeeks = clampInt(template.intervalWeeks, 1, 52, 1);
      var stepDays = intervalWeeks * 7;
      var startAnchorStr = formatYMD(tmplStart.y, tmplStart.m, tmplStart.d);
      var diffFromStart = diffDaysYMD(startAnchorStr, effStartStr);
      var k = diffFromStart > 0 ? Math.ceil(diffFromStart / stepDays) : 0;
      while (results.length < MAX_RECURRENCE_OCCURRENCES) {
        var wCand = addDaysYMD(startAnchorStr, k * stepDays);
        if (!wCand || wCand > effEndStr) break;
        if (wCand >= effStartStr) {
          results.push(wCand);
        }
        k++;
      }
      return results;
    }

    return [];
  }

  /*
   * Resolves all active templates against instance overrides for [fromYMD, toYMD].
   * Deterministic override key: templateId + '@' + occurrenceDate.
   * Due alerts include pending occurrences that are overdue (daysFromToday < 0)
   * or due within `dueSoonDays` (default 3, inclusive).
   */
  function resolveRecurringOccurrences(templates, instances, fromYMD, toYMD, todayYMD, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var dueSoonDays = typeof o.dueSoonDays === 'number' && isFinite(o.dueSoonDays)
      ? Math.max(0, Math.floor(o.dueSoonDays))
      : DEFAULT_DUE_SOON_DAYS;
    var today = parseYMD(todayYMD) ? todayYMD : todayYMDJerusalem();

    var instMap = {};
    if (Array.isArray(instances)) {
      for (var i = 0; i < instances.length; i++) {
        var inst = instances[i];
        if (!inst || typeof inst !== 'object') continue;
        var key = inst.id || (inst.templateId && inst.occurrenceDate ? occurrenceInstanceId(inst.templateId, inst.occurrenceDate) : '');
        if (key) instMap[key] = inst;
      }
    } else if (instances && typeof instances === 'object') {
      var instKeys = Object.keys(instances);
      for (var j = 0; j < instKeys.length; j++) {
        var val = instances[instKeys[j]];
        if (val && typeof val === 'object') instMap[instKeys[j]] = val;
      }
    }

    var occurrences = [];
    var tmplList = Array.isArray(templates) ? templates : [];
    for (var t = 0; t < tmplList.length; t++) {
      var tmpl = tmplList[t];
      if (!tmpl || typeof tmpl !== 'object' || !tmpl.id || tmpl.active === false) continue;
      var dates = generateOccurrences(tmpl, fromYMD, toYMD);
      for (var d = 0; d < dates.length; d++) {
        var dateYMD = dates[d];
        var instId = occurrenceInstanceId(tmpl.id, dateYMD);
        var ov = instMap[instId] || null;
        var status = (ov && (ov.status === 'paid' || ov.status === 'skipped' || ov.status === 'pending'))
          ? ov.status
          : 'pending';
        var hasAmountOverride = !!(ov && ov.amountAgorot !== null && ov.amountAgorot !== undefined && isFinite(Number(ov.amountAgorot)));
        var baseAmount = Math.max(0, coerceInt(tmpl.amountAgorot));
        var effAmount = hasAmountOverride ? Math.max(0, coerceInt(ov.amountAgorot)) : baseAmount;
        var daysFromToday = diffDaysYMD(today, dateYMD);
        var isOverdue = status === 'pending' && daysFromToday < 0;
        var isDueSoon = status === 'pending' && daysFromToday >= 0 && daysFromToday <= dueSoonDays;

        occurrences.push({
          id: instId,
          templateId: tmpl.id,
          name: tmpl.name || '',
          kind: tmpl.kind === 'income' ? 'income' : 'expense',
          category: tmpl.category || '',
          dateYMD: dateYMD,
          templateAmountAgorot: baseAmount,
          amountAgorot: effAmount,
          hasAmountOverride: hasAmountOverride,
          status: status,
          note: (ov && typeof ov.note === 'string') ? ov.note : '',
          templateNote: typeof tmpl.note === 'string' ? tmpl.note : '',
          paidAt: (ov && typeof ov.paidAt === 'string') ? ov.paidAt : null,
          daysFromToday: daysFromToday,
          isOverdue: isOverdue,
          isDueSoon: isDueSoon
        });
      }
    }

    occurrences.sort(function (a, b) {
      if (a.dateYMD !== b.dateYMD) return a.dateYMD < b.dateYMD ? -1 : 1;
      if (a.name !== b.name) return a.name < b.name ? -1 : 1;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });

    var dueAlerts = [];
    var overdueCount = 0;
    var dueSoonCount = 0;
    for (var k = 0; k < occurrences.length; k++) {
      var occ = occurrences[k];
      if (occ.isOverdue || occ.isDueSoon) {
        dueAlerts.push(occ);
        if (occ.isOverdue) overdueCount++;
        else dueSoonCount++;
      }
    }

    return {
      todayYMD: today,
      occurrences: occurrences,
      dueAlerts: dueAlerts,
      overdueCount: overdueCount,
      dueSoonCount: dueSoonCount,
      nearestDueDate: dueAlerts.length > 0 ? dueAlerts[0].dateYMD : null
    };
  }

  var BudgetMoney = {
    toAgorot: toAgorot,
    toAgorotOrNull: toAgorotOrNull,
    fromAgorot: fromAgorot,
    addAgorot: addAgorot,
    sumAgorot: sumAgorot,
    mulAgorotByRate: mulAgorotByRate,
    formatAgorot: formatAgorot,
    formatShekels: formatShekels,
    isLeapYear: isLeapYear,
    daysInMonth: daysInMonth,
    formatYMD: formatYMD,
    parseYMD: parseYMD,
    todayYMDJerusalem: todayYMDJerusalem,
    monthKeyOfYMD: monthKeyOfYMD,
    monthBoundariesJerusalem: monthBoundariesJerusalem,
    isYMDInMonth: isYMDInMonth,
    addDaysYMD: addDaysYMD,
    diffDaysYMD: diffDaysYMD,
    occurrenceInstanceId: occurrenceInstanceId,
    generateOccurrences: generateOccurrences,
    resolveRecurringOccurrences: resolveRecurringOccurrences
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BudgetMoney;
  }
  if (root) {
    root.BudgetMoney = BudgetMoney;
    if (root.BudgetApp) {
      root.BudgetApp.Money = BudgetMoney;
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

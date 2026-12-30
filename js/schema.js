/*
 * Pure schema, migration, diff, and 3-way conflict merge module for Budget.
 * No DOM, no Firebase, no localStorage dependencies.
 * Loadable both as a plain browser script (after js/money.js, before js/core.js) and in Node via CommonJS.
 *
 * Schema v3 — Integer Agorot in Storage (A7) + Recurring Transactions (B1):
 *   - All persisted representations (Firestore docs, localStorage payload, cloud preview cache,
 *     JSON exports) store monetary fields as INTEGER AGOROT (1 shekel = 100 agorot).
 *   - In-memory appPayload keeps existing UI fields in exact 2dp SHEKELS (converted via
 *     js/money.js at the storage boundary) so existing UI modules remain regression-free,
 *     while computeSeries / sumSubItems / filterComputedSeriesByRange sum in integer agorot.
 *   - New recurring collections (`recurring`, `recurringInstances`) store `amountAgorot` natively
 *     as integer agorot both in storage and in memory.
 *   - Unit disambiguation on payload objects:
 *       - Stored v3 payloads:   { schemaVersion: 3, moneyUnit: 'agorot', ... }
 *       - In-memory v3 payload: { schemaVersion: 3, moneyUnit: 'shekels', ... }
 *       - Legacy v1/v2 payloads: treated as shekels and converted via Money.toAgorot on ingest.
 *
 * COMPLETE MONEY FIELD INVENTORY (every field converted at storage boundary):
 *   - meta.mainMeta:
 *       * v2StartBalance (signed int agorot)
 *       * v2SafetyCushion (non-neg int agorot)
 *       * v2NovRoundingAdj (signed int agorot | null)
 *       * ongoingPresets[].amount (non-neg int agorot)
 *   - meta.aiGoalHistory[]:
 *       * goalAmount (optional non-neg int agorot)
 *   - months[]:
 *       * income, invest, special, ongoing (int agorot)
 *       * loanReturn, loanGiven (optional int agorot)
 *       * manualEndBalance (optional signed int agorot)
 *       * incomeItems[].amount, ongoingItems[].amount, specialItems[].amount (int agorot)
 *       * bankCloseMeta (optional map):
 *           bankBalance, pendingCc, nextSalaryAmount, nextMonthSpendAmount, nextInvestAmount,
 *           clearedCc10, prevPendingCcUsed, exactMonthCc, exactMonthDebit, plannedInvest,
 *           chosenInvest, cleanBalanceBeforeInvest, cleanEndBalance, plannedOngoing,
 *           actualOngoing, actualTotalExpenses, ongoingDelta, categoryBreakdown.baseAmount
 *           (NOTE: categoryBreakdown percentage keys food/casualFood/general/culture/shopping/other,
 *            billingCycleDay, plannedInvestPct, chosenInvestPct are NOT money and are preserved verbatim.)
 *   - loans[]:
 *       * amount (non-neg int agorot)
 *   - notes[]:
 *       * amount ('' | non-neg int agorot)
 *   - recurring[]:
 *       * amountAgorot (native non-neg int agorot)
 *   - recurringInstances[]:
 *       * amountAgorot (null | native non-neg int agorot)
 *
 * Deterministic ID derivation:
 *   - Months:             preserve valid row.id; otherwise "month-<index>-<fnv1aHex(monthLabel + '|' + index)>".
 *   - Loans:              preserve valid loan.id; otherwise "loan-<index>-<fnv1aHex(direction|amount|giveMonthId|returnMonthId|note)>".
 *   - Notes:              preserve valid item.id; otherwise "note-<index>-<fnv1aHex(kind|amount|text)>".
 *   - Recurring:          preserve valid rec.id; otherwise "rec-<index>-<fnv1aHex(name|kind|amountAgorot|frequency|startDate)>".
 *   - RecurringInstances: preserve valid inst.id; otherwise "<templateId>@<occurrenceDate>".
 *   - Duplicate IDs within a collection are deterministically disambiguated with "-<n>".
 *
 * Conflict semantics (mergeRemoteRecord):
 *   - Stale remote (remote.rev <= baseline.rev): ignored.
 *   - Identical content between local and remote: take remote (advances envelope rev/metadata).
 *   - Local unchanged since baseline (including absent local or already-tombstoned local): take remote.
 *   - Both changed since baseline: newer updatedAt wins; ties go to remote (last-writer-wins with
 *     preservation). The loser is returned as a soft-deleted conflict copy (deletedAt set,
 *     conflictOf = winner.id) so nothing is silently lost.
 *
 * Late legacy overwrite semantics (mergeLegacyOverwrite):
 *   - Active records missing from existing collections are inserted (converted to v3 agorot).
 *   - Active records with differing content follow newer timestamp wins (loser preserved in trash).
 *   - Tombstoned records are NOT resurrected unless legacy data content differs from the tombstoned
 *     record AND legacyLastModified > existing.deletedAt.
 */
(function (root) {
  'use strict';

  var Money = (root && root.BudgetMoney) || (typeof require === 'function' ? require('./money.js') : null);
  if (!Money) {
    throw new Error('js/money.js must be loaded before js/schema.js');
  }

  var SCHEMA_VERSION = 3;
  var RECORD_COLLECTIONS = ['months', 'loans', 'notes', 'recurring', 'recurringInstances'];

  var DEFAULT_ONGOING_PRESETS_SHEKELS = [
    { label: 'בסיסי', amount: 1600 },
    { label: 'מורחב', amount: 3200 }
  ];

  var DEFAULT_MODEL = 'gemini-helium';

  var CAPS = {
    months: 600,
    loans: 500,
    notes: 500,
    recurring: 200,
    recurringInstances: 2000,
    presets: 20,
    goalHistory: 50,
    freeText: 50000,
    docId: 120,
    monthLabel: 120,
    comment: 10000,
    subItems: 200,
    loanNote: 1000,
    noteText: 5000,
    recurringName: 200,
    recurringCategory: 120,
    recurringNote: 1000,
    ymdStr: 16,
    deviceId: 128,
    isoStr: 64
  };

  var ENVELOPE_IGNORE_FOR_CONTENT = {
    rev: true,
    updatedAt: true,
    deviceId: true,
    syncClientId: true,
    syncRev: true,
    syncToken: true
  };

  var META_IGNORE_FOR_CONTENT = {
    rev: true,
    updatedAt: true,
    deviceId: true,
    migratedAt: true,
    legacyBackupAt: true,
    syncClientId: true,
    syncRev: true,
    syncToken: true
  };

  var MONTH_DATA_KEYS = [
    'month',
    'income',
    'invest',
    'investPct',
    'special',
    'ongoing',
    'loanReturn',
    'loanGiven',
    'incomeComment',
    'ongoingComment',
    'specialComment',
    'incomeItems',
    'ongoingItems',
    'specialItems',
    'manualEndBalance',
    'locked',
    'bankCloseMeta'
  ];

  var LOAN_DATA_KEYS = [
    'direction',
    'amount',
    'note',
    'giveMonthId',
    'returnMonthId',
    'installments',
    'repaid'
  ];

  var NOTE_DATA_KEYS = [
    'kind',
    'text',
    'amount'
  ];

  var RECURRING_DATA_KEYS = [
    'name',
    'kind',
    'amountAgorot',
    'category',
    'frequency',
    'dayOfMonth',
    'monthOfYear',
    'intervalWeeks',
    'startDate',
    'endDate',
    'active',
    'note'
  ];

  var RECURRING_INSTANCE_DATA_KEYS = [
    'templateId',
    'occurrenceDate',
    'status',
    'amountAgorot',
    'note',
    'paidAt'
  ];

  var BANK_CLOSE_MONEY_KEYS = [
    'bankBalance',
    'pendingCc',
    'nextSalaryAmount',
    'nextMonthSpendAmount',
    'nextInvestAmount',
    'clearedCc10',
    'prevPendingCcUsed',
    'exactMonthCc',
    'exactMonthDebit',
    'plannedInvest',
    'chosenInvest',
    'cleanBalanceBeforeInvest',
    'cleanEndBalance',
    'plannedOngoing',
    'actualOngoing',
    'actualTotalExpenses',
    'ongoingDelta'
  ];

  // ==================== PURE HELPERS ====================
  function isPlainObject(val) {
    return !!(val && typeof val === 'object' && !Array.isArray(val));
  }

  function clone(val) {
    if (val === undefined) return undefined;
    if (val === null || typeof val !== 'object') return val;
    return JSON.parse(JSON.stringify(val));
  }

  function normalizeZero(n) {
    return (n === 0 || Object.is(n, -0)) ? 0 : n;
  }

  function normalizeForStableStringify(val) {
    if (val === undefined) return undefined;
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) {
      var arr = [];
      for (var i = 0; i < val.length; i++) {
        arr.push(val[i] === undefined ? null : normalizeForStableStringify(val[i]));
      }
      return arr;
    }
    var keys = Object.keys(val).sort();
    var out = {};
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      var v = val[k];
      if (v !== undefined) {
        out[k] = normalizeForStableStringify(v);
      }
    }
    return out;
  }

  function stableStringify(val) {
    var normalized = normalizeForStableStringify(val);
    return JSON.stringify(normalized === undefined ? null : normalized);
  }

  function fnv1aHex(str) {
    var s = String(str == null ? '' : str);
    var hash = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  }

  function sanitizeDocId(id, fallback) {
    var raw = typeof id === 'string' ? id.trim() : '';
    if (!raw) raw = String(fallback || 'rec');
    raw = raw.replace(/\//g, '_').replace(/\s+/g, '_');
    if (raw === '.' || raw === '..') raw = String(fallback || 'rec');
    if (raw.length > CAPS.docId) raw = raw.slice(0, CAPS.docId);
    if (!raw || raw === '.' || raw === '..') return 'rec';
    return raw;
  }

  function ensureUniqueId(baseId, usedMap) {
    var id = baseId;
    if (!usedMap[id]) {
      usedMap[id] = true;
      return id;
    }
    var n = 2;
    while (true) {
      var suffix = '-' + n;
      var candidate = (baseId.length + suffix.length > CAPS.docId
        ? baseId.slice(0, CAPS.docId - suffix.length)
        : baseId) + suffix;
      if (!usedMap[candidate]) {
        usedMap[candidate] = true;
        return candidate;
      }
      n++;
    }
  }

  // ==================== MONEY BOUNDARY CONVERSION HELPERS ====================
  function coerceStoredAgorotInt(val, fallback) {
    var n = Number(val);
    if (!isFinite(n)) return fallback || 0;
    return normalizeZero(Math.round(n));
  }

  function toStoredAgorot(val, isInputAgorot, fallback) {
    if (isInputAgorot) {
      return coerceStoredAgorotInt(val, fallback || 0);
    }
    var ag = Money.toAgorotOrNull(val);
    return ag === null ? (fallback || 0) : normalizeZero(ag);
  }

  function toStoredNonNegAgorot(val, isInputAgorot, fallback) {
    return Math.max(0, toStoredAgorot(val, isInputAgorot, fallback || 0));
  }

  function fromRecordAgorot(val, recordSchemaVersion) {
    if (Number(recordSchemaVersion) >= 3) {
      return Money.fromAgorot(coerceStoredAgorotInt(val, 0));
    }
    return Money.fromAgorot(Money.toAgorot(val));
  }

  function detectPayloadIsAgorot(src, opts) {
    if (opts && opts.inputUnit === 'agorot') return true;
    if (opts && opts.inputUnit === 'shekels') return false;
    if (isPlainObject(src)) {
      if (src.moneyUnit === 'agorot') return true;
      if (src.moneyUnit === 'shekels') return false;
      if (Number(src.schemaVersion) >= 3) return true;
    }
    return false;
  }

  function detectRecordIsAgorot(rec, env) {
    if (env && typeof env.isInputAgorot === 'boolean') return env.isInputAgorot;
    return !!(rec && Number(rec.schemaVersion) >= 3);
  }

  function convertSubItemsToAgorot(items, isInputAgorot) {
    if (!Array.isArray(items)) return undefined;
    var out = [];
    var limit = Math.min(items.length, CAPS.subItems);
    for (var i = 0; i < limit; i++) {
      var it = items[i];
      if (!isPlainObject(it)) continue;
      var copy = clone(it);
      copy.amount = toStoredAgorot(it.amount, isInputAgorot, 0);
      out.push(copy);
    }
    return out;
  }

  function convertSubItemsFromRecord(items, recVersion) {
    if (!Array.isArray(items)) return undefined;
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!isPlainObject(it)) continue;
      var copy = clone(it);
      copy.amount = fromRecordAgorot(it.amount, recVersion);
      out.push(copy);
    }
    return out;
  }

  function convertBankCloseMetaToAgorot(meta, isInputAgorot) {
    if (meta === null) return null;
    if (!isPlainObject(meta)) return null;
    var copy = clone(meta);
    for (var i = 0; i < BANK_CLOSE_MONEY_KEYS.length; i++) {
      var k = BANK_CLOSE_MONEY_KEYS[i];
      if (k in copy && copy[k] !== null && copy[k] !== undefined && copy[k] !== '') {
        copy[k] = toStoredAgorot(copy[k], isInputAgorot, 0);
      }
    }
    if (isPlainObject(copy.categoryBreakdown) && 'baseAmount' in copy.categoryBreakdown &&
        copy.categoryBreakdown.baseAmount !== null && copy.categoryBreakdown.baseAmount !== undefined && copy.categoryBreakdown.baseAmount !== '') {
      copy.categoryBreakdown.baseAmount = toStoredNonNegAgorot(copy.categoryBreakdown.baseAmount, isInputAgorot, 0);
    }
    return copy;
  }

  function convertBankCloseMetaFromRecord(meta, recVersion) {
    if (meta === null) return null;
    if (!isPlainObject(meta)) return null;
    var copy = clone(meta);
    for (var i = 0; i < BANK_CLOSE_MONEY_KEYS.length; i++) {
      var k = BANK_CLOSE_MONEY_KEYS[i];
      if (k in copy && copy[k] !== null && copy[k] !== undefined && copy[k] !== '') {
        copy[k] = fromRecordAgorot(copy[k], recVersion);
      }
    }
    if (isPlainObject(copy.categoryBreakdown) && 'baseAmount' in copy.categoryBreakdown &&
        copy.categoryBreakdown.baseAmount !== null && copy.categoryBreakdown.baseAmount !== undefined && copy.categoryBreakdown.baseAmount !== '') {
      copy.categoryBreakdown.baseAmount = Math.max(0, fromRecordAgorot(copy.categoryBreakdown.baseAmount, recVersion));
    }
    return copy;
  }

  function convertPresetsToAgorot(src, isInputAgorot) {
    if (!Array.isArray(src) || src.length < 2) {
      return DEFAULT_ONGOING_PRESETS_SHEKELS.map(function (p) {
        return { label: p.label, amount: Money.toAgorot(p.amount) };
      });
    }
    var out = [];
    var limit = Math.min(src.length, CAPS.presets);
    for (var i = 0; i < limit; i++) {
      var p = src[i];
      if (!isPlainObject(p)) continue;
      out.push({
        label: cleanStr(p.label, CAPS.monthLabel),
        amount: toStoredNonNegAgorot(p.amount, isInputAgorot, 0)
      });
    }
    if (out.length < 2) {
      return DEFAULT_ONGOING_PRESETS_SHEKELS.map(function (p) {
        return { label: p.label, amount: Money.toAgorot(p.amount) };
      });
    }
    return out;
  }

  function convertPresetsFromRecord(src, recVersion) {
    if (!Array.isArray(src) || src.length < 2) {
      return clone(DEFAULT_ONGOING_PRESETS_SHEKELS);
    }
    var out = [];
    for (var i = 0; i < src.length; i++) {
      var p = src[i];
      if (!isPlainObject(p)) continue;
      out.push({
        label: cleanStr(p.label, CAPS.monthLabel),
        amount: Math.max(0, fromRecordAgorot(p.amount, recVersion))
      });
    }
    return out.length >= 2 ? out : clone(DEFAULT_ONGOING_PRESETS_SHEKELS);
  }

  function convertGoalHistoryToAgorot(list, isInputAgorot) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var limit = Math.min(list.length, CAPS.goalHistory);
    for (var i = 0; i < limit; i++) {
      var item = list[i];
      if (!isPlainObject(item)) {
        out.push(clone(item));
        continue;
      }
      var copy = clone(item);
      if ('goalAmount' in copy && copy.goalAmount !== null && copy.goalAmount !== undefined && copy.goalAmount !== '') {
        copy.goalAmount = toStoredNonNegAgorot(copy.goalAmount, isInputAgorot, 0);
      }
      out.push(copy);
    }
    return out;
  }

  function convertGoalHistoryFromRecord(list, recVersion) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!isPlainObject(item)) {
        out.push(clone(item));
        continue;
      }
      var copy = clone(item);
      if ('goalAmount' in copy && copy.goalAmount !== null && copy.goalAmount !== undefined && copy.goalAmount !== '') {
        copy.goalAmount = Math.max(0, fromRecordAgorot(copy.goalAmount, recVersion));
      }
      out.push(copy);
    }
    return out;
  }

  // ==================== ID DERIVATION ====================
  function deriveMonthId(row, idx) {
    var label = (row && typeof row.month === 'string') ? row.month.trim() : '';
    if (row && typeof row.id === 'string' && row.id.trim()) {
      return sanitizeDocId(row.id, 'month-' + idx + '-' + fnv1aHex(label + '|' + idx));
    }
    return sanitizeDocId('month-' + idx + '-' + fnv1aHex(label + '|' + idx), 'month-' + idx);
  }

  function deriveLoanId(loan, idx) {
    if (loan && typeof loan.id === 'string' && loan.id.trim()) {
      return sanitizeDocId(loan.id, 'loan-' + idx);
    }
    var sig = [
      loan && loan.direction === 'borrowed' ? 'borrowed' : 'lent',
      Math.max(0, Math.round(Number(loan && loan.amount) || 0)),
      loan && typeof loan.giveMonthId === 'string' ? loan.giveMonthId : '',
      loan && typeof loan.returnMonthId === 'string' ? loan.returnMonthId : '',
      loan && typeof loan.note === 'string' ? loan.note.trim() : ''
    ].join('|');
    return sanitizeDocId('loan-' + idx + '-' + fnv1aHex(sig), 'loan-' + idx);
  }

  function deriveNoteId(note, idx) {
    if (note && typeof note.id === 'string' && note.id.trim()) {
      return sanitizeDocId(note.id, 'note-' + idx);
    }
    var sig = [
      note && (note.kind === 'income' || note.kind === 'expense') ? note.kind : 'note',
      (note && note.amount !== '' && note.amount != null) ? Math.max(0, Math.round(Number(note.amount) || 0)) : '',
      note && typeof note.text === 'string' ? note.text.trim() : ''
    ].join('|');
    return sanitizeDocId('note-' + idx + '-' + fnv1aHex(sig), 'note-' + idx);
  }

  function deriveRecurringId(rec, idx) {
    if (rec && typeof rec.id === 'string' && rec.id.trim()) {
      return sanitizeDocId(rec.id, 'rec-' + idx);
    }
    var sig = [
      rec && typeof rec.name === 'string' ? rec.name.trim() : '',
      rec && rec.kind === 'income' ? 'income' : 'expense',
      Math.max(0, coerceStoredAgorotInt(rec && rec.amountAgorot, 0)),
      rec && typeof rec.frequency === 'string' ? rec.frequency : 'monthly',
      rec && typeof rec.startDate === 'string' ? rec.startDate : ''
    ].join('|');
    return sanitizeDocId('rec-' + idx + '-' + fnv1aHex(sig), 'rec-' + idx);
  }

  function deriveRecurringInstanceId(inst, idx) {
    if (inst && typeof inst.id === 'string' && inst.id.trim()) {
      return sanitizeDocId(inst.id, 'reki-' + idx);
    }
    var tmplId = inst && typeof inst.templateId === 'string' ? inst.templateId.trim() : '';
    var occDate = inst && typeof inst.occurrenceDate === 'string' ? inst.occurrenceDate.trim() : '';
    if (tmplId && occDate) {
      return sanitizeDocId(Money.occurrenceInstanceId(tmplId, occDate), 'reki-' + idx);
    }
    return sanitizeDocId('reki-' + idx + '-' + fnv1aHex(tmplId + '|' + occDate + '|' + idx), 'reki-' + idx);
  }

  // ==================== SANITIZE PRIMITIVES ====================
  function cleanRev(val, fallback) {
    var n = Number(val);
    if (isFinite(n) && n >= 1) return Math.floor(n);
    return fallback || 1;
  }

  function cleanIso(val, fallback) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim().slice(0, CAPS.isoStr);
    }
    return fallback || new Date().toISOString();
  }

  function cleanDeviceId(val, fallback) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim().slice(0, CAPS.deviceId);
    }
    return (typeof fallback === 'string' && fallback.trim()) ? fallback.trim().slice(0, CAPS.deviceId) : 'local';
  }

  function cleanNum(val, fallback) {
    var n = Number(val);
    return isFinite(n) ? n : (fallback || 0);
  }

  function cleanStr(val, maxLen) {
    var s = typeof val === 'string' ? val : (val == null ? '' : String(val));
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function cleanYMDOrFallback(val, fallbackYMD) {
    if (typeof val === 'string' && Money.parseYMD(val.trim())) {
      return val.trim();
    }
    return fallbackYMD || Money.todayYMDJerusalem();
  }

  function cleanYMDOrNull(val) {
    if (typeof val === 'string' && Money.parseYMD(val.trim())) {
      return val.trim();
    }
    return null;
  }

  function clampInt(val, min, max, fallback) {
    var n = Math.floor(Number(val));
    if (!isFinite(n)) return fallback;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function computeInvestPct(row) {
    if (row && typeof row.investPct === 'number' && isFinite(row.investPct)) {
      return Math.min(100, Math.max(0, Math.round(row.investPct)));
    }
    var inc = cleanNum(row && row.income, 0);
    var inv = cleanNum(row && row.invest, 0);
    if (inc <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((inv / inc) * 100)));
  }

  function cleanAiSettings(aiSettings) {
    // AI runs exclusively via Firebase AI Logic — NEVER keep or sync apiKey
    var model = DEFAULT_MODEL;
    if (isPlainObject(aiSettings) && typeof aiSettings.model === 'string' && aiSettings.model.trim()) {
      model = aiSettings.model.trim().slice(0, 100);
    }
    return { model: model };
  }

  function cleanAiUsage(raw) {
    if (!isPlainObject(raw)) {
      return { v: 1, updatedAt: '', days: {}, months: {} };
    }
    var copy = clone(raw);
    return {
      v: (typeof copy.v === 'number' && isFinite(copy.v) && copy.v >= 1 && copy.v <= 10) ? Math.floor(copy.v) : 1,
      updatedAt: typeof copy.updatedAt === 'string' ? copy.updatedAt.slice(0, CAPS.isoStr) : '',
      days: isPlainObject(copy.days) ? copy.days : {},
      months: isPlainObject(copy.months) ? copy.months : {}
    };
  }

  function recordsInputToArray(input) {
    if (Array.isArray(input)) {
      return input.filter(isPlainObject);
    }
    if (isPlainObject(input)) {
      var keys = Object.keys(input);
      var out = [];
      for (var i = 0; i < keys.length; i++) {
        var r = input[keys[i]];
        if (isPlainObject(r)) out.push(r);
      }
      return out;
    }
    return [];
  }

  function recordsInputToMap(input) {
    var map = {};
    var arr = recordsInputToArray(input);
    for (var i = 0; i < arr.length; i++) {
      var r = arr[i];
      if (!r || typeof r.id !== 'string' || !r.id) continue;
      map[r.id] = r;
    }
    return map;
  }

  function isTombstoned(record) {
    return !!(record && typeof record.deletedAt === 'string' && record.deletedAt.trim() !== '');
  }

  // ==================== BUILD INDIVIDUAL V3 RECORDS (INTEGER AGOROT) ====================
  function buildMonthRecord(row, id, sortIndex, env) {
    var isAg = detectRecordIsAgorot(row, env);
    var rec = {
      id: id,
      schemaVersion: SCHEMA_VERSION,
      rev: cleanRev(row && row.rev, env.rev || 1),
      updatedAt: cleanIso(row && row.updatedAt, env.updatedAt),
      deviceId: cleanDeviceId(row && row.deviceId, env.deviceId),
      deletedAt: (env.deletedAt !== undefined)
        ? (env.deletedAt ? cleanIso(env.deletedAt, env.updatedAt) : null)
        : (isTombstoned(row) ? cleanIso(row.deletedAt, env.updatedAt) : null),
      sortIndex: (typeof sortIndex === 'number' && isFinite(sortIndex) && sortIndex >= 0) ? Math.floor(sortIndex) : 0,
      month: cleanStr(row && row.month, CAPS.monthLabel),
      income: toStoredAgorot(row && row.income, isAg, 0),
      invest: toStoredAgorot(row && row.invest, isAg, 0),
      investPct: computeInvestPct(row),
      special: toStoredAgorot(row && row.special, isAg, 0),
      ongoing: toStoredAgorot(row && row.ongoing, isAg, 0),
      incomeComment: cleanStr(row && row.incomeComment, CAPS.comment),
      ongoingComment: cleanStr(row && row.ongoingComment, CAPS.comment),
      specialComment: cleanStr(row && row.specialComment, CAPS.comment)
    };

    if (row && row.loanReturn !== undefined && row.loanReturn !== null && row.loanReturn !== '' && isFinite(Number(row.loanReturn))) {
      rec.loanReturn = toStoredAgorot(row.loanReturn, isAg, 0);
    }
    if (row && row.loanGiven !== undefined && row.loanGiven !== null && row.loanGiven !== '' && isFinite(Number(row.loanGiven))) {
      rec.loanGiven = toStoredAgorot(row.loanGiven, isAg, 0);
    }
    var incItems = convertSubItemsToAgorot(row && row.incomeItems, isAg);
    if (incItems !== undefined) rec.incomeItems = incItems;
    var ongItems = convertSubItemsToAgorot(row && row.ongoingItems, isAg);
    if (ongItems !== undefined) rec.ongoingItems = ongItems;
    var specItems = convertSubItemsToAgorot(row && row.specialItems, isAg);
    if (specItems !== undefined) rec.specialItems = specItems;

    if (row && row.manualEndBalance !== undefined && row.manualEndBalance !== null && row.manualEndBalance !== '' && isFinite(Number(row.manualEndBalance))) {
      rec.manualEndBalance = toStoredAgorot(row.manualEndBalance, isAg, 0);
    }
    if (row && row.locked === true) {
      rec.locked = true;
    } else if (row && row.locked === false) {
      rec.locked = false;
    }
    if (row && row.bankCloseMeta !== undefined) {
      rec.bankCloseMeta = convertBankCloseMetaToAgorot(row.bankCloseMeta, isAg);
    }
    if (row && typeof row.conflictOf === 'string' && row.conflictOf.trim()) {
      rec.conflictOf = row.conflictOf.trim().slice(0, CAPS.docId);
    }
    if (row && typeof row.conflictAt === 'string' && row.conflictAt.trim()) {
      rec.conflictAt = row.conflictAt.trim().slice(0, CAPS.isoStr);
    }
    return rec;
  }

  function buildLoanRecord(loan, id, sortIndex, env) {
    var isAg = detectRecordIsAgorot(loan, env);
    var rec = {
      id: id,
      schemaVersion: SCHEMA_VERSION,
      rev: cleanRev(loan && loan.rev, env.rev || 1),
      updatedAt: cleanIso(loan && loan.updatedAt, env.updatedAt),
      deviceId: cleanDeviceId(loan && loan.deviceId, env.deviceId),
      deletedAt: (env.deletedAt !== undefined)
        ? (env.deletedAt ? cleanIso(env.deletedAt, env.updatedAt) : null)
        : (isTombstoned(loan) ? cleanIso(loan.deletedAt, env.updatedAt) : null),
      sortIndex: (typeof sortIndex === 'number' && isFinite(sortIndex) && sortIndex >= 0) ? Math.floor(sortIndex) : 0,
      direction: (loan && loan.direction === 'borrowed') ? 'borrowed' : 'lent',
      amount: toStoredNonNegAgorot(loan && loan.amount, isAg, 0),
      note: cleanStr(loan && loan.note, CAPS.loanNote),
      giveMonthId: cleanStr(loan && loan.giveMonthId, CAPS.deviceId),
      returnMonthId: cleanStr(loan && loan.returnMonthId, CAPS.deviceId),
      installments: Math.min(24, Math.max(1, Math.round(cleanNum(loan && loan.installments, 1)))),
      repaid: !!(loan && loan.repaid)
    };
    if (loan && typeof loan.conflictOf === 'string' && loan.conflictOf.trim()) {
      rec.conflictOf = loan.conflictOf.trim().slice(0, CAPS.docId);
    }
    if (loan && typeof loan.conflictAt === 'string' && loan.conflictAt.trim()) {
      rec.conflictAt = loan.conflictAt.trim().slice(0, CAPS.isoStr);
    }
    return rec;
  }

  function buildNoteRecord(note, id, sortIndex, env) {
    var isAg = detectRecordIsAgorot(note, env);
    var rawAmt = note && note.amount;
    var cleanAmt = (rawAmt === '' || rawAmt == null)
      ? ''
      : toStoredNonNegAgorot(rawAmt, isAg, 0);
    var rec = {
      id: id,
      schemaVersion: SCHEMA_VERSION,
      rev: cleanRev(note && note.rev, env.rev || 1),
      updatedAt: cleanIso(note && note.updatedAt, env.updatedAt),
      deviceId: cleanDeviceId(note && note.deviceId, env.deviceId),
      deletedAt: (env.deletedAt !== undefined)
        ? (env.deletedAt ? cleanIso(env.deletedAt, env.updatedAt) : null)
        : (isTombstoned(note) ? cleanIso(note.deletedAt, env.updatedAt) : null),
      sortIndex: (typeof sortIndex === 'number' && isFinite(sortIndex) && sortIndex >= 0) ? Math.floor(sortIndex) : 0,
      kind: (note && (note.kind === 'income' || note.kind === 'expense')) ? note.kind : 'note',
      text: cleanStr(note && note.text, CAPS.noteText),
      amount: cleanAmt
    };
    if (note && typeof note.conflictOf === 'string' && note.conflictOf.trim()) {
      rec.conflictOf = note.conflictOf.trim().slice(0, CAPS.docId);
    }
    if (note && typeof note.conflictAt === 'string' && note.conflictAt.trim()) {
      rec.conflictAt = note.conflictAt.trim().slice(0, CAPS.isoStr);
    }
    return rec;
  }

  function buildRecurringRecord(item, id, sortIndex, env) {
    var fallbackYMD = Money.todayYMDJerusalem(env.updatedAt);
    var startDate = cleanYMDOrFallback(item && item.startDate, fallbackYMD);
    var startParts = Money.parseYMD(startDate) || { y: 2026, m: 1, d: 1 };
    var endDate = cleanYMDOrNull(item && item.endDate);
    var freq = (item && (item.frequency === 'yearly' || item.frequency === 'weekly' || item.frequency === 'monthly'))
      ? item.frequency
      : 'monthly';

    var rec = {
      id: id,
      schemaVersion: SCHEMA_VERSION,
      rev: cleanRev(item && item.rev, env.rev || 1),
      updatedAt: cleanIso(item && item.updatedAt, env.updatedAt),
      deviceId: cleanDeviceId(item && item.deviceId, env.deviceId),
      deletedAt: (env.deletedAt !== undefined)
        ? (env.deletedAt ? cleanIso(env.deletedAt, env.updatedAt) : null)
        : (isTombstoned(item) ? cleanIso(item.deletedAt, env.updatedAt) : null),
      sortIndex: (typeof sortIndex === 'number' && isFinite(sortIndex) && sortIndex >= 0) ? Math.floor(sortIndex) : 0,
      name: cleanStr(item && item.name, CAPS.recurringName),
      kind: (item && item.kind === 'income') ? 'income' : 'expense',
      amountAgorot: Math.max(0, coerceStoredAgorotInt(item && item.amountAgorot, 0)),
      category: cleanStr(item && item.category, CAPS.recurringCategory),
      frequency: freq,
      dayOfMonth: clampInt(item && item.dayOfMonth, 1, 31, startParts.d),
      monthOfYear: clampInt(item && item.monthOfYear, 1, 12, startParts.m),
      intervalWeeks: clampInt(item && item.intervalWeeks, 1, 52, 1),
      startDate: startDate,
      endDate: endDate,
      active: !(item && item.active === false),
      note: cleanStr(item && item.note, CAPS.recurringNote)
    };
    if (item && typeof item.conflictOf === 'string' && item.conflictOf.trim()) {
      rec.conflictOf = item.conflictOf.trim().slice(0, CAPS.docId);
    }
    if (item && typeof item.conflictAt === 'string' && item.conflictAt.trim()) {
      rec.conflictAt = item.conflictAt.trim().slice(0, CAPS.isoStr);
    }
    return rec;
  }

  function buildRecurringInstanceRecord(item, id, sortIndex, env) {
    var rawTmplId = item && typeof item.templateId === 'string' ? item.templateId.trim() : '';
    var rawOccDate = item && typeof item.occurrenceDate === 'string' ? item.occurrenceDate.trim() : '';
    if ((!rawTmplId || !rawOccDate) && typeof id === 'string' && id.indexOf('@') > 0) {
      var atIdx = id.lastIndexOf('@');
      if (!rawTmplId) rawTmplId = id.slice(0, atIdx);
      if (!rawOccDate) rawOccDate = id.slice(atIdx + 1);
    }
    var hasOverrideAmt = item && item.amountAgorot !== null && item.amountAgorot !== undefined && item.amountAgorot !== '' && isFinite(Number(item.amountAgorot));
    var status = (item && (item.status === 'paid' || item.status === 'skipped' || item.status === 'pending'))
      ? item.status
      : 'pending';

    var rec = {
      id: id,
      schemaVersion: SCHEMA_VERSION,
      rev: cleanRev(item && item.rev, env.rev || 1),
      updatedAt: cleanIso(item && item.updatedAt, env.updatedAt),
      deviceId: cleanDeviceId(item && item.deviceId, env.deviceId),
      deletedAt: (env.deletedAt !== undefined)
        ? (env.deletedAt ? cleanIso(env.deletedAt, env.updatedAt) : null)
        : (isTombstoned(item) ? cleanIso(item.deletedAt, env.updatedAt) : null),
      sortIndex: (typeof sortIndex === 'number' && isFinite(sortIndex) && sortIndex >= 0) ? Math.floor(sortIndex) : 0,
      templateId: cleanStr(rawTmplId, CAPS.docId),
      occurrenceDate: cleanStr(rawOccDate, CAPS.ymdStr),
      status: status,
      amountAgorot: hasOverrideAmt ? Math.max(0, coerceStoredAgorotInt(item.amountAgorot, 0)) : null,
      note: cleanStr(item && item.note, CAPS.recurringNote),
      paidAt: (item && typeof item.paidAt === 'string' && item.paidAt.trim()) ? cleanIso(item.paidAt, env.updatedAt) : null
    };
    if (item && typeof item.conflictOf === 'string' && item.conflictOf.trim()) {
      rec.conflictOf = item.conflictOf.trim().slice(0, CAPS.docId);
    }
    if (item && typeof item.conflictAt === 'string' && item.conflictAt.trim()) {
      rec.conflictAt = item.conflictAt.trim().slice(0, CAPS.isoStr);
    }
    return rec;
  }

  function buildMetaFromSource(src, opts) {
    var srcMain = isPlainObject(src.mainData) ? src.mainData : (isPlainObject(src.mainMeta) ? src.mainMeta : {});
    var srcGn = isPlainObject(src.generalNotes) ? src.generalNotes : {};
    var isInputAg = detectPayloadIsAgorot(src, opts);
    var fallbackTs = cleanIso(
      (opts && opts.updatedAt) || src.updatedAt || srcMain.lastModifiedAt,
      new Date().toISOString()
    );
    var deviceId = cleanDeviceId((opts && opts.deviceId) || src.deviceId || src.syncClientId, 'local');
    var lastMod = cleanIso(srcMain.lastModifiedAt, fallbackTs);

    var startBal = (srcMain.v2StartBalance !== undefined && srcMain.v2StartBalance !== null && srcMain.v2StartBalance !== '' && isFinite(Number(srcMain.v2StartBalance)))
      ? toStoredAgorot(srcMain.v2StartBalance, isInputAg, 0)
      : Money.toAgorot(5000);

    var novAdj;
    if (srcMain.v2NovRoundingAdj === null) {
      novAdj = null;
    } else if (srcMain.v2NovRoundingAdj !== undefined && srcMain.v2NovRoundingAdj !== '' && isFinite(Number(srcMain.v2NovRoundingAdj))) {
      novAdj = toStoredAgorot(srcMain.v2NovRoundingAdj, isInputAg, 0);
    } else {
      novAdj = 0;
    }

    return {
      schemaVersion: SCHEMA_VERSION,
      version: (typeof src.version === 'number' && isFinite(src.version) && src.version >= 0 && src.version <= 100)
        ? Math.round(src.version)
        : 3,
      rev: cleanRev((opts && opts.rev !== undefined) ? opts.rev : src.rev, 1),
      updatedAt: fallbackTs,
      deviceId: deviceId,
      migratedAt: (opts && opts.migratedAt !== undefined)
        ? (opts.migratedAt ? cleanIso(opts.migratedAt, fallbackTs) : null)
        : (src.migratedAt ? cleanIso(src.migratedAt, fallbackTs) : null),
      legacyBackupAt: (opts && opts.legacyBackupAt !== undefined)
        ? (opts.legacyBackupAt ? cleanIso(opts.legacyBackupAt, fallbackTs) : null)
        : (src.legacyBackupAt ? cleanIso(src.legacyBackupAt, fallbackTs) : null),
      mainMeta: {
        v2StartBalance: startBal,
        ongoingPresets: convertPresetsToAgorot(srcMain.ongoingPresets, isInputAg),
        v2LoansCollapsed: !!srcMain.v2LoansCollapsed,
        v2InsightsCollapsed: !!srcMain.v2InsightsCollapsed,
        v2SafetyCushion: toStoredNonNegAgorot(srcMain.v2SafetyCushion, isInputAg, 0),
        v2NovRoundingAdj: novAdj,
        lastModifiedAt: lastMod
      },
      generalNotes: {
        freeText: cleanStr(srcGn.freeText, CAPS.freeText),
        collapsed: !!srcGn.collapsed
      },
      aiSettings: cleanAiSettings(src.aiSettings),
      aiGoalHistory: convertGoalHistoryToAgorot(src.aiGoalHistory, isInputAg),
      aiInsightsCache: (src.aiInsightsCache === null || src.aiInsightsCache === undefined)
        ? null
        : (isPlainObject(src.aiInsightsCache) ? clone(src.aiInsightsCache) : null),
      aiUsage: cleanAiUsage(src.aiUsage)
    };
  }

  function normalizeMetaToV3(meta, opts) {
    if (!isPlainObject(meta)) return null;
    var o = isPlainObject(opts) ? opts : {};
    var isAg = Number(meta.schemaVersion) >= 3;
    var mm = isPlainObject(meta.mainMeta) ? meta.mainMeta : {};
    var gn = isPlainObject(meta.generalNotes) ? meta.generalNotes : {};
    var fallbackTs = cleanIso(o.updatedAt || meta.updatedAt || mm.lastModifiedAt, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId || meta.deviceId, 'local');

    var out = {
      schemaVersion: SCHEMA_VERSION,
      version: (typeof meta.version === 'number' && isFinite(meta.version) && meta.version >= 0 && meta.version <= 100)
        ? Math.round(meta.version)
        : 3,
      rev: cleanRev(o.rev !== undefined ? o.rev : meta.rev, 1),
      updatedAt: fallbackTs,
      deviceId: deviceId,
      migratedAt: o.migratedAt !== undefined
        ? (o.migratedAt ? cleanIso(o.migratedAt, fallbackTs) : null)
        : (meta.migratedAt ? cleanIso(meta.migratedAt, fallbackTs) : null),
      legacyBackupAt: o.legacyBackupAt !== undefined
        ? (o.legacyBackupAt ? cleanIso(o.legacyBackupAt, fallbackTs) : null)
        : (meta.legacyBackupAt ? cleanIso(meta.legacyBackupAt, fallbackTs) : null),
      mainMeta: {
        v2StartBalance: (mm.v2StartBalance !== undefined && mm.v2StartBalance !== null && mm.v2StartBalance !== '' && isFinite(Number(mm.v2StartBalance)))
          ? toStoredAgorot(mm.v2StartBalance, isAg, 0)
          : Money.toAgorot(5000),
        ongoingPresets: convertPresetsToAgorot(mm.ongoingPresets, isAg),
        v2LoansCollapsed: !!mm.v2LoansCollapsed,
        v2InsightsCollapsed: !!mm.v2InsightsCollapsed,
        v2SafetyCushion: toStoredNonNegAgorot(mm.v2SafetyCushion, isAg, 0),
        v2NovRoundingAdj: mm.v2NovRoundingAdj === null
          ? null
          : ((mm.v2NovRoundingAdj !== undefined && mm.v2NovRoundingAdj !== '' && isFinite(Number(mm.v2NovRoundingAdj)))
            ? toStoredAgorot(mm.v2NovRoundingAdj, isAg, 0)
            : 0),
        lastModifiedAt: cleanIso(mm.lastModifiedAt, fallbackTs)
      },
      generalNotes: {
        freeText: cleanStr(gn.freeText, CAPS.freeText),
        collapsed: !!gn.collapsed
      },
      aiSettings: cleanAiSettings(meta.aiSettings),
      aiGoalHistory: convertGoalHistoryToAgorot(meta.aiGoalHistory, isAg),
      aiInsightsCache: (meta.aiInsightsCache === null || meta.aiInsightsCache === undefined)
        ? null
        : (isPlainObject(meta.aiInsightsCache) ? clone(meta.aiInsightsCache) : null),
      aiUsage: cleanAiUsage(meta.aiUsage)
    };
    return out;
  }

  function normalizeRecordToV3(col, rec, opts) {
    if (!isPlainObject(rec)) return null;
    var o = isPlainObject(opts) ? opts : {};
    var env = {
      rev: cleanRev(o.rev !== undefined ? o.rev : rec.rev, 1),
      updatedAt: cleanIso(o.updatedAt || rec.updatedAt, new Date().toISOString()),
      deviceId: cleanDeviceId(o.deviceId || rec.deviceId, 'local'),
      isInputAgorot: Number(rec.schemaVersion) >= 3
    };
    var idx = (typeof rec.sortIndex === 'number' && isFinite(rec.sortIndex) && rec.sortIndex >= 0) ? Math.floor(rec.sortIndex) : 0;
    var id = sanitizeDocId(rec.id, col + '-' + idx);
    if (col === 'months') return buildMonthRecord(rec, id, idx, env);
    if (col === 'loans') return buildLoanRecord(rec, id, idx, env);
    if (col === 'notes') return buildNoteRecord(rec, id, idx, env);
    if (col === 'recurring') return buildRecurringRecord(rec, id, idx, env);
    if (col === 'recurringInstances') return buildRecurringInstanceRecord(rec, id, idx, env);
    return null;
  }

  // ==================== STRIP ENVELOPE TO IN-MEMORY PAYLOAD ITEMS ====================
  function stripEnvelopeToMonth(rec) {
    var recVer = (rec && rec.schemaVersion !== undefined) ? rec.schemaVersion : SCHEMA_VERSION;
    var out = { id: rec.id };
    for (var i = 0; i < MONTH_DATA_KEYS.length; i++) {
      var k = MONTH_DATA_KEYS[i];
      if (rec[k] === undefined) continue;
      if (k === 'income' || k === 'invest' || k === 'special' || k === 'ongoing' ||
          k === 'loanReturn' || k === 'loanGiven' || k === 'manualEndBalance') {
        out[k] = fromRecordAgorot(rec[k], recVer);
      } else if (k === 'incomeItems' || k === 'ongoingItems' || k === 'specialItems') {
        out[k] = convertSubItemsFromRecord(rec[k], recVer);
      } else if (k === 'bankCloseMeta') {
        out[k] = convertBankCloseMetaFromRecord(rec[k], recVer);
      } else {
        out[k] = clone(rec[k]);
      }
    }
    return out;
  }

  function stripEnvelopeToMonthRaw(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < MONTH_DATA_KEYS.length; i++) {
      var k = MONTH_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToLoan(rec) {
    var recVer = (rec && rec.schemaVersion !== undefined) ? rec.schemaVersion : SCHEMA_VERSION;
    var out = { id: rec.id };
    for (var i = 0; i < LOAN_DATA_KEYS.length; i++) {
      var k = LOAN_DATA_KEYS[i];
      if (rec[k] === undefined) continue;
      if (k === 'amount') {
        out[k] = Math.max(0, fromRecordAgorot(rec[k], recVer));
      } else {
        out[k] = clone(rec[k]);
      }
    }
    return out;
  }

  function stripEnvelopeToLoanRaw(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < LOAN_DATA_KEYS.length; i++) {
      var k = LOAN_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToNote(rec) {
    var recVer = (rec && rec.schemaVersion !== undefined) ? rec.schemaVersion : SCHEMA_VERSION;
    var out = { id: rec.id };
    for (var i = 0; i < NOTE_DATA_KEYS.length; i++) {
      var k = NOTE_DATA_KEYS[i];
      if (rec[k] === undefined) continue;
      if (k === 'amount') {
        out[k] = (rec[k] === '' || rec[k] == null) ? '' : Math.max(0, fromRecordAgorot(rec[k], recVer));
      } else {
        out[k] = clone(rec[k]);
      }
    }
    return out;
  }

  function stripEnvelopeToNoteRaw(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < NOTE_DATA_KEYS.length; i++) {
      var k = NOTE_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToRecurring(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < RECURRING_DATA_KEYS.length; i++) {
      var k = RECURRING_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToRecurringInstance(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < RECURRING_INSTANCE_DATA_KEYS.length; i++) {
      var k = RECURRING_INSTANCE_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  // ==================== PUBLIC API ====================
  function isLegacyBlobDoc(doc) {
    return !!(
      isPlainObject(doc) &&
      !isPlainObject(doc.mainMeta) &&
      isPlainObject(doc.mainData) &&
      Array.isArray(doc.mainData.v2Rows)
    );
  }

  function isV2MetaDoc(doc) {
    return !!(
      isPlainObject(doc) &&
      Number(doc.schemaVersion) === 2 &&
      isPlainObject(doc.mainMeta)
    );
  }

  function needsV3Migration(meta, collectionsMap) {
    if (isPlainObject(meta) && Number(meta.schemaVersion) < SCHEMA_VERSION) return true;
    if (isPlainObject(collectionsMap)) {
      for (var c = 0; c < RECORD_COLLECTIONS.length; c++) {
        var col = RECORD_COLLECTIONS[c];
        var arr = recordsInputToArray(collectionsMap[col]);
        for (var i = 0; i < arr.length; i++) {
          if (Number(arr[i].schemaVersion) < SCHEMA_VERSION) return true;
        }
      }
    }
    return false;
  }

  function applyMetaToPayload(targetPayload, metaDoc) {
    if (!isPlainObject(targetPayload) || !isPlainObject(metaDoc)) return;
    var recVer = Number(metaDoc.schemaVersion) >= 3 ? 3 : 2;
    var mm = isPlainObject(metaDoc.mainMeta) ? metaDoc.mainMeta : {};
    var gn = isPlainObject(metaDoc.generalNotes) ? metaDoc.generalNotes : {};
    if (!isPlainObject(targetPayload.mainData)) targetPayload.mainData = {};
    if (!isPlainObject(targetPayload.generalNotes)) targetPayload.generalNotes = {};
    var m = targetPayload.mainData;

    if (mm.v2StartBalance !== undefined && mm.v2StartBalance !== null && mm.v2StartBalance !== '' && isFinite(Number(mm.v2StartBalance))) {
      m.v2StartBalance = fromRecordAgorot(mm.v2StartBalance, recVer);
    }
    if (Array.isArray(mm.ongoingPresets) && mm.ongoingPresets.length >= 2) {
      m.ongoingPresets = convertPresetsFromRecord(mm.ongoingPresets, recVer);
    }
    if (typeof mm.v2LoansCollapsed === 'boolean') m.v2LoansCollapsed = mm.v2LoansCollapsed;
    if (typeof mm.v2InsightsCollapsed === 'boolean') m.v2InsightsCollapsed = mm.v2InsightsCollapsed;
    if (mm.v2SafetyCushion !== undefined && mm.v2SafetyCushion !== null && mm.v2SafetyCushion !== '' && isFinite(Number(mm.v2SafetyCushion))) {
      m.v2SafetyCushion = Math.max(0, fromRecordAgorot(mm.v2SafetyCushion, recVer));
    }
    if (mm.v2NovRoundingAdj === null) {
      m.v2NovRoundingAdj = null;
    } else if (mm.v2NovRoundingAdj !== undefined && mm.v2NovRoundingAdj !== '' && isFinite(Number(mm.v2NovRoundingAdj))) {
      m.v2NovRoundingAdj = fromRecordAgorot(mm.v2NovRoundingAdj, recVer);
    }
    if (typeof mm.lastModifiedAt === 'string') m.lastModifiedAt = mm.lastModifiedAt;

    if (typeof gn.freeText === 'string') targetPayload.generalNotes.freeText = gn.freeText;
    if (typeof gn.collapsed === 'boolean') targetPayload.generalNotes.collapsed = gn.collapsed;

    if (isPlainObject(metaDoc.aiSettings) && typeof metaDoc.aiSettings.model === 'string' && metaDoc.aiSettings.model.trim()) {
      targetPayload.aiSettings = { model: metaDoc.aiSettings.model.trim() };
    }
    if (Array.isArray(metaDoc.aiGoalHistory)) {
      targetPayload.aiGoalHistory = convertGoalHistoryFromRecord(metaDoc.aiGoalHistory.slice(0, CAPS.goalHistory), recVer);
    }
    if (metaDoc.aiInsightsCache === null || isPlainObject(metaDoc.aiInsightsCache)) {
      targetPayload.aiInsightsCache = clone(metaDoc.aiInsightsCache);
    }
    targetPayload.schemaVersion = SCHEMA_VERSION;
    targetPayload.moneyUnit = 'shekels';
    if (typeof metaDoc.updatedAt === 'string') targetPayload.updatedAt = metaDoc.updatedAt;
  }

  function payloadToRecords(payload, metaOpts) {
    var opts = isPlainObject(metaOpts) ? metaOpts : {};
    var src = isPlainObject(payload) ? payload : {};
    var srcMain = isPlainObject(src.mainData) ? src.mainData : {};
    var srcGn = isPlainObject(src.generalNotes) ? src.generalNotes : {};
    var isInputAg = detectPayloadIsAgorot(src, opts);

    var fallbackTs = cleanIso(
      opts.updatedAt || src.updatedAt || srcMain.lastModifiedAt,
      new Date().toISOString()
    );
    var deviceId = cleanDeviceId(opts.deviceId || src.syncClientId, 'local');
    var baseEnv = {
      rev: 1,
      updatedAt: fallbackTs,
      deviceId: deviceId,
      deletedAt: null,
      isInputAgorot: isInputAg
    };

    var usedMonthIds = {};
    var rawRows = Array.isArray(srcMain.v2Rows) ? srcMain.v2Rows.filter(isPlainObject).slice(0, CAPS.months) : [];
    var months = rawRows.map(function (row, idx) {
      var id = ensureUniqueId(deriveMonthId(row, idx), usedMonthIds);
      return buildMonthRecord(row, id, idx, baseEnv);
    });

    var usedLoanIds = {};
    var rawLoans = Array.isArray(srcMain.v2Loans) ? srcMain.v2Loans.filter(isPlainObject).slice(0, CAPS.loans) : [];
    var loans = rawLoans.map(function (loan, idx) {
      var id = ensureUniqueId(deriveLoanId(loan, idx), usedLoanIds);
      return buildLoanRecord(loan, id, idx, baseEnv);
    });

    var usedNoteIds = {};
    var rawNotes = Array.isArray(srcGn.items) ? srcGn.items.filter(isPlainObject).slice(0, CAPS.notes) : [];
    var notes = rawNotes.map(function (note, idx) {
      var id = ensureUniqueId(deriveNoteId(note, idx), usedNoteIds);
      return buildNoteRecord(note, id, idx, baseEnv);
    });

    var usedRecIds = {};
    var rawRecurring = Array.isArray(src.recurring) ? src.recurring.filter(isPlainObject).slice(0, CAPS.recurring) : [];
    var recurring = rawRecurring.map(function (item, idx) {
      var id = ensureUniqueId(deriveRecurringId(item, idx), usedRecIds);
      return buildRecurringRecord(item, id, idx, baseEnv);
    });

    var usedInstIds = {};
    var rawInstances = Array.isArray(src.recurringInstances) ? src.recurringInstances.filter(isPlainObject).slice(0, CAPS.recurringInstances) : [];
    var recurringInstances = rawInstances.map(function (inst, idx) {
      var id = ensureUniqueId(deriveRecurringInstanceId(inst, idx), usedInstIds);
      return buildRecurringInstanceRecord(inst, id, idx, baseEnv);
    });

    var meta = buildMetaFromSource(src, {
      updatedAt: fallbackTs,
      deviceId: deviceId,
      rev: opts.rev !== undefined ? opts.rev : src.rev,
      migratedAt: opts.migratedAt !== undefined ? opts.migratedAt : src.migratedAt,
      legacyBackupAt: opts.legacyBackupAt !== undefined ? opts.legacyBackupAt : src.legacyBackupAt,
      inputUnit: isInputAg ? 'agorot' : 'shekels'
    });

    return {
      meta: meta,
      months: months,
      loans: loans,
      notes: notes,
      recurring: recurring,
      recurringInstances: recurringInstances
    };
  }

  function sortActiveRecords(arr) {
    return arr.slice().sort(function (a, b) {
      var sa = (typeof a.sortIndex === 'number' && isFinite(a.sortIndex)) ? a.sortIndex : Infinity;
      var sb = (typeof b.sortIndex === 'number' && isFinite(b.sortIndex)) ? b.sortIndex : Infinity;
      if (sa !== sb) return sa - sb;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });
  }

  // Returns IN-MEMORY payload (schemaVersion: 3, moneyUnit: 'shekels', exact 2dp)
  function recordsToPayload(meta, months, loans, notes, recurring, recurringInstances) {
    var m = isPlainObject(meta) ? meta : {};
    var metaVer = Number(m.schemaVersion) >= 3 ? 3 : 2;
    var srcMainMeta = isPlainObject(m.mainMeta)
      ? m.mainMeta
      : (isPlainObject(m.mainData) ? m.mainData : {});
    var srcGn = isPlainObject(m.generalNotes) ? m.generalNotes : {};

    var activeMonths = sortActiveRecords(
      recordsInputToArray(months).filter(function (r) { return !isTombstoned(r); })
    );
    var activeLoans = sortActiveRecords(
      recordsInputToArray(loans).filter(function (r) { return !isTombstoned(r); })
    );
    var activeNotes = sortActiveRecords(
      recordsInputToArray(notes).filter(function (r) { return !isTombstoned(r); })
    );
    var activeRecurring = sortActiveRecords(
      recordsInputToArray(recurring).filter(function (r) { return !isTombstoned(r); })
    );
    var activeInstances = sortActiveRecords(
      recordsInputToArray(recurringInstances).filter(function (r) { return !isTombstoned(r); })
    );

    var novAdj;
    if (srcMainMeta.v2NovRoundingAdj === null) {
      novAdj = null;
    } else if (srcMainMeta.v2NovRoundingAdj !== undefined && srcMainMeta.v2NovRoundingAdj !== '' && isFinite(Number(srcMainMeta.v2NovRoundingAdj))) {
      novAdj = fromRecordAgorot(srcMainMeta.v2NovRoundingAdj, metaVer);
    } else {
      novAdj = 0;
    }

    var startBal = (srcMainMeta.v2StartBalance !== undefined && srcMainMeta.v2StartBalance !== null && srcMainMeta.v2StartBalance !== '' && isFinite(Number(srcMainMeta.v2StartBalance)))
      ? fromRecordAgorot(srcMainMeta.v2StartBalance, metaVer)
      : 5000;

    return {
      schemaVersion: SCHEMA_VERSION,
      moneyUnit: 'shekels',
      version: (typeof m.version === 'number' && isFinite(m.version) && m.version >= 0 && m.version <= 100)
        ? Math.round(m.version)
        : 3,
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : '',
      mainData: {
        v2StartBalance: startBal,
        ongoingPresets: convertPresetsFromRecord(srcMainMeta.ongoingPresets, metaVer),
        v2Rows: activeMonths.map(stripEnvelopeToMonth),
        v2Loans: activeLoans.map(stripEnvelopeToLoan),
        v2LoansCollapsed: !!srcMainMeta.v2LoansCollapsed,
        v2InsightsCollapsed: !!srcMainMeta.v2InsightsCollapsed,
        v2SafetyCushion: Math.max(0, fromRecordAgorot(srcMainMeta.v2SafetyCushion, metaVer)),
        v2NovRoundingAdj: novAdj,
        lastModifiedAt: typeof srcMainMeta.lastModifiedAt === 'string' ? srcMainMeta.lastModifiedAt : (typeof m.updatedAt === 'string' ? m.updatedAt : '')
      },
      generalNotes: {
        collapsed: !!srcGn.collapsed,
        freeText: cleanStr(srcGn.freeText, CAPS.freeText),
        items: activeNotes.map(stripEnvelopeToNote)
      },
      recurring: activeRecurring.map(stripEnvelopeToRecurring),
      recurringInstances: activeInstances.map(stripEnvelopeToRecurringInstance),
      aiSettings: cleanAiSettings(m.aiSettings),
      aiGoalHistory: convertGoalHistoryFromRecord(m.aiGoalHistory, metaVer),
      aiInsightsCache: (m.aiInsightsCache === null || m.aiInsightsCache === undefined)
        ? null
        : (isPlainObject(m.aiInsightsCache) ? clone(m.aiInsightsCache) : null),
      aiUsage: cleanAiUsage(m.aiUsage)
    };
  }

  // Returns STORAGE payload (schemaVersion: 3, moneyUnit: 'agorot', ALL money fields as integer agorot)
  function recordsToStoragePayload(meta, months, loans, notes, recurring, recurringInstances, trashOverride) {
    var m = normalizeMetaToV3(isPlainObject(meta) ? meta : {});
    var srcMainMeta = m.mainMeta;
    var srcGn = m.generalNotes;

    var allMonths = recordsInputToArray(months).map(function (r) { return normalizeRecordToV3('months', r); }).filter(Boolean);
    var allLoans = recordsInputToArray(loans).map(function (r) { return normalizeRecordToV3('loans', r); }).filter(Boolean);
    var allNotes = recordsInputToArray(notes).map(function (r) { return normalizeRecordToV3('notes', r); }).filter(Boolean);
    var allRecurring = recordsInputToArray(recurring).map(function (r) { return normalizeRecordToV3('recurring', r); }).filter(Boolean);
    var allInstances = recordsInputToArray(recurringInstances).map(function (r) { return normalizeRecordToV3('recurringInstances', r); }).filter(Boolean);

    var activeMonths = sortActiveRecords(allMonths.filter(function (r) { return !isTombstoned(r); }));
    var activeLoans = sortActiveRecords(allLoans.filter(function (r) { return !isTombstoned(r); }));
    var activeNotes = sortActiveRecords(allNotes.filter(function (r) { return !isTombstoned(r); }));
    var activeRecurring = sortActiveRecords(allRecurring.filter(function (r) { return !isTombstoned(r); }));
    var activeInstances = sortActiveRecords(allInstances.filter(function (r) { return !isTombstoned(r); }));

    var trashObj = isPlainObject(trashOverride)
      ? {
          months: recordsInputToArray(trashOverride.months).map(function (r) { return normalizeRecordToV3('months', r); }).filter(Boolean),
          loans: recordsInputToArray(trashOverride.loans).map(function (r) { return normalizeRecordToV3('loans', r); }).filter(Boolean),
          notes: recordsInputToArray(trashOverride.notes).map(function (r) { return normalizeRecordToV3('notes', r); }).filter(Boolean),
          recurring: recordsInputToArray(trashOverride.recurring).map(function (r) { return normalizeRecordToV3('recurring', r); }).filter(Boolean),
          recurringInstances: recordsInputToArray(trashOverride.recurringInstances).map(function (r) { return normalizeRecordToV3('recurringInstances', r); }).filter(Boolean)
        }
      : {
          months: allMonths.filter(isTombstoned),
          loans: allLoans.filter(isTombstoned),
          notes: allNotes.filter(isTombstoned),
          recurring: allRecurring.filter(isTombstoned),
          recurringInstances: allInstances.filter(isTombstoned)
        };

    return {
      schemaVersion: SCHEMA_VERSION,
      moneyUnit: 'agorot',
      version: m.version,
      updatedAt: m.updatedAt,
      mainData: {
        v2StartBalance: srcMainMeta.v2StartBalance,
        ongoingPresets: clone(srcMainMeta.ongoingPresets),
        v2Rows: activeMonths.map(stripEnvelopeToMonthRaw),
        v2Loans: activeLoans.map(stripEnvelopeToLoanRaw),
        v2LoansCollapsed: !!srcMainMeta.v2LoansCollapsed,
        v2InsightsCollapsed: !!srcMainMeta.v2InsightsCollapsed,
        v2SafetyCushion: srcMainMeta.v2SafetyCushion,
        v2NovRoundingAdj: srcMainMeta.v2NovRoundingAdj,
        lastModifiedAt: srcMainMeta.lastModifiedAt
      },
      generalNotes: {
        collapsed: !!srcGn.collapsed,
        freeText: srcGn.freeText,
        items: activeNotes.map(stripEnvelopeToNoteRaw)
      },
      recurring: activeRecurring.map(stripEnvelopeToRecurring),
      recurringInstances: activeInstances.map(stripEnvelopeToRecurringInstance),
      aiSettings: clone(m.aiSettings),
      aiGoalHistory: clone(m.aiGoalHistory),
      aiInsightsCache: clone(m.aiInsightsCache),
      aiUsage: clone(m.aiUsage),
      trash: trashObj
    };
  }

  function formatTrashItemLabel(collection, rec) {
    if (!isPlainObject(rec)) return 'פריט';
    var recIsAg = Number(rec.schemaVersion) >= 3;
    if (collection === 'months') {
      var m = typeof rec.month === 'string' ? rec.month.trim() : '';
      return m || 'חודש ללא שם';
    }
    if (collection === 'loans') {
      var dir = rec.direction === 'borrowed' ? 'הלוואה שלקחתי' : 'הלוואה שנתתי';
      var note = typeof rec.note === 'string' ? rec.note.trim() : '';
      var loanAg = Math.max(0, toStoredAgorot(rec.amount, recIsAg, 0));
      var amtStr = Money.formatAgorot(loanAg);
      return (note ? (note + ' · ') : (dir + ' · ')) + amtStr;
    }
    if (collection === 'notes') {
      var kindLbl = rec.kind === 'income' ? 'הכנסה אפשרית' : (rec.kind === 'expense' ? 'הוצאה אפשרית' : 'הערה');
      var txt = typeof rec.text === 'string' ? rec.text.trim() : '';
      var hasAmt = rec.amount !== '' && rec.amount != null && isFinite(Number(rec.amount));
      var amtPart = hasAmt ? (' · ' + Money.formatAgorot(Math.max(0, toStoredAgorot(rec.amount, recIsAg, 0)))) : '';
      return (txt || kindLbl) + amtPart;
    }
    if (collection === 'recurring') {
      var rName = typeof rec.name === 'string' ? rec.name.trim() : '';
      var rKind = rec.kind === 'income' ? 'הכנסה קבועה' : 'הוצאה קבועה';
      var rAmt = Money.formatAgorot(Math.max(0, coerceStoredAgorotInt(rec.amountAgorot, 0)));
      return (rName || rKind) + ' · ' + rAmt;
    }
    if (collection === 'recurringInstances') {
      var dateLbl = typeof rec.occurrenceDate === 'string' ? rec.occurrenceDate : '';
      var statusLbl = rec.status === 'paid' ? 'שולם' : (rec.status === 'skipped' ? 'דולג' : 'ממתין');
      var instAmt = (rec.amountAgorot !== null && rec.amountAgorot !== undefined && isFinite(Number(rec.amountAgorot)))
        ? (' · ' + Money.formatAgorot(Math.max(0, coerceStoredAgorotInt(rec.amountAgorot, 0))))
        : '';
      return (rec.templateId || 'מופע') + (dateLbl ? (' (' + dateLbl + ')') : '') + ' · ' + statusLbl + instAmt;
    }
    return rec.id || 'פריט';
  }

  function trashFromRecords(months, loans, notes, recurring, recurringInstances) {
    var cols = [
      { name: 'months', list: recordsInputToArray(months).filter(isTombstoned) },
      { name: 'loans', list: recordsInputToArray(loans).filter(isTombstoned) },
      { name: 'notes', list: recordsInputToArray(notes).filter(isTombstoned) },
      { name: 'recurring', list: recordsInputToArray(recurring).filter(isTombstoned) },
      { name: 'recurringInstances', list: recordsInputToArray(recurringInstances).filter(isTombstoned) }
    ];
    var result = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [], all: [] };
    for (var c = 0; c < cols.length; c++) {
      var colName = cols[c].name;
      var items = cols[c].list;
      for (var i = 0; i < items.length; i++) {
        var r = items[i];
        result[colName].push(r);
        result.all.push({
          collection: colName,
          id: r.id,
          record: r,
          deletedAt: r.deletedAt,
          conflictOf: (typeof r.conflictOf === 'string' && r.conflictOf) ? r.conflictOf : null,
          label: formatTrashItemLabel(colName, r)
        });
      }
    }
    result.all.sort(function (a, b) {
      if (a.deletedAt > b.deletedAt) return -1;
      if (a.deletedAt < b.deletedAt) return 1;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });
    return result;
  }

  function restoreTrashRecord(record, opts) {
    var o = isPlainObject(opts) ? opts : {};
    if (!isPlainObject(record)) return null;
    var next = clone(record);
    next.schemaVersion = SCHEMA_VERSION;
    next.deletedAt = null;
    delete next.conflictOf;
    delete next.conflictAt;
    next.rev = cleanRev(record.rev, 1) + 1;
    next.updatedAt = cleanIso(o.now, new Date().toISOString());
    next.deviceId = cleanDeviceId(o.deviceId, record.deviceId);
    if (typeof o.sortIndex === 'number' && isFinite(o.sortIndex) && o.sortIndex >= 0) {
      next.sortIndex = Math.floor(o.sortIndex);
    } else if (typeof next.sortIndex !== 'number' || !isFinite(next.sortIndex) || next.sortIndex < 0) {
      next.sortIndex = 0;
    }
    return next;
  }

  function sanitizeTrashCollection(rawList, collectionName, fallbackTs, deviceId, defaultIsAgorot) {
    if (!Array.isArray(rawList)) return [];
    var out = [];
    var seen = {};
    for (var i = 0; i < rawList.length; i++) {
      var item = rawList[i];
      if (!isPlainObject(item)) continue;
      var itemIsAg = item.schemaVersion !== undefined
        ? (Number(item.schemaVersion) >= 3)
        : !!defaultIsAgorot;
      var env = {
        rev: cleanRev(item.rev, 1),
        updatedAt: cleanIso(item.updatedAt, fallbackTs),
        deviceId: cleanDeviceId(item.deviceId, deviceId),
        deletedAt: isTombstoned(item) ? cleanIso(item.deletedAt, fallbackTs) : fallbackTs,
        isInputAgorot: itemIsAg
      };
      var rec;
      var id;
      var sortIdx = item.sortIndex != null ? item.sortIndex : i;
      if (collectionName === 'months') {
        id = ensureUniqueId(deriveMonthId(item, i), seen);
        rec = buildMonthRecord(item, id, sortIdx, env);
      } else if (collectionName === 'loans') {
        id = ensureUniqueId(deriveLoanId(item, i), seen);
        rec = buildLoanRecord(item, id, sortIdx, env);
      } else if (collectionName === 'notes') {
        id = ensureUniqueId(deriveNoteId(item, i), seen);
        rec = buildNoteRecord(item, id, sortIdx, env);
      } else if (collectionName === 'recurring') {
        id = ensureUniqueId(deriveRecurringId(item, i), seen);
        rec = buildRecurringRecord(item, id, sortIdx, env);
      } else {
        id = ensureUniqueId(deriveRecurringInstanceId(item, i), seen);
        rec = buildRecurringInstanceRecord(item, id, sortIdx, env);
      }
      out.push(rec);
    }
    return out;
  }

  function migratePayload(raw, metaOpts) {
    try {
      if (!isPlainObject(raw)) return null;
      var opts = isPlainObject(metaOpts) ? metaOpts : {};
      var fallbackTs;
      var deviceId;
      var records;
      var rawTrash = isPlainObject(raw.trash) ? raw.trash : null;
      var rawTrashDefaultAg = false;

      // Case 1: Records bundle { schemaVersion: 2|3, meta, months, loans, notes, recurring?, recurringInstances? }
      if (isPlainObject(raw.meta) && (Array.isArray(raw.months) || isPlainObject(raw.months))) {
        fallbackTs = cleanIso(opts.updatedAt || raw.meta.updatedAt, new Date().toISOString());
        deviceId = cleanDeviceId(opts.deviceId || raw.meta.deviceId, 'local');
        var rawMetaNorm = normalizeMetaToV3(raw.meta, {
          updatedAt: fallbackTs,
          deviceId: deviceId,
          rev: opts.rev !== undefined ? opts.rev : raw.meta.rev,
          migratedAt: opts.migratedAt !== undefined ? opts.migratedAt : raw.meta.migratedAt,
          legacyBackupAt: opts.legacyBackupAt !== undefined ? opts.legacyBackupAt : raw.meta.legacyBackupAt
        });
        rawTrashDefaultAg = Number(raw.meta.schemaVersion) >= 3;
        var normActive = function (col, list) {
          var arr = recordsInputToArray(list).filter(function (r) { return !isTombstoned(r); });
          var out = [];
          var seen = {};
          for (var i = 0; i < arr.length; i++) {
            var r = normalizeRecordToV3(col, arr[i], { updatedAt: fallbackTs, deviceId: deviceId });
            if (!r) continue;
            r.id = ensureUniqueId(r.id, seen);
            out.push(r);
          }
          return sortActiveRecords(out);
        };
        records = {
          meta: rawMetaNorm,
          months: normActive('months', raw.months),
          loans: normActive('loans', raw.loans),
          notes: normActive('notes', raw.notes),
          recurring: normActive('recurring', raw.recurring),
          recurringInstances: normActive('recurringInstances', raw.recurringInstances)
        };
        var bundleTrash = trashFromRecords(raw.months, raw.loans, raw.notes, raw.recurring, raw.recurringInstances);
        if (!rawTrash && bundleTrash.all.length > 0) {
          rawTrash = {
            months: bundleTrash.months,
            loans: bundleTrash.loans,
            notes: bundleTrash.notes,
            recurring: bundleTrash.recurring,
            recurringInstances: bundleTrash.recurringInstances
          };
        }
      } else {
        // Case 2: Export wrapper { schemaVersion, payload: { mainData: ... }, trash? }
        // Case 3: Top-level payload (legacy blob OR v2/v3 export { mainData: ..., trash? })
        var sourcePayload = (isPlainObject(raw.payload) && isPlainObject(raw.payload.mainData) && Array.isArray(raw.payload.mainData.v2Rows))
          ? raw.payload
          : raw;
        if (!isPlainObject(sourcePayload.mainData) || !Array.isArray(sourcePayload.mainData.v2Rows)) {
          return null;
        }
        var inputIsAg = detectPayloadIsAgorot(sourcePayload, opts);
        rawTrashDefaultAg = inputIsAg;
        fallbackTs = cleanIso(
          opts.updatedAt || sourcePayload.updatedAt || raw.updatedAt || sourcePayload.mainData.lastModifiedAt,
          new Date().toISOString()
        );
        deviceId = cleanDeviceId(opts.deviceId || sourcePayload.syncClientId || raw.syncClientId, 'local');
        records = payloadToRecords(sourcePayload, {
          updatedAt: fallbackTs,
          deviceId: deviceId,
          rev: opts.rev !== undefined ? opts.rev : sourcePayload.rev,
          migratedAt: opts.migratedAt !== undefined ? opts.migratedAt : sourcePayload.migratedAt,
          legacyBackupAt: opts.legacyBackupAt !== undefined ? opts.legacyBackupAt : sourcePayload.legacyBackupAt,
          inputUnit: inputIsAg ? 'agorot' : 'shekels'
        });
      }

      var trashMonths = rawTrash ? sanitizeTrashCollection(rawTrash.months, 'months', fallbackTs, deviceId, rawTrashDefaultAg) : [];
      var trashLoans = rawTrash ? sanitizeTrashCollection(rawTrash.loans, 'loans', fallbackTs, deviceId, rawTrashDefaultAg) : [];
      var trashNotes = rawTrash ? sanitizeTrashCollection(rawTrash.notes, 'notes', fallbackTs, deviceId, rawTrashDefaultAg) : [];
      var trashRecurring = rawTrash ? sanitizeTrashCollection(rawTrash.recurring, 'recurring', fallbackTs, deviceId, rawTrashDefaultAg) : [];
      var trashInstances = rawTrash ? sanitizeTrashCollection(rawTrash.recurringInstances, 'recurringInstances', fallbackTs, deviceId, rawTrashDefaultAg) : [];

      var payload = recordsToPayload(
        records.meta,
        records.months,
        records.loans,
        records.notes,
        records.recurring,
        records.recurringInstances
      );
      var trash = trashFromRecords(trashMonths, trashLoans, trashNotes, trashRecurring, trashInstances);
      var storagePayload = recordsToStoragePayload(
        records.meta,
        records.months,
        records.loans,
        records.notes,
        records.recurring,
        records.recurringInstances,
        {
          months: trash.months,
          loans: trash.loans,
          notes: trash.notes,
          recurring: trash.recurring,
          recurringInstances: trash.recurringInstances
        }
      );

      return {
        schemaVersion: SCHEMA_VERSION,
        payload: payload,
        storagePayload: storagePayload,
        records: records,
        trash: trash
      };
    } catch (e) {
      return null;
    }
  }

  // ==================== CONTENT SIGNATURES & DIFF ====================
  function stripKeys(obj, ignoreMap) {
    if (!isPlainObject(obj)) return obj;
    var out = {};
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (ignoreMap[k]) continue;
      if (obj[k] !== undefined) out[k] = obj[k];
    }
    return out;
  }

  function recordContentSignature(record) {
    if (!isPlainObject(record)) return 'null';
    return stableStringify(stripKeys(record, ENVELOPE_IGNORE_FOR_CONTENT));
  }

  // Data-only signature ignoring envelope, deletedAt, and sortIndex (used by legacy overwrite merge)
  function recordDataOnlySignature(record) {
    if (!isPlainObject(record)) return 'null';
    var copy = stripKeys(record, ENVELOPE_IGNORE_FOR_CONTENT);
    delete copy.deletedAt;
    delete copy.sortIndex;
    delete copy.conflictOf;
    delete copy.conflictAt;
    return stableStringify(copy);
  }

  /*
   * Ignores mainMeta.lastModifiedAt so editing a single month row (which updates lastModifiedAt)
   * does NOT trigger a redundant write to users/{uid}/budget/main.
   */
  function metaContentSignature(meta) {
    if (!isPlainObject(meta)) return 'null';
    var copy = stripKeys(meta, META_IGNORE_FOR_CONTENT);
    if (isPlainObject(copy.mainMeta)) {
      var mm = clone(copy.mainMeta);
      delete mm.lastModifiedAt;
      copy.mainMeta = mm;
    }
    return stableStringify(copy);
  }

  function diffRecords(prevSynced, next, opts) {
    var o = isPlainObject(opts) ? opts : {};
    var now = cleanIso(o.now, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId, 'local');

    var prevMap = recordsInputToMap(prevSynced);
    var nextArr = recordsInputToArray(next).filter(function (r) { return !isTombstoned(r); });
    var seenNext = {};
    var upserts = [];
    var tombstones = [];

    for (var i = 0; i < nextArr.length; i++) {
      var rec = nextArr[i];
      if (!rec || !rec.id) continue;
      seenNext[rec.id] = true;
      var prev = prevMap[rec.id];

      if (!prev) {
        var fresh = clone(rec);
        fresh.schemaVersion = SCHEMA_VERSION;
        fresh.deletedAt = null;
        fresh.rev = cleanRev(rec.rev, 1);
        fresh.updatedAt = now;
        fresh.deviceId = deviceId;
        upserts.push(fresh);
        continue;
      }

      if (isTombstoned(prev)) {
        var revived = clone(rec);
        revived.schemaVersion = SCHEMA_VERSION;
        revived.deletedAt = null;
        delete revived.conflictOf;
        delete revived.conflictAt;
        revived.rev = cleanRev(prev.rev, 1) + 1;
        revived.updatedAt = now;
        revived.deviceId = deviceId;
        upserts.push(revived);
        continue;
      }

      var candidate = clone(rec);
      candidate.schemaVersion = SCHEMA_VERSION;
      candidate.deletedAt = null;
      if (recordContentSignature(prev) !== recordContentSignature(candidate)) {
        candidate.rev = cleanRev(prev.rev, 1) + 1;
        candidate.updatedAt = now;
        candidate.deviceId = deviceId;
        upserts.push(candidate);
      }
    }

    var prevIds = Object.keys(prevMap);
    for (var j = 0; j < prevIds.length; j++) {
      var pid = prevIds[j];
      if (seenNext[pid]) continue;
      var prevRec = prevMap[pid];
      if (isTombstoned(prevRec)) continue;
      var tomb = clone(prevRec);
      tomb.schemaVersion = SCHEMA_VERSION;
      tomb.deletedAt = now;
      tomb.rev = cleanRev(prevRec.rev, 1) + 1;
      tomb.updatedAt = now;
      tomb.deviceId = deviceId;
      tombstones.push(tomb);
    }

    return { upserts: upserts, tombstones: tombstones };
  }

  function diffAllRecords(prevBundle, nextBundle, opts) {
    var o = isPlainObject(opts) ? opts : {};
    var now = cleanIso(o.now, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId, 'local');
    var prev = isPlainObject(prevBundle) ? prevBundle : {};
    var next = isPlainObject(nextBundle) ? nextBundle : {};

    var months = diffRecords(prev.months, next.months, { now: now, deviceId: deviceId });
    var loans = diffRecords(prev.loans, next.loans, { now: now, deviceId: deviceId });
    var notes = diffRecords(prev.notes, next.notes, { now: now, deviceId: deviceId });
    var recurring = diffRecords(prev.recurring, next.recurring, { now: now, deviceId: deviceId });
    var recurringInstances = diffRecords(prev.recurringInstances, next.recurringInstances, { now: now, deviceId: deviceId });

    var prevMeta = isPlainObject(prev.meta) ? prev.meta : null;
    var nextMetaSrc = isPlainObject(next.meta) ? next.meta : null;
    var metaChanged = false;
    var nextMeta = null;

    if (nextMetaSrc) {
      if (!prevMeta || metaContentSignature(prevMeta) !== metaContentSignature(nextMetaSrc)) {
        metaChanged = true;
        nextMeta = clone(nextMetaSrc);
        nextMeta.schemaVersion = SCHEMA_VERSION;
        nextMeta.rev = prevMeta ? (cleanRev(prevMeta.rev, 1) + 1) : cleanRev(nextMetaSrc.rev, 1);
        nextMeta.updatedAt = now;
        nextMeta.deviceId = deviceId;
        if (prevMeta) {
          if (nextMeta.migratedAt == null && prevMeta.migratedAt != null) nextMeta.migratedAt = prevMeta.migratedAt;
          if (nextMeta.legacyBackupAt == null && prevMeta.legacyBackupAt != null) nextMeta.legacyBackupAt = prevMeta.legacyBackupAt;
        }
      } else {
        nextMeta = clone(prevMeta);
      }
    }

    var totalOps =
      (metaChanged ? 1 : 0) +
      months.upserts.length + months.tombstones.length +
      loans.upserts.length + loans.tombstones.length +
      notes.upserts.length + notes.tombstones.length +
      recurring.upserts.length + recurring.tombstones.length +
      recurringInstances.upserts.length + recurringInstances.tombstones.length;

    return {
      metaChanged: metaChanged,
      nextMeta: nextMeta,
      months: months,
      loans: loans,
      notes: notes,
      recurring: recurring,
      recurringInstances: recurringInstances,
      totalOps: totalOps
    };
  }

  // ==================== 3-WAY CONFLICT MERGE ====================
  function parseTs(iso) {
    if (typeof iso !== 'string' || !iso) return 0;
    var t = Date.parse(iso);
    return isFinite(t) ? t : 0;
  }

  function buildConflictCopy(loser, winnerId, now, deviceId) {
    var copy = clone(loser);
    var hash = fnv1aHex(stableStringify(loser) + '|' + now);
    var prefix = 'conflict-' + sanitizeDocId(winnerId, 'rec') + '-';
    var maxPrefix = CAPS.docId - hash.length;
    if (prefix.length > maxPrefix) prefix = prefix.slice(0, maxPrefix);
    copy.id = prefix + hash;
    copy.schemaVersion = SCHEMA_VERSION;
    copy.rev = 1;
    copy.deletedAt = now;
    copy.conflictOf = sanitizeDocId(winnerId, 'rec');
    copy.conflictAt = now;
    copy.updatedAt = now;
    copy.deviceId = deviceId;
    return copy;
  }

  function mergeRemoteRecord(local, remote, baseline, opts) {
    var o = isPlainObject(opts) ? opts : {};
    var now = cleanIso(o.now, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId, 'local');

    if (remote == null) {
      if (local == null) {
        return { action: 'ignore', winner: null, conflict: false, loser: null, conflictCopy: null };
      }
      var localUnchangedForDel = (baseline == null) ||
        (recordContentSignature(local) === recordContentSignature(baseline));
      if (localUnchangedForDel) {
        return { action: 'delete', winner: null, conflict: false, loser: null, conflictCopy: null };
      }
      return { action: 'keep_local', winner: clone(local), conflict: false, loser: null, conflictCopy: null };
    }

    if (baseline != null && (Number(remote.rev) || 0) <= (Number(baseline.rev) || 0)) {
      return { action: 'ignore', winner: local ? clone(local) : null, conflict: false, loser: null, conflictCopy: null };
    }

    if (local != null && recordContentSignature(local) === recordContentSignature(remote)) {
      return { action: 'take_remote', winner: clone(remote), conflict: false, loser: null, conflictCopy: null };
    }

    var localUnchanged =
      (baseline == null && local == null) ||
      (baseline != null && local != null && recordContentSignature(local) === recordContentSignature(baseline)) ||
      (baseline != null && isTombstoned(baseline) && local == null);

    if (localUnchanged) {
      return { action: 'take_remote', winner: clone(remote), conflict: false, loser: null, conflictCopy: null };
    }

    var remoteTs = parseTs(remote.updatedAt);
    var localTs = parseTs(local ? local.updatedAt : '');

    if (remoteTs >= localTs) {
      var localCopy = local ? buildConflictCopy(local, remote.id, now, deviceId) : null;
      return {
        action: 'conflict_remote_wins',
        winner: clone(remote),
        conflict: true,
        loser: local ? clone(local) : null,
        conflictCopy: localCopy
      };
    }

    var winnerLocal = clone(local);
    winnerLocal.rev = Math.max(cleanRev(local.rev, 1), cleanRev(remote.rev, 1)) + 1;
    winnerLocal.updatedAt = now;
    winnerLocal.deviceId = deviceId;
    var remoteCopy = buildConflictCopy(remote, local.id, now, deviceId);
    return {
      action: 'conflict_local_wins',
      winner: winnerLocal,
      conflict: true,
      loser: clone(remote),
      conflictCopy: remoteCopy
    };
  }

  function mergeRemoteMeta(localMeta, remoteMeta, baselineMeta, opts) {
    var o = isPlainObject(opts) ? opts : {};
    var now = cleanIso(o.now, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId, 'local');

    if (!isPlainObject(remoteMeta)) {
      return { action: 'ignore', winner: localMeta ? clone(localMeta) : null, conflict: false, loser: null };
    }
    if (isPlainObject(baselineMeta) && (Number(remoteMeta.rev) || 0) <= (Number(baselineMeta.rev) || 0)) {
      return { action: 'ignore', winner: localMeta ? clone(localMeta) : null, conflict: false, loser: null };
    }
    if (isPlainObject(localMeta) && metaContentSignature(localMeta) === metaContentSignature(remoteMeta)) {
      return { action: 'take_remote', winner: clone(remoteMeta), conflict: false, loser: null };
    }
    var localUnchanged =
      (!isPlainObject(baselineMeta) && !isPlainObject(localMeta)) ||
      (isPlainObject(baselineMeta) && isPlainObject(localMeta) && metaContentSignature(localMeta) === metaContentSignature(baselineMeta));
    if (localUnchanged) {
      return { action: 'take_remote', winner: clone(remoteMeta), conflict: false, loser: null };
    }
    var remoteTs = parseTs(remoteMeta.updatedAt);
    var localTs = parseTs(localMeta ? localMeta.updatedAt : '');
    if (remoteTs >= localTs) {
      return { action: 'conflict_remote_wins', winner: clone(remoteMeta), conflict: true, loser: clone(localMeta) };
    }
    var winnerLocal = clone(localMeta);
    winnerLocal.rev = Math.max(cleanRev(localMeta.rev, 1), cleanRev(remoteMeta.rev, 1)) + 1;
    winnerLocal.updatedAt = now;
    winnerLocal.deviceId = deviceId;
    return { action: 'conflict_local_wins', winner: winnerLocal, conflict: true, loser: clone(remoteMeta) };
  }

  // ==================== LATE LEGACY OVERWRITE MERGE ====================
  function mergeLegacyOverwrite(existingBundle, legacyRaw, opts) {
    var o = isPlainObject(opts) ? opts : {};
    var now = cleanIso(o.now, new Date().toISOString());
    var deviceId = cleanDeviceId(o.deviceId, 'local');
    var existing = isPlainObject(existingBundle) ? existingBundle : {};
    var legacyTsStr = cleanIso(
      (legacyRaw && legacyRaw.mainData && legacyRaw.mainData.lastModifiedAt) ||
      (legacyRaw && legacyRaw.updatedAt),
      now
    );
    var legacyTs = parseTs(legacyTsStr);

    var legacyRecs = payloadToRecords(legacyRaw, {
      updatedAt: legacyTsStr,
      deviceId: deviceId,
      migratedAt: now,
      legacyBackupAt: o.legacyBackupAt || now,
      inputUnit: 'shekels'
    });

    var upsertsByCol = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [] };
    var conflictCopiesByCol = { months: [], loans: [], notes: [], recurring: [], recurringInstances: [] };
    var colNames = ['months', 'loans', 'notes'];

    for (var c = 0; c < colNames.length; c++) {
      var col = colNames[c];
      var existingMap = recordsInputToMap(existing[col]);
      var incomingList = legacyRecs[col];

      for (var i = 0; i < incomingList.length; i++) {
        var inc = incomingList[i];
        var ex = existingMap[inc.id];

        if (!ex) {
          var added = clone(inc);
          added.rev = 1;
          added.deletedAt = null;
          added.updatedAt = legacyTsStr;
          added.deviceId = deviceId;
          upsertsByCol[col].push(added);
          continue;
        }

        if (isTombstoned(ex)) {
          var tombTs = parseTs(ex.deletedAt);
          if (recordDataOnlySignature(inc) !== recordDataOnlySignature(ex) && legacyTs > tombTs) {
            var resurrected = clone(inc);
            resurrected.deletedAt = null;
            resurrected.rev = cleanRev(ex.rev, 1) + 1;
            resurrected.updatedAt = legacyTsStr;
            resurrected.deviceId = deviceId;
            upsertsByCol[col].push(resurrected);
          }
          continue;
        }

        if (recordContentSignature(ex) === recordContentSignature(inc)) {
          continue;
        }

        var exTs = parseTs(ex.updatedAt);
        if (legacyTs > exTs) {
          var winLegacy = clone(inc);
          winLegacy.rev = cleanRev(ex.rev, 1) + 1;
          winLegacy.updatedAt = legacyTsStr;
          winLegacy.deviceId = deviceId;
          winLegacy.deletedAt = null;
          upsertsByCol[col].push(winLegacy);
          conflictCopiesByCol[col].push(buildConflictCopy(ex, ex.id, now, deviceId));
        } else {
          conflictCopiesByCol[col].push(buildConflictCopy(inc, ex.id, now, deviceId));
        }
      }
    }

    var baseMeta = isPlainObject(existing.meta) ? existing.meta : {};
    var mergedMeta = clone(legacyRecs.meta);
    var baseMetaTs = parseTs(baseMeta.updatedAt);
    if (isPlainObject(baseMeta.mainMeta) && baseMetaTs >= legacyTs) {
      mergedMeta = normalizeMetaToV3(baseMeta);
    }
    mergedMeta.schemaVersion = SCHEMA_VERSION;
    mergedMeta.rev = cleanRev(baseMeta.rev, 1) + 1;
    mergedMeta.updatedAt = now;
    mergedMeta.deviceId = deviceId;
    mergedMeta.migratedAt = now;
    mergedMeta.legacyBackupAt = o.legacyBackupAt || baseMeta.legacyBackupAt || now;

    return {
      upsertsByCol: upsertsByCol,
      conflictCopiesByCol: conflictCopiesByCol,
      mergedMeta: mergedMeta
    };
  }

  var BudgetSchema = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    RECORD_COLLECTIONS: RECORD_COLLECTIONS,
    CAPS: CAPS,
    clone: clone,
    stableStringify: stableStringify,
    fnv1aHex: fnv1aHex,
    sanitizeDocId: sanitizeDocId,
    isTombstoned: isTombstoned,
    isLegacyBlobDoc: isLegacyBlobDoc,
    isV2MetaDoc: isV2MetaDoc,
    needsV3Migration: needsV3Migration,
    normalizeMetaToV3: normalizeMetaToV3,
    normalizeRecordToV3: normalizeRecordToV3,
    applyMetaToPayload: applyMetaToPayload,
    payloadToRecords: payloadToRecords,
    recordsToPayload: recordsToPayload,
    recordsToStoragePayload: recordsToStoragePayload,
    trashFromRecords: trashFromRecords,
    restoreTrashRecord: restoreTrashRecord,
    formatTrashItemLabel: formatTrashItemLabel,
    migratePayload: migratePayload,
    recordContentSignature: recordContentSignature,
    recordDataOnlySignature: recordDataOnlySignature,
    metaContentSignature: metaContentSignature,
    diffRecords: diffRecords,
    diffAllRecords: diffAllRecords,
    mergeRemoteRecord: mergeRemoteRecord,
    mergeRemoteMeta: mergeRemoteMeta,
    mergeLegacyOverwrite: mergeLegacyOverwrite,
    stripEnvelopeToMonth: stripEnvelopeToMonth,
    stripEnvelopeToLoan: stripEnvelopeToLoan,
    stripEnvelopeToNote: stripEnvelopeToNote,
    stripEnvelopeToRecurring: stripEnvelopeToRecurring,
    stripEnvelopeToRecurringInstance: stripEnvelopeToRecurringInstance,
    recordsInputToMap: recordsInputToMap,
    deriveRecurringId: deriveRecurringId,
    deriveRecurringInstanceId: deriveRecurringInstanceId
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BudgetSchema;
  }
  if (root) {
    root.BudgetSchema = BudgetSchema;
    if (root.BudgetApp) {
      root.BudgetApp.Schema = BudgetSchema;
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

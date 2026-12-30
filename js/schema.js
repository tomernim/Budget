/*
 * Pure schema, migration, diff, and 3-way conflict merge module for Budget.
 * No DOM, no Firebase, no localStorage dependencies.
 * Loadable both as a plain browser script (before js/core.js) and in Node via CommonJS.
 *
 * Deterministic ID derivation:
 *   - Months: preserve valid row.id; otherwise "month-<index>-<fnv1aHex(monthLabel + '|' + index)>".
 *   - Loans:  preserve valid loan.id; otherwise "loan-<index>-<fnv1aHex(direction|amount|giveMonthId|returnMonthId|note)>".
 *   - Notes:  preserve valid item.id; otherwise "note-<index>-<fnv1aHex(kind|amount|text)>".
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
 *   - Active records missing from existing collections are inserted.
 *   - Active records with differing content follow newer timestamp wins (loser preserved in trash).
 *   - Tombstoned records are NOT resurrected unless legacy data content differs from the tombstoned
 *     record AND legacyLastModified > existing.deletedAt.
 */
(function (root) {
  'use strict';

  var SCHEMA_VERSION = 2;

  var DEFAULT_ONGOING_PRESETS = [
    { label: 'בסיסי', amount: 1600 },
    { label: 'מורחב', amount: 3200 }
  ];

  var DEFAULT_MODEL = 'gemini-helium';

  var CAPS = {
    months: 600,
    loans: 500,
    notes: 500,
    presets: 20,
    goalHistory: 50,
    freeText: 50000,
    docId: 120,
    monthLabel: 120,
    comment: 10000,
    subItems: 200,
    loanNote: 1000,
    noteText: 5000,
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

  var ENVELOPE_KEYS = [
    'id',
    'schemaVersion',
    'rev',
    'updatedAt',
    'deviceId',
    'deletedAt',
    'sortIndex',
    'conflictOf',
    'conflictAt'
  ];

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

  // ==================== PURE HELPERS ====================
  function isPlainObject(val) {
    return !!(val && typeof val === 'object' && !Array.isArray(val));
  }

  function clone(val) {
    if (val === undefined) return undefined;
    if (val === null || typeof val !== 'object') return val;
    return JSON.parse(JSON.stringify(val));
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

  function cleanSubItems(items) {
    if (!Array.isArray(items)) return undefined;
    var out = [];
    var limit = Math.min(items.length, CAPS.subItems);
    for (var i = 0; i < limit; i++) {
      var it = items[i];
      if (!isPlainObject(it)) continue;
      out.push(clone(it));
    }
    return out;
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
    var out = {
      v: (typeof copy.v === 'number' && isFinite(copy.v) && copy.v >= 1 && copy.v <= 10) ? Math.floor(copy.v) : 1,
      updatedAt: typeof copy.updatedAt === 'string' ? copy.updatedAt.slice(0, CAPS.isoStr) : '',
      days: isPlainObject(copy.days) ? copy.days : {},
      months: isPlainObject(copy.months) ? copy.months : {}
    };
    return out;
  }

  function cleanOngoingPresets(src) {
    if (!Array.isArray(src) || src.length < 2) {
      return clone(DEFAULT_ONGOING_PRESETS);
    }
    return clone(src.slice(0, CAPS.presets));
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

  // ==================== SANITIZE INDIVIDUAL RECORDS ====================
  function buildMonthRecord(row, id, sortIndex, env) {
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
      income: cleanNum(row && row.income, 0),
      invest: cleanNum(row && row.invest, 0),
      investPct: computeInvestPct(row),
      special: cleanNum(row && row.special, 0),
      ongoing: cleanNum(row && row.ongoing, 0),
      incomeComment: cleanStr(row && row.incomeComment, CAPS.comment),
      ongoingComment: cleanStr(row && row.ongoingComment, CAPS.comment),
      specialComment: cleanStr(row && row.specialComment, CAPS.comment)
    };

    if (row && row.loanReturn !== undefined && row.loanReturn !== null && isFinite(Number(row.loanReturn))) {
      rec.loanReturn = Number(row.loanReturn);
    }
    if (row && row.loanGiven !== undefined && row.loanGiven !== null && isFinite(Number(row.loanGiven))) {
      rec.loanGiven = Number(row.loanGiven);
    }
    var incItems = cleanSubItems(row && row.incomeItems);
    if (incItems !== undefined) rec.incomeItems = incItems;
    var ongItems = cleanSubItems(row && row.ongoingItems);
    if (ongItems !== undefined) rec.ongoingItems = ongItems;
    var specItems = cleanSubItems(row && row.specialItems);
    if (specItems !== undefined) rec.specialItems = specItems;

    if (row && row.manualEndBalance !== undefined && row.manualEndBalance !== null && row.manualEndBalance !== '' && isFinite(Number(row.manualEndBalance))) {
      rec.manualEndBalance = Number(row.manualEndBalance);
    }
    if (row && row.locked === true) {
      rec.locked = true;
    } else if (row && row.locked === false) {
      rec.locked = false;
    }
    if (row && row.bankCloseMeta !== undefined) {
      rec.bankCloseMeta = row.bankCloseMeta === null ? null : (isPlainObject(row.bankCloseMeta) ? clone(row.bankCloseMeta) : null);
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
      amount: Math.max(0, Math.round(cleanNum(loan && loan.amount, 0))),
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
    var rawAmt = note && note.amount;
    var cleanAmt = (rawAmt === '' || rawAmt == null)
      ? ''
      : Math.max(0, Math.round(cleanNum(rawAmt, 0)));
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

  function stripEnvelopeToMonth(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < MONTH_DATA_KEYS.length; i++) {
      var k = MONTH_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToLoan(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < LOAN_DATA_KEYS.length; i++) {
      var k = LOAN_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  function stripEnvelopeToNote(rec) {
    var out = { id: rec.id };
    for (var i = 0; i < NOTE_DATA_KEYS.length; i++) {
      var k = NOTE_DATA_KEYS[i];
      if (rec[k] !== undefined) out[k] = clone(rec[k]);
    }
    return out;
  }

  // ==================== PUBLIC API ====================
  function isLegacyBlobDoc(doc) {
    return !!(
      isPlainObject(doc) &&
      doc.schemaVersion !== SCHEMA_VERSION &&
      isPlainObject(doc.mainData) &&
      Array.isArray(doc.mainData.v2Rows)
    );
  }

  function payloadToRecords(payload, metaOpts) {
    var opts = isPlainObject(metaOpts) ? metaOpts : {};
    var src = isPlainObject(payload) ? payload : {};
    var srcMain = isPlainObject(src.mainData) ? src.mainData : {};
    var srcGn = isPlainObject(src.generalNotes) ? src.generalNotes : {};

    var fallbackTs = cleanIso(
      opts.updatedAt || src.updatedAt || srcMain.lastModifiedAt,
      new Date().toISOString()
    );
    var deviceId = cleanDeviceId(opts.deviceId || src.syncClientId, 'local');
    var baseEnv = {
      rev: 1,
      updatedAt: fallbackTs,
      deviceId: deviceId,
      deletedAt: null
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

    var lastMod = cleanIso(srcMain.lastModifiedAt, fallbackTs);
    var novAdj = (srcMain.v2NovRoundingAdj === null)
      ? null
      : (isFinite(Number(srcMain.v2NovRoundingAdj)) ? Number(srcMain.v2NovRoundingAdj) : 0);

    var meta = {
      schemaVersion: SCHEMA_VERSION,
      version: (typeof src.version === 'number' && isFinite(src.version) && src.version >= 0 && src.version <= 100)
        ? Math.round(src.version)
        : 3,
      rev: cleanRev(opts.rev !== undefined ? opts.rev : src.rev, 1),
      updatedAt: fallbackTs,
      deviceId: deviceId,
      migratedAt: opts.migratedAt !== undefined
        ? (opts.migratedAt ? cleanIso(opts.migratedAt, fallbackTs) : null)
        : (src.migratedAt ? cleanIso(src.migratedAt, fallbackTs) : null),
      legacyBackupAt: opts.legacyBackupAt !== undefined
        ? (opts.legacyBackupAt ? cleanIso(opts.legacyBackupAt, fallbackTs) : null)
        : (src.legacyBackupAt ? cleanIso(src.legacyBackupAt, fallbackTs) : null),
      mainMeta: {
        v2StartBalance: isFinite(Number(srcMain.v2StartBalance)) ? Number(srcMain.v2StartBalance) : 5000,
        ongoingPresets: cleanOngoingPresets(srcMain.ongoingPresets),
        v2LoansCollapsed: !!srcMain.v2LoansCollapsed,
        v2InsightsCollapsed: !!srcMain.v2InsightsCollapsed,
        v2SafetyCushion: Math.max(0, Math.round(cleanNum(srcMain.v2SafetyCushion, 0))),
        v2NovRoundingAdj: novAdj,
        lastModifiedAt: lastMod
      },
      generalNotes: {
        freeText: cleanStr(srcGn.freeText, CAPS.freeText),
        collapsed: !!srcGn.collapsed
      },
      aiSettings: cleanAiSettings(src.aiSettings),
      aiGoalHistory: Array.isArray(src.aiGoalHistory) ? clone(src.aiGoalHistory.slice(0, CAPS.goalHistory)) : [],
      aiInsightsCache: (src.aiInsightsCache === null || src.aiInsightsCache === undefined)
        ? null
        : (isPlainObject(src.aiInsightsCache) ? clone(src.aiInsightsCache) : null),
      aiUsage: cleanAiUsage(src.aiUsage)
    };

    return {
      meta: meta,
      months: months,
      loans: loans,
      notes: notes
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

  function recordsToPayload(meta, months, loans, notes) {
    var m = isPlainObject(meta) ? meta : {};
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

    var novAdj = (srcMainMeta.v2NovRoundingAdj === null)
      ? null
      : (isFinite(Number(srcMainMeta.v2NovRoundingAdj)) ? Number(srcMainMeta.v2NovRoundingAdj) : 0);

    var payload = {
      schemaVersion: SCHEMA_VERSION,
      version: (typeof m.version === 'number' && isFinite(m.version) && m.version >= 0 && m.version <= 100)
        ? Math.round(m.version)
        : 3,
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : '',
      mainData: {
        v2StartBalance: isFinite(Number(srcMainMeta.v2StartBalance)) ? Number(srcMainMeta.v2StartBalance) : 5000,
        ongoingPresets: cleanOngoingPresets(srcMainMeta.ongoingPresets),
        v2Rows: activeMonths.map(stripEnvelopeToMonth),
        v2Loans: activeLoans.map(stripEnvelopeToLoan),
        v2LoansCollapsed: !!srcMainMeta.v2LoansCollapsed,
        v2InsightsCollapsed: !!srcMainMeta.v2InsightsCollapsed,
        v2SafetyCushion: Math.max(0, Math.round(cleanNum(srcMainMeta.v2SafetyCushion, 0))),
        v2NovRoundingAdj: novAdj,
        lastModifiedAt: typeof srcMainMeta.lastModifiedAt === 'string' ? srcMainMeta.lastModifiedAt : (typeof m.updatedAt === 'string' ? m.updatedAt : '')
      },
      generalNotes: {
        collapsed: !!srcGn.collapsed,
        freeText: cleanStr(srcGn.freeText, CAPS.freeText),
        items: activeNotes.map(stripEnvelopeToNote)
      },
      aiSettings: cleanAiSettings(m.aiSettings),
      aiGoalHistory: Array.isArray(m.aiGoalHistory) ? clone(m.aiGoalHistory.slice(0, CAPS.goalHistory)) : [],
      aiInsightsCache: (m.aiInsightsCache === null || m.aiInsightsCache === undefined)
        ? null
        : (isPlainObject(m.aiInsightsCache) ? clone(m.aiInsightsCache) : null),
      aiUsage: cleanAiUsage(m.aiUsage)
    };

    return payload;
  }

  function formatTrashItemLabel(collection, rec) {
    if (!isPlainObject(rec)) return 'פריט';
    if (collection === 'months') {
      var m = typeof rec.month === 'string' ? rec.month.trim() : '';
      return m || 'חודש ללא שם';
    }
    if (collection === 'loans') {
      var dir = rec.direction === 'borrowed' ? 'הלוואה שלקחתי' : 'הלוואה שנתתי';
      var note = typeof rec.note === 'string' ? rec.note.trim() : '';
      var amt = Math.max(0, Math.round(cleanNum(rec.amount, 0))).toLocaleString('he-IL') + ' ₪';
      return (note ? (note + ' · ') : (dir + ' · ')) + amt;
    }
    if (collection === 'notes') {
      var kindLbl = rec.kind === 'income' ? 'הכנסה אפשרית' : (rec.kind === 'expense' ? 'הוצאה אפשרית' : 'הערה');
      var txt = typeof rec.text === 'string' ? rec.text.trim() : '';
      var hasAmt = rec.amount !== '' && rec.amount != null && isFinite(Number(rec.amount));
      var amtPart = hasAmt ? (' · ' + Math.max(0, Math.round(Number(rec.amount))).toLocaleString('he-IL') + ' ₪') : '';
      return (txt || kindLbl) + amtPart;
    }
    return rec.id || 'פריט';
  }

  function trashFromRecords(months, loans, notes) {
    var cols = [
      { name: 'months', list: recordsInputToArray(months).filter(isTombstoned) },
      { name: 'loans', list: recordsInputToArray(loans).filter(isTombstoned) },
      { name: 'notes', list: recordsInputToArray(notes).filter(isTombstoned) }
    ];
    var result = { months: [], loans: [], notes: [], all: [] };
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

  function sanitizeTrashCollection(rawList, collectionName, fallbackTs, deviceId) {
    if (!Array.isArray(rawList)) return [];
    var out = [];
    var seen = {};
    for (var i = 0; i < rawList.length; i++) {
      var item = rawList[i];
      if (!isPlainObject(item)) continue;
      var env = {
        rev: cleanRev(item.rev, 1),
        updatedAt: cleanIso(item.updatedAt, fallbackTs),
        deviceId: cleanDeviceId(item.deviceId, deviceId),
        deletedAt: isTombstoned(item) ? cleanIso(item.deletedAt, fallbackTs) : fallbackTs
      };
      var rec;
      var id;
      if (collectionName === 'months') {
        id = ensureUniqueId(deriveMonthId(item, i), seen);
        rec = buildMonthRecord(item, id, item.sortIndex != null ? item.sortIndex : i, env);
      } else if (collectionName === 'loans') {
        id = ensureUniqueId(deriveLoanId(item, i), seen);
        rec = buildLoanRecord(item, id, item.sortIndex != null ? item.sortIndex : i, env);
      } else {
        id = ensureUniqueId(deriveNoteId(item, i), seen);
        rec = buildNoteRecord(item, id, item.sortIndex != null ? item.sortIndex : i, env);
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

      // Case 1: Records bundle { schemaVersion: 2, meta, months, loans, notes }
      if (isPlainObject(raw.meta) && (Array.isArray(raw.months) || isPlainObject(raw.months))) {
        fallbackTs = cleanIso(opts.updatedAt || raw.meta.updatedAt, new Date().toISOString());
        deviceId = cleanDeviceId(opts.deviceId || raw.meta.deviceId, 'local');
        var reconstructed = recordsToPayload(raw.meta, raw.months, raw.loans, raw.notes);
        records = payloadToRecords(reconstructed, {
          updatedAt: fallbackTs,
          deviceId: deviceId,
          rev: raw.meta.rev,
          migratedAt: opts.migratedAt !== undefined ? opts.migratedAt : raw.meta.migratedAt,
          legacyBackupAt: opts.legacyBackupAt !== undefined ? opts.legacyBackupAt : raw.meta.legacyBackupAt
        });
        // Preserve tombstones present in raw collections if no separate trash object provided
        var bundleTrash = trashFromRecords(raw.months, raw.loans, raw.notes);
        if (!rawTrash && bundleTrash.all.length > 0) {
          rawTrash = {
            months: bundleTrash.months,
            loans: bundleTrash.loans,
            notes: bundleTrash.notes
          };
        }
      } else {
        // Case 2: Export wrapper { schemaVersion: 2, payload: { mainData: ... }, trash? }
        // Case 3: Top-level payload (legacy blob OR v2 export { schemaVersion: 2, mainData: ..., trash? })
        var sourcePayload = (isPlainObject(raw.payload) && isPlainObject(raw.payload.mainData) && Array.isArray(raw.payload.mainData.v2Rows))
          ? raw.payload
          : raw;
        if (!isPlainObject(sourcePayload.mainData) || !Array.isArray(sourcePayload.mainData.v2Rows)) {
          return null;
        }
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
          legacyBackupAt: opts.legacyBackupAt !== undefined ? opts.legacyBackupAt : sourcePayload.legacyBackupAt
        });
      }

      var trashMonths = rawTrash ? sanitizeTrashCollection(rawTrash.months, 'months', fallbackTs, deviceId) : [];
      var trashLoans = rawTrash ? sanitizeTrashCollection(rawTrash.loans, 'loans', fallbackTs, deviceId) : [];
      var trashNotes = rawTrash ? sanitizeTrashCollection(rawTrash.notes, 'notes', fallbackTs, deviceId) : [];

      var payload = recordsToPayload(records.meta, records.months, records.loans, records.notes);
      var trash = trashFromRecords(trashMonths, trashLoans, trashNotes);

      return {
        schemaVersion: SCHEMA_VERSION,
        payload: payload,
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
        // Reappearing record: clear deletedAt & conflict markers, bump rev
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
      if (isTombstoned(prevRec)) continue; // Already tombstoned — do not re-write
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
      notes.upserts.length + notes.tombstones.length;

    return {
      metaChanged: metaChanged,
      nextMeta: nextMeta,
      months: months,
      loans: loans,
      notes: notes,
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

    // Remote hard delete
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

    // Stale remote rev relative to baseline
    if (baseline != null && (Number(remote.rev) || 0) <= (Number(baseline.rev) || 0)) {
      return { action: 'ignore', winner: local ? clone(local) : null, conflict: false, loser: null, conflictCopy: null };
    }

    // Same content already present locally -> clean take_remote to sync rev/metadata
    if (local != null && recordContentSignature(local) === recordContentSignature(remote)) {
      return { action: 'take_remote', winner: clone(remote), conflict: false, loser: null, conflictCopy: null };
    }

    // Local unchanged since baseline (or absent while never created locally / already tombstoned)
    var localUnchanged =
      (baseline == null && local == null) ||
      (baseline != null && local != null && recordContentSignature(local) === recordContentSignature(baseline)) ||
      (baseline != null && isTombstoned(baseline) && local == null);

    if (localUnchanged) {
      return { action: 'take_remote', winner: clone(remote), conflict: false, loser: null, conflictCopy: null };
    }

    // Both local and remote changed since baseline -> newer updatedAt wins; loser preserved as conflict copy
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
      legacyBackupAt: o.legacyBackupAt || now
    });

    var upsertsByCol = { months: [], loans: [], notes: [] };
    var conflictCopiesByCol = { months: [], loans: [], notes: [] };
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
          // Policy: do NOT resurrect tombstoned records unless legacy data content differs AND is newer.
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
      mergedMeta = clone(baseMeta);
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
    CAPS: CAPS,
    clone: clone,
    stableStringify: stableStringify,
    fnv1aHex: fnv1aHex,
    sanitizeDocId: sanitizeDocId,
    isTombstoned: isTombstoned,
    isLegacyBlobDoc: isLegacyBlobDoc,
    payloadToRecords: payloadToRecords,
    recordsToPayload: recordsToPayload,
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
    recordsInputToMap: recordsInputToMap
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

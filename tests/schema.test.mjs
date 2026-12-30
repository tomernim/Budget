import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Schema = require('../js/schema.js');

function makeLegacyPayload() {
  return {
    version: 3,
    updatedAt: '2026-11-01T10:00:00.000Z',
    mainData: {
      v2StartBalance: 12345,
      ongoingPresets: [
        { label: 'בסיסי', amount: 1700 },
        { label: 'מורחב', amount: 3400 }
      ],
      v2Rows: [
        {
          id: 'r-jan',
          month: 'ינואר 2026',
          income: 9500,
          invest: 2850,
          investPct: 30,
          special: 600,
          ongoing: 3400,
          incomeComment: 'משכורת',
          ongoingComment: 'סופר',
          specialComment: 'חופשה',
          incomeItems: [{ id: 'i1', label: 'משכורת', amount: 9500 }],
          ongoingItems: [{ id: 'o1', label: 'אוכל', amount: 3400 }],
          specialItems: [{ id: 's1', label: 'טיסה', amount: 600 }],
          manualEndBalance: 15000,
          locked: true,
          bankCloseMeta: { applyMode: 'ongoing', actualOngoing: 3400 }
        },
        {
          id: 'r-feb',
          month: 'פברואר 2026',
          income: 9000,
          invest: 2700,
          investPct: 30,
          special: 0,
          ongoing: 3400,
          incomeComment: '',
          ongoingComment: '',
          specialComment: '',
          locked: false
        },
        {
          id: 'r-mar',
          month: 'מרץ 2026',
          income: 10000,
          invest: 4000,
          investPct: 40,
          special: 200,
          ongoing: 3400,
          incomeComment: 'בונוס',
          ongoingComment: '',
          specialComment: ''
        }
      ],
      v2Loans: [
        {
          id: 'l-1',
          direction: 'lent',
          amount: 1500,
          note: 'הלוואה לחבר',
          giveMonthId: 'r-jan',
          returnMonthId: 'r-feb',
          installments: 3,
          repaid: false
        },
        {
          id: 'l-2',
          direction: 'borrowed',
          amount: 5000,
          note: 'משפחה',
          giveMonthId: '',
          returnMonthId: 'r-mar',
          installments: 5,
          repaid: true
        }
      ],
      v2LoansCollapsed: true,
      v2InsightsCollapsed: false,
      v2SafetyCushion: 4000,
      v2NovRoundingAdj: -15,
      lastModifiedAt: '2026-11-01T10:00:00.000Z'
    },
    generalNotes: {
      collapsed: true,
      freeText: 'הערה חופשית חשובה',
      items: [
        { id: 'gn-1', kind: 'income', text: 'החזר מס', amount: 1200 },
        { id: 'gn-2', kind: 'note', text: 'לבדוק ביטוח', amount: '' }
      ]
    },
    aiSettings: {
      model: 'gemini-helium',
      apiKey: 'legacy-dummy-key-must-be-stripped'
    },
    aiGoalHistory: [{ prompt: 'חופשה ביפן' }],
    aiInsightsCache: {
      promptVersion: 2,
      lensId: 'overview',
      data: { headline: 'טוב', statusLabel: 'תקין', statusTone: 'good', cards: [] }
    },
    aiUsage: {
      v: 1,
      updatedAt: '2026-11-01T09:00:00.000Z',
      days: { '2026-11-01': { 'gemini-helium': { dev1: { r: 2, i: 100, o: 50, t: 150 } } } },
      months: { '2026-11': { 'gemini-helium': { dev1: { r: 2, i: 100, o: 50, t: 150 } } } }
    }
  };
}

test('SCHEMA_VERSION is 2', () => {
  assert.equal(Schema.SCHEMA_VERSION, 2);
});

test('legacy blob -> records -> payload round-trip is lossless and strips apiKey', () => {
  const legacy = makeLegacyPayload();
  const records = Schema.payloadToRecords(legacy, { deviceId: 'dev-test', updatedAt: '2026-11-01T10:00:00.000Z' });

  assert.equal(records.meta.schemaVersion, 2);
  assert.equal(records.months.length, 3);
  assert.equal(records.loans.length, 2);
  assert.equal(records.notes.length, 2);
  assert.equal('apiKey' in records.meta.aiSettings, false);

  const rebuilt = Schema.recordsToPayload(records.meta, records.months, records.loans, records.notes);
  assert.equal(rebuilt.schemaVersion, 2);
  assert.deepEqual(rebuilt.mainData.v2Rows.map((r) => r.id), ['r-jan', 'r-feb', 'r-mar']);
  assert.deepEqual(rebuilt.mainData.v2Rows[0].incomeItems, legacy.mainData.v2Rows[0].incomeItems);
  assert.deepEqual(rebuilt.mainData.v2Rows[0].bankCloseMeta, legacy.mainData.v2Rows[0].bankCloseMeta);
  assert.equal(rebuilt.mainData.v2Rows[0].manualEndBalance, 15000);
  assert.equal(rebuilt.mainData.v2Rows[0].locked, true);
  assert.deepEqual(rebuilt.mainData.v2Loans, legacy.mainData.v2Loans);
  assert.deepEqual(rebuilt.generalNotes, legacy.generalNotes);
  assert.equal(rebuilt.mainData.v2StartBalance, 12345);
  assert.deepEqual(rebuilt.mainData.ongoingPresets, legacy.mainData.ongoingPresets);
  assert.equal(rebuilt.mainData.v2SafetyCushion, 4000);
  assert.equal(rebuilt.mainData.v2NovRoundingAdj, -15);
  assert.equal(rebuilt.mainData.v2LoansCollapsed, true);
  assert.equal(rebuilt.mainData.v2InsightsCollapsed, false);
  assert.deepEqual(rebuilt.aiSettings, { model: 'gemini-helium' });
  assert.deepEqual(rebuilt.aiGoalHistory, legacy.aiGoalHistory);
  assert.deepEqual(rebuilt.aiInsightsCache, legacy.aiInsightsCache);
  assert.deepEqual(rebuilt.aiUsage, legacy.aiUsage);
});

test('migratePayload is idempotent across repeated migrations', () => {
  const legacy = makeLegacyPayload();
  const m1 = Schema.migratePayload(legacy, { deviceId: 'dev-a' });
  assert.ok(m1);
  const m2 = Schema.migratePayload(m1.payload, { deviceId: 'dev-a' });
  assert.ok(m2);
  const m3 = Schema.migratePayload({
    schemaVersion: 2,
    meta: m1.records.meta,
    months: m1.records.months,
    loans: m1.records.loans,
    notes: m1.records.notes
  }, { deviceId: 'dev-a' });
  assert.ok(m3);

  assert.deepEqual(m2.payload, m1.payload);
  assert.deepEqual(m2.records, m1.records);
  assert.deepEqual(m3.payload, m1.payload);
});

test('deterministic IDs when missing, including duplicate labels', () => {
  const raw = {
    mainData: {
      v2Rows: [
        { month: 'ינואר', income: 1000, invest: 0, special: 0, ongoing: 500 },
        { month: 'ינואר', income: 2000, invest: 0, special: 0, ongoing: 500 }
      ],
      v2Loans: [
        { direction: 'lent', amount: 500, note: 'חבר' },
        { direction: 'lent', amount: 500, note: 'חבר' }
      ]
    },
    generalNotes: {
      items: [
        { kind: 'note', text: 'תזכורת', amount: '' },
        { kind: 'note', text: 'תזכורת', amount: '' }
      ]
    },
    updatedAt: '2026-11-01T10:00:00.000Z'
  };

  const a = Schema.payloadToRecords(raw, { deviceId: 'd1' });
  const b = Schema.payloadToRecords(raw, { deviceId: 'd1' });

  assert.deepEqual(a.months.map((r) => r.id), b.months.map((r) => r.id));
  assert.deepEqual(a.loans.map((r) => r.id), b.loans.map((r) => r.id));
  assert.deepEqual(a.notes.map((r) => r.id), b.notes.map((r) => r.id));
  assert.equal(new Set(a.months.map((r) => r.id)).size, 2);
  assert.equal(new Set(a.loans.map((r) => r.id)).size, 2);
  assert.equal(new Set(a.notes.map((r) => r.id)).size, 2);
});

test('diffRecords and diffAllRecords detect unchanged, single edit, meta-only edit, delete, re-diff, and restore', () => {
  const basePayload = makeLegacyPayload();
  const baseBundle = Schema.payloadToRecords(basePayload, { deviceId: 'dev1', updatedAt: '2026-11-01T10:00:00.000Z' });

  // Unchanged (even if lastModifiedAt ticks) -> zero writes
  const samePayload = Schema.recordsToPayload(baseBundle.meta, baseBundle.months, baseBundle.loans, baseBundle.notes);
  samePayload.mainData.lastModifiedAt = '2026-11-02T10:00:00.000Z';
  const sameBundle = Schema.payloadToRecords(samePayload, { deviceId: 'dev1', updatedAt: '2026-11-02T10:00:00.000Z' });
  const diffNone = Schema.diffAllRecords(baseBundle, sameBundle, { deviceId: 'dev1', now: '2026-11-02T10:00:00.000Z' });
  assert.equal(diffNone.totalOps, 0);
  assert.equal(diffNone.metaChanged, false);

  // Edit 1 month -> exactly 1 month upsert, zero meta/loan/note writes
  const editedPayload = Schema.clone(samePayload);
  editedPayload.mainData.v2Rows[1].income = 9999;
  editedPayload.mainData.lastModifiedAt = '2026-11-02T12:00:00.000Z';
  const editedBundle = Schema.payloadToRecords(editedPayload, { deviceId: 'dev1', updatedAt: '2026-11-02T12:00:00.000Z' });
  const diffOne = Schema.diffAllRecords(baseBundle, editedBundle, { deviceId: 'dev1', now: '2026-11-02T12:00:00.000Z' });
  assert.equal(diffOne.metaChanged, false);
  assert.equal(diffOne.months.upserts.length, 1);
  assert.equal(diffOne.months.upserts[0].id, 'r-feb');
  assert.equal(diffOne.months.upserts[0].rev, 2);
  assert.equal(diffOne.months.tombstones.length, 0);
  assert.equal(diffOne.loans.upserts.length, 0);
  assert.equal(diffOne.notes.upserts.length, 0);
  assert.equal(diffOne.totalOps, 1);

  // Edit meta setting -> metaChanged only
  const metaPayload = Schema.clone(samePayload);
  metaPayload.mainData.v2SafetyCushion = 7777;
  const metaBundle = Schema.payloadToRecords(metaPayload, { deviceId: 'dev1', updatedAt: '2026-11-02T12:30:00.000Z' });
  const diffMeta = Schema.diffAllRecords(baseBundle, metaBundle, { deviceId: 'dev1', now: '2026-11-02T12:30:00.000Z' });
  assert.equal(diffMeta.metaChanged, true);
  assert.equal(diffMeta.totalOps, 1);

  // Delete one month -> tombstone; re-diffing produces zero extra writes
  const delMonths = baseBundle.months.filter((m) => m.id !== 'r-feb');
  const diffDel = Schema.diffRecords(baseBundle.months, delMonths, { deviceId: 'dev1', now: '2026-11-03T08:00:00.000Z' });
  assert.equal(diffDel.upserts.length, 0);
  assert.equal(diffDel.tombstones.length, 1);
  assert.equal(diffDel.tombstones[0].id, 'r-feb');
  assert.equal(diffDel.tombstones[0].deletedAt, '2026-11-03T08:00:00.000Z');
  assert.equal(diffDel.tombstones[0].rev, 2);

  const afterDel = baseBundle.months.map((m) => (m.id === 'r-feb' ? diffDel.tombstones[0] : m));
  const diffDelAgain = Schema.diffRecords(afterDel, delMonths, { deviceId: 'dev1', now: '2026-11-03T08:05:00.000Z' });
  assert.equal(diffDelAgain.upserts.length, 0);
  assert.equal(diffDelAgain.tombstones.length, 0);

  // Restore deleted month -> clears deletedAt and bumps rev
  const diffRestore = Schema.diffRecords(afterDel, baseBundle.months, { deviceId: 'dev1', now: '2026-11-03T09:00:00.000Z' });
  assert.equal(diffRestore.upserts.length, 1);
  assert.equal(diffRestore.upserts[0].id, 'r-feb');
  assert.equal(diffRestore.upserts[0].deletedAt, null);
  assert.equal(diffRestore.upserts[0].rev, 3);
  assert.equal(diffRestore.tombstones.length, 0);
});

test('mergeRemoteRecord handles stale remote, clean take-remote, and both-changed conflicts', () => {
  const baseline = {
    id: 'r-feb',
    schemaVersion: 2,
    rev: 2,
    updatedAt: '2026-11-01T10:00:00.000Z',
    deviceId: 'dev-a',
    deletedAt: null,
    sortIndex: 1,
    month: 'פברואר',
    income: 9000,
    invest: 2700,
    investPct: 30,
    special: 0,
    ongoing: 3400,
    incomeComment: '',
    ongoingComment: '',
    specialComment: ''
  };

  // 1) Stale remote ignored
  const staleRemote = { ...baseline, rev: 2, income: 5555, updatedAt: '2026-11-01T12:00:00.000Z' };
  const localDirty = { ...baseline, income: 9200, updatedAt: '2026-11-01T11:00:00.000Z' };
  const resStale = Schema.mergeRemoteRecord(localDirty, staleRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resStale.action, 'ignore');
  assert.equal(resStale.conflict, false);
  assert.equal(resStale.winner.income, 9200);

  // 2) Clean take remote (local unchanged)
  const freshRemote = { ...baseline, rev: 3, deviceId: 'dev-b', income: 9500, updatedAt: '2026-11-01T12:00:00.000Z' };
  const resClean = Schema.mergeRemoteRecord(baseline, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resClean.action, 'take_remote');
  assert.equal(resClean.conflict, false);
  assert.equal(resClean.winner.income, 9500);

  // 3a) Both changed, remote newer -> remote wins, local preserved as conflict copy
  const resConflictRemote = Schema.mergeRemoteRecord(localDirty, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resConflictRemote.action, 'conflict_remote_wins');
  assert.equal(resConflictRemote.conflict, true);
  assert.equal(resConflictRemote.winner.income, 9500);
  assert.equal(resConflictRemote.loser.income, 9200);
  assert.equal(resConflictRemote.conflictCopy.conflictOf, 'r-feb');
  assert.ok(resConflictRemote.conflictCopy.deletedAt);

  // 3b) Both changed, local newer -> local wins (rev bumped), remote preserved as conflict copy
  const newerLocal = { ...baseline, income: 9900, updatedAt: '2026-11-01T12:30:00.000Z' };
  const resConflictLocal = Schema.mergeRemoteRecord(newerLocal, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resConflictLocal.action, 'conflict_local_wins');
  assert.equal(resConflictLocal.conflict, true);
  assert.equal(resConflictLocal.winner.income, 9900);
  assert.equal(resConflictLocal.winner.rev, 4);
  assert.equal(resConflictLocal.loser.income, 9500);
  assert.equal(resConflictLocal.conflictCopy.conflictOf, 'r-feb');
  assert.ok(resConflictLocal.conflictCopy.deletedAt);
});

test('export v2 format -> migratePayload round-trip preserves trash records', () => {
  const legacy = makeLegacyPayload();
  const base = Schema.payloadToRecords(legacy, { deviceId: 'dev1', updatedAt: '2026-11-01T10:00:00.000Z' });
  const deletedMonth = { ...base.months[2], deletedAt: '2026-11-02T09:00:00.000Z', rev: 2 };
  const exportDoc = {
    ...Schema.recordsToPayload(base.meta, base.months.slice(0, 2), base.loans, base.notes),
    schemaVersion: 2,
    exportedAt: '2026-11-02T10:00:00.000Z',
    trash: {
      months: [deletedMonth],
      loans: [],
      notes: []
    }
  };

  const migrated = Schema.migratePayload(exportDoc, { deviceId: 'dev2' });
  assert.ok(migrated);
  assert.equal(migrated.payload.mainData.v2Rows.length, 2);
  assert.equal(migrated.trash.months.length, 1);
  assert.equal(migrated.trash.months[0].id, 'r-mar');
  assert.equal(migrated.trash.all.length, 1);
  assert.equal(migrated.trash.all[0].label, 'מרץ 2026');

  // Importing a legacy backup with fewer rows produces tombstones via diff (not hard deletes)
  const smallerLegacy = makeLegacyPayload();
  smallerLegacy.mainData.v2Rows = smallerLegacy.mainData.v2Rows.slice(0, 1);
  const migratedSmaller = Schema.migratePayload(smallerLegacy, { deviceId: 'dev2' });
  const diffImport = Schema.diffAllRecords(base, migratedSmaller.records, { deviceId: 'dev2', now: '2026-11-03T10:00:00.000Z' });
  assert.equal(diffImport.months.tombstones.length, 2);
});

test('mergeLegacyOverwrite respects tombstones unless legacy differs and is newer', () => {
  const legacy = makeLegacyPayload();
  const base = Schema.payloadToRecords(legacy, { deviceId: 'dev1', updatedAt: '2026-11-01T10:00:00.000Z' });
  base.months[1].deletedAt = '2026-11-05T10:00:00.000Z';
  base.months[1].rev = 3;

  // Older legacy with same deleted record -> NOT resurrected
  const olderLegacy = makeLegacyPayload();
  olderLegacy.mainData.lastModifiedAt = '2026-11-04T10:00:00.000Z';
  const resOld = Schema.mergeLegacyOverwrite(base, olderLegacy, { deviceId: 'dev1', now: '2026-11-06T10:00:00.000Z' });
  assert.equal(resOld.upsertsByCol.months.some((m) => m.id === 'r-feb'), false);

  // Newer legacy with modified content -> resurrected
  const newerLegacy = makeLegacyPayload();
  newerLegacy.mainData.lastModifiedAt = '2026-11-06T09:00:00.000Z';
  newerLegacy.mainData.v2Rows[1].income = 12000;
  const resNew = Schema.mergeLegacyOverwrite(base, newerLegacy, { deviceId: 'dev1', now: '2026-11-06T10:00:00.000Z' });
  const resurrected = resNew.upsertsByCol.months.find((m) => m.id === 'r-feb');
  assert.ok(resurrected);
  assert.equal(resurrected.deletedAt, null);
  assert.equal(resurrected.income, 12000);
});

test('junk inputs never throw and return null', () => {
  const junk = [null, undefined, '', 'hello', 123, true, [], {}, { mainData: null }, { mainData: { v2Rows: 'nope' } }];
  for (const val of junk) {
    assert.equal(Schema.migratePayload(val), null);
  }
});

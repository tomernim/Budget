import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Money = require('../js/money.js');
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
    aiGoalHistory: [{ prompt: 'חופשה ביפן', goalAmount: 20000 }],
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

function makeV2FloatPayload() {
  return {
    schemaVersion: 2,
    version: 3,
    updatedAt: '2026-12-01T10:00:00.000Z',
    mainData: {
      v2StartBalance: 1234.56,
      ongoingPresets: [
        { label: 'בסיסי', amount: 1600.25 },
        { label: 'מורחב', amount: 3200.75 }
      ],
      v2Rows: [
        {
          id: 'r-float',
          month: 'דצמבר 2026',
          income: 0.1 + 0.2,
          invest: 1.005,
          investPct: 10,
          special: 19.99,
          ongoing: 100.5,
          loanReturn: 5.25,
          loanGiven: 2.1,
          incomeComment: '',
          ongoingComment: '',
          specialComment: '',
          incomeItems: [{ id: 'si1', label: 'קטן', amount: 0.1 }, { id: 'si2', label: 'עוד', amount: 0.2 }],
          manualEndBalance: -15.75,
          locked: true,
          bankCloseMeta: {
            applyMode: 'ongoing',
            bankBalance: 5000.35,
            pendingCc: 120.4,
            actualOngoing: 100.5,
            actualTotalExpenses: 120.49,
            ongoingDelta: -9.5,
            categoryBreakdown: { food: 40, other: 60, baseAmount: 120.49 }
          }
        }
      ],
      v2Loans: [{ id: 'l-f', direction: 'lent', amount: 333.33, note: 'בדיקה', giveMonthId: '', returnMonthId: 'r-float', installments: 2, repaid: false }],
      v2LoansCollapsed: false,
      v2InsightsCollapsed: false,
      v2SafetyCushion: 2500.5,
      v2NovRoundingAdj: -15.75,
      lastModifiedAt: '2026-12-01T10:00:00.000Z'
    },
    generalNotes: {
      collapsed: false,
      freeText: 'הערה',
      items: [
        { id: 'n-f1', kind: 'expense', text: 'קפה', amount: 14.9 },
        { id: 'n-f2', kind: 'note', text: 'בלי סכום', amount: '' }
      ]
    },
    aiSettings: { model: 'gemini-helium' },
    aiGoalHistory: [{ id: 'g1', prompt: 'טיול', goalAmount: 12345.67 }],
    aiInsightsCache: null,
    aiUsage: { v: 1, updatedAt: '', days: {}, months: {} }
  };
}

test('SCHEMA_VERSION is 3', () => {
  assert.equal(Schema.SCHEMA_VERSION, 3);
});

test('legacy blob -> v3 agorot records -> in-memory payload round-trip is lossless and strips apiKey', () => {
  const legacy = makeLegacyPayload();
  const records = Schema.payloadToRecords(legacy, { deviceId: 'dev-test', updatedAt: '2026-11-01T10:00:00.000Z' });

  assert.equal(records.meta.schemaVersion, 3);
  assert.equal(records.meta.mainMeta.v2StartBalance, 1234500);
  assert.equal(records.meta.mainMeta.v2SafetyCushion, 400000);
  assert.equal(records.meta.mainMeta.v2NovRoundingAdj, -1500);
  assert.equal(records.meta.aiGoalHistory[0].goalAmount, 2000000);
  assert.equal(records.months[0].income, 950000);
  assert.equal(records.months[0].incomeItems[0].amount, 950000);
  assert.equal(records.months[0].manualEndBalance, 1500000);
  assert.equal(records.loans[0].amount, 150000);
  assert.equal(records.notes[0].amount, 120000);
  assert.equal(records.notes[1].amount, '');
  assert.equal('apiKey' in records.meta.aiSettings, false);

  const rebuilt = Schema.recordsToPayload(records.meta, records.months, records.loans, records.notes, records.recurring, records.recurringInstances);
  assert.equal(rebuilt.schemaVersion, 3);
  assert.equal(rebuilt.moneyUnit, 'shekels');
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
  assert.deepEqual(rebuilt.recurring, []);
  assert.deepEqual(rebuilt.recurringInstances, []);
});

test('v2 float payload migrates to exact v3 integer agorot and preserves displayed values', () => {
  const v2 = makeV2FloatPayload();
  const m = Schema.migratePayload(v2, { deviceId: 'dev-f' });
  assert.ok(m);

  // Storage payload uses integer agorot everywhere
  const sp = m.storagePayload;
  assert.equal(sp.schemaVersion, 3);
  assert.equal(sp.moneyUnit, 'agorot');
  assert.equal(sp.mainData.v2StartBalance, 123456);
  assert.equal(sp.mainData.ongoingPresets[0].amount, 160025);
  assert.equal(sp.mainData.ongoingPresets[1].amount, 320075);
  assert.equal(sp.mainData.v2SafetyCushion, 250050);
  assert.equal(sp.mainData.v2NovRoundingAdj, -1575);
  assert.equal(sp.mainData.v2Rows[0].income, 30); // 0.1 + 0.2 exact!
  assert.equal(sp.mainData.v2Rows[0].invest, 101); // 1.005 half-up!
  assert.equal(sp.mainData.v2Rows[0].special, 1999);
  assert.equal(sp.mainData.v2Rows[0].ongoing, 10050);
  assert.equal(sp.mainData.v2Rows[0].loanReturn, 525);
  assert.equal(sp.mainData.v2Rows[0].loanGiven, 210);
  assert.equal(sp.mainData.v2Rows[0].manualEndBalance, -1575);
  assert.equal(sp.mainData.v2Rows[0].incomeItems[0].amount, 10);
  assert.equal(sp.mainData.v2Rows[0].incomeItems[1].amount, 20);
  assert.equal(sp.mainData.v2Rows[0].bankCloseMeta.bankBalance, 500035);
  assert.equal(sp.mainData.v2Rows[0].bankCloseMeta.pendingCc, 12040);
  assert.equal(sp.mainData.v2Rows[0].bankCloseMeta.ongoingDelta, -950);
  assert.equal(sp.mainData.v2Rows[0].bankCloseMeta.categoryBreakdown.food, 40); // pct untouched
  assert.equal(sp.mainData.v2Rows[0].bankCloseMeta.categoryBreakdown.baseAmount, 12049);
  assert.equal(sp.mainData.v2Loans[0].amount, 33333);
  assert.equal(sp.generalNotes.items[0].amount, 1490);
  assert.equal(sp.generalNotes.items[1].amount, '');
  assert.equal(sp.aiGoalHistory[0].goalAmount, 1234567);

  // Back to in-memory payload & formatted display
  const p = m.payload;
  assert.equal(p.schemaVersion, 3);
  assert.equal(p.moneyUnit, 'shekels');
  assert.equal(p.mainData.v2StartBalance, 1234.56);
  assert.equal(p.mainData.v2Rows[0].income, 0.3);
  assert.equal(p.mainData.v2Rows[0].invest, 1.01);
  assert.equal(p.mainData.v2Rows[0].manualEndBalance, -15.75);
  assert.equal(p.mainData.v2Rows[0].bankCloseMeta.categoryBreakdown.baseAmount, 120.49);
  assert.equal(p.mainData.v2Loans[0].amount, 333.33);
  assert.equal(p.generalNotes.items[0].amount, 14.9);
  assert.equal(p.generalNotes.items[1].amount, '');
  assert.equal(Money.formatShekels(p.mainData.v2StartBalance), Money.formatShekels(v2.mainData.v2StartBalance));
  assert.equal(Money.formatShekels(p.mainData.v2Rows[0].special), Money.formatShekels(v2.mainData.v2Rows[0].special));
});

test('migratePayload is idempotent across legacy, v2, v3 storage, v3 in-memory, and records bundles', () => {
  const v2 = makeV2FloatPayload();
  const m1 = Schema.migratePayload(v2, { deviceId: 'dev-a' });
  const m2 = Schema.migratePayload(m1.payload, { deviceId: 'dev-a' }); // shekels
  const m3 = Schema.migratePayload(m1.storagePayload, { deviceId: 'dev-a' }); // agorot
  const m4 = Schema.migratePayload({
    schemaVersion: 3,
    meta: m1.records.meta,
    months: m1.records.months,
    loans: m1.records.loans,
    notes: m1.records.notes,
    recurring: m1.records.recurring,
    recurringInstances: m1.records.recurringInstances
  }, { deviceId: 'dev-a' });

  assert.deepEqual(m2.payload, m1.payload);
  assert.deepEqual(m2.storagePayload, m1.storagePayload);
  assert.deepEqual(m3.payload, m1.payload);
  assert.deepEqual(m3.storagePayload, m1.storagePayload);
  assert.deepEqual(m4.payload, m1.payload);
  assert.deepEqual(m4.records, m1.records);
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

  const samePayload = Schema.recordsToPayload(baseBundle.meta, baseBundle.months, baseBundle.loans, baseBundle.notes, baseBundle.recurring, baseBundle.recurringInstances);
  samePayload.mainData.lastModifiedAt = '2026-11-02T10:00:00.000Z';
  const sameBundle = Schema.payloadToRecords(samePayload, { deviceId: 'dev1', updatedAt: '2026-11-02T10:00:00.000Z' });
  const diffNone = Schema.diffAllRecords(baseBundle, sameBundle, { deviceId: 'dev1', now: '2026-11-02T10:00:00.000Z' });
  assert.equal(diffNone.totalOps, 0);
  assert.equal(diffNone.metaChanged, false);

  const editedPayload = Schema.clone(samePayload);
  editedPayload.mainData.v2Rows[1].income = 9999;
  editedPayload.mainData.lastModifiedAt = '2026-11-02T12:00:00.000Z';
  const editedBundle = Schema.payloadToRecords(editedPayload, { deviceId: 'dev1', updatedAt: '2026-11-02T12:00:00.000Z' });
  const diffOne = Schema.diffAllRecords(baseBundle, editedBundle, { deviceId: 'dev1', now: '2026-11-02T12:00:00.000Z' });
  assert.equal(diffOne.metaChanged, false);
  assert.equal(diffOne.months.upserts.length, 1);
  assert.equal(diffOne.months.upserts[0].id, 'r-feb');
  assert.equal(diffOne.months.upserts[0].income, 999900);
  assert.equal(diffOne.months.upserts[0].rev, 2);
  assert.equal(diffOne.months.tombstones.length, 0);
  assert.equal(diffOne.totalOps, 1);

  const metaPayload = Schema.clone(samePayload);
  metaPayload.mainData.v2SafetyCushion = 7777;
  const metaBundle = Schema.payloadToRecords(metaPayload, { deviceId: 'dev1', updatedAt: '2026-11-02T12:30:00.000Z' });
  const diffMeta = Schema.diffAllRecords(baseBundle, metaBundle, { deviceId: 'dev1', now: '2026-11-02T12:30:00.000Z' });
  assert.equal(diffMeta.metaChanged, true);
  assert.equal(diffMeta.totalOps, 1);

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

  const diffRestore = Schema.diffRecords(afterDel, baseBundle.months, { deviceId: 'dev1', now: '2026-11-03T09:00:00.000Z' });
  assert.equal(diffRestore.upserts.length, 1);
  assert.equal(diffRestore.upserts[0].id, 'r-feb');
  assert.equal(diffRestore.upserts[0].deletedAt, null);
  assert.equal(diffRestore.upserts[0].rev, 3);
});

test('recurring templates and instances round-trip, diff, tombstone trash, and restore', () => {
  const payload = makeLegacyPayload();
  payload.recurring = [
    {
      id: 'rec-rent',
      name: 'שכירות',
      kind: 'expense',
      amountAgorot: 420050,
      category: 'דיור',
      frequency: 'monthly',
      dayOfMonth: 31,
      monthOfYear: 1,
      intervalWeeks: 1,
      startDate: '2027-01-31',
      endDate: null,
      active: true,
      note: 'הוראת קבע'
    }
  ];
  payload.recurringInstances = [
    {
      id: 'rec-rent@2027-02-28',
      templateId: 'rec-rent',
      occurrenceDate: '2027-02-28',
      status: 'skipped',
      amountAgorot: 430000,
      note: 'חד-פעמי',
      paidAt: null
    }
  ];

  const base = Schema.payloadToRecords(payload, { deviceId: 'dev1', updatedAt: '2026-12-10T10:00:00.000Z' });
  assert.equal(base.recurring.length, 1);
  assert.equal(base.recurring[0].schemaVersion, 3);
  assert.equal(base.recurring[0].amountAgorot, 420050);
  assert.equal(base.recurringInstances.length, 1);
  assert.equal(base.recurringInstances[0].id, 'rec-rent@2027-02-28');
  assert.equal(base.recurringInstances[0].status, 'skipped');
  assert.equal(base.recurringInstances[0].amountAgorot, 430000);

  // Export v3 -> migratePayload round-trip
  const exported = Schema.recordsToStoragePayload(base.meta, base.months, base.loans, base.notes, base.recurring, base.recurringInstances);
  assert.equal(exported.schemaVersion, 3);
  assert.equal(exported.moneyUnit, 'agorot');
  assert.equal(exported.recurring[0].amountAgorot, 420050);
  assert.equal(exported.recurringInstances[0].amountAgorot, 430000);

  const reimported = Schema.migratePayload(exported, { deviceId: 'dev2' });
  assert.equal(reimported.payload.recurring[0].name, 'שכירות');
  assert.equal(reimported.payload.recurring[0].amountAgorot, 420050);
  assert.equal(reimported.payload.recurringInstances[0].status, 'skipped');

  // Delete template -> tombstone -> appears in trash -> restore
  const nextBundle = { ...base, recurring: [] };
  const diffDel = Schema.diffAllRecords(base, nextBundle, { deviceId: 'dev1', now: '2026-12-11T10:00:00.000Z' });
  assert.equal(diffDel.recurring.tombstones.length, 1);
  const tomb = diffDel.recurring.tombstones[0];
  assert.equal(tomb.id, 'rec-rent');
  assert.ok(tomb.deletedAt);

  const trash = Schema.trashFromRecords(base.months, base.loans, base.notes, [tomb], base.recurringInstances);
  assert.equal(trash.recurring.length, 1);
  assert.equal(trash.all.length, 1);
  assert.equal(trash.all[0].collection, 'recurring');
  assert.ok(trash.all[0].label.includes('שכירות'));

  const restored = Schema.restoreTrashRecord(tomb, { deviceId: 'dev1', now: '2026-12-12T10:00:00.000Z' });
  assert.equal(restored.deletedAt, null);
  assert.equal(restored.rev, tomb.rev + 1);
  assert.equal(restored.amountAgorot, 420050);
});

test('mergeRemoteRecord handles stale remote, clean take-remote, and both-changed conflicts', () => {
  const baseline = {
    id: 'r-feb',
    schemaVersion: 3,
    rev: 2,
    updatedAt: '2026-11-01T10:00:00.000Z',
    deviceId: 'dev-a',
    deletedAt: null,
    sortIndex: 1,
    month: 'פברואר',
    income: 900000,
    invest: 270000,
    investPct: 30,
    special: 0,
    ongoing: 340000,
    incomeComment: '',
    ongoingComment: '',
    specialComment: ''
  };

  const staleRemote = { ...baseline, rev: 2, income: 555500, updatedAt: '2026-11-01T12:00:00.000Z' };
  const localDirty = { ...baseline, income: 920000, updatedAt: '2026-11-01T11:00:00.000Z' };
  const resStale = Schema.mergeRemoteRecord(localDirty, staleRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resStale.action, 'ignore');
  assert.equal(resStale.winner.income, 920000);

  const freshRemote = { ...baseline, rev: 3, deviceId: 'dev-b', income: 950000, updatedAt: '2026-11-01T12:00:00.000Z' };
  const resClean = Schema.mergeRemoteRecord(baseline, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resClean.action, 'take_remote');
  assert.equal(resClean.winner.income, 950000);

  const resConflictRemote = Schema.mergeRemoteRecord(localDirty, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resConflictRemote.action, 'conflict_remote_wins');
  assert.equal(resConflictRemote.conflict, true);
  assert.equal(resConflictRemote.winner.income, 950000);
  assert.equal(resConflictRemote.conflictCopy.conflictOf, 'r-feb');

  const newerLocal = { ...baseline, income: 990000, updatedAt: '2026-11-01T12:30:00.000Z' };
  const resConflictLocal = Schema.mergeRemoteRecord(newerLocal, freshRemote, baseline, { deviceId: 'dev-a', now: '2026-11-01T13:00:00.000Z' });
  assert.equal(resConflictLocal.action, 'conflict_local_wins');
  assert.equal(resConflictLocal.winner.income, 990000);
  assert.equal(resConflictLocal.winner.rev, 4);
  assert.equal(resConflictLocal.conflictCopy.conflictOf, 'r-feb');
});

test('export v2 format -> migratePayload v3 preserves trash records and converts money to agorot', () => {
  const legacy = makeLegacyPayload();
  const base = Schema.payloadToRecords(legacy, { deviceId: 'dev1', updatedAt: '2026-11-01T10:00:00.000Z' });
  const exportV2 = {
    schemaVersion: 2,
    exportedAt: '2026-11-02T10:00:00.000Z',
    mainData: legacy.mainData,
    generalNotes: legacy.generalNotes,
    trash: {
      months: [{ id: 'r-mar', schemaVersion: 2, rev: 2, updatedAt: '2026-11-02T09:00:00.000Z', deviceId: 'dev1', deletedAt: '2026-11-02T09:00:00.000Z', sortIndex: 2, month: 'מרץ 2026', income: 100.5, invest: 0, investPct: 0, special: 0, ongoing: 50.25, incomeComment: '', ongoingComment: '', specialComment: '' }],
      loans: [],
      notes: []
    }
  };

  const migrated = Schema.migratePayload(exportV2, { deviceId: 'dev2' });
  assert.ok(migrated);
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.storagePayload.mainData.v2Rows[0].income, 950000);
  assert.equal(migrated.trash.months.length, 1);
  assert.equal(migrated.trash.months[0].income, 10050);
  assert.equal(migrated.trash.months[0].ongoing, 5025);
  assert.equal(migrated.trash.months[0].schemaVersion, 3);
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

  const olderLegacy = makeLegacyPayload();
  olderLegacy.mainData.lastModifiedAt = '2026-11-04T10:00:00.000Z';
  const resOld = Schema.mergeLegacyOverwrite(base, olderLegacy, { deviceId: 'dev1', now: '2026-11-06T10:00:00.000Z' });
  assert.equal(resOld.upsertsByCol.months.some((m) => m.id === 'r-feb'), false);

  const newerLegacy = makeLegacyPayload();
  newerLegacy.mainData.lastModifiedAt = '2026-11-06T09:00:00.000Z';
  newerLegacy.mainData.v2Rows[1].income = 12000;
  const resNew = Schema.mergeLegacyOverwrite(base, newerLegacy, { deviceId: 'dev1', now: '2026-11-06T10:00:00.000Z' });
  const resurrected = resNew.upsertsByCol.months.find((m) => m.id === 'r-feb');
  assert.ok(resurrected);
  assert.equal(resurrected.deletedAt, null);
  assert.equal(resurrected.income, 1200000);
});

test('junk inputs never throw and return null', () => {
  const junk = [null, undefined, '', 'hello', 123, true, [], {}, { mainData: null }, { mainData: { v2Rows: 'nope' } }];
  for (const val of junk) {
    assert.equal(Schema.migratePayload(val), null);
  }
});

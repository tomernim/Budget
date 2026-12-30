import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Money = require('../js/money.js');

function loadCoreInVm(initialLocalStorage = {}) {
  const store = new Map(Object.entries(initialLocalStorage));
  const noop = () => {};
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
  };
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Intl,
    BigInt,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    Map,
    Set,
    setTimeout,
    clearTimeout,
    navigator: { onLine: true },
    location: { protocol: 'http:', hostname: 'localhost', search: '' },
    document: {
      addEventListener: noop,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: { getAttribute: () => null, setAttribute: noop },
      body: { classList: { toggle: noop, add: noop, remove: noop } }
    },
    localStorage: mockStorage,
    sessionStorage: mockStorage,
    matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop })
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const moneyCode = fs.readFileSync(new URL('../js/money.js', import.meta.url), 'utf8');
  const schemaCode = fs.readFileSync(new URL('../js/schema.js', import.meta.url), 'utf8');
  const coreCode = fs.readFileSync(new URL('../js/core.js', import.meta.url), 'utf8');

  vm.runInContext(moneyCode, sandbox, { filename: 'js/money.js' });
  vm.runInContext(schemaCode, sandbox, { filename: 'js/schema.js' });
  vm.runInContext(coreCode, sandbox, { filename: 'js/core.js' });

  return { BudgetApp: sandbox.BudgetApp, BudgetSchema: sandbox.BudgetSchema, BudgetMoney: sandbox.BudgetMoney, store };
}

test('toAgorot and toAgorotOrNull round half away from zero including .005 and negatives', () => {
  assert.equal(Money.toAgorot(0), 0);
  assert.ok(Object.is(Money.toAgorot(-0), 0));
  assert.equal(Money.toAgorot(0.004), 0);
  assert.equal(Money.toAgorot(0.005), 1);
  assert.equal(Money.toAgorot(-0.004), 0);
  assert.ok(Object.is(Money.toAgorot(-0.004), 0));
  assert.equal(Money.toAgorot(-0.005), -1);
  assert.equal(Money.toAgorot(1.005), 101);
  assert.equal(Money.toAgorot(-1.005), -101);
  assert.equal(Money.toAgorot(0.145), 15);
  assert.equal(Money.toAgorot(-0.145), -15);
  assert.equal(Money.toAgorot(35.855), 3586);
  assert.equal(Money.toAgorot(0.1 + 0.2), 30);
  assert.equal(Money.toAgorot('1,234.50 ₪'), 123450);
  assert.equal(Money.toAgorot('-99.995'), -10000);
  assert.equal(Money.toAgorot(''), 0);
  assert.equal(Money.toAgorot(null), 0);
  assert.equal(Money.toAgorot(undefined), 0);
  assert.equal(Money.toAgorot('not-a-number'), 0);

  assert.equal(Money.toAgorotOrNull(''), null);
  assert.equal(Money.toAgorotOrNull(null), null);
  assert.equal(Money.toAgorotOrNull(undefined), null);
  assert.equal(Money.toAgorotOrNull('abc'), null);
  assert.equal(Money.toAgorotOrNull(NaN), null);
  assert.equal(Money.toAgorotOrNull(Infinity), null);
  assert.equal(Money.toAgorotOrNull('0'), 0);
  assert.equal(Money.toAgorotOrNull('12.34'), 1234);
  assert.equal(Money.toAgorotOrNull('1e-2'), 1);
  assert.equal(Money.toAgorotOrNull('1.5e2'), 15000);
});

test('fromAgorot round-trip is exact and normalizes -0', () => {
  assert.ok(Object.is(Money.fromAgorot(-0), 0));
  for (const ag of [0, 1, -1, 30, 101, -101, 123456, -987654, 500000]) {
    assert.equal(Money.toAgorot(Money.fromAgorot(ag)), ag);
  }
  assert.equal(Money.fromAgorot(30), 0.3);
  assert.equal(Money.fromAgorot(123450), 1234.5);
});

test('addAgorot, sumAgorot, and mulAgorotByRate are exact', () => {
  assert.equal(Money.addAgorot(10, 20), 30);
  assert.equal(Money.addAgorot(-10, 10), 0);
  assert.ok(Object.is(Money.addAgorot(-10, 10), 0));
  assert.equal(Money.sumAgorot([10, 20, 30, -5]), 55);
  assert.equal(Money.sumAgorot([]), 0);
  assert.equal(Money.sumAgorot(10, 20, 30), 60);

  // Rate multiplication rounds half away from zero per line
  assert.equal(Money.mulAgorotByRate(1, 0.5), 1);
  assert.equal(Money.mulAgorotByRate(-1, 0.5), -1);
  assert.equal(Money.mulAgorotByRate(100, 0.145), 15);
  assert.equal(Money.mulAgorotByRate(-100, 0.145), -15);
  assert.equal(Money.mulAgorotByRate(10000, 0.17), 1700);
  assert.equal(Money.mulAgorotByRate(1000, 0), 0);
  assert.equal(Money.mulAgorotByRate(0, 1.5), 0);
});

test('formatAgorot and formatShekels keep whole shekels whole and show 2 decimals for agorot', () => {
  const whole = Money.formatAgorot(120000);
  assert.ok(whole.includes('1,200'), `Expected 1,200 in ${whole}`);
  assert.ok(!whole.includes('.00'), `Whole shekels should not include .00 in ${whole}`);
  assert.ok(whole.includes('₪'));

  const frac = Money.formatAgorot(120050);
  assert.ok(frac.includes('1,200.50'), `Expected 1,200.50 in ${frac}`);
  assert.ok(frac.includes('₪'));

  const neg = Money.formatAgorot(-50000);
  assert.ok(neg.includes('500') && neg.includes('-'), `Expected negative 500 in ${neg}`);

  const forced = Money.formatAgorot(120000, { forceDecimals: true });
  assert.ok(forced.includes('1,200.00'), `Expected 1,200.00 in ${forced}`);

  assert.equal(Money.formatShekels(1234.5), Money.formatAgorot(123450));
});

test('Asia/Jerusalem month attribution and DST-safe date boundaries', () => {
  // 2026-12-31T22:30Z is 2027-01-01 00:30 IST (UTC+2)
  const newYearInstant = new Date('2026-12-31T22:30:00.000Z');
  assert.equal(Money.todayYMDJerusalem(newYearInstant), '2027-01-01');
  assert.equal(Money.monthKeyOfYMD(newYearInstant), '2027-01');

  // 2026-12-31T21:59Z is 2026-12-31 23:59 IST
  const beforeMidnight = new Date('2026-12-31T21:59:00.000Z');
  assert.equal(Money.todayYMDJerusalem(beforeMidnight), '2026-12-31');
  assert.equal(Money.monthKeyOfYMD(beforeMidnight), '2026-12');

  // Summer IDT (UTC+3): 2026-06-30T21:30Z is 2026-07-01 00:30 IDT
  const summerBoundary = new Date('2026-06-30T21:30:00.000Z');
  assert.equal(Money.todayYMDJerusalem(summerBoundary), '2026-07-01');

  assert.deepEqual(Money.monthBoundariesJerusalem('2027-02'), {
    monthKey: '2027-02',
    startYMD: '2027-02-01',
    endYMD: '2027-02-28',
    daysInMonth: 28
  });
  assert.deepEqual(Money.monthBoundariesJerusalem('2028-02'), {
    monthKey: '2028-02',
    startYMD: '2028-02-01',
    endYMD: '2028-02-29',
    daysInMonth: 29
  });
  assert.equal(Money.isYMDInMonth('2027-01-01', '2027-01'), true);
  assert.equal(Money.isYMDInMonth('2026-12-31', '2027-01'), false);
  assert.equal(Money.isYMDInMonth('2027-02-29', '2027-02'), false);
  assert.equal(Money.diffDaysYMD('2027-03-25', '2027-03-28'), 3); // crosses Israel DST spring-forward cleanly
  assert.equal(Money.addDaysYMD('2027-03-25', 3), '2027-03-28');
});

test('generateOccurrences handles monthly day-31 clamping (non-leap & leap) without drift', () => {
  const tmpl2027 = {
    id: 'rent',
    name: 'שכירות',
    kind: 'expense',
    amountAgorot: 400000,
    frequency: 'monthly',
    dayOfMonth: 31,
    startDate: '2027-01-31',
    endDate: null,
    active: true
  };
  assert.deepEqual(
    Money.generateOccurrences(tmpl2027, '2027-01-01', '2027-05-31'),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']
  );

  const tmpl2028 = { ...tmpl2027, startDate: '2028-01-31' };
  assert.deepEqual(
    Money.generateOccurrences(tmpl2028, '2028-01-01', '2028-04-30'),
    ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']
  );
});

test('generateOccurrences handles yearly Feb-29, weekly interval, endDate inclusive, and active=false', () => {
  const yearlyLeap = {
    id: 'leap-sub',
    name: 'מנוי שנתי',
    kind: 'expense',
    amountAgorot: 12000,
    frequency: 'yearly',
    monthOfYear: 2,
    dayOfMonth: 29,
    startDate: '2028-02-29',
    endDate: null,
    active: true
  };
  assert.deepEqual(
    Money.generateOccurrences(yearlyLeap, '2028-01-01', '2032-12-31'),
    ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']
  );

  const biWeekly = {
    id: 'cleaner',
    name: 'ניקיון',
    kind: 'expense',
    amountAgorot: 25000,
    frequency: 'weekly',
    intervalWeeks: 2,
    startDate: '2027-01-04',
    endDate: '2027-02-15',
    active: true
  };
  assert.deepEqual(
    Money.generateOccurrences(biWeekly, '2027-01-01', '2027-03-31'),
    ['2027-01-04', '2027-01-18', '2027-02-01', '2027-02-15'] // endDate inclusive
  );

  const paused = { ...biWeekly, active: false };
  assert.deepEqual(Money.generateOccurrences(paused, '2027-01-01', '2027-03-31'), []);
});

test('resolveRecurringOccurrences handles deterministic overrides, skip, edit amount, and due-soon alerts', () => {
  const templates = [
    {
      id: 'tmpl-rent',
      name: 'שכירות',
      kind: 'expense',
      amountAgorot: 400000,
      frequency: 'monthly',
      dayOfMonth: 31,
      startDate: '2027-01-31',
      endDate: null,
      active: true
    },
    {
      id: 'tmpl-gym',
      name: 'חדר כושר',
      kind: 'expense',
      amountAgorot: 20000,
      frequency: 'monthly',
      dayOfMonth: 5,
      startDate: '2027-01-05',
      endDate: null,
      active: true
    }
  ];

  // Skip Feb 28 rent, edit Mar 31 rent amount; Jan 31 rent is overdue relative to 2027-02-02; Feb 5 gym is 3 days away
  const instances = [
    { id: 'tmpl-rent@2027-02-28', templateId: 'tmpl-rent', occurrenceDate: '2027-02-28', status: 'skipped', amountAgorot: null, note: '', paidAt: null },
    { id: 'tmpl-rent@2027-03-31', templateId: 'tmpl-rent', occurrenceDate: '2027-03-31', status: 'pending', amountAgorot: 425050, note: 'עדכון חד-פעמי', paidAt: null }
  ];

  const res = Money.resolveRecurringOccurrences(templates, instances, '2027-01-01', '2027-04-01', '2027-02-02');
  const janRent = res.occurrences.find((o) => o.id === 'tmpl-rent@2027-01-31');
  const febRent = res.occurrences.find((o) => o.id === 'tmpl-rent@2027-02-28');
  const marRent = res.occurrences.find((o) => o.id === 'tmpl-rent@2027-03-31');
  const febGym = res.occurrences.find((o) => o.id === 'tmpl-gym@2027-02-05');

  assert.equal(janRent.status, 'pending');
  assert.equal(janRent.amountAgorot, 400000);
  assert.equal(janRent.isOverdue, true);

  assert.equal(febRent.status, 'skipped');
  assert.equal(febRent.amountAgorot, 400000);
  assert.equal(febRent.isOverdue, false);
  assert.equal(febRent.isDueSoon, false);

  assert.equal(marRent.status, 'pending');
  assert.equal(marRent.amountAgorot, 425050);
  assert.equal(marRent.hasAmountOverride, true);
  assert.equal(templates[0].amountAgorot, 400000); // template untouched

  assert.equal(febGym.isDueSoon, true); // 3 days away (inclusive)
  assert.equal(res.overdueCount, 2); // jan gym (2027-01-05) + jan rent (2027-01-31)
  assert.equal(res.dueSoonCount, 1); // feb gym (2027-02-05)
  assert.equal(res.nearestDueDate, '2027-01-05');
});

test('computeSeries in js/core.js sums in integer agorot without float traps', () => {
  const { BudgetApp } = loadCoreInVm();
  const rows = [
    {
      id: 'm1',
      month: 'ינואר',
      income: 0.1,
      invest: 0,
      investPct: 0,
      special: 0,
      ongoing: 0,
      incomeItems: [{ id: 'a', label: 'א', amount: 0.1 }, { id: 'b', label: 'ב', amount: 0.2 }]
    },
    {
      id: 'm2',
      month: 'פברואר',
      income: 19.99,
      invest: 0,
      investPct: 0,
      special: 0.01,
      ongoing: 0.02
    }
  ];
  const series = BudgetApp.computeSeries(0.1, rows, 0, [{ id: 'l1', direction: 'lent', amount: 0.05, giveMonthId: 'm2', returnMonthId: '' }]);
  assert.equal(series.rows[0].income, 0.3);
  assert.equal(series.rows[0].incomeAgorot, 30);
  assert.equal(series.rows[0].endBalance, 0.4);
  assert.equal(series.rows[0].endBalanceAgorot, 40);

  assert.equal(series.rows[1].net, 19.91);
  assert.equal(series.rows[1].netAgorot, 1991);
  assert.equal(series.endBalance, 20.31);
  assert.equal(series.endBalanceAgorot, 2031);
  assert.equal(series.totalIncome, 20.29);
  assert.equal(series.totalIncomeAgorot, 2029);
  assert.equal(series.totalExpenses, 0.03);
  assert.equal(series.totalExpensesAgorot, 3);
  assert.equal(series.totalNet, 20.21);
  assert.equal(series.totalNetAgorot, 2021);
});

test('local-only loadLocalPayload migrates v2 storage to v3 integer agorot and writes backup', () => {
  const v2Stored = {
    schemaVersion: 2,
    version: 3,
    updatedAt: '2026-12-01T10:00:00.000Z',
    mainData: {
      v2StartBalance: 100.25,
      ongoingPresets: [{ label: 'בסיסי', amount: 1600.5 }, { label: 'מורחב', amount: 3200 }],
      v2Rows: [
        { id: 'r1', month: 'ינואר', income: 1000.1, invest: 200.2, investPct: 20, special: 0, ongoing: 500.05, incomeComment: '', ongoingComment: '', specialComment: '' }
      ],
      v2Loans: [{ id: 'l1', direction: 'lent', amount: 150.75, note: 'חבר', giveMonthId: '', returnMonthId: 'r1', installments: 1, repaid: false }],
      v2SafetyCushion: 2500.5,
      v2NovRoundingAdj: -0.35
    },
    generalNotes: { collapsed: false, freeText: '', items: [{ id: 'n1', kind: 'expense', text: 'בדיקה', amount: 19.99 }] },
    aiSettings: { model: 'gemini-helium' },
    aiGoalHistory: [],
    aiInsightsCache: null,
    aiUsage: { v: 1, updatedAt: '', days: {}, months: {} }
  };

  const { BudgetApp, store } = loadCoreInVm({
    budget_v2_account_state_v2: JSON.stringify(v2Stored)
  });

  const loaded = BudgetApp.loadLocalPayload();
  assert.equal(loaded.schemaVersion, 3);
  assert.equal(loaded.moneyUnit, 'shekels');
  assert.equal(loaded.mainData.v2StartBalance, 100.25);
  assert.equal(loaded.mainData.v2Rows[0].income, 1000.1);
  assert.equal(loaded.mainData.v2Loans[0].amount, 150.75);
  assert.equal(loaded.generalNotes.items[0].amount, 19.99);

  const savedRaw = store.get('budget_v2_account_state_v2');
  const saved = JSON.parse(savedRaw);
  assert.equal(saved.schemaVersion, 3);
  assert.equal(saved.moneyUnit, 'agorot');
  assert.equal(saved.mainData.v2StartBalance, 10025);
  assert.equal(saved.mainData.v2Rows[0].income, 100010);
  assert.equal(saved.mainData.v2Rows[0].invest, 20020);
  assert.equal(saved.mainData.v2Rows[0].ongoing, 50005);
  assert.equal(saved.mainData.v2Loans[0].amount, 15075);
  assert.equal(saved.mainData.v2SafetyCushion, 250050);
  assert.equal(saved.mainData.v2NovRoundingAdj, -35);
  assert.equal(saved.generalNotes.items[0].amount, 1999);

  const backupKeys = [...store.keys()].filter((k) => k.startsWith('budget_pre_migration_v3_backup_'));
  assert.equal(backupKeys.length, 1);
  assert.equal(JSON.parse(store.get(backupKeys[0])).schemaVersion, 2);
});

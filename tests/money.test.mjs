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

test('selectPreviousMonthRow picks latest row strictly before current Asia/Jerusalem month, falls back to earliest when none before current, and returns null when empty', () => {
  const { BudgetApp } = loadCoreInVm();

  // 1. Empty / non-array inputs
  assert.equal(BudgetApp.selectPreviousMonthRow([]), null);
  assert.equal(BudgetApp.selectPreviousMonthRow(null), null);

  // 2. Past + current + future months (yearless cross-year rollover anchored at Jan 2027) -> chooses Dec, NOT current Jan
  const rawMixed = [
    { id: 'r-nov', month: 'נובמבר', income: 8000, invest: 2000, special: 0, ongoing: 3000 },
    { id: 'r-dec', month: 'דצמבר', income: 8000, invest: 2000, special: 0, ongoing: 3000 },
    { id: 'r-jan', month: 'ינואר', income: 9000, invest: 2000, special: 500, ongoing: 3000 },
    { id: 'r-feb', month: 'פברואר', income: 9000, invest: 2000, special: 0, ongoing: 3000 },
    { id: 'r-mar', month: 'מרץ', income: 9000, invest: 2000, special: 0, ongoing: 3000 }
  ];
  const fullSeries = BudgetApp.computeSeries(1000, rawMixed, 0, []);
  const selPrev = BudgetApp.selectPreviousMonthRow(fullSeries.rows, '2027-01-15');
  assert.ok(selPrev);
  assert.equal(selPrev.row.id, 'r-dec');
  assert.equal(selPrev.row.month, 'דצמבר');
  assert.equal(selPrev.row.endBalance, 7000); // 1000 + 3000 (Nov) + 3000 (Dec); excludes current Jan & future Feb/Mar
  assert.notEqual(selPrev.row.endBalance, fullSeries.endBalance); // fullSeries.endBalance is 18500
  assert.equal(selPrev.isFallback, false);

  // 3. Exact previous month missing -> chooses latest earlier month (both explicit year and yearless)
  const missingPrevExplicit = BudgetApp.computeSeries(1000, [
    { id: 'mp-oct', month: 'אוקטובר 2026', income: 5000, invest: 0, special: 0, ongoing: 3000 },
    { id: 'mp-nov', month: 'נובמבר 2026', income: 5000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'mp-jan', month: 'ינואר 2027', income: 5000, invest: 0, special: 0, ongoing: 2000 },
    { id: 'mp-feb', month: 'פברואר 2027', income: 5000, invest: 0, special: 0, ongoing: 2000 }
  ], 0, []);
  const selEarlierExp = BudgetApp.selectPreviousMonthRow(missingPrevExplicit.rows, '2027-01-15');
  assert.equal(selEarlierExp.row.id, 'mp-nov');
  assert.equal(selEarlierExp.row.endBalance, 5500);
  assert.equal(selEarlierExp.isFallback, false);

  const missingPrevYearless = BudgetApp.computeSeries(1000, [
    { id: 'mpy-oct', month: 'אוקטובר', income: 5000, invest: 0, special: 0, ongoing: 3000 },
    { id: 'mpy-nov', month: 'נובמבר', income: 5000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'mpy-jan', month: 'ינואר', income: 5000, invest: 0, special: 0, ongoing: 2000 }
  ], 0, []);
  const selEarlierYl = BudgetApp.selectPreviousMonthRow(missingPrevYearless.rows, '2027-01-15');
  assert.equal(selEarlierYl.row.id, 'mpy-nov');
  assert.equal(selEarlierYl.row.endBalance, 5500);
  assert.equal(selEarlierYl.isFallback, false);

  // Yearless with both previous AND current month missing across year rollover
  const missingPrevAndCurYl = BudgetApp.computeSeries(1000, [
    { id: 'mpcy-nov', month: 'נובמבר', income: 5000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'mpcy-feb', month: 'פברואר', income: 5000, invest: 0, special: 0, ongoing: 2000 }
  ], 0, []);
  const selEarlierSkipBoth = BudgetApp.selectPreviousMonthRow(missingPrevAndCurYl.rows, '2027-01-15');
  assert.equal(selEarlierSkipBoth.row.id, 'mpcy-nov');
  assert.equal(selEarlierSkipBoth.row.endBalance, 3500);
  assert.equal(selEarlierSkipBoth.isFallback, false);

  // 4. Asia/Jerusalem midnight boundary: 2026-12-31T22:30:00Z is 2027-01-01 00:30 in Jerusalem (current=Jan -> prev=Dec)
  const tzRows = BudgetApp.computeSeries(0, [
    { id: 'm-nov', month: 'נובמבר 2026', income: 5000, invest: 0, special: 0, ongoing: 2000 },
    { id: 'm-dec', month: 'דצמבר 2026', income: 5000, invest: 0, special: 0, ongoing: 1000 },
    { id: 'm-jan', month: 'ינואר 2027', income: 5000, invest: 0, special: 0, ongoing: 2000 },
    { id: 'm-feb', month: 'פברואר 2027', income: 5000, invest: 0, special: 0, ongoing: 1000 }
  ], 0, []).rows;
  const afterIlMidnight = BudgetApp.selectPreviousMonthRow(tzRows, new Date('2026-12-31T22:30:00Z'));
  assert.equal(afterIlMidnight.row.id, 'm-dec');
  assert.equal(afterIlMidnight.row.endBalance, 7000);

  // 2026-12-31T21:30:00Z is still 2026-12-31 23:30 in Jerusalem (current=Dec -> prev=Nov)
  const beforeIlMidnight = BudgetApp.selectPreviousMonthRow(tzRows, new Date('2026-12-31T21:30:00Z'));
  assert.equal(beforeIlMidnight.row.id, 'm-nov');
  assert.equal(beforeIlMidnight.row.endBalance, 3000);

  // 5. Only past months present (including manualEndBalance & negative balance)
  const pastSeries = BudgetApp.computeSeries(500, [
    { id: 'p-oct', month: 'אוקטובר 2026', income: 4000, invest: 0, special: 0, ongoing: 3500 },
    { id: 'p-nov', month: 'נובמבר 2026', income: 4000, invest: 0, special: 0, ongoing: 5500, manualEndBalance: -1250.5 }
  ], 0, []);
  const selPast = BudgetApp.selectPreviousMonthRow(pastSeries.rows, '2027-01-01');
  assert.equal(selPast.row.id, 'p-nov');
  assert.equal(selPast.row.endBalance, -1250.5);
  assert.equal(selPast.row.endBalanceAgorot, -125050);
  assert.equal(selPast.isFallback, false);

  // Yearless locked/closed past months across Jan rollover
  const lockedYearless = BudgetApp.computeSeries(1000, [
    { id: 'ly-nov', month: 'נובמבר', income: 5000, invest: 0, special: 0, ongoing: 3000, locked: true },
    { id: 'ly-dec', month: 'דצמבר', income: 5000, invest: 0, special: 0, ongoing: 2500, locked: true }
  ], 0, []);
  const selLockedYearless = BudgetApp.selectPreviousMonthRow(lockedYearless.rows, '2027-01-01');
  assert.equal(selLockedYearless.row.id, 'ly-dec');
  assert.equal(selLockedYearless.row.endBalance, 5500);
  assert.equal(selLockedYearless.isFallback, false);

  // 6. Only current/future rows -> falls back to earliest row (explicit & yearless, current+future & future-only)
  const curAndFutureExplicit = BudgetApp.computeSeries(2000, [
    { id: 'cf-jan', month: 'ינואר 2027', income: 6000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'cf-feb', month: 'פברואר 2027', income: 6000, invest: 0, special: 0, ongoing: 3000 }
  ], 0, []);
  const selCurFutureExp = BudgetApp.selectPreviousMonthRow(curAndFutureExplicit.rows, '2027-01-15');
  assert.equal(selCurFutureExp.row.id, 'cf-jan');
  assert.equal(selCurFutureExp.index, 0);
  assert.equal(selCurFutureExp.row.endBalance, 5500);
  assert.equal(selCurFutureExp.isFallback, true);

  const curAndFutureYearless = BudgetApp.computeSeries(2000, [
    { id: 'cfy-jan', month: 'ינואר', income: 6000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'cfy-feb', month: 'פברואר', income: 6000, invest: 0, special: 0, ongoing: 3000 }
  ], 0, []);
  const selCurFutureYl = BudgetApp.selectPreviousMonthRow(curAndFutureYearless.rows, '2027-01-15');
  assert.equal(selCurFutureYl.row.id, 'cfy-jan');
  assert.equal(selCurFutureYl.index, 0);
  assert.equal(selCurFutureYl.isFallback, true);

  const futureExplicit = BudgetApp.computeSeries(2000, [
    { id: 'f-feb', month: 'פברואר 2027', income: 6000, invest: 0, special: 0, ongoing: 3000 },
    { id: 'f-mar', month: 'מרץ 2027', income: 6000, invest: 0, special: 0, ongoing: 3000 }
  ], 0, []);
  const selFutureExp = BudgetApp.selectPreviousMonthRow(futureExplicit.rows, '2027-01-01');
  assert.equal(selFutureExp.row.id, 'f-feb');
  assert.equal(selFutureExp.index, 0);
  assert.equal(selFutureExp.row.endBalance, 5000);
  assert.equal(selFutureExp.isFallback, true);

  const futureYearless = BudgetApp.computeSeries(2000, [
    { id: 'fy-feb', month: 'פברואר', income: 4000, invest: 0, special: 0, ongoing: 2500 },
    { id: 'fy-mar', month: 'מרץ', income: 4000, invest: 0, special: 0, ongoing: 2500 }
  ], 0, []);
  const selFutureYl = BudgetApp.selectPreviousMonthRow(futureYearless.rows, '2027-01-01');
  assert.equal(selFutureYl.row.id, 'fy-feb');
  assert.equal(selFutureYl.isFallback, true);

  // 7. Full-data selection remains unchanged when table range filter hides past/locked months
  const filterSource = BudgetApp.computeSeries(1000, [
    { id: 'fs-dec', month: 'דצמבר 2026', income: 5000, invest: 0, special: 0, ongoing: 3000, locked: true },
    { id: 'fs-jan', month: 'ינואר 2027', income: 5000, invest: 0, special: 0, ongoing: 2000, locked: true },
    { id: 'fs-feb', month: 'פברואר 2027', income: 5000, invest: 0, special: 0, ongoing: 2000, locked: false }
  ], 0, []);
  const curIdx = BudgetApp.findCurrentMonthIndex(filterSource.rows, '2027-01-10');
  const unlockedView = BudgetApp.filterComputedSeriesByRange(filterSource, 'unlocked', curIdx).series;
  assert.equal(unlockedView.rows.length, 1);
  assert.equal(unlockedView.rows[0].id, 'fs-feb');
  const fullSelection = BudgetApp.selectPreviousMonthRow(filterSource.rows, '2027-01-10');
  assert.equal(fullSelection.row.id, 'fs-dec');
  assert.equal(fullSelection.row.endBalance, 3000);
});

test('app.js renderMain updates hero last-month balance live, keeps it independent of range filters, styles negative as danger, and hides when empty', () => {
  const noop = () => {};
  function makeClassList(initial = []) {
    const set = new Set(initial.filter(Boolean));
    return {
      add: (...cls) => cls.forEach((c) => c && set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      toggle: (c, force) => {
        const shouldAdd = force === undefined ? !set.has(c) : !!force;
        if (shouldAdd) set.add(c);
        else set.delete(c);
        return shouldAdd;
      },
      contains: (c) => set.has(c)
    };
  }

  const byId = new Map();
  function makeEl(id = '', classes = [], attrs = {}) {
    const dataChildren = new Map();
    let htmlStr = '';
    const el = {
      id,
      value: '',
      textContent: '',
      disabled: false,
      title: '',
      style: {},
      dataset: {},
      childNodes: [],
      attrs: { ...attrs },
      classList: makeClassList(classes),
      addEventListener: noop,
      removeEventListener: noop,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      getAttribute(k) { return this.attrs[k] ?? null; },
      focus: noop,
      select: noop,
      querySelector(sel) {
        const mKey = sel.match(/^\[data-tier-key="([^"]+)"\]$/);
        if (mKey) return dataChildren.get(`data-tier-key="${mKey[1]}"`) || null;
        const mAttr = sel.match(/^\[(data-[a-z0-9-]+)\]$/i);
        if (mAttr) return dataChildren.get(mAttr[1]) || null;
        return null;
      },
      querySelectorAll() { return []; }
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => htmlStr,
      set: (val) => {
        htmlStr = String(val ?? '');
        dataChildren.clear();
        for (const tagMatch of htmlStr.matchAll(/<([a-z0-9]+)\b([^>]*)>/gi)) {
          const attrBlob = tagMatch[2];
          const clsMatch = attrBlob.match(/\bclass="([^"]*)"/);
          const clsList = clsMatch ? clsMatch[1].split(/\s+/) : [];
          const idMatch = attrBlob.match(/\bid="([^"]+)"/);
          const child = makeEl(idMatch ? idMatch[1] : '', clsList);
          if (idMatch) byId.set(idMatch[1], child);
          for (const dm of attrBlob.matchAll(/\b(data-[a-z0-9-]+)(?:="([^"]*)")?/gi)) {
            dataChildren.set(dm[1], child);
            if (dm[2] !== undefined) {
              dataChildren.set(`${dm[1]}="${dm[2]}"`, child);
            }
          }
        }
      }
    });
    return el;
  }

  function getOrCreateById(id) {
    if (!byId.has(id)) byId.set(id, makeEl(id));
    return byId.get(id);
  }

  const store = new Map();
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
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    history: { replaceState: noop },
    navigator: { onLine: true },
    location: { protocol: 'http:', hostname: 'localhost', pathname: '/', search: '', hash: '' },
    document: {
      activeElement: null,
      addEventListener: noop,
      contains: () => true,
      getElementById: (id) => getOrCreateById(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: { getAttribute: () => 'pink', setAttribute: noop },
      body: { classList: makeClassList() }
    },
    localStorage: mockStorage,
    sessionStorage: mockStorage,
    matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop })
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of ['../js/escape.js', '../js/money.js', '../js/schema.js', '../js/core.js', '../app.js']) {
    const code = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }

  const { BudgetApp } = sandbox;
  const kpisEl = getOrCreateById('mainKpis');

  // Set deterministic test rows with explicit years around current Asia/Jerusalem date
  const curYm = BudgetApp.getJerusalemYearMonth();
  const prevTotal = curYm.year * 12 + curYm.monthIdx - 1;
  const earlierTotal = curYm.year * 12 + curYm.monthIdx - 2;
  const nextTotal = curYm.year * 12 + curYm.monthIdx + 1;
  const H = BudgetApp.CONSTANTS.HEBREW_MONTHS;

  const curLabel = `${H[curYm.monthIdx]} ${curYm.year}`;
  const prevLabel = `${H[((prevTotal % 12) + 12) % 12]} ${Math.floor(prevTotal / 12)}`;
  const earlierLabel = `${H[((earlierTotal % 12) + 12) % 12]} ${Math.floor(earlierTotal / 12)}`;
  const nextLabel = `${H[((nextTotal % 12) + 12) % 12]} ${Math.floor(nextTotal / 12)}`;

  BudgetApp.state.appPayload.mainData.v2StartBalance = 5000;
  BudgetApp.state.appPayload.mainData.v2Rows = [
    { id: 'r-prev', month: prevLabel, income: 8000, invest: 2000, investPct: 25, special: 0, ongoing: 3000, locked: true },
    { id: 'r-cur', month: curLabel, income: 8000, invest: 2000, investPct: 25, special: 500, ongoing: 3000, locked: true },
    { id: 'r-next', month: nextLabel, income: 8000, invest: 2000, investPct: 25, special: 0, ongoing: 3000, locked: false }
  ];

  // 1. Initial render shows end-of-period balance (includes future) AND previous month end balance (NOT current month)
  BudgetApp.renderMain();
  assert.ok(kpisEl.innerHTML.includes('hero-shape-decor'), 'hero animation decor must stay intact');
  assert.ok(kpisEl.innerHTML.includes('יתרה בחשבון'), 'account balance label must render');

  const wrapEl = kpisEl.querySelector('[data-hero-last-month-wrap]');
  const lblEl = kpisEl.querySelector('[data-hero-last-month-label]');
  const balEl = kpisEl.querySelector('[data-hero-last-month-balance]');
  const endEl = kpisEl.querySelector('[data-hero-end-balance]');

  assert.equal(wrapEl.classList.contains('hidden'), false);
  assert.equal(lblEl.textContent, `לפי סוף ${prevLabel}`);
  assert.ok(balEl.textContent.includes('8,000'), `expected 8,000 for previous month, got ${balEl.textContent}`);
  assert.ok(endEl.textContent.includes('13,500'), `expected 13,500 for end of period, got ${endEl.textContent}`);
  assert.equal(balEl.classList.contains('is-danger'), false);

  // 2. Filtering table ('fromCurrent' or 'unlocked') hiding previous month must NOT change previous-month balance block
  BudgetApp.state.rangeFilters.main = 'fromCurrent';
  BudgetApp.renderMain();
  assert.equal(lblEl.textContent, `לפי סוף ${prevLabel}`);
  assert.ok(balEl.textContent.includes('8,000'));

  BudgetApp.state.rangeFilters.main = 'unlocked';
  BudgetApp.renderMain();
  assert.equal(lblEl.textContent, `לפי סוף ${prevLabel}`);
  assert.ok(balEl.textContent.includes('8,000'));

  // 3. Negative previous-month balance updates live and styles with is-danger
  BudgetApp.state.rangeFilters.main = 'all';
  BudgetApp.state.appPayload.mainData.v2Rows[0].ongoing = 12500; // net becomes -6500 -> 5000 - 6500 = -1500
  BudgetApp.renderMain();
  assert.ok(balEl.textContent.includes('1,500') && balEl.textContent.includes('-'), `expected -1,500, got ${balEl.textContent}`);
  assert.equal(balEl.classList.contains('is-danger'), true);

  // 4. Exact previous month missing -> earlier month chosen and named
  BudgetApp.state.appPayload.mainData.v2Rows = [
    { id: 'r-earlier', month: earlierLabel, income: 8000, invest: 2000, investPct: 25, special: 0, ongoing: 2000, locked: true },
    { id: 'r-cur', month: curLabel, income: 8000, invest: 2000, investPct: 25, special: 500, ongoing: 3000, locked: false },
    { id: 'r-next', month: nextLabel, income: 8000, invest: 2000, investPct: 25, special: 0, ongoing: 3000, locked: false }
  ];
  BudgetApp.renderMain();
  assert.equal(lblEl.textContent, `לפי סוף ${earlierLabel}`);
  assert.ok(balEl.textContent.includes('9,000'), `expected 9,000 for earlier month, got ${balEl.textContent}`);
  assert.equal(balEl.classList.contains('is-danger'), false);

  // 5. Only current and future rows -> falls back to earliest row (current month)
  BudgetApp.state.appPayload.mainData.v2Rows = [
    { id: 'r-cur', month: curLabel, income: 8000, invest: 2000, investPct: 25, special: 500, ongoing: 3000, locked: false },
    { id: 'r-next', month: nextLabel, income: 8000, invest: 2000, investPct: 25, special: 0, ongoing: 3000, locked: false }
  ];
  BudgetApp.renderMain();
  assert.equal(lblEl.textContent, `לפי סוף ${curLabel}`);
  assert.ok(balEl.textContent.includes('7,500'), `expected 7,500 fallback for earliest row, got ${balEl.textContent}`);

  // 6. Inline safety cushion editor still works cleanly
  BudgetApp.state.isEditingSafetyCushion = true;
  BudgetApp.renderMain();
  assert.ok(byId.has('mainSafetyCushionInput'), 'safety cushion input must render when editing');
  BudgetApp.state.isEditingSafetyCushion = false;

  // 7. Empty rows hides the account balance element
  BudgetApp.state.appPayload.mainData.v2Rows = [];
  BudgetApp.renderMain();
  assert.equal(wrapEl.classList.contains('hidden'), true);
});

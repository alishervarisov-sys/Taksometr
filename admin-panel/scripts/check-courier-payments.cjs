const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const widgets = new Proxy({}, {get: (_, name) => name});
let receive, fail, subscriptions = 0, unsubscribed = 0;
let now = Date.parse('2026-10-31T12:00:00+05:00'), tick, timersCleared = 0;
class Clock extends Date { static now() { return now; } }
const dateModule = {exports: {}};
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/statisticsPeriod.ts'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText).runInNewContext({module: dateModule, exports: dateModule.exports, Date: Clock});
const {dushanbeDayStart, statisticsDateRange} = dateModule.exports;
const today = dushanbeDayStart(now), day = 86400000;
assert.equal(today, Date.parse('2026-10-30T19:00:00Z'));
assert.equal(dushanbeDayStart(today - 1), today - day, 'Dushanbe midnight includes the previous UTC evening');
assert.equal(dushanbeDayStart(today + day), today + day, 'New Dushanbe day starts at 19:00 UTC');
const custom = statisticsDateRange('custom', '2026-10-01', '2026-10-31', now);
assert.equal(custom.startDate, Date.parse('2026-09-30T19:00:00Z'));
assert.equal(custom.endDate, Date.parse('2026-10-31T18:59:59.999Z'));
assert.equal(statisticsDateRange('today', '', '', now).startDate, today);
assert.equal(statisticsDateRange('yesterday', '', '', now).endDate, today - 1);
const firestore = {
  collection: (_, name) => {assert.equal(name, 'transactions'); return name;},
  where: (...args) => {assert.deepEqual(args, ['paymentStatus', '==', 'PAID']); return args;},
  query: (...args) => args,
  onSnapshot: (_, options, next, error) => {
    assert.equal(options.includeMetadataChanges, true);
    subscriptions++; receive = next; fail = error;
    return () => {unsubscribed++;};
  },
};
const moduleObject = {exports: {}};
const source = fs.readFileSync(path.join(__dirname, '../src/components/CourierPaymentsSummary.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
}}).outputText;
new vm.Script(compiled).runInNewContext({module: moduleObject, exports: moduleObject.exports,
  window: {setInterval: callback => {tick = callback; return 1;}, clearInterval: () => {timersCleared++;}}, require: id => {
  if (id === '@mui/material') return widgets;
  if (id === 'firebase/firestore') return firestore;
  if (id === '../firebase') return {db: {}};
  if (id === '../utils/statisticsPeriod') return dateModule.exports;
  return require(id);
}});
const {CourierPaymentsProvider, CourierPaymentsSummary} = moduleObject.exports;
const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
const emit = (rows, fromCache = false) => act(() => receive({
  forEach: callback => rows.forEach(row => callback({data: () => row})), metadata: {fromCache},
}));
const paid = (amount, paidAt, extra = {}) => ({type: 'TOP_UP', paymentStatus: 'PAID', amount, paidAt, ...extra});
const tree = period => React.createElement(CourierPaymentsProvider, null,
  React.createElement(CourierPaymentsSummary), React.createElement(CourierPaymentsSummary, {period}));

let renderer;
act(() => {renderer = create(tree({startDate: today + 100, endDate: today + 200}));});
assert.equal(subscriptions, 1, 'Dashboard and Statistics share one subscription');
const cards = () => renderer.root.findAllByType('Card');
const amounts = card => card.findAllByType('Typography').filter(n => n.props.variant === 'h4').map(text);
assert.deepEqual(amounts(cards()[0]), ['...'], 'Initial load is not shown as zero');

// Old debt settled now belongs to payment date, independently of creation date.
const rows = [paid(100.1, today + 100, {createdAt: 1}), paid(20.2, today + 200), paid(0.1, today + 201), paid(0.2, today + 201),
  paid(3.45, undefined, {paymentStatusUpdatedAt: today + 150}), paid(1.05, undefined, {createdAt: today - 1}),
  paid(999, 150, {paymentStatus: 'DEBT'}), paid(888, 150, {paymentStatus: undefined}),
  paid(777, 150, {type: 'COMMISSION'}), paid(-12, 150), paid(NaN, 150), paid(Infinity, 150), paid('22', 150)];
emit(rows);
assert.deepEqual(amounts(cards()[0]), ['124,05 сомони'], 'Dashboard excludes yesterday');
assert.ok(text(cards()[0]).includes('За сегодня'));
assert.ok(!text(cards()[0]).includes('за всё время'));
assert.deepEqual(amounts(cards()[1]), ['123,75 сомони'], 'Period includes both boundaries and uses paidAt with legacy fallbacks');

emit([...rows, paid(50, today + 160)]);
assert.deepEqual(amounts(cards()[0]), ['174,05 сомони'], 'Marking debt PAID updates both mounted pages');
emit(rows);
assert.deepEqual(amounts(cards()[0]), ['124,05 сомони'], 'Returning PAID to debt removes it');
emit(rows);
assert.deepEqual(amounts(cards()[0]), ['124,05 сомони'], 'Repeated snapshots cannot double count');

act(() => renderer.update(tree({startDate: today + 201})));
assert.equal(subscriptions, 1, 'Changing periods does not reload the full ledger');
assert.deepEqual(amounts(cards()[1]), ['0,3 сомони'], 'Open current period includes new payments with exact cents');
act(() => renderer.update(tree(null)));
assert.deepEqual(amounts(cards()[1]), ['124,05 сомони'], 'Statistics defaults to today too');
emit([paid(10, today + day - 1), paid(20, today + day)]);
assert.deepEqual(amounts(cards()[0]), ['10 сомони'], 'Future days are excluded');
now += day;
act(() => tick());
assert.deepEqual(amounts(cards()[0]), ['20 сомони'], 'Dashboard advances at Dushanbe midnight without a new ledger event');
assert.deepEqual(amounts(cards()[1]), ['20 сомони'], 'Statistics today advances with the shared clock');
emit([], true);
assert.deepEqual(amounts(cards()[0]), ['0 сомони']);
assert.ok(text(cards()[0]).includes('локального кеша'), 'Cache totals are identified as provisional');
act(() => fail(Error('permission-denied')));
assert.equal(cards()[0].findAllByType('Alert').length, 1);
assert.equal(amounts(cards()[0]).length, 0, 'Read failure must not appear as a zero paid total');
act(() => renderer.unmount());
assert.equal(unsubscribed, 1, 'Logout/unmount releases the listener');
assert.equal(timersCleared, 1, 'Shared date clock is cleaned up');

// Guard page wiring as well as the reusable component.
for (const page of ['Dashboard', 'Statistics']) {
  const content = fs.readFileSync(path.join(__dirname, `../src/pages/${page}.tsx`), 'utf8');
  assert.ok(content.includes('<CourierPaymentsSummary'), `${page} displays the summary`);
}
console.log('Courier payments passed: today defaults, selected periods, Dushanbe midnight, live status reversals, cents, legacy rows, errors, cache and cleanup.');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const widgets = new Proxy({}, {get: (_, name) => name});
const overview = {activeCount: 2, dailyRate: 40.35, todayTotal: 17.05, todayCount: 57, monthTotal: 22.05,
  negativeBalanceCount: 1, today: '2026-10-31', readTime: new Date().toISOString(), couriers: [
    {id: 'a', name: 'Алишер', surname: 'А', phone: '123', rentalEnabled: true, dailyAmount: 30.25, debitTime: '20:00'},
    {id: 'b', name: 'Рустам', surname: 'Б', phone: '456', rentalEnabled: false},
  ]};
let refreshes = 0, pendingReport, failReport = false;
let rentalContext = {uid: 'admin', account: 'admin@example.test', data: overview, loading: false, error: '',
  refresh: async () => {refreshes++;}, signIn: async () => {}};
const calls = [], reportRow = id => ({id, courierId: 'a', courierName: 'Алишер', amount: 1, balanceAfter: -25.25,
  createdAt: Date.now(), rentalDate: '2026-10-31'});
function load(file, overrides) {
  const module = {exports: {}};
  const context = vm.createContext({module, exports: module.exports, Date, Intl, Error,
    window: overrides.window || {}, require: id => {
      if (id === '@mui/material') return widgets;
      if (id === '../firebase') return {auth: {}, functions: {}};
      if (overrides[id]) return overrides[id];
      return require(id);
    }});
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/' + file), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
  }).outputText;
  new vm.Script(source).runInContext(context); return module.exports;
}
const overviewStub = {useRentalOverview: () => rentalContext, RentalAccess: () => null,
  rentalMoney: value => `${value} сомони`, rentalTimestamp: value => String(value), rentalName: c => `${c.name} ${c.surname}`};
const page = load('pages/Rentals.tsx', {
  '../components/RentalOverview': overviewStub,
  '../components/CourierRentalDialog': {__esModule: true, default: props => React.createElement('RentalDialog', props)},
  'firebase/functions': {httpsCallable: (_, name) => async payload => {
    calls.push({name, payload}); assert.equal(name, 'getAdminRentalReport');
    if (pendingReport) return pendingReport;
    if (failReport) throw Error('Не удалось загрузить отчёт');
    return {data: {...payload, rows: [reportRow(payload.afterId ? 'page-2' : 'page-1')], total: 100.25, count: 57,
      readTime: overview.readTime, nextCursor: payload.afterId ? null : 'cursor-1'}};
  }},
});
const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
async function pageTest() {
  assert.equal(page.dushanbeDay(Date.parse('2026-12-31T19:00:00Z')), '2027-01-01');
  let renderer; await act(async () => {renderer = create(React.createElement(page.default));});
  const root = () => renderer.root;
  const field = label => root().findAllByType('TextField').find(node => node.props.label === label);
  const button = label => root().findAllByType('Button').find(node => text(node) === label);
  assert.ok(root().findAllByType('Typography').some(node => text(node).includes('100.25')), 'Full-period total comes from the server, not page sums');
  await act(async () => button('Загрузить ещё').props.onClick());
  assert.equal(calls.at(-1).payload.afterId, 'cursor-1');
  assert.equal(calls.at(-1).payload.readTime, overview.readTime);
  assert.equal(root().findAllByType('TableRow').length, 3, 'Append rows without replacing the first page');
  act(() => field('Курьер').props.onChange({target: {value: 'b'}}));
  assert.equal(button('Настроить аренду').props.disabled, false);
  act(() => button('Настроить аренду').props.onClick());
  assert.equal(root().findByType('RentalDialog').props.courier.id, 'b', 'Rental can be enabled for the selected disabled courier');
  await act(async () => root().findByType('RentalDialog').props.onSaved());
  assert.equal(refreshes, 1, 'Saving refreshes shared dashboard data');
  assert.equal(calls.at(-1).payload.courierId, 'b');
  assert.equal(calls.at(-1).payload.afterId, undefined);
  act(() => root().findByType('RentalDialog').props.onClose());
  act(() => field('С даты').props.onChange({target: {value: '2026-11-30'}}));
  act(() => field('По дату').props.onChange({target: {value: '2026-10-01'}}));
  const before = calls.length;
  await act(async () => button('Показать').props.onClick());
  assert.equal(calls.length, before, 'Invalid periods do not hit the backend');
  act(() => field('С даты').props.onChange({target: {value: '2026-10-01'}}));
  failReport = true;
  await act(async () => button('Показать').props.onClick());
  assert.ok(root().findAllByType('Alert').some(node => text(node).includes('Не удалось')), 'Failures are visible instead of zero totals');
  failReport = false;
  let finish;
  pendingReport = new Promise(resolve => {finish = resolve;});
  await act(async () => {button('Показать').props.onClick();});
  rentalContext = {...rentalContext, uid: '', data: null};
  await act(async () => renderer.update(React.createElement(page.default)));
  await act(async () => finish({data: {rows: [reportRow('late-private')], total: 777, count: 1}}));
  assert.equal(root().findAllByType('TableRow').length, 0, 'Late account responses cannot restore private report rows');
  act(() => renderer.unmount());
}
async function providerTest() {
  let listener, interval, overviewCalls = 0, pendingOverview;
  const navigate = [];
  const actual = load('components/RentalOverview.tsx', {
    window: {setInterval: callback => {interval = callback; return 1;}, clearInterval: () => {}},
    'firebase/auth': {onAuthStateChanged: (_, callback) => {listener = callback; callback({uid: 'admin', email: 'admin@example.test'}); return () => {};},
      GoogleAuthProvider: class {setCustomParameters() {}}, signInWithPopup: async () => {}},
    'firebase/functions': {httpsCallable: (_, name) => async payload => {
      overviewCalls++; assert.equal(name, 'getAdminRentalOverview'); assert.equal(payload.includeCouriers, true);
      return pendingOverview || {data: overview};
    }},
    'react-router-dom': {useNavigate: () => value => navigate.push(value)},
  });
  const tree = () => React.createElement(actual.RentalOverviewProvider, null,
    React.createElement(actual.RentalDashboardCard), React.createElement(actual.RentalDashboardCard));
  let renderer; await act(async () => {renderer = create(tree());});
  assert.equal(overviewCalls, 1, 'Cached pages share one overview request');
  await act(async () => interval()); assert.equal(overviewCalls, 2, 'Only one shared refresh loop');
  const route = renderer.root.findAllByType('Button').find(node => text(node) === 'Отчёт и настройки');
  act(() => route.props.onClick()); assert.equal(navigate[0], '/rentals');
  let finish;
  pendingOverview = new Promise(resolve => {finish = resolve;});
  await act(async () => {interval();});
  await act(async () => listener(null));
  await act(async () => finish({data: overview}));
  assert.ok(!renderer.root.findAllByType('Typography').some(node => text(node).includes('40,35')), 'Logout clears rental figures');
  assert.ok(renderer.root.findAllByType('Button').some(node => text(node) === 'Войти через Google'));
  act(() => renderer.unmount());
}
pageTest().then(providerTest).then(() => console.log('Rental reports UI passed: complete totals, pagination snapshot, courier enable, filters, failures, shared dashboard refresh and account isolation.'))
  .catch(error => {console.error(error); process.exitCode = 1;});

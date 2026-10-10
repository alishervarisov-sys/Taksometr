// Run actual TS/React code with only Firebase and visual widgets substituted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
let transport = async () => ({ ok: true, json: async () => [] });
let submitted;
const alerts = [];
let commentRenders = 0;
let mapRenders = 0;
const widgets = new Proxy({}, { get: (_, name) => {
  if (name === 'Autocomplete') return props => React.createElement('Autocomplete', props,
    props.renderInput({ InputProps: {} }));
  if (name === 'TextField') return props => {
    if (props.label === 'Комментарий') commentRenders++;
    return React.createElement('TextField', props, props.children);
  };
  return name;
} });
const storage = new Map();
const firebase = { db: { app: { options: { projectId: 'fixture', apiKey: 'fixture' } } }, auth: { currentUser: null }, functions: {} };
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const importModule = id => {
    if (id === '@mui/material') return widgets;
    if (id === '@react-google-maps/api') return {
      GoogleMap: props => { mapRenders++; return React.createElement('GoogleMap', props, props.children); }, MarkerF: 'MarkerF',
    };
    if (id === 'firebase/functions') return { httpsCallable: (_, name) => async payload => {
      assert.equal(name, 'adminCreateMarketplaceDelivery'); submitted = payload; return { data: { availableCouriers: 0 } };
    } };
    if (id.endsWith('/firebase')) return firebase;
    if (!id.startsWith('.')) return require(id);
    const base = path.resolve(path.dirname(file), id);
    return load(['.ts', '.tsx'].map(ext => base + ext).find(fs.existsSync));
  };
  const context = vm.createContext({ require: importModule, module, exports: module.exports,
    setTimeout, clearTimeout, AbortController, DOMException, URL,
    fetch: (...args) => transport(...args), alert: text => alerts.push(text),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
  });
  new vm.Script(source, { filename: file }).runInContext(context);
  return module.exports;
}
const source = name => path.resolve(__dirname, '../src', name);
const { LatestSuggestionSearch } = load(source('utils/latestSuggestionSearch.ts'));
const query = load(source('utils/orderSuggestionQuery.ts'));
const { AddressAutocomplete, ClientPhoneAutocomplete } = load(source('components/OrderAutocomplete.tsx'));
const CreateOrderDialog = load(source('components/CreateOrderDialog.tsx')).default;

async function checkSearch() {
  const calls = []; const results = []; let loading = false; let errors = 0;
  const runner = new LatestSuggestionSearch({
    fetch: (text, signal) => { const item = { text, signal, ...deferred() }; calls.push(item); return item.promise; },
    result: value => results.push(value), loading: value => { loading = value; },
    error: () => errors++, settled: () => {},
  }, 5, 40);
  runner.schedule('first'); runner.schedule('second');
  await pause(12);
  assert.equal(calls.length, 1); assert.equal(calls[0].text, 'second'); assert.equal(loading, true);
  runner.schedule('latest');
  assert.equal(calls[0].signal.aborted, true); assert.equal(loading, false);
  calls[0].resolve('obsolete'); await pause(12);
  calls[1].resolve('current'); await pause(0);
  assert.deepEqual(results, ['current']); assert.equal(errors, 0);
  runner.schedule('offline'); await pause(65);
  assert.equal(loading, false); assert.equal(errors, 1); assert.equal(calls[2].signal.aborted, true);
  runner.schedule('unmounted'); runner.cancel(); await pause(12);
  assert.equal(calls.length, 3);
}

async function checkProjection() {
  transport = async (url, options) => {
    assert.match(url, /projects\/fixture\/databases\/\(default\)/);
    const q = JSON.parse(options.body).structuredQuery;
    assert.equal(q.limit, 10);
    assert.equal(q.where.compositeFilter.filters[1].fieldFilter.value.stringValue, 'Давои\uf8ff');
    assert.ok(q.select.fields.every(f => !/route|track/i.test(f.fieldPath)));
    assert.ok(q.select.fields.some(f => f.fieldPath === 'pickup.latitude'));
    return { ok: true, json: async () => [{ document: { fields: {
      clientPhone: { stringValue: 'test-phone' }, createdAt: { integerValue: '123' },
      pickup: { mapValue: { fields: { address: { stringValue: 'Давои нав' }, latitude: { doubleValue: 38.6 }, longitude: { doubleValue: 68.8 } } } },
    } } }, { readTime: 'empty' }] };
  };
  const result = await query.querySuggestionPrefix('deliveries', 'pickup.address', 'Давои', new AbortController().signal);
  assert.equal(result.length, 1); assert.equal(result[0].createdAt, 123); assert.equal(result[0].pickup.latitude, 38.6);
  firebase.auth.currentUser = { getIdToken: async () => 'fixture-token' };
  transport = async (_, options) => { assert.equal(options.headers.Authorization, 'Bearer fixture-token'); return { ok: true, json: async () => [] }; };
  assert.equal((await query.querySuggestionPrefix('users', 'phone', '123', new AbortController().signal)).length, 0);
  firebase.auth.currentUser = { getIdToken: () => new Promise(() => {}) };
  const controller = new AbortController();
  const pending = query.querySuggestionPrefix('users', 'phone', '123', controller.signal);
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' });
  firebase.auth.currentUser = null;
  transport = async () => ({ ok: false, status: 403 });
  await assert.rejects(query.querySuggestionPrefix('users', 'phone', '123', new AbortController().signal), /403/);
}

async function checkForm() {
  const calls = [];
  transport = (_, options) => { const call = { options, ...deferred() }; calls.push(call); return call.promise; };
  let view;
  act(() => { view = create(React.createElement(CreateOrderDialog, {
    adminId: 'fixture-admin', isLoaded: true, couriers: [], deliveryTypeOptions: [], recentDeliveries: [], onClose() {}, onCreated() {},
  })); });
  const field = index => view.root.findAllByType('Autocomplete')[index];
  const baseline = { commentRenders, mapRenders };
  for (const text of ['9', '91', '911', '911222333']) act(() => field(0).props.onInputChange(null, text, 'input'));
  for (const text of ['Д', 'Да', 'Давои', 'Давои нав']) act(() => field(1).props.onInputChange(null, text, 'input'));
  assert.equal(field(0).props.inputValue, '911222333'); assert.equal(field(1).props.inputValue, 'Давои нав');
  assert.deepEqual({ commentRenders, mapRenders }, baseline, 'Typing must not render unrelated controls or Google Maps');
  assert.equal(calls.length, 0, 'Search starts only after a pause');
  await act(async () => { await pause(425); });
  assert.equal(calls.length, 4);
  act(() => field(1).props.onInputChange(null, 'Давои нав 2', 'input'));
  assert.equal(field(1).props.inputValue, 'Давои нав 2', 'Slow network must not block typing');
  assert.equal(calls[2].options.signal.aborted, true);
  const button = text => view.root.findAllByType('Button').find(node => node.props.children === text);
  act(() => button('Выбрать точку "Откуда"').props.onClick());
  act(() => view.root.findByType('GoogleMap').props.onClick({ latLng: { lat: () => 38.6, lng: () => 68.8 } }));
  act(() => view.root.findAllByType('TextField').find(node => node.props.label === 'Комментарий').props.onChange({ target: { value: 'fixture comment' } }));
  assert.equal(field(0).props.inputValue, '911222333'); assert.equal(field(1).props.inputValue, 'Давои нав 2');
  await act(async () => { await button('Создать заказ').props.onClick(); });
  assert.equal(submitted.clientPhone, '911222333'); assert.equal(submitted.pickup.address, 'Давои нав 2');
  assert.equal(submitted.pickup.latitude, 38.6); assert.equal(submitted.comment, 'fixture comment');
  act(() => field(1).props.onChange(null, { address: 'Other address', latitude: 39, longitude: 69, usage: 1 }));
  act(() => field(1).props.onInputChange(null, 'Edited address', 'input'));
  submitted = null;
  await act(async () => { await button('Создать заказ').props.onClick(); });
  assert.equal(submitted, null, 'Editing a selected address must clear stale coordinates');
  act(() => view.unmount());
  calls.forEach(call => { assert.equal(call.options.signal.aborted, true); call.resolve({ ok: true, json: async () => [] }); });
}

async function checkSavedAddressReset() {
  const props = { value: 'Saved address', resetKey: 1, recentDeliveries: [], onInputChange() {}, onSelect() {} };
  let view;
  act(() => { view = create(React.createElement(AddressAutocomplete, props)); });
  act(() => view.root.findByType('Autocomplete').props.onInputChange(null, 'Manual edit', 'input'));
  act(() => view.update(React.createElement(AddressAutocomplete, { ...props, resetKey: 2 })));
  assert.equal(view.root.findByType('Autocomplete').props.inputValue, 'Saved address');
  act(() => view.unmount());
}

async function checkLookupResults() {
  transport = async (_, options) => {
    const collection = JSON.parse(options.body).structuredQuery.from[0].collectionId;
    const fields = collection === 'users'
      ? { phone: { stringValue: '935123456' }, name: { stringValue: 'Fixture client' }, role: { stringValue: 'CLIENT' } }
      : { clientPhone: { stringValue: '935123456' }, createdAt: { integerValue: '123' } };
    return { ok: true, json: async () => [{ document: { fields } }] };
  };
  let view;
  act(() => { view = create(React.createElement(ClientPhoneAutocomplete, {
    value: '', recentDeliveries: [], onInputChange() {}, onSelect() {},
  })); });
  act(() => view.root.findByType('Autocomplete').props.onInputChange(null, '935', 'input'));
  await act(async () => { await pause(425); });
  const options = view.root.findByType('Autocomplete').props.options;
  assert.equal(options.length, 1); assert.equal(options[0].phone, '935123456'); assert.equal(options[0].name, 'Fixture client');
  act(() => view.unmount());

  transport = async () => ({ ok: false, status: 503 });
  act(() => { view = create(React.createElement(AddressAutocomplete, {
    value: '', recentDeliveries: [{ pickup: { address: 'Local fixture', latitude: 38, longitude: 68 } }], onInputChange() {}, onSelect() {},
  })); });
  act(() => view.root.findByType('Autocomplete').props.onInputChange(null, 'Local', 'input'));
  assert.equal(view.root.findByType('Autocomplete').props.options.length, 1, 'Local matches must appear before network');
  await act(async () => { await pause(425); });
  assert.equal(view.root.findByType('Autocomplete').props.options.length, 1, 'Failure must preserve local matches');
  assert.match(view.root.findByType('TextField').props.helperText, /недоступны/);
  transport = async () => ({ ok: true, json: async () => [{ readTime: 'empty' }] });
  act(() => view.root.findByType('Autocomplete').props.onInputChange(null, 'Missing fixture', 'input'));
  await act(async () => { await pause(425); });
  assert.equal(view.root.findByType('Autocomplete').props.options.length, 0);
  assert.equal(view.root.findByType('TextField').props.helperText, undefined);
  assert.equal(view.root.findByType('Autocomplete').props.open, true, 'Empty lookup must settle and allow manual entry');
  act(() => view.unmount());
}

(async () => {
  for (const check of [checkSearch, checkProjection, checkForm, checkSavedAddressReset, checkLookupResults]) {
    await check(); console.log(`PASS ${check.name}`);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

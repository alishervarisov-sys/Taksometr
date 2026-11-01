// Exercise the actual Couriers page with local transport/widgets only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const calls = [], alerts = [], confirmations = [];
let confirmed = false, failure, pending;
const couriers = [
  {id: 'sms', selfRegistered: true, name: 'SMS', balance: 0},
  {id: 'legacy', name: 'Legacy', balance: 0},
];
const widgets = new Proxy({}, {get: (_, name) => name});
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports,
  alert: text => alerts.push(text),
  window: {confirm: text => {confirmations.push(text); return confirmed;}},
  require: id => {
    if (id === '@mui/material' || id === '@mui/icons-material') return widgets;
    if (id === '../firebase') return {db: {}, functions: {}, storage: {}};
    if (id === '../components/RentalOverview') return {useRentalOverview: () => ({})};
    if (id.startsWith('../components/')) return () => null;
    if (id === 'firebase/firestore') return {
      collection: (_, name) => name, query: value => value, where: () => {},
      getDocs: async () => ({docs: couriers.map(courier => ({id: courier.id, data: () => courier}))}),
      doc: (_, collection, id) => `${collection}/${id}`,
      deleteDoc: async ref => calls.push({name: 'deleteDoc', ref}),
    };
    if (id === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (failure) throw failure;
      return pending || {data: {success: true}};
    }};
    return require(id);
  },
});
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/pages/Couriers.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText).runInContext(context);
(async () => {
  let view;
  await act(async () => {view = create(React.createElement(moduleObject.exports.default, {adminId: 'legacy-admin'}));});
  const buttons = () => view.root.findAllByType('IconButton').filter(node => node.props.title === 'Удалить');
  await act(async () => buttons()[0].props.onClick());
  assert.equal(calls.length, 0, 'Cancel performs no mutation');
  assert.match(confirmations[0], /История заказов и операций сохранится/);
  confirmed = true;
  failure = Object.assign(Error('No session'), {code: 'functions/unauthenticated'});
  await act(async () => buttons()[0].props.onClick());
  assert.equal(buttons().length, 2, 'Failed deletion retains the row');
  assert.match(alerts.at(-1), /войдите.*проверяющего/);
  failure = Object.assign(Error('Сначала завершите активные доставки'), {code: 'functions/failed-precondition'});
  await act(async () => buttons()[0].props.onClick());
  assert.match(alerts.at(-1), /Сначала завершите активные доставки/);
  assert.equal(buttons().length, 2);
  failure = null;
  let finish;
  pending = new Promise(resolve => {finish = resolve;});
  let request;
  act(() => {request = buttons()[0].props.onClick();});
  assert.ok(buttons().every(node => node.props.disabled), 'Disable deletion during a request');
  assert.equal(calls.at(-1).name, 'deleteRegisteredCourier');
  assert.equal(calls.at(-1).payload.applicationId, 'sms');
  assert.equal(calls.at(-1).payload.adminId, undefined, 'Authority comes from the Firebase session');
  await act(async () => {finish({data: {success: true}}); await request;});
  assert.equal(buttons().length, 1, 'Successful deletion removes the row');
  await act(async () => buttons()[0].props.onClick());
  assert.equal(calls.at(-1).name, 'deleteDoc');
  assert.equal(calls.at(-1).ref, 'users/legacy');
  assert.equal(buttons().length, 0, 'Legacy deletion still works');
  act(() => view.unmount());
  console.log('Courier deletion UI passed: cancel, SMS callable, access/active-work errors, pending state, success and legacy deletion.');
})().catch(error => {console.error(error); process.exitCode = 1;});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const widgets = new Proxy({}, {get: (_, name) => name});
let authListener, rejectSave = false, saved = 0, closed = 0, pendingLoad;
const calls = [];
const current = {enabled: true, dailyAmount: 30, debitTime: '20:00', revision: 3, nextDebitAt: 1793458800000};
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports, require: id => {
  if (id === '@mui/material') return widgets;
  if (id === '../firebase') return {auth: {}, functions: {}};
  if (id === 'firebase/auth') return {
    onAuthStateChanged: (_, callback) => {authListener = callback; callback({uid: 'admin', email: 'admin@example.test'}); return () => {};},
    GoogleAuthProvider: class {setCustomParameters() {}}, signInWithPopup: async () => {},
  };
  if (id === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
    calls.push({name, payload});
    if (name === 'getCourierRental') return pendingLoad || {data: {...current}};
    assert.equal(name, 'saveCourierRental');
    if (rejectSave) throw Error('Аренду изменил другой администратор');
    return {data: {...payload, revision: payload.revision + 1}};
  }};
  return require(id);
}});
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/CourierRentalDialog.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText;
new vm.Script(source).runInContext(context);
async function main() {
  let renderer;
  await act(async () => {renderer = create(React.createElement(moduleObject.exports.default, {
    courier: {id: 'courier-a', name: 'Курьер'}, onClose: () => closed++, onSaved: () => saved++,
  }));});
  const root = () => renderer.root;
  const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
  const button = label => root().findAllByType('Button').find(node => text(node) === label);
  const field = label => root().findAllByType('TextField').find(node => node.props.label === label);
  assert.equal(field('Аренда в день (сомони)').props.value, '30');
  act(() => field('Аренда в день (сомони)').props.onChange({target: {value: '25,50'}}));
  act(() => field('Время списания по Душанбе').props.onChange({target: {value: '23:45'}}));
  rejectSave = true;
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(saved, 0); assert.equal(closed, 0);
  assert.equal(field('Аренда в день (сомони)').props.value, '25,50', 'Failures preserve the amount draft');
  assert.equal(field('Время списания по Душанбе').props.value, '23:45');
  rejectSave = false;
  await act(async () => button('Сохранить').props.onClick());
  const payload = calls.at(-1).payload;
  assert.equal(payload.courierId, 'courier-a');
  assert.equal(payload.dailyAmount, 25.5);
  assert.equal(payload.debitTime, '23:45');
  assert.equal(payload.revision, 3);
  assert.equal(payload.adminId, undefined, 'Authority comes from Firebase Auth');
  assert.equal(saved, 1); assert.equal(closed, 1);
  act(() => field('Аренда в день (сомони)').props.onChange({target: {value: '0.001'}}));
  const before = calls.length;
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(calls.length, before, 'Invalid money never reaches the server');
  const toggle = root().findByType('FormControlLabel').props.control;
  act(() => toggle.props.onChange({target: {checked: false}}));
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(calls.at(-1).payload.enabled, false);
  assert.equal(calls.at(-1).payload.dailyAmount, 0);
  // A late response after logout cannot restore financial controls.
  let resolveLoad;
  pendingLoad = new Promise(resolve => {resolveLoad = resolve;});
  await act(async () => authListener({uid: 'other-admin'}));
  await act(async () => authListener(null));
  await act(async () => resolveLoad({data: {...current}}));
  assert.equal(button('Сохранить').props.disabled, true);
  assert.equal(root().findAllByType('TextField').length, 0);
  act(() => renderer.unmount());
  console.log('Rental UI passed: exact payload, monetary validation, disable, failed-save drafts and session isolation.');
}
main().catch(error => {console.error(error); process.exitCode = 1;});

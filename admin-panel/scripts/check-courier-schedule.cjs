// Exercise the real schedule editor with local Firebase/auth and visual widget substitutes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const widgets = new Proxy({}, {get: (_, name) => name});
let authListener, snapshotListener, rejectSave = false, pendingLoad, calls = [];
const couriers = [{courierId: 'a', name: 'Одинаковое имя', city: 'Душанбе'}, {courierId: 'b', name: 'Одинаковое имя', city: 'Худжанд'}];
let published = {revision: 0, rows: []};
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports,
  window: {confirm: () => true},
  require: id => {
    if (id === '@mui/material') return widgets;
    if (id === '../firebase') return {auth: {}, db: {}, functions: {}};
    if (id === 'firebase/auth') return {onAuthStateChanged: (_, callback) => {authListener = callback; callback({uid: 'admin'}); return () => {};}, GoogleAuthProvider: class {}, signOut: async () => authListener(null)};
    if (id === 'firebase/firestore') return {doc: (_, collection, week) => ({collection, week}), onSnapshot: (_, callback) => {
      snapshotListener = callback; callback({metadata: {fromCache: false}, data: () => published}); return () => {};
    }};
    if (id === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (name === 'getAdminCourierSchedule') return pendingLoad || {data: {...published, weekStart: payload.weekStart, couriers}};
      assert.equal(name, 'saveAdminCourierSchedule');
      if (rejectSave || payload.revision !== published.revision) throw Error('График изменил другой администратор');
      published = {...payload, revision: payload.revision + 1}; return {data: published};
    }};
    return require(id);
  },
});
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/pages/CourierSchedule.tsx'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true}}).outputText;
new vm.Script(source).runInContext(context);
const {default: Editor, monday, addDays} = moduleObject.exports;
assert.equal(monday('2026-11-01'), '2026-10-26');
assert.equal(addDays('2026-12-28', 7), '2027-01-04');

async function main() {
  let renderer;
  await act(async () => {renderer = create(React.createElement(Editor));});
  const root = () => renderer.root;
  const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
  const button = title => root().findAllByType('Button').find(node => text(node) === title);
  const field = title => root().findAllByType('TextField').find(node => node.props.label === title);
  const checkbox = label => root().findAllByType('Checkbox').find(node => node.props.inputProps?.['aria-label'] === label);
  assert.equal(root().findAllByType('TableRow').length, 3);
  act(() => checkbox('Выбрать всех курьеров').props.onChange({target: {checked: true}}));
  act(() => field('Начало').props.onChange({target: {value: '09:00'}}));
  act(() => field('Окончание').props.onChange({target: {value: '20:00'}}));
  act(() => button('Назначить часы').props.onClick());
  assert.equal(root().findAllByType('Button').filter(node => text(node) === '09:00–20:00').length, 10);
  rejectSave = true;
  await act(async () => button('Опубликовать график').props.onClick());
  assert.equal(button('Опубликовать график').props.disabled, false, 'Failed saves retain the draft');
  assert.equal(root().findAllByType('Button').filter(node => text(node) === '09:00–20:00').length, 10);
  rejectSave = false;
  await act(async () => button('Опубликовать график').props.onClick());
  assert.equal(published.revision, 1);
  assert.equal(published.rows.length, 2);
  assert.equal(published.rows[0].days[5], null, 'Weekends remain off');
  assert.equal(button('Опубликовать график').props.disabled, true);

  // Individual edits use courier IDs, even when display names are identical.
  const firstCell = root().findAllByType('Button').find(node => node.props['aria-label'] === 'Одинаковое имя, Пн: 09:00–20:00');
  act(() => firstCell.props.onClick());
  const offToggle = root().findAllByType('FormControlLabel').find(node => node.props.label === 'Выходной').props.control;
  act(() => offToggle.props.onChange({target: {checked: true}}));
  act(() => button('Применить').props.onClick());
  published = {...published, revision: 2};
  act(() => snapshotListener({metadata: {fromCache: false}, data: () => published}));
  assert.ok(root().findAllByType('Alert').some(node => text(node).includes('другой администратор')));
  await act(async () => button('Опубликовать график').props.onClick());
  const failed = calls.filter(call => call.name === 'saveAdminCourierSchedule').at(-1).payload;
  assert.equal(failed.revision, 1, 'Remote conflicts do not silently advance a draft revision');
  assert.equal(failed.rows[0].days[0], null);
  assert.equal(failed.rows[1].days[0].startMinute, 540, 'Editing one duplicate name does not edit another');

  // Ignore an old week's response after logout.
  let resolveLoad;
  pendingLoad = new Promise(resolve => {resolveLoad = resolve;});
  await act(async () => button('Обновить').props.onClick());
  act(() => authListener(null));
  await act(async () => {resolveLoad({data: {...published, couriers}});});
  assert.equal(root().findAllByType('Table').length, 0);
  assert.ok(button('Войти через Google'));
  renderer.unmount();
  console.log('Schedule UI checks passed: weekly bulk edits, off days, identical names, save failures/conflicts and logout during load.');
}
main().catch(error => {console.error(error); process.exitCode = 1;});

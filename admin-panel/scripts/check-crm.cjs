// Exercise actual React editors and shared state with Firebase/visual widgets substituted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const calls = [];
let rejectSave = false, refreshOrders;
const widgets = new Proxy({}, {get: (_, name) => name === 'Autocomplete' ? props => React.createElement('Autocomplete', props, props.renderInput({InputProps: {}})) : name});
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports,
  document: {hidden: false}, window: {setInterval: () => 1, clearInterval() {}}, navigator: {clipboard: {writeText: async () => {}}},
  require: id => {
    if (id === '@mui/material') return widgets;
    if (id === '../firebase') return {functions: {}};
    if (id === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (name === 'getAdminCrmData') {
        if (payload.kind === 'orders' && refreshOrders) return refreshOrders;
        return {data: {rows: [], next: null}};
      }
      if (name === 'getDispatcherRequests') return {data: {requests: [{id: 'request-1', status: 'OPEN'}]}};
      if (name === 'resolveDispatcherRequest') return {data: {success: true}};
      if (rejectSave) throw Error('Карточку изменил другой диспетчер');
      if (name === 'saveClientProfile') return {data: {...payload, phone: '992930309100', id: '992930309100', revision: payload.revision + 1}};
      if (name === 'saveOrderAnnotation') return {data: {...payload, id: `${payload.kind}-${payload.orderId}`, revision: payload.revision + 1}};
      throw Error(`Unexpected callable ${name}`);
    }};
    return require(id);
  },
});
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/Crm.tsx'), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true}}).outputText;
new vm.Script(source).runInContext(context);
const {CrmProvider, ClientProfileEditor, OrderAnnotationEditor, useCrm, phoneKey} = moduleObject.exports;
let shared;
function Probe() { shared = useCrm(); return null; }
function Fixture() { return React.createElement(CrmProvider, {adminId: 'admin'}, React.createElement(Probe), React.createElement(ClientProfileEditor, {phone: '930309100'}), React.createElement(OrderAnnotationEditor, {kind: 'delivery', orderId: 'order-1', status: 'COMPLETED'})); }
const content = node => Array.isArray(node.props.children) ? node.props.children.filter(value => typeof value === 'string').join('') : node.props.children;
(async () => {
  assert.equal(phoneKey('93 030 91 00'), '992930309100');
  let view;
  await act(async () => { view = create(React.createElement(Fixture)); });
  const button = label => view.root.findAllByType('Button').find(node => content(node) === label);
  const field = label => view.root.findAllByType('TextField').find(node => node.props.label === label);
  act(() => button('Редактировать').props.onClick());
  act(() => field('Заметки диспетчера').props.onChange({target: {value: 'Просит звонить заранее'}}));
  act(() => field('Сохранённые адреса').props.onChange({target: {value: 'Адрес 1\n\nАдрес 2'}}));
  act(() => field('Цветовая отметка').props.onChange({target: {value: 'purple'}}));
  rejectSave = true;
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(field('Заметки диспетчера').props.value, 'Просит звонить заранее', 'Conflict must preserve the draft');
  rejectSave = false;
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(shared.profiles['992930309100'].color, 'purple');
  assert.deepEqual(Array.from(shared.profiles['992930309100'].addresses), ['Адрес 1', 'Адрес 2']);
  act(() => button('Редактировать').props.onClick());
  act(() => field('Заметки диспетчера').props.onChange({target: {value: 'Новая заметка'}}));
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(calls.filter(call => call.name === 'saveClientProfile').at(-1).payload.revision, 1, 'Next edit uses the saved revision');
  act(() => button('Добавить отметку').props.onClick());
  act(() => field('Цветовая отметка').props.onChange({target: {value: 'red'}}));
  act(() => field('Заметка диспетчера').props.onChange({target: {value: 'Клиент отказался'}}));
  await act(async () => button('Сохранить').props.onClick());
  assert.equal(shared.orders['delivery-order-1'].notes, 'Клиент отказался');
  assert.equal(shared.orders['delivery-order-1'].color, 'red');
  let resolveRefresh;
  refreshOrders = new Promise(resolve => {resolveRefresh = resolve;});
  let pendingRefresh;
  act(() => {pendingRefresh = shared.refresh();});
  await act(async () => {await shared.saveOrder({kind: 'delivery', orderId: 'order-1', color: 'green', notes: 'Решено', revision: 1});});
  await act(async () => {resolveRefresh({data: {rows: [], next: null}}); await pendingRefresh;});
  assert.equal(shared.orders['delivery-order-1'].notes, 'Решено', 'An in-flight refresh must not erase a successful save');
  refreshOrders = new Promise(resolve => {resolveRefresh = resolve;});
  act(() => {pendingRefresh = shared.refresh();});
  await act(async () => {await shared.resolveRequest('request-1', 'Решено');});
  assert.equal(shared.requests.length, 0, 'Resolving removes the badge immediately');
  await act(async () => {resolveRefresh({data: {rows: [], next: null}}); await pendingRefresh;});
  assert.equal(shared.requests.length, 0, 'An old inbox snapshot cannot reopen a resolved request');
  act(() => view.unmount());
  let active;
  act(() => {active = create(React.createElement(OrderAnnotationEditor, {kind: 'delivery', orderId: 'active', status: 'IN_PROGRESS'}));});
  assert.equal(active.toJSON(), null, 'Active orders cannot be annotated');
  act(() => active.unmount());
  console.log('CRM React checks passed: draft preservation on conflicts, saved addresses, revisions, order colors/notes, refresh races and completed-order restriction.');
})().catch(error => {console.error(error); process.exitCode = 1;});

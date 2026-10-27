// Exercise real keyboard handling and routing, including kept-alive page hooks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { MemoryRouter, useLocation, useNavigate } = require('react-router-dom');
const listeners = new Set();
const storageListeners = new Set();
const storage = new Map();
let storageFailure = false;
const localStorage = {
  getItem: key => storage.get(key) || null,
  setItem: (key, value) => { if (storageFailure) throw Error('Storage denied'); storage.set(key, value); },
};
const desktopMessages = [];
let editing = false, modalVisible = false, overlayPresent = false;
const document = {
  activeElement: { closest: () => editing ? {} : null },
  querySelectorAll: () => overlayPresent ? [{ getClientRects: () => modalVisible ? [{}] : [] }] : [],
};
const window = {
  chrome: { webview: { postMessage: message => desktopMessages.push(message) } },
  addEventListener: (type, callback) => (type === 'storage' ? storageListeners : listeners).add(callback),
  removeEventListener: (type, callback) => (type === 'storage' ? storageListeners : listeners).delete(callback),
};
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const moduleObject = { exports: {} };
  cache.set(file, moduleObject);
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
new vm.Script(source).runInContext(vm.createContext({
  module: moduleObject, exports: moduleObject.exports, window, document, localStorage,
  require: id => id.startsWith('@mui/') ? new Proxy({}, { get: (_, name) => name })
    : id.startsWith('.') ? load(path.resolve(path.dirname(file), id + '.ts')) : require(id),
}));
  return moduleObject.exports;
}
const { default: AdminShortcuts, AdminShortcutsProvider, useOrderCreationShortcut } = load(path.join(__dirname, '../src/components/AdminShortcuts.tsx'));
const { shortcutsStorageKey, readBindings, defaultBindings, bindingError } = load(path.join(__dirname, '../src/utils/adminShortcuts.ts'));
let location, navigate;
function OrderPage({ path }) {
  const [open, setOpen] = React.useState(false);
  useOrderCreationShortcut(path, setOpen);
  return React.createElement('order-page', { path, open, close: () => setOpen(false) });
}
function Shell() {
  location = useLocation(); navigate = useNavigate();
  return React.createElement(React.Fragment, null,
    React.createElement(AdminShortcuts),
    React.createElement(OrderPage, { path: '/deliveries' }),
    React.createElement(OrderPage, { path: '/taxi' }));
}
function press(key, options = {}) {
  const event = {
    key, code: key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
    defaultPrevented: false, repeat: false, isComposing: false,
    getModifierState: () => false,
    preventDefault() { this.defaultPrevented = true; }, ...options,
  };
  act(() => { for (const listener of Array.from(listeners)) listener(event); });
  return event;
}
let renderer;
const tree = (adminId = 'one') => React.createElement(MemoryRouter, { initialEntries: ['/map'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
  React.createElement(AdminShortcutsProvider, { key: adminId, adminId }, React.createElement(Shell)));
act(() => { renderer = create(tree()); });
const page = path => renderer.root.findAllByType('order-page').find(node => node.props.path === path);
const help = () => renderer.root.findByType('Dialog');
assert.equal(listeners.size, 1);
assert.equal(press('F2').defaultPrevented, true);
assert.equal(location.pathname, '/deliveries');
assert.equal(page('/deliveries').props.open, true);
assert.equal(page('/taxi').props.open, false, 'Cached inactive pages do not open a form');
assert.equal(location.state?.adminShortcut, undefined, 'Creation request is consumed');
act(() => page('/deliveries').props.close());
act(() => navigate('/map'));
act(() => navigate(-1));
assert.equal(page('/deliveries').props.open, false, 'Back does not replay a creation request');
press('F2');
assert.equal(page('/deliveries').props.open, true, 'Same-route shortcut opens the form again');
act(() => page('/deliveries').props.close());
press('F2', { shiftKey: true });
assert.equal(location.pathname, '/taxi');
assert.equal(page('/taxi').props.open, true);
act(() => page('/taxi').props.close());
for (const [digit, path] of Object.entries({ 1: '/deliveries', 2: '/taxi', 3: '/map', 4: '/couriers', 5: '/chats' })) {
  press('ф', { code: `Digit${digit}`, altKey: true });
  assert.equal(location.pathname, path, 'Physical navigation keys work with any layout');
}
const previousKey = location.key;
for (const options of [
  { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { ctrlKey: true },
  { metaKey: true }, { altKey: true }, { getModifierState: () => true },
]) press('F2', options);
press('F4');
press('1', { code: 'Digit1', altKey: true, shiftKey: true });
assert.equal(location.key, previousKey, 'Repeated, composing, handled and other system keys are untouched');
editing = true;
assert.equal(press('F2').defaultPrevented, false);
press('1', { code: 'Digit1', altKey: true });
assert.equal(location.key, previousKey, 'Typing does not navigate or open a form');
editing = false; overlayPresent = true; modalVisible = true;
press('F2'); press('1', { code: 'Digit1', altKey: true }); press('F1');
assert.equal(location.key, previousKey, 'Open dialogs and menus protect drafts');
assert.equal(help().props.open, false);
modalVisible = false;
press('F1');
assert.equal(help().props.open, true, 'Hidden cached overlays do not block shortcuts');
act(() => help().props.onClose());
assert.equal(help().props.open, false);
act(() => renderer.root.findAllByType('Button')[0].props.onClick());
assert.equal(help().props.open, true, 'Help is discoverable without a keyboard');

const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
const button = label => renderer.root.findAllByType('Button').find(node => text(node) === label || node.props['aria-label'] === label);
const field = label => renderer.root.findAllByType('TextField').find(node => node.props.label === label);
function capture(label, key, options = {}) {
  const nativeEvent = { key, code: key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, getModifierState: () => false, ...options };
  act(() => field(label).props.onKeyDown({ ...nativeEvent, nativeEvent, preventDefault() {}, stopPropagation() {} }));
}
capture('Создать заказ доставки', 'F1');
assert.ok(renderer.root.findAllByType('Alert').some(node => text(node).includes('уже назначено')));
assert.equal(field('Создать заказ доставки').props.value, 'F2', 'Duplicate capture preserves the previous draft');
capture('Создать заказ доставки', 'n', { code: 'KeyN', ctrlKey: true });
assert.ok(renderer.root.findAllByType('Alert').some(node => text(node).includes('браузером')));
capture('Создать заказ доставки', 'т', { code: 'KeyN', ctrlKey: true, altKey: true });
assert.equal(field('Создать заказ доставки').props.value, 'Ctrl + Alt + N');
act(() => button('Отключить: Создать заказ такси').props.onClick());
storageFailure = true;
act(() => button('Сохранить').props.onClick());
assert.equal(help().props.open, true, 'Failed persistence keeps the draft open');
assert.ok(renderer.root.findAllByType('Alert').some(node => text(node).includes('Не удалось сохранить')));
storageFailure = false;
act(() => button('Сохранить').props.onClick());
assert.equal(help().props.open, false);
assert.equal(readBindings('one').newDelivery, 'Ctrl+Alt+KeyN');
assert.equal(readBindings('one').newTaxi, '');
assert.ok(desktopMessages.at(-1).bindings.includes('Ctrl+Alt+KeyN'), 'Windows gets the current bindings');
assert.ok(!desktopMessages.at(-1).bindings.includes('F2'));
assert.equal(press('F2').defaultPrevented, false, 'Old binding is immediately released');
press('т', { code: 'KeyN', ctrlKey: true, altKey: true });
assert.equal(page('/deliveries').props.open, true, 'Custom chord works with Cyrillic key values');
act(() => page('/deliveries').props.close());
press('F2', { shiftKey: true });
assert.equal(page('/taxi').props.open, false, 'Disabled action stays disabled');

act(() => renderer.unmount());
act(() => { renderer = create(tree()); });
press('т', { code: 'KeyN', ctrlKey: true, altKey: true });
assert.equal(page('/deliveries').props.open, true, 'Remount restores saved bindings');
act(() => renderer.update(tree('two')));
assert.equal(press('F2').defaultPrevented, true, 'Another account gets independent defaults');
act(() => renderer.update(tree('one')));
assert.equal(press('F2').defaultPrevented, false, 'Switching back restores personal bindings');

press('F1');
capture('Создать заказ доставки', 'F4');
act(() => button('Отмена').props.onClick());
assert.equal(press('F4').defaultPrevented, false, 'Cancelled drafts never become active');
press('F1');
act(() => button('По умолчанию').props.onClick());
act(() => button('Сохранить').props.onClick());
assert.equal(readBindings('one').newDelivery, 'F2');
assert.equal(readBindings('one').newTaxi, 'Shift+F2');
storage.set(shortcutsStorageKey('one'), JSON.stringify({ version: 1, bindings: { ...defaultBindings, newDelivery: 'F4' } }));
act(() => { for (const listener of storageListeners) listener({ key: shortcutsStorageKey('one') }); });
press('F4');
assert.equal(page('/deliveries').props.open, true, 'Another tab updates active bindings');
for (const invalid of ['{', JSON.stringify({ version: 2 }), JSON.stringify({ version: 1, bindings: { newDelivery: 'F1' } }), JSON.stringify({ version: 1, bindings: { help: null } })]) {
  storage.set(shortcutsStorageKey('broken'), invalid);
  assert.equal(readBindings('broken').newDelivery, 'F2', 'Corrupted/duplicate preferences recover to defaults');
}
for (const binding of ['F5', 'Shift+F5', 'Ctrl+KeyN', 'Ctrl+Shift+KeyN', 'Alt+F4', 'Alt+Shift+F4', 'Ctrl+Shift+F4', 'KeyN', 'Shift+KeyN']) assert.ok(bindingError(binding));
act(() => renderer.unmount());
assert.equal(listeners.size, 0, 'Logout/unmount removes the global listener');
assert.equal(storageListeners.size, 0);
assert.equal(desktopMessages.at(-1).bindings.length, 0, 'Logout disables native shortcuts');
console.log('Admin shortcuts passed: routing/history, custom recording, conflicts, persistence/reload, disabled actions, cancel/reset, account isolation, cross-tab updates, Windows sync, malformed storage and draft protection.');

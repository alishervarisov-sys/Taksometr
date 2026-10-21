const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const clipboardModule = {exports: {}};
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/chatClipboard.ts'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText).runInNewContext({module: clipboardModule, exports: clipboardModule.exports});
const auth = {currentUser: {uid: 'admin'}};
const calls = [], sent = [];
const share = {deliveryId: 'order-1', status: 'IN_PROGRESS', courierName: 'Курьер', amount: 20, snapshotAt: 1, point: {latitude: 38.5, longitude: 68.7, timestamp: 1}};
let pendingPreview, pendingMedia, mediaSignal, closed = 0, sendOk = false;
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports, console, AbortController,
  document: {visibilityState: 'visible', addEventListener() {}, removeEventListener() {}},
  require: name => {
    if (name === '../utils/chatClipboard') return clipboardModule.exports;
    if (name === '@mui/material') return new Proxy({}, {get: (_, key) => key});
    if (name === '../firebase') return {auth, functions: {}};
    if (name === '../utils/chatMedia') return {
      compressChatPhoto: async (_, signal) => {mediaSignal = signal; return pendingMedia || {type: 'PHOTO', base64: 'aaaa'};},
      compressChatVideo: async (_, signal) => {mediaSignal = signal; return pendingMedia || {type: 'VIDEO', base64: 'aaaa', mime: 'video/webm', durationMs: 1000};},
    };
    if (name === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (name === 'adminChatDeliveryOptions') return {data: {deliveries: [{id: 'order-1', pickup: 'Откуда', destination: 'Куда', status: 'IN_PROGRESS'}]}};
      if (name === 'adminChatDeliveryPreview') return pendingPreview || {data: {share}};
      throw Error(`Unexpected call ${name}`);
    }};
    return require(name);
  },
});
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/ChatSendDialogs.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText).runInContext(context);
const content = node => React.Children.toArray(node.props.children).filter(value => typeof value === 'string').join('');
const props = {open: false, chatId: 'city-1', uid: 'admin', busy: false, send: async payload => {sent.push(payload); return sendOk;}, close: () => {closed++;}};
(async () => {
  let view;
  await act(async () => {view = create(React.createElement(moduleObject.exports.ChatShareDialog, props));});
  const button = label => view.root.findAllByType('Button').find(node => content(node) === label);
  const field = label => view.root.findAllByType('TextField').find(node => node.props.label === label);
  assert.equal(calls.length, 0, 'Closed share dialogs do not load deliveries');
  await act(async () => view.update(React.createElement(moduleObject.exports.ChatShareDialog, {...props, open: true})));
  assert.equal(button('Отправить в чат').props.disabled, true, 'An order cannot be shared before preview');
  act(() => field('Номер заказа').props.onChange({target: {value: 'order-1'}}));
  let finishPreview; pendingPreview = new Promise(resolve => {finishPreview = resolve;});
  await act(async () => button('Предпросмотр').props.onClick());
  act(() => field('Номер заказа').props.onChange({target: {value: 'different-order'}}));
  await act(async () => finishPreview({data: {share}}));
  assert.equal(button('Отправить в чат').props.disabled, true, 'A late preview for a previously selected order cannot enable sending');
  pendingPreview = null;
  act(() => {field('Номер заказа').props.onChange({target: {value: 'order-1'}}); field('Что отправить').props.onChange({target: {value: 'LOCATION'}});});
  act(() => field('Точка на карте').props.onChange({target: {value: 'COURIER'}}));
  await act(async () => button('Предпросмотр').props.onClick());
  assert.equal(button('Отправить в чат').props.disabled, false);
  await act(async () => button('Отправить в чат').props.onClick());
  assert.equal(closed, 0, 'A failed send retains the preview');
  assert.equal(sent[0].type, 'LOCATION'); assert.equal(sent[0].source, 'COURIER'); assert.equal(sent[0].latitude, undefined, 'Send carries a reference; trusted coordinates are resolved by the server');
  sendOk = true;
  await act(async () => button('Отправить в чат').props.onClick()); assert.equal(closed, 1);
  await act(async () => view.unmount());
  await act(async () => {view = create(React.createElement(moduleObject.exports.ChatMediaDialog, {...props, open: true}));});
  let prevented = false;
  const photo = {type: 'image/png'};
  const video = {type: 'video/mp4'};
  const clipboardData = file => ({items: [{kind: 'file', type: file.type, getAsFile: () => file}], files: []});
  assert.equal(clipboardModule.exports.pastedChatMedia({items: [], files: [video]}), video, 'Clipboard file fallback accepts video');
  await act(async () => view.root.findByType('Dialog').props.onPaste({clipboardData: clipboardData(photo), preventDefault() {prevented = true;}}));
  assert.equal(prevented, true);
  assert.equal(button('Отправить').props.disabled, false, 'Pasted image becomes a compressed preview');
  assert.equal(sent.length, 2, 'Pasting never sends automatically');
  prevented = false;
  act(() => view.root.findByType('Dialog').props.onPaste({clipboardData: {items: [], files: []}, preventDefault() {prevented = true;}}));
  assert.equal(prevented, false, 'Text paste retains normal browser behaviour');
  await act(async () => view.update(React.createElement(moduleObject.exports.ChatMediaDialog, {...props, open: true, initialFile: video})));
  assert.equal(button('Отправить').props.disabled, false, 'Composer video paste opens a sendable preview');
  let finishMedia; pendingMedia = new Promise(resolve => {finishMedia = resolve;});
  await act(async () => view.root.findByType('input').props.onChange({target: {files: [{type: 'image/png'}], value: ''}}));
  await act(async () => button('Закрыть').props.onClick());
  assert.equal(mediaSignal.aborted, true, 'Closing the media dialog cancels compression');
  await act(async () => finishMedia({type: 'PHOTO', base64: 'aaaa'}));
  assert.equal(button('Отправить').props.disabled, true, 'Cancelled compression cannot produce a sendable preview');
  await act(async () => view.unmount());
  console.log('Chat share/media UI checks passed: preview gate, stale order response, trusted reference send, retry, compression cancellation.');
})().catch(error => {console.error(error); process.exitCode = 1;});


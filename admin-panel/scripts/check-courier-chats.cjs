// Exercise the actual chat page with isolated Firebase transports, no production I/O.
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
const stickerModule = {exports: {}};
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/ZaKiSticker.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true},
}).outputText).runInNewContext({module: stickerModule, exports: stickerModule.exports, require});
const calls = [], listeners = new Set();
const auth = {currentUser: null};
let authListener, failSend = true, deferBootstrap;
const room = {id: 'city-demo', kind: 'CITY', city: 'Душанбе', cityKey: 'душанбе', title: 'Курьеры · Душанбе', members: [], sequence: 1, updatedAt: 1, lastText: 'Привет'};
const message = {id: 'first', senderId: 'courier', senderName: 'Курьер', text: 'Привет', type: 'TEXT', sequence: 1, createdAt: 1};
const metadata = {actor: {id: 'admin', name: 'Администратор'}, cityIds: [room.id], cityKeys: [room.cityKey], vapidKey: '', couriers: [{id: 'courier', name: 'Курьер', city: room.city, cityKey: room.cityKey}]};
const snapshot = (id, data) => ({id, exists: () => true, data: () => data, get: field => data[field]});
const notify = item => {
  const p = item.ref.path;
  if (p.endsWith('/messages')) item.callback({docs: [snapshot(message.id, message)]});
  else if (p.endsWith('/receipts/admin')) item.callback(snapshot('admin', {sequence: 0}));
  else if (p === 'courierChats/city-demo') item.callback(snapshot(room.id, room));
  else item.callback({docs: []});
};
const moduleObject = {exports: {}};
const storage = new Map();
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports, console, URLSearchParams,
  crypto: {randomUUID: (() => {let n = 0; return () => `uuid-${++n}`;})()},
  localStorage: {getItem: key => storage.get(key) || null},
  document: {visibilityState: 'visible', hasFocus: () => false, addEventListener() {}, removeEventListener() {}},
  window: {addEventListener() {}, removeEventListener() {}, confirm: () => true},
  require: name => {
    if (name === '../utils/chatClipboard') return clipboardModule.exports;
    if (name === '../components/ZaKiSticker') return stickerModule.exports;
    if (name === '@mui/material') return new Proxy({}, {get: (_, key) => key});
    if (name === '../components/ChatSendDialogs') return {ChatMediaDialog: 'ChatMediaDialog', ChatShareDialog: 'ChatShareDialog', DeliveryShareCard: 'DeliveryShareCard'};
    if (name === '../firebase') return {auth, db: {}, functions: {}};
    if (name === '../adminPush') return {setAdminChatPushSession: async () => {}, enableAdminChatPush: async () => {}, disableAdminChatPush: async () => {}};
    if (name === 'react-router-dom') return {useLocation: () => ({pathname: '/chats', search: ''}), useNavigate: () => () => {}};
    if (name === 'firebase/auth') return {
      GoogleAuthProvider: class {setCustomParameters() {}},
      onAuthStateChanged: (_, callback) => {authListener = callback; callback(auth.currentUser); return () => {};},
      signInWithPopup: async () => {auth.currentUser = {uid: 'admin'}; authListener(auth.currentUser);},
      signOut: async () => {auth.currentUser = null; authListener(null);},
    };
    if (name === 'firebase/firestore') return {
      collection: (_, ...parts) => ({path: parts.join('/')}), doc: (_, ...parts) => ({path: parts.join('/')}),
      query: ref => ref, where() {}, orderBy() {}, limit() {},
      onSnapshot: (ref, callback) => {const item = {ref, callback}; listeners.add(item); notify(item); return () => listeners.delete(item);},
    };
    if (name === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (name === 'adminChatBootstrap') return deferBootstrap || {data: metadata};
      if (name === 'adminChatSend') {if (failSend) throw Error('Нет сети'); return {data: {messageId: payload.messageId}};}
      if (name === 'adminChatModerate') {if (payload.action === 'PIN') room.pinned = {id: message.id, text: message.text}; listeners.forEach(notify); return {data: {ok: true}};}
      if (name === 'courierChatVote') return {data: {ok: true}};
      throw Error(`Unexpected callable: ${name}`);
    }};
    return require(name);
  },
});
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/pages/CourierChats.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText;
new vm.Script(source).runInContext(context);
const content = node => React.Children.toArray(node.props.children).filter(item => typeof item === 'string').join('');
(async () => {
  let view;
  await act(async () => {view = create(React.createElement(moduleObject.exports.default));});
  const button = label => view.root.findAllByType('Button').find(item => content(item) === label);
  const field = label => view.root.findAllByType('TextField').find(item => item.props.label === label);
  assert.equal(calls.length, 0, 'No private calls before Firebase sign-in');
  await act(async () => {button('Войти через Google').props.onClick();});
  assert.equal(button('Написать курьеру').props.disabled, false, 'Sign-in must not leave the new session permanently busy');
  act(() => button('Смайлики админа').props.onClick());
  const stickerButtons = view.root.findAllByType('Button').filter(node => node.props['aria-label']?.startsWith('Отправить:'));
  assert.equal(stickerButtons.length, 6);
  await act(async () => stickerButtons[0].props.onClick());
  assert.equal(calls.at(-1).payload.stickerId, 'ZAKI_ADMIN_ACCEPTED');
  assert.equal(calls.at(-1).payload.type, 'STICKER');
  const stickerDialog = view.root.findAllByType('Dialog').find(node => node.props.children?.some?.(child => child?.props?.children === 'Смайлики ZaKi · Админ'));
  assert.equal(stickerDialog.props.open, true, 'Failed sticker send keeps the picker for retry');
  act(() => stickerDialog.props.onClose());
  calls.length = 0;
  const pastedFile = {type: 'image/png'};
  let pastePrevented = false;
  act(() => field('Сообщение').props.onPaste({clipboardData: {items: [], files: [pastedFile]}, preventDefault() {pastePrevented = true;}}));
  assert.equal(pastePrevented, true);
  assert.equal(view.root.findByType('ChatMediaDialog').props.initialFile, pastedFile);
  assert.equal(view.root.findByType('ChatMediaDialog').props.open, true);
  act(() => view.root.findByType('ChatMediaDialog').props.close());
  assert.equal(view.root.findByType('ChatMediaDialog').props.initialFile, undefined, 'Closing clears the pasted file');
  for (const stickerId of ['ZAKI_ON_WAY', 'ZAKI_ARRIVED', 'ZAKI_DELIVERED', 'ZAKI_THANKS', 'ZAKI_HELP', 'ZAKI_READY']) {
    Object.assign(message, {type: 'STICKER', stickerId});
    act(() => listeners.forEach(notify));
    assert.equal(view.root.findAllByType('svg').length, 7, `Courier sticker ${stickerId} renders its mascot alongside the closed picker`);
  }
  message.stickerId = 'UNKNOWN';
  act(() => listeners.forEach(notify));
  assert.equal(view.root.findAllByType('svg').length, 6, 'Unknown sticker keeps a readable fallback');
  Object.assign(message, {stickerId: 'ZAKI_READY', deleted: true});
  act(() => listeners.forEach(notify));
  assert.equal(view.root.findAllByType('svg').length, 6, 'Deleted sticker does not render its mascot');
  Object.assign(message, {type: 'TEXT', deleted: false});
  act(() => listeners.forEach(notify));
  act(() => field('Сообщение').props.onChange({target: {value: 'Доброе утро'}}));
  const submit = () => view.root.findAllByType('Stack').find(item => item.props.component === 'form').props.onSubmit({preventDefault() {}});
  await act(async () => {submit();});
  assert.equal(field('Сообщение').props.value, 'Доброе утро', 'Failed send retains the draft');
  failSend = false;
  await act(async () => {submit();});
  const sends = calls.filter(item => item.name === 'adminChatSend');
  assert.equal(sends[0].payload.messageId, sends[1].payload.messageId, 'Retry preserves idempotency key');
  assert.equal(field('Сообщение').props.value, '');
  await act(async () => {button('Закрепить').props.onClick();});
  assert.equal(calls.find(item => item.name === 'adminChatModerate').payload.messageId, 'first');
  await act(async () => {button('Опрос').props.onClick();});
  act(() => {field('Вопрос').props.onChange({target: {value: 'Встречаемся?'}}); field('Варианты — каждый с новой строки').props.onChange({target: {value: 'Да\nНет'}});});
  await act(async () => {button('Опубликовать').props.onClick();});
  const poll = calls.filter(item => item.name === 'adminChatSend').at(-1).payload;
  assert.equal(poll.type, 'POLL');
  assert.equal(poll.options.length, 2);
  await act(async () => {auth.currentUser = null; authListener(null);});
  assert.equal(view.root.findAllByType('TextField').some(item => item.props.label === 'Сообщение'), false, 'Logout removes messages and the composer');
  let resolve;
  deferBootstrap = new Promise(done => {resolve = done;});
  await act(async () => {button('Войти через Google').props.onClick();});
  await act(async () => {auth.currentUser = null; authListener(null);});
  await act(async () => {resolve({data: metadata});});
  assert.equal(view.root.findAllByType('TextField').some(item => item.props.label === 'Сообщение'), false, 'A late private response cannot restore a signed-out chat');
  await act(async () => view.unmount());
  assert.equal(listeners.size, 0, 'Realtime subscriptions are released');
  console.log('Admin chat UI checks passed: verified login, live room, retry draft/idempotency, pin, poll, logout and stale-response isolation.');
})().catch(error => {console.error(error); process.exitCode = 1;});


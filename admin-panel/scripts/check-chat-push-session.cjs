const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const auth = {currentUser: {uid: 'admin-a'}};
let listener, session = {uid: 'admin-a'}, stopped = false;
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports, Response,
  window: {caches: true}, caches: {open: async () => ({
    match: async () => ({json: async () => session}), put: async (_, response) => {session = await response.json();},
  })},
  require: name => {
    if (name === 'firebase/app') return {initializeApp: () => ({})};
    if (name === 'firebase/auth') return {onAuthStateChanged: (_, callback) => {listener = callback; callback(auth.currentUser); return () => {stopped = true;};}};
    if (name === './firebase') return {auth, functions: {}};
    if (name === 'firebase/messaging' || name === 'firebase/functions') return {};
    return require(name);
  },
});
new vm.Script(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/adminPush.ts'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText).runInContext(context);
const flush = async () => {for (let n = 0; n < 16; n++) await Promise.resolve();};
(async () => {
  const stop = moduleObject.exports.observeAdminChatPushSession();
  await flush();
  assert.equal(session.uid, 'admin-a', 'Restoring the same Firebase account preserves closed-tab push');
  auth.currentUser = {uid: 'admin-b'}; listener(auth.currentUser);
  await flush();
  assert.equal(session.uid, null, 'Switching Firebase accounts from outside Chats suppresses old subscriptions');
  session = {uid: 'admin-b'};
  auth.currentUser = null; listener(null);
  await flush();
  assert.equal(session.uid, null, 'Signing out from any admin page clears the worker chat session');
  stop(); assert.equal(stopped, true);
  console.log('Chat push session checks passed: account restore, account switch and logout outside Chats.');
})().catch(error => {console.error(error); process.exitCode = 1;});

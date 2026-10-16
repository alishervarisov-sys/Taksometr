// Render the actual moderation component; substitute transport and visual widgets only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const {create, act} = require('react-test-renderer');
const calls = [];
const auth = {currentUser: null};
let authListener, denyReview = false, deferredDetail, changed = 0;
let application = {id: 'app_test', name: 'Курьер', surname: 'Тест', phone: '+992930000001', city: 'Душанбе', birthYear: '1995', status: 'PENDING', revision: 4, submittedAt: Date.now(), photos: {passportFront: 'PRIVATE-PASSPORT', passportBack: 'PRIVATE-BACK', scooter: 'PRIVATE-SCOOTER'}};
const moduleObject = {exports: {}};
const context = vm.createContext({module: moduleObject, exports: moduleObject.exports,
  require: id => {
    if (id === '@mui/material') return new Proxy({}, {get: (_, name) => name});
    if (id === '../firebase') return {auth, functions: {}};
    if (id === 'firebase/auth') return {
      GoogleAuthProvider: class { setCustomParameters() {} },
      signInWithPopup: async () => {auth.currentUser = {uid: 'reviewer'}; authListener(auth.currentUser);},
      onAuthStateChanged: (_, listener) => {authListener = listener; listener(auth.currentUser); return () => {};},
      signInWithEmailAndPassword: async (_, email, password) => {assert.equal(email, 'review@example.test'); assert.equal(password, 'private'); auth.currentUser = {uid: 'reviewer'}; authListener(auth.currentUser);},
      signOut: async () => {auth.currentUser = null; authListener(null);},
    };
    if (id === 'firebase/functions') return {httpsCallable: (_, name) => async payload => {
      calls.push({name, payload});
      if (name === 'verifyCourierReviewer') return {data: {success: true}};
      if (name === 'getCourierApplications') return {data: {applications: application.status === payload.status ? [application] : [], next: null}};
      if (name === 'getCourierApplicationDetails') return deferredDetail ? deferredDetail : {data: application};
      if (name === 'reviewCourierApplication') {
        if (denyReview) throw Error('Заявку уже изменили. Обновите список');
        application = {...application, status: payload.decision};
        return {data: {success: true}};
      }
      throw Error(`Unexpected callable ${name}`);
    }};
    return require(id);
  },
});
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components/CourierApplications.tsx'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText;
new vm.Script(source).runInContext(context);
const Component = moduleObject.exports.default;
const content = node => React.Children.toArray(node.props.children).filter(value => typeof value === 'string').join('');
(async () => {
  let view;
  await act(async () => {view = create(React.createElement(Component, {couriers: [], onChanged: () => {changed++;}}));});
  const button = label => view.root.findAllByType('Button').find(node => content(node) === label);
  const field = label => view.root.findAllByType('TextField').find(node => node.props.label === label);
  assert.equal(calls.length, 0, 'No private queries before reviewer authentication');
  act(() => {field('Email проверяющего').props.onChange({target: {value: 'review@example.test'}}); field('Пароль').props.onChange({target: {value: 'private'}});});
  await act(async () => {await view.root.findAllByType('Box').find(node => node.props.component === 'form').props.onSubmit({preventDefault() {}});});
  assert.ok(calls.some(call => call.name === 'verifyCourierReviewer'));
  await act(async () => {await button('Открыть анкету').props.onClick();});
  assert.equal(button('Отклонить с причиной').props.disabled, true);
  act(() => field('Причина отказа').props.onChange({target: {value: 'Паспорт не читается'}}));
  assert.equal(button('Отклонить с причиной').props.disabled, false);
  denyReview = true;
  await act(async () => {await button('Отклонить с причиной').props.onClick();});
  assert.equal(field('Причина отказа').props.value, 'Паспорт не читается', 'Server conflict preserves the rejection draft');
  assert.equal(view.root.findAllByType('Dialog')[0].props.open, true);
  const reviewCall = calls.find(call => call.name === 'reviewCourierApplication');
  assert.equal(reviewCall.payload.revision, 4);
  assert.equal(reviewCall.payload.reason, 'Паспорт не читается');
  assert.equal(reviewCall.payload.adminId, undefined, 'Browser adminId must not grant moderation access');
  denyReview = false;
  await act(async () => {await button('Одобрить').props.onClick();});
  assert.equal(changed, 1);
  assert.equal(view.root.findAllByType('Dialog')[0].props.open, false);

  application = {...application, status: 'PENDING'};
  await act(async () => {await button('Обновить').props.onClick();});
  let finish;
  deferredDetail = new Promise(resolve => {finish = resolve;});
  await act(async () => {button('Открыть анкету').props.onClick();});
  await act(async () => {auth.currentUser = null; authListener(null);});
  await act(async () => {finish({data: application});});
  assert.equal(view.root.findAllByType('Dialog')[0].props.open, false, 'An in-flight passport response cannot reopen the dialog after logout');
  assert.ok(!JSON.stringify(view.toJSON()).includes('PRIVATE-PASSPORT'), 'Private photos are cleared from the rendered view on logout');
  deferredDetail = undefined;
  await act(async () => {await button('Войти через Google').props.onClick();});
  assert.ok(button('Открыть анкету'), 'An allowlisted Google account can open the reviewer workflow without a password');
  view.unmount();
  console.log('Courier application React checks passed: authentication gate, reason validation, revision conflicts, approval refresh and logout during private-photo loading.');
})().catch(error => {console.error(error); process.exitCode = 1;});

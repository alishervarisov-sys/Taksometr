// Read-only production probe. Never prints client documents or their fields.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const configSource = fs.readFileSync(path.resolve(__dirname, '../src/firebase.ts'), 'utf8');
const options = Object.fromEntries(['projectId', 'apiKey'].map(key => [key, configSource.match(new RegExp(`${key}:\\s*"([^"]+)"`))[1]]));
const exportsObject = {};
const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/utils/orderSuggestionQuery.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
new vm.Script(source).runInContext(vm.createContext({ exports: exportsObject, URL, DOMException, fetch,
  require: id => id.endsWith('/firebase') ? { db: { app: { options } }, auth: { currentUser: null } } : { abortable: (task) => task },
}));
(async () => {
  for (const [collection, field, value] of [['users', 'phone', '935'], ['deliveries', 'clientPhone', '935'],
    ['deliveries', 'pickup.address', 'Давои'], ['deliveries', 'destination.address', 'Давои']]) {
    const rows = await exportsObject.querySuggestionPrefix(collection, field, value, AbortSignal.timeout(10000));
    console.log(`PASS ${collection}.${field}: HTTP 200, ${rows.length} projected documents`);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });

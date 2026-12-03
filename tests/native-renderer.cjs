const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
let remote;
let config;
const key = 'poi-plugin-auto-login.';
const vault = key + 'credentialVault';
const a = { username: 'dummy@example.invalid', password: 'dummy-legacy-not-a-real-password' };
const b = { username: 'updated@example.invalid', password: 'dummy-updated-not-a-real-password' };
function loadStorage() {
  const source = fs.readFileSync(path.join(__dirname, '../views/credential-storage.es'), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }, fileName: 'storage.ts', reportDiagnostics: true });
  assert.equal(output.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const mod = { exports: {} };
  const shim = { safeStorage: remote.safeStorage, require: n => {
    if (n === './lib/config') return config;
    if (n === 'lodash/invoke') return remote.getGlobal('testInvoke');
    throw Error('Unexpected module');
  }};
  vm.runInNewContext(output.outputText, { module: mod, exports: mod.exports, require: n => n === '@electron/remote' ? shim : require(n), window: { config }, process, Buffer, setTimeout, clearTimeout });
  return mod.exports;
}
function equal(x,y) { assert.deepEqual(JSON.parse(JSON.stringify(x)), y); }
async function reject(p,code) { await assert.rejects(p,e=>e.storageCode===code); }
exports.run = async (phase, progress = () => {}) => {
  let step;
  function checkpoint(label) { step = label; progress(label); }
  try {
    checkpoint('require Electron Remote');
    remote = require('@electron/remote');
    checkpoint('get remote config');
    config = remote.getGlobal('testConfig');
    checkpoint('load production storage');
    const s = loadStorage();
    checkpoint('get remote safeStorage');
    const api = remote.safeStorage;
    const platform = process.platform;
    assert.equal(process.versions.electron, '44.0.0');
    if (platform === 'linux') {
      checkpoint('Linux persistent denial');
      await reject(s.readCredentials(), 'UNSAFE_BACKEND');
      await reject(s.saveCredentials(a), 'UNSAFE_BACKEND');
      assert.equal(config.get(vault), undefined);
      checkpoint('Linux session-only lifecycle');
      s.beginSessionMode();
      equal(await s.readCredentials(), {username:'',password:''});
      await s.saveCredentials(b); equal(await s.readCredentials(), b);
      assert.equal(config.get(vault), undefined);
      s.endSessionMode(); await reject(s.readCredentials(), 'UNSAFE_BACKEND');
      return {ok:true, platform, phase, persistent:'BLOCKED BY POLICY', session:'PASS', nativeEncryption:'NOT VALIDATED'};
    }
    if (phase === 'write') {
      checkpoint('real async availability through remote');
      assert.equal(await api.isAsyncEncryptionAvailable(), true);
      checkpoint('legacy synchronous encrypted vault');
      const ciphertext = api.encryptString(JSON.stringify({version:1,credentials:a}));
      checkpoint('store legacy ciphertext through remote config');
      config.set(vault, 'safeStorage:v1:'+ciphertext.toString('base64'));
      checkpoint('read legacy ciphertext through production storage');
      equal(await s.readCredentials(), a);
      checkpoint('real async save');
      await s.saveCredentials(b);
      checkpoint('read back new ciphertext');
      equal(await s.readCredentials(), b);
      const stored = config.get(vault);
      assert.ok(stored.startsWith('safeStorage:v1:'));
      assert.ok(!stored.includes(b.username) && !stored.includes(b.password));
      assert.equal(config.get(key+'username'), undefined);
      assert.equal(config.get(key+'password'), undefined);
      checkpoint('memory-only override preserves native encrypted vault');
      s.beginSessionMode(); await s.saveCredentials(a); equal(await s.readCredentials(),a);
      assert.equal(config.get(vault),stored); s.endSessionMode(); equal(await s.readCredentials(),b);
    } else {
      checkpoint('decrypt updated native ciphertext after process restart');
      equal(await s.readCredentials(),b);
      assert.equal(s.isSessionMode(),false);
    }
    return {ok:true, platform, phase, nativeEncryption:'PASS'};
  } catch (error) { return {ok:false, phase, platform:process.platform, step, code:error.storageCode || error.name}; }
};

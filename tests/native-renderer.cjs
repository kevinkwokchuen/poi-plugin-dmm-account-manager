const assert = require('node:assert/strict');
let remote;
let config;
const key = 'poi-plugin-auto-login.';
const vault = key + 'credentialVault';
const a = { username: 'dummy@example.invalid', password: 'dummy-legacy-not-a-real-password' };
const b = { username: 'updated@example.invalid', password: 'dummy-updated-not-a-real-password' };
function loadStorage(progress) {
  const createStorage = require('./.ci-state/compiled-storage.cjs');
  const api = remote.safeStorage;
  // The main process compiled the unchanged production module to an ordinary
  // CommonJS file. No VM or dynamic evaluation is needed in the renderer.
  const shim = { safeStorage: {
    isAsyncEncryptionAvailable() { progress('storage: remote async availability'); return api.isAsyncEncryptionAvailable(); },
    encryptStringAsync(value) { progress('storage: remote async encryption'); return api.encryptStringAsync(value); },
    decryptStringAsync(bytes) { progress('storage: remote async decryption'); return api.decryptStringAsync(bytes); }
  }, require: n => {
    if (n === './lib/config') return config;
    if (n === 'lodash/invoke') {
      const invoke = remote.getGlobal('testInvoke');
      return (object, method, key) => { progress('storage: main config read'); return invoke(object, method, key); };
    }
    if (n === require('path').join(__dirname, '../views/vault-writer.cjs')) return remote.require(n);
    throw Error('Unexpected module');
  }};
  const localRequire = n => n === '@electron/remote' ? shim : n === './account-vault.cjs' ? require('../views/account-vault.cjs') : require(n);
  return createStorage(localRequire, { config }, require('path').join(__dirname, '../views'));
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
    const s = loadStorage(checkpoint);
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
      assert.equal(await s.readLastFilledAccount(),null);
      const temporary = (await s.listAccounts())[0].id;
      await s.saveLastFilledAccount(temporary);
      assert.equal(await s.readLastFilledAccount(),temporary);
      await s.saveInferredLogin(a.username);
      assert.equal((await s.readAccountList(()=>true,true)).lastLogin.maskedUsername,'du•••y@example.invalid');
      assert.equal(config.get(vault), undefined);
      s.endSessionMode(); await reject(s.readCredentials(), 'UNSAFE_BACKEND');
      return {ok:true, platform, phase, persistent:'BLOCKED BY POLICY', session:'PASS', nativeEncryption:'NOT VALIDATED'};
    }
    if (phase === 'write') {
      checkpoint('real async availability through remote');
      assert.equal(await api.isAsyncEncryptionAvailable(), true);
      checkpoint('legacy synchronous encrypted vault');
      const ciphertext = api.encryptString(JSON.stringify({version:1,credentials:a}));
      checkpoint('direct renderer legacy async decryption');
      const old = await api.decryptStringAsync(ciphertext);
      equal(JSON.parse(old.result), {version:1,credentials:a});
      assert.equal(typeof old.shouldReEncrypt, 'boolean');
      checkpoint('direct renderer async encryption');
      const fresh = await api.encryptStringAsync('poi-ci-renderer-dummy');
      assert.ok(Buffer.isBuffer(fresh));
      checkpoint('direct renderer async decryption');
      assert.equal((await api.decryptStringAsync(fresh)).result, 'poi-ci-renderer-dummy');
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
      const record = JSON.parse((await api.decryptStringAsync(Buffer.from(stored.slice('safeStorage:v1:'.length),'base64'))).result);
      assert.equal(record.version, 2);
      assert.equal(record.accounts.length, 1);
      assert.equal(record.accounts[0].label, 'Default Account');
      assert.ok(!stored.includes(b.username) && !stored.includes(b.password));
      assert.equal(config.get(key+'username'), undefined);
      assert.equal(config.get(key+'password'), undefined);
      checkpoint('native multi-account selection and deletion');
      const secondary = await s.addAccount({...a, label:'Secondary'});
      const primary = record.activeAccountId;
      await s.setActiveAccount(secondary); equal(await s.readCredentials(),a);
      await s.deleteAccount(secondary); equal(await s.readCredentials(),{username:'',password:''});
      await s.setActiveAccount(primary); equal(await s.readCredentials(),b);
      checkpoint('persist last filled history in native encrypted vault');
      await s.saveLastFilledAccount(primary);
      assert.equal(await s.readLastFilledAccount(),primary);
      checkpoint('persist inferred login and masked unsaved holder in native encrypted vault');
      await s.saveInferredLogin(b.username);
      equal((await s.readAccountList()).lastLogin,{accountId:primary});
      await s.saveInferredLogin(a.username);
      equal((await s.readAccountList(()=>true,true)).lastLogin,{maskedUsername:'du•••y@example.invalid',ambiguous:false});
      const finalStored = config.get(vault);
      assert.ok(!finalStored.includes(a.username));
      checkpoint('memory-only override preserves native encrypted vault');
      s.beginSessionMode(); await s.saveCredentials(a); equal(await s.readCredentials(),a);
      assert.equal(await s.readLastFilledAccount(),null);
      await s.saveLastFilledAccount((await s.listAccounts())[0].id);
      assert.equal((await s.readAccountList()).lastLogin,null);
      await s.saveInferredLogin(a.username);
      assert.equal((await s.readAccountList()).lastLogin.accountId,(await s.listAccounts())[0].id);
      assert.equal(config.get(vault),finalStored); s.endSessionMode(); equal(await s.readCredentials(),b);
      assert.equal(await s.readLastFilledAccount(),primary);
    } else {
      checkpoint('decrypt updated native ciphertext after process restart');
      equal(await s.readCredentials(),b);
      assert.equal(s.isSessionMode(),false);
      const listed = await s.listAccounts();
      assert.equal(listed.length,1);
      assert.equal(listed[0].active,true);
      assert.equal(listed[0].label,'Default Account');
      assert.equal(await s.readLastFilledAccount(),listed[0].id);
      checkpoint('restore encrypted unsaved holder after process restart');
      const history=await s.readAccountList(()=>true,true);
      equal(history.lastLogin,{maskedUsername:'du•••y@example.invalid',ambiguous:false});
      assert.ok(!JSON.stringify(history).includes(a.username));
      const draft=await s.readHolderForConversion(()=>true,history.token);
      assert.equal(draft.username,a.username); assert.equal(draft.password,undefined);
      const converted=await s.convertLoginHolder({...a,label:'Converted'},()=>true,draft.token);
      equal((await s.readAccountList()).lastLogin,{accountId:converted});
      assert.equal((await s.listAccounts()).find(item=>item.active).id,listed[0].id);
    }
    return {ok:true, platform, phase, nativeEncryption:'PASS'};
  } catch (error) { return {ok:false, phase, platform:process.platform, step, code:error.storageCode || error.name}; }
};

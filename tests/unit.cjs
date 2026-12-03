const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const root=__dirname+'/../';
function load(path, modules, globals={}) {
 const output=ts.transpileModule(fs.readFileSync(root+path,'utf8'),{fileName:path+'.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});
 assert.equal(output.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const m={exports:{}}; vm.runInNewContext(output.outputText,{module:m,exports:m.exports,require:n=>n in modules?modules[n]:require(n),console:{log(){},warn(){},error(){}},URL,Buffer,setTimeout,clearTimeout,...globals}); return m.exports;
}
const key='poi-plugin-auto-login.', vault=key+'credentialVault';
const a={username:'dummy@example.invalid',password:'dummy\'"\\'},b={username:'new@example.invalid',password:'changed'};
const equal=(x,y)=>assert.deepEqual(JSON.parse(JSON.stringify(x)),y);
const pack=c=>'safeStorage:v1:'+Buffer.concat([Buffer.alloc(12),Buffer.from(JSON.stringify({version:1,credentials:c}))]).toString('base64');
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function harness(initial={},platform='win32'){
 const main={...initial}, renderer={...initial}, controls={};
 const proxy={get:k=>renderer[k],set:(k,v)=>{if(!controls.refuseWrite)main[k]=v},delete:k=>{if(!controls.refuseDelete)delete main[k]}};
 const api={isAsyncEncryptionAvailable:async()=>{if(controls.availabilityFailures>0){controls.availabilityFailures--;return false}return !controls.unavailable},encryptStringAsync:async s=>{if(controls.encryptGate)await controls.encryptGate.promise;if(controls.failEncrypt)throw Error('dummy');return Buffer.concat([crypto.randomBytes(12),Buffer.from(s)])},decryptStringAsync:async bytes=>{if(controls.decryptGate)await controls.decryptGate.promise;if(controls.failDecrypt)throw Error('dummy');if(controls.temporaryFailures>0){controls.temporaryFailures--;throw Error('safeStorage.decryptStringAsync is temporarily unavailable. Please try again.')}return {result:bytes.subarray(12).toString(),shouldReEncrypt:!!controls.rotateAlways||!!controls.rotateOld&&bytes.subarray(0,12).equals(Buffer.alloc(12))}}};
 const remote={safeStorage:api,require:n=>n==='./lib/config'?proxy:n==='lodash/invoke'?(obj,method,k)=>{assert.equal(obj,proxy);assert.equal(method,'get');return main[k]}:null};
 const storage=load('views/credential-storage.es',{'@electron/remote':remote},{window:{config:proxy},process:{platform}});
 return {...storage,controls,main,renderer,api,proxy};
}
async function rejected(p,code){await assert.rejects(p,e=>e.storageCode===code)}
async function test(name,fn){await fn();console.log('PASS '+name)}
async function run(){
 await test('native CommonJS loader compiles and runs the production module',async()=>{
   const os=require('node:os'), path=require('node:path');
   const dir=fs.mkdtempSync(path.join(os.tmpdir(),'poi-native-loader-'));
   try {
     const file=require('./compile-storage.cjs').compileStorage(dir);
     const createStorage=require(file);
     const storage=createStorage(n=>{if(n==='buffer')return require(n);throw Error('Unexpected require')},{config:{}});
     assert.equal(typeof storage.readCredentials,'function');
     assert.equal(typeof storage.saveCredentials,'function');
     storage.beginSessionMode();
     await storage.saveCredentials(a);equal(await storage.readCredentials(),a);
     storage.endSessionMode();assert.equal(storage.isSessionMode(),false);
     delete require.cache[file];
   } finally { fs.rmSync(dir,{recursive:true,force:true}); }
 });
 await test('read legacy R3 vault without rewriting',async()=>{const h=harness({[vault]:pack(a)});equal(await h.readCredentials(),a);assert.equal(h.main[vault],pack(a))});
 await test('plaintext migration with stale renderer',async()=>{const h=harness({[key+'username']:a.username,[key+'password']:a.password});equal(await h.readCredentials(),a);assert.equal(h.main[key+'username'],undefined);assert.equal(h.main[key+'password'],undefined);assert.equal(h.renderer[vault],undefined);equal(await h.readCredentials(),a)});
 await test('save and immediate read with stale renderer',async()=>{const h=harness({[vault]:pack(a)});await h.saveCredentials(b);equal(await h.readCredentials(),b);assert.equal(h.renderer[vault],pack(a))});
 await test('failed encryption preserves vault and queue recovers',async()=>{const h=harness({[vault]:pack(a)});h.controls.failEncrypt=true;await rejected(h.saveCredentials(b),'ENCRYPT_FAILED');assert.equal(h.main[vault],pack(a));h.controls.failEncrypt=false;await h.saveCredentials(b);equal(await h.readCredentials(),b)});
 await test('failed config write preserves vault',async()=>{const h=harness({[vault]:pack(a)});h.controls.refuseWrite=true;await rejected(h.saveCredentials(b),'CONFIG_VERIFY_FAILED');assert.equal(h.main[vault],pack(a))});
 await test('failed migration preserves plaintext for recovery',async()=>{const h=harness({[key+'username']:a.username,[key+'password']:a.password});h.controls.refuseWrite=true;await rejected(h.readCredentials(),'CONFIG_VERIFY_FAILED');assert.equal(h.main[key+'username'],a.username)});
 await test('unavailable backend blocks reads and writes',async()=>{const h=harness({[vault]:pack(a)});h.controls.unavailable=true;await rejected(h.readCredentials(),'STORAGE_UNAVAILABLE');await rejected(h.saveCredentials(b),'STORAGE_UNAVAILABLE');assert.equal(h.main[vault],pack(a))});
 await test('Linux persistent storage fails closed',async()=>{const h=harness({[vault]:pack(a)},'linux');await rejected(h.readCredentials(),'UNSAFE_BACKEND')});
 await test('macOS persistent storage path',async()=>{const h=harness({[vault]:pack(a)},'darwin');await h.saveCredentials(b);equal(await h.readCredentials(),b)});
 await test('availability retries recover',async()=>{const h=harness({[vault]:pack(a)});h.controls.availabilityFailures=2;equal(await h.readCredentials(),a)});
 await test('temporary decryption retries recover',async()=>{const h=harness({[vault]:pack(a)});h.controls.temporaryFailures=1;equal(await h.readCredentials(),a)});
 await test('rotation verifies replacement and preserves credentials',async()=>{const h=harness({[vault]:pack(a)});h.controls.rotateOld=true;equal(await h.readCredentials(),a);assert.notEqual(h.main[vault],pack(a));equal(await h.readCredentials(),a)});
 await test('failed rotation preserves original',async()=>{const h=harness({[vault]:pack(a)});h.controls.rotateOld=true;h.controls.failEncrypt=true;await rejected(h.readCredentials(),'ENCRYPT_FAILED');assert.equal(h.main[vault],pack(a))});
 await test('unverified rotation never writes',async()=>{const h=harness({[vault]:pack(a)});h.controls.rotateAlways=true;await rejected(h.readCredentials(),'ROTATION_REQUIRED');assert.equal(h.main[vault],pack(a))});
 await test('session mode is opt-in and shadows disk without writes',async()=>{const h=harness({[vault]:pack(a)},'linux');await rejected(h.readCredentials(),'UNSAFE_BACKEND');h.beginSessionMode();equal(await h.readCredentials(),{username:'',password:''});await h.saveCredentials(b);equal(await h.readCredentials(),b);assert.equal(h.main[vault],pack(a));h.endSessionMode();await rejected(h.readCredentials(),'UNSAFE_BACKEND');h.beginSessionMode();equal(await h.readCredentials(),{username:'',password:''})});
 await test('session fallback leaves legacy plaintext untouched',async()=>{const h=harness({[key+'username']:a.username,[key+'password']:a.password},'linux');h.beginSessionMode();await h.saveCredentials(b);assert.equal(h.main[key+'username'],a.username);assert.equal(h.main[vault],undefined)});
 await test('mode change cancels pending persistent write',async()=>{const h=harness({[vault]:pack(a)});const gate=h.controls.encryptGate=deferred();const p=h.saveCredentials(b);await new Promise(r=>setImmediate(r));h.beginSessionMode();gate.resolve();await rejected(p,'OPERATION_CANCELLED');assert.equal(h.main[vault],pack(a));equal(await h.readCredentials(),{username:'',password:''})});
 await test('session exit cancels queued save',async()=>{const h=harness({[vault]:pack(a)});h.beginSessionMode();const p=h.saveCredentials(b);h.endSessionMode();await rejected(p,'OPERATION_CANCELLED');equal(await h.readCredentials(),a)});
 await test('cancel pending save before write',async()=>{const h=harness({[vault]:pack(a)});const gate=h.controls.encryptGate=deferred();let active=true;const p=h.saveCredentials(b,()=>active);await new Promise(r=>setImmediate(r));active=false;gate.resolve();await rejected(p,'OPERATION_CANCELLED');assert.equal(h.main[vault],pack(a))});
 await test('concurrent external vault modification detected',async()=>{const h=harness({[vault]:pack(a)});const gate=h.controls.encryptGate=deferred();const p=h.saveCredentials(b);await new Promise(r=>setImmediate(r));const external=pack({username:'third',password:'third'});h.main[vault]=external;gate.resolve();await rejected(p,'CONFIG_CHANGED');assert.equal(h.main[vault],external)});
 await test('serialized saves and reads',async()=>{const h=harness({[vault]:pack(a)});const p=h.saveCredentials(b);const q=h.readCredentials();await p;equal(await q,b)});
 await test('malformed vault not overwritten',async()=>{const h=harness({[vault]:'bad'});await rejected(h.saveCredentials(b),'VAULT_FORMAT');assert.equal(h.main[vault],'bad')});
 function svc(){const gate=deferred();let injections=0, enabled=true;const S=load('views/auto-login-service.es',{'./credential-storage':{readCredentials:()=>gate.promise,storageErrorCode:()=> 'UNKNOWN',isAutofillEnabled:()=>enabled}}).default;const service=new S();const webview={isConnected:true,getURL:()=> 'https://accounts.dmm.com/service/login/password',isLoading:()=>false,executeJavaScript:async s=>{assert.ok(s.includes('dummy@example.invalid'));injections++;return 'filled'},removeEventListener(){}};service.hasInitialized=true;service.webview=webview;return {gate,service,webview,count:()=>injections,disable:()=>enabled=false};}
 await test('autofill awaits credentials',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);assert.equal(h.count(),0);h.gate.resolve(a);await p;assert.equal(h.count(),1)});
 await test('navigation cancels pending autofill',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.service.cancelFill();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('unload cancels pending autofill',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.service.destroy();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('disabled setting blocks pending injection',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.disable();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('URL changes block pending injection',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.webview.getURL=()=> 'https://example.invalid/';h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 function ui(){let save=deferred();const read=deferred();class Component{constructor(props){this.props=props}setState(update,cb){Object.assign(this.state,typeof update==='function'?update(this.state):update);if(cb)cb()}};const React={Component,createElement(){}};const UI=load('index.es',{'react':React,'react-bootstrap':{},'react-i18next':{withTranslation:()=>c=>c},'./views/auto-login-service':class{},'./views/credential-storage':{PLUGIN_KEY:key.slice(0,-1),readCredentials:()=>read.promise,saveCredentials:()=>save.promise,storageErrorCode:e=>e.storageCode||'UNKNOWN',isSessionMode:()=>false}},{window:{config:{get:()=>true}}}).reactClass;const panel=new UI({t:x=>x});return {panel,read,save,newSave(){save=deferred();return save}};}
 await test('settings load, save failure preserves draft and retry succeeds',async()=>{const h=ui();h.panel.componentDidMount();assert.equal(h.panel.state.busy,true);h.read.resolve(a);await new Promise(r=>setImmediate(r));assert.equal(h.panel.state.username,a.username);h.panel.handleChange('username')({target:{value:b.username}});const p=h.panel.handleSave();assert.equal(h.panel.state.busy,true);h.panel.handleChange('username')({target:{value:'ignored'}});h.save.resolve(Promise.reject({storageCode:'ENCRYPT_FAILED'}));await p;assert.equal(h.panel.state.username,b.username);assert.equal(h.panel.state.dirty,true);assert.equal(h.panel.state.busy,false);const next=h.newSave();const q=h.panel.handleSave();next.resolve();await q;assert.equal(h.panel.state.saved,true)});
 await test('unmounted settings ignore pending load',async()=>{const h=ui();h.panel.componentDidMount();h.panel.componentWillUnmount();h.read.resolve(a);await new Promise(r=>setImmediate(r));assert.equal(h.panel.state.username,'')});
}
run().catch(e=>{console.error(e);process.exitCode=1});

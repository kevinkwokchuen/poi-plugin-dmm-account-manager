const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const root=__dirname+'/../';
function load(path, modules, globals={}) {
 const output=ts.transpileModule(fs.readFileSync(root+path,'utf8'),{fileName:path+'.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});
 assert.equal(output.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
 const m={exports:{}}; vm.runInNewContext(output.outputText,{module:m,exports:m.exports,__dirname:root+'views',require:n=>n in modules?modules[n]:n==='./account-vault.cjs'?require('../views/account-vault.cjs'):require(n),console:{log(){},warn(){},error(){}},URL,Buffer,setTimeout,clearTimeout,...globals}); return m.exports;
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
 const remote={safeStorage:api,require:n=>n==='./lib/config'?proxy:n==='lodash/invoke'?(obj,method,k)=>{assert.equal(obj,proxy);assert.equal(method,'get');return main[k]}:n.endsWith('vault-writer.cjs')?{commit:(_,e,v)=>require('../views/vault-writer.cjs').commit({...proxy,get:k=>main[k]},e,v)}:null};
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
     const storage=createStorage(n=>{if(n==='./account-vault.cjs')return require('../views/account-vault.cjs');if(n==='buffer')return require(n);throw Error('Unexpected require')},{config:{}});
     assert.equal(typeof storage.readCredentials,'function');
     assert.equal(typeof storage.saveCredentials,'function');
     storage.beginSessionMode();
     await storage.saveCredentials(a);equal(await storage.readCredentials(),a);
     storage.endSessionMode();assert.equal(storage.isSessionMode(),false);
     delete require.cache[file];
   } finally { fs.rmSync(dir,{recursive:true,force:true}); }
 });
 await test('migrate V1 to V2',async()=>{const h=harness({[vault]:pack(a)});equal(await h.readCredentials(),a);assert.ok(h.main[vault].startsWith('safeStorage:v1:'));assert.equal(JSON.parse(Buffer.from(h.main[vault].slice('safeStorage:v1:'.length),'base64').subarray(12)).version,2)});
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
 await test('empty V1 migrates to empty V2 and first new account becomes active',async()=>{const h=harness({[vault]:pack({username:'',password:''})});equal(await h.readCredentials(),{username:'',password:''});equal(await h.listAccounts(),[]);const id=await h.addAccount({...a,label:'First'});const listed=JSON.parse(JSON.stringify(await h.listAccounts()));assert.equal(listed[0].id,id);assert.equal(listed[0].label,'First');assert.equal(listed[0].active,true);assert.equal(listed[0].password,undefined);assert.notEqual(listed[0].maskedUsername,a.username)});
 await test('incomplete V1 preserves existing values',async()=>{const incomplete={username:a.username,password:''};const h=harness({[vault]:pack(incomplete)});equal(await h.readCredentials(),incomplete);assert.equal((await h.listAccounts()).length,1)});
 await test('account label and immutable UUID survive editing',async()=>{const h=harness({[vault]:pack(a)});const id=await h.addAccount({...b,label:'Second'});assert.match(id,/^[0-9a-f-]{36}$/i);const draft=await h.getAccount(id);await h.updateAccount(id,{...a,label:'Renamed'},()=>true,draft.token);const edited=await h.getAccount(id);assert.equal(edited.id,id);assert.equal(edited.label,'Renamed');assert.equal(edited.username,a.username);equal(await h.readCredentials(),a)});
 await test('deleting active account does not implicitly activate another',async()=>{const h=harness({[vault]:pack(a)});const id=await h.addAccount(b);await h.setActiveAccount(id);await h.deleteAccount(id);equal(await h.readCredentials(),{username:'',password:''});assert.equal((await h.listAccounts()).filter(x=>x.active).length,0);await rejected(h.saveCredentials(b),'NO_ACTIVE_ACCOUNT');const remaining=(await h.listAccounts())[0].id;await h.setActiveAccount(remaining);equal(await h.readCredentials(),a);await h.deleteAccount(remaining);equal(await h.listAccounts(),[])});
 await test('stale settings draft rejected after active account changes',async()=>{const h=harness({[vault]:pack(a)});const draft=await h.readCredentialDraft();const id=await h.addAccount(b);await h.setActiveAccount(id);assert.equal(h.isCredentialSnapshotCurrent(draft.token),false);await rejected(h.saveCredentials(a,()=>true,draft.token),'CONFIG_CHANGED');equal(await h.readCredentials(),b)});
 await test('fresh saved draft token allows repeated edits',async()=>{const h=harness({[vault]:pack(a)});const draft=await h.readCredentialDraft();const token=await h.saveCredentials(b,()=>true,draft.token);assert.equal(h.isCredentialSnapshotCurrent(token),true);await h.saveCredentials(a,()=>true,token);equal(await h.readCredentials(),a)});
 await test('session mode invalidates old tokens and protects disk vault',async()=>{const h=harness({[vault]:pack(a)});const persistent=await h.readCredentialDraft();const original=h.main[vault];h.beginSessionMode();equal(await h.listAccounts(),[]);assert.equal(h.isCredentialSnapshotCurrent(persistent.token),false);const id=await h.addAccount(b);const draft=await h.readCredentialDraft();await h.deleteAccount(id);assert.equal(h.isCredentialSnapshotCurrent(draft.token),false);await rejected(h.saveCredentials(b,()=>true,draft.token),'CONFIG_CHANGED');h.endSessionMode();assert.equal(h.main[vault],original);equal(await h.readCredentials(),a)});
 await test('unknown schema is refused without changing ciphertext',async()=>{const value='safeStorage:v1:'+Buffer.concat([Buffer.alloc(12),Buffer.from(JSON.stringify({version:99,accounts:[]}))]).toString('base64');const h=harness({[vault]:value});await rejected(h.readCredentials(),'RECORD_INVALID');assert.equal(h.main[vault],value)});
 await test('malformed V2 duplicate IDs refused without changing ciphertext',async()=>{const id='12345678-1234-4234-8234-123456789abc';const value='safeStorage:v1:'+Buffer.concat([Buffer.alloc(12),Buffer.from(JSON.stringify({version:2,activeAccountId:id,accounts:[{id,label:'A',...a},{id,label:'B',...b}]}))]).toString('base64');const h=harness({[vault]:value});await rejected(h.readCredentials(),'RECORD_INVALID');assert.equal(h.main[vault],value)});
 await test('runtime selection does not change active or logged-in identity',async()=>{const h=harness({[vault]:pack(a)});const id=await h.addAccount(b);h.selectAccount(id);equal(h.getRuntimeAccountState(),{selectedAccountId:id,loggedInAccountId:null});equal(await h.readCredentials(),a)});
 function svc(){const gate=deferred();let injections=0, enabled=true, current=true;const S=load('views/auto-login-service.es',{'./credential-storage':{getActiveAccount:()=>gate.promise,isCredentialSnapshotCurrent:()=>current,storageErrorCode:()=> 'UNKNOWN',isAutofillEnabled:()=>enabled}}).default;const service=new S();const webview={isConnected:true,getURL:()=> 'https://accounts.dmm.com/service/login/password',isLoading:()=>false,executeJavaScript:async s=>{assert.ok(s.includes('dummy@example.invalid'));injections++;return 'filled'},removeEventListener(){}};service.hasInitialized=true;service.webview=webview;return {gate,service,webview,count:()=>injections,disable:()=>enabled=false,invalidate:()=>current=false};}
 await test('autofill awaits credentials',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);assert.equal(h.count(),0);h.gate.resolve(a);await p;assert.equal(h.count(),1)});
 await test('stale credential snapshot prevents injection',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.invalidate();h.gate.resolve(a);await p;assert.equal(h.count(),0);h.service.destroy()});
 await test('navigation cancels pending autofill',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.service.cancelFill();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('unload cancels pending autofill',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.service.destroy();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('disabled setting blocks pending injection',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.disable();h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 await test('URL changes block pending injection',async()=>{const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.webview.getURL=()=> 'https://example.invalid/';h.gate.resolve(a);await p;assert.equal(h.count(),0)});
 function ui(h=harness({[vault]:pack(a)})) {
   class Component { constructor(props){this.props=props} setState(update,cb){Object.assign(this.state,typeof update==='function'?update(this.state):update);if(cb)cb()} }
   const React={Component,Fragment:'Fragment',createElement(type,props,...children){return {type,props:props||{},children}}};
   const listeners=new Set(); const config={get:()=>true,set(){},addListener:(_,f)=>listeners.add(f),removeListener:(_,f)=>listeners.delete(f)};
   let life=0;let service={cancelFill(){},setEnabled(){}};
   const Panel=load('views/account-panel.es',{'react':React,'@blueprintjs/core':Object.fromEntries(['Button','Callout','FormGroup','InputGroup','Switch','Tag','Divider'].map(x=>[x,x])),'./credential-storage':h},{window:{config}}).default;
   const panel=new Panel({t:x=>x,getService:()=>service,getLifecycle:()=>life});
   return {panel,h,listeners,unload(){life++;service=null;h.endSessionMode()}};
 }
 const tick=()=>new Promise(r=>setImmediate(r));
 await test('account panel lists masked usernames only and edits one account',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();assert.equal(panel.state.loaded,true);assert.equal(panel.state.accounts.length,1);assert.equal(panel.state.accounts[0].maskedUsername,'du•••y@example.invalid');assert.equal(panel.state.accounts[0].password,undefined);assert.equal(panel.state.draft.password,'');await panel.startEdit();assert.equal(panel.state.draft.password,a.password);panel.changeDraft('username')({target:{value:b.username}});h.controls.failEncrypt=true;await panel.save();assert.equal(panel.state.draft.username,b.username);assert.equal(panel.state.dirty,true);assert.equal(panel.state.error,'ENCRYPT_FAILED');h.controls.failEncrypt=false;await panel.save();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');equal(await h.readCredentials(),{username:b.username,password:a.password});panel.componentWillUnmount()});
 await test('unmounted account panel ignores pending load',async()=>{const h=harness({[vault]:pack(a)});h.controls.decryptGate=deferred();const {panel,listeners}=ui(h);panel.componentDidMount();panel.componentWillUnmount();h.controls.decryptGate.resolve();await tick();assert.equal(panel.state.accounts.length,0);assert.equal(panel.state.draft.password,'');assert.equal(listeners.size,0)});
 await test('account panel add, select, activate and delete confirmed',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const first=panel.state.selected;panel.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();const second=panel.state.selected;assert.notEqual(first,second);equal(await h.readCredentials(),a);assert.equal(h.getRuntimeAccountState().selectedAccountId,second);await panel.activate();equal(await h.readCredentials(),b);panel.requestDelete();assert.equal((await h.listAccounts()).length,2);await panel.confirmAction();assert.equal(panel.state.selected,null);assert.equal(panel.state.accounts.length,1);equal(await h.readCredentials(),{username:'',password:''});assert.equal(h.getRuntimeAccountState().loggedInAccountId,null);panel.componentWillUnmount()});
 await test('account panel stale draft retained and delete confirmation cannot overwrite changed list',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;await panel.startEdit();panel.changeDraft('label')({target:{value:'Draft'}});await h.editAccount(id,{label:'External',...a});await panel.save();assert.equal(panel.state.error,'CONFIG_CHANGED');assert.equal(panel.state.draft.label,'Draft');panel.cancelEdit();assert.equal(panel.state.confirm.kind,'discard');panel.confirmAction();panel.requestDelete();await panel.confirmAction();assert.equal(panel.state.error,'CONFIG_CHANGED');assert.equal((await h.listAccounts()).length,1);await panel.reload();assert.equal(panel.state.accounts[0].label,'External');panel.componentWillUnmount()});
 await test('account panel session mode requires confirmation and preserves persistent vault',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const original=h.main[vault];panel.requestMode();assert.equal(h.isSessionMode(),false);panel.confirmAction();await tick();assert.equal(h.isSessionMode(),true);assert.equal(panel.state.accounts.length,0);panel.startAdd();for(const [k,v] of Object.entries({label:'Temporary',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();assert.equal(panel.state.accounts.length,1);assert.equal(h.main[vault],original);panel.requestMode();assert.equal(h.isSessionMode(),true);panel.confirmAction();await tick();assert.equal(h.isSessionMode(),false);assert.equal(panel.state.accounts.length,1);assert.equal(panel.state.accounts[0].label,'Default Account');assert.equal(h.main[vault],original);panel.componentWillUnmount()});
 await test('failed list refresh after successful save does not retain a repeatable draft',async()=>{const h=harness({[vault]:pack(a)});const originalAdd=h.addAccount;h.addAccount=async(...args)=>{const id=await originalAdd(...args);h.controls.failDecrypt=true;return id};const {panel}=ui(h);panel.componentDidMount();await tick();panel.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);h.controls.failDecrypt=false;await panel.reload();assert.equal(panel.state.accounts.length,2);panel.componentWillUnmount()});
 await test('account panel cancelled by plugin unload ignores pending credentials',async()=>{const {panel,h,unload}=ui();panel.componentDidMount();await tick();h.controls.decryptGate=deferred();const pending=panel.startEdit();await tick();unload();h.controls.decryptGate.resolve();await pending;assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);panel.componentWillUnmount()});

 await test('idle account editor is cleared on storage mode change',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();await panel.startEdit();assert.equal(panel.state.draft.password,a.password);h.beginSessionMode();await tick();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.accounts.length,0);assert.equal(panel.state.sessionMode,true);panel.componentWillUnmount()});
 await test('idle account editor is cleared on plugin unload',async()=>{const {panel,unload}=ui();panel.componentDidMount();await tick();await panel.startEdit();unload();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);panel.componentWillUnmount()});

 await test('rendered account list contains no raw credential or guest controls',async()=>{const {panel}=ui();panel.componentDidMount();await tick();const list=JSON.stringify(panel.render());assert.ok(list.includes('Default Account'));assert.ok(list.includes('du•••y@example.invalid'));assert.ok(!list.includes(a.username));assert.ok(!list.includes(a.password));assert.ok(!list.includes('Switch DMM account'));assert.ok(list.includes('Fill login form'));panel.componentWillUnmount()});
 await test('clear active and cancel delete preserve account and login state',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;await panel.activate();equal(await h.readCredentials(),{username:'',password:''});assert.equal(panel.state.selected,id);assert.equal(h.getRuntimeAccountState().loggedInAccountId,null);panel.requestDelete();panel.setState({confirm:null});assert.equal((await h.listAccounts()).length,1);await panel.activate();equal(await h.readCredentials(),a);panel.componentWillUnmount()});

 // Exercise the actual generated guest script, not just its return value. All
 // guest data is fictional; this Node VM is never used in an Electron renderer.
 function manualGuest() {
   class HTMLInputElement {
     constructor(form,value){this.form=form;this._value=value;this.events=[]}
     get value(){return this._value}
     set value(value){this._value=value}
     dispatchEvent(event){this.events.push(event.type)}
   }
   class Event { constructor(type,options){this.type=type;this.bubbles=options.bubbles} }
   const location=new URL('https://accounts.dmm.com/service/login/password');
   const form={action:'https://accounts.dmm.com/service/login/password/authenticate',method:'post',submits:0,submit(){this.submits++},requestSubmit(){this.submits++}};
   const login=new HTMLInputElement(form,'old@example.invalid'), pass=new HTMLInputElement(form,'old-password');
   const remember={checked:true};
   const document={querySelector:s=>s==='input#login_id[name="login_id"][type="email"]'?login:s==='input#password[name="password"][type="password"]'?pass:null};
   const context=vm.createContext({document,location,URL,HTMLInputElement,Event});
   return {document,location,form,login,pass,remember,execute:s=>vm.runInContext(s,context)};
 }
 async function manualHarness({session=false}={}) {
   const h=harness({[vault]:pack(a),[key+'enabled']:true});
   if(session){h.beginSessionMode();await h.addAccount(a)}
   const id=await h.addAccount({...b,label:'Second'});
   let list=await h.readAccountList();
   const controls={enabled:true,reads:0,scripts:[],loading:false,connected:true,url:'https://accounts.dmm.com/service/login/password',caller:true};
   let guest=manualGuest();
   const S=load('views/auto-login-service.es',{'./credential-storage':{...h,isAutofillEnabled:()=>controls.enabled,
     getAccount:async(...args)=>{controls.reads++;if(controls.gate)await controls.gate.promise;return h.getAccount(...args)}}}).default;
   const service=new S();
   const webview={get isConnected(){return controls.connected},getURL:()=>controls.url,isLoading:()=>controls.loading,
     executeJavaScript:async source=>{controls.scripts.push(source);return guest.execute(source)},removeEventListener(){}};
   service.hasInitialized=true;service.activation='test-activation';service.webview=webview;
   return {h,id,list,controls,service,webview,get guest(){return guest},reloadGuest(){guest=manualGuest()},
     fill:async()=>{const result=await service.fillSelectedAccount(id,list.token,()=>controls.caller);if(result==='filled')list=await h.readAccountList();return result}};
 }
 await test('improved masking differentiates accounts and conceals short usernames',async()=>{
   const v=require('../views/account-vault.cjs');const data=v.emptyVault();
   for(const username of ['admiral123@gmail.com','admiral456@gmail.com','x','ab','abc','abcd','abcde','abcdef','😀',''])v.add(data,{username,password:'secret'});
   const list=v.list(data);assert.equal(list[0].maskedUsername,'adm•••23@gmail.com');assert.equal(list[1].maskedUsername,'adm•••56@gmail.com');
   for(let i=2;i<list.length-1;i++){assert.notEqual(list[i].maskedUsername,data.accounts[i].username);assert.ok(list[i].maskedUsername.includes('•'))}
   assert.equal(list[9].maskedUsername,'');assert.ok(list.every(x=>!('username' in x)&&!('password' in x)));
 });
 await test('explicit reveal returns only usernames and preserves vault',async()=>{
   const h=harness({[vault]:pack(a)});await h.readCredentials();const original=h.main[vault];
   const masked=await h.readAccountList();assert.equal(masked.accounts[0].username,undefined);
   const revealed=await h.readAccountList(()=>true,true);assert.equal(revealed.accounts[0].username,a.username);assert.equal(revealed.accounts[0].password,undefined);
   assert.equal(h.main[vault],original);assert.equal((await h.listAccounts())[0].username,undefined);
 });
 await test('manual fill overwrites both fields with selected account without activation or login submission',async()=>{
   const x=await manualHarness();const original=x.h.main[vault];assert.equal(await x.fill(),'filled');
   assert.equal(x.guest.login.value,b.username);assert.equal(x.guest.pass.value,b.password);
   assert.deepEqual(x.guest.login.events,['input','change']);assert.deepEqual(x.guest.pass.events,['input','change']);
   assert.equal(x.guest.form.submits,0);assert.equal(x.guest.remember.checked,true);assert.equal(x.controls.reads,1);
   assert.ok(!x.controls.scripts[0].includes(b.username));assert.ok(!x.controls.scripts[0].includes(b.password));
   assert.ok(!x.controls.scripts[1].includes(a.username));assert.notEqual(x.h.main[vault],original);assert.equal(await x.h.readLastFilledAccount(),x.id);
   equal(await x.h.readCredentials(),a);assert.equal(x.h.getRuntimeAccountState().loggedInAccountId,null);
   x.guest.login.value='';x.guest.pass.value='';x.service.completed=false;await x.service.fillLoginForm(x.webview,0);
   assert.equal(x.guest.login.value,'');assert.equal(x.guest.pass.value,'');
   assert.equal(await x.fill(),'filled');assert.equal(x.guest.login.value,b.username);x.service.destroy();
 });
 await test('manual fill preserves special characters and never touches remember-me',async()=>{
   const x=await manualHarness();await x.h.editAccount(x.id,{...a,password:'quote\'"\\\n${literal}'});const list=await x.h.readAccountList();
   x.guest.remember.checked=false;assert.equal(await x.service.fillSelectedAccount(x.id,list.token),'filled');assert.equal(x.guest.pass.value,'quote\'"\\\n${literal}');assert.equal(x.guest.remember.checked,false);x.service.destroy();
 });
 await test('manual fill refuses wrong URL, unloaded service, loading or disconnected webview before reading credentials',async()=>{
   for(const change of [c=>c.url='https://accounts.dmm.com.example.invalid/service/login/password',c=>c.url='https://accounts.dmm.com/other',c=>c.loading=true,c=>c.connected=false,c=>c.caller=false]){
     const x=await manualHarness();change(x.controls);assert.equal(await x.fill(),'not-ready');assert.equal(x.controls.reads,0);assert.equal(x.controls.scripts.length,0);x.service.destroy();
   }
 });
 await test('manual fill refuses invalid form action, method, or mismatched forms before reading credentials',async()=>{
   for(const change of [g=>g.form.action='https://example.invalid/service/login/password/authenticate',g=>g.form.action='https://accounts.dmm.com/other',g=>g.form.method='get',g=>g.pass.form={}]){
     const x=await manualHarness();change(x.guest);assert.equal(await x.fill(),'not-ready');assert.equal(x.controls.reads,0);assert.equal(x.guest.login.value,'old@example.invalid');x.service.destroy();
   }
 });
 await test('manual fill refuses stale account-list token before guest access',async()=>{
   const x=await manualHarness();await x.h.editAccount(x.id,a);assert.equal(await x.fill(),'account-changed');assert.equal(x.controls.scripts.length,0);assert.equal(x.controls.reads,0);x.service.destroy();
 });
 await test('manual fill refuses an account changed during credential retrieval',async()=>{
   const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();await x.h.editAccount(x.id,a);x.controls.gate.resolve();assert.equal(await pending,'account-changed');assert.equal(x.controls.scripts.length,1);assert.equal(x.guest.login.value,'old@example.invalid');x.service.destroy();
 });
 await test('manual fill cancels pending reads on navigation, unload, panel close or webview replacement',async()=>{
   for(const change of [x=>x.service.cancelFill(),x=>x.service.destroy(),x=>x.controls.caller=false,x=>x.controls.connected=false,x=>x.controls.url='https://example.invalid/']){
     const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();assert.equal(x.controls.reads,1);change(x);x.controls.gate.resolve();const result=await pending;assert.notEqual(result,'filled');assert.equal(x.controls.scripts.length,1);assert.equal(x.guest.login.value,'old@example.invalid');x.service.destroy();
   }
 });
 await test('manual fill rejects same-URL replacement document without navigation event',async()=>{
   const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();x.reloadGuest();x.controls.gate.resolve();assert.equal(await pending,'not-ready');assert.equal(x.guest.login.value,'old@example.invalid');assert.equal(x.guest.pass.value,'old-password');x.service.destroy();
 });
 await test('manual fill revalidates form after credential retrieval',async()=>{
   const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();x.guest.form.action='https://example.invalid/';x.controls.gate.resolve();assert.equal(await pending,'not-ready');assert.equal(x.guest.login.value,'old@example.invalid');x.service.destroy();
 });
 await test('manual requests and automatic fill share an exclusive in-flight operation',async()=>{
   const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();assert.equal(await x.fill(),'busy');await x.service.fillLoginForm(x.webview,0);assert.equal(x.controls.scripts.length,1);x.controls.gate.resolve();assert.equal(await pending,'filled');x.service.destroy();
   const y=await manualHarness();y.service.inFlight={};assert.equal(await y.fill(),'busy');assert.equal(y.controls.scripts.length,0);y.service.destroy();
 });
 await test('manual fill supports session-only accounts without modifying encrypted vault',async()=>{
   const x=await manualHarness({session:true});const original=x.h.main[vault];assert.equal(await x.fill(),'filled');assert.equal(x.guest.login.value,b.username);assert.equal(x.h.main[vault],original);x.service.destroy();
 });
 await test('manual fill rejects incomplete or inaccessible credentials and storage mode changes',async()=>{
   const x=await manualHarness();await x.h.editAccount(x.id,{username:b.username,password:''});const list=await x.h.readAccountList();assert.equal(await x.service.fillSelectedAccount(x.id,list.token),'credentials-unavailable');assert.equal(x.guest.login.value,'old@example.invalid');
   x.h.controls.failDecrypt=true;assert.equal(await x.service.fillSelectedAccount(x.id,list.token),'failed');assert.equal(x.guest.login.value,'old@example.invalid');x.service.destroy();
   const y=await manualHarness();y.controls.gate=deferred();const pending=y.fill();await tick();y.h.beginSessionMode();y.controls.gate.resolve();assert.notEqual(await pending,'filled');assert.equal(y.controls.scripts.length,1);y.service.destroy();
 });
 await test('manual readiness probe never reads credentials and resets on cancellation',async()=>{
   const x=await manualHarness();const updates=[];const unsubscribe=x.service.subscribeManualReadiness(v=>updates.push(v));await tick();assert.deepEqual(updates,[false,true]);assert.equal(x.controls.reads,0);assert.ok(!x.controls.scripts[0].includes(b.username));x.service.cancelFill();assert.deepEqual(updates,[false,true,false]);x.controls.url='https://example.invalid/';await x.service.refreshReadiness();assert.equal(x.controls.scripts.length,1);unsubscribe();assert.equal(x.service.readinessListeners.size,0);x.service.destroy();
 });
 await test('username reveal is opt-in, hides without storage, and resets on mode change and close',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();assert.equal(panel.state.showUsernames,false);assert.equal(panel.state.accounts[0].username,undefined);
   await panel.toggleUsernames();assert.equal(panel.state.showUsernames,true);assert.equal(panel.state.accounts[0].username,a.username);assert.equal(panel.state.accounts[0].password,undefined);assert.ok(JSON.stringify(panel.render()).includes(a.username));
   h.controls.failDecrypt=true;await panel.toggleUsernames();assert.equal(panel.state.showUsernames,false);assert.equal(panel.state.accounts[0].username,undefined);assert.ok(!JSON.stringify(panel.render()).includes(a.username));h.controls.failDecrypt=false;
   await panel.toggleUsernames();h.beginSessionMode();await tick();assert.equal(panel.state.showUsernames,false);assert.equal(panel.state.accounts.length,0);h.endSessionMode();await tick();await panel.toggleUsernames();panel.componentWillUnmount();assert.equal(panel.state.showUsernames,false);assert.equal(panel.state.accounts.length,0);
 });
 await test('panel sends selected account ID and snapshot, never password, only with live service and ready form',async()=>{
   const {panel,h}=ui();const service=panel.props.getService();let ready, calls=[];service.subscribeManualReadiness=fn=>{ready=fn;fn(false);return ()=>{ready=null}};service.fillSelectedAccount=async(id,token,active)=>{assert.ok(active());assert.ok(h.isCredentialSnapshotCurrent(token));calls.push(id);return 'filled'};
   panel.componentDidMount();await tick();const first=panel.state.selected;const second=await h.addAccount(b);await panel.reload();panel.choose(second);
   await panel.fillSelected();assert.equal(calls.length,0);ready(true);panel.setState({enabled:false});await panel.fillSelected();assert.deepEqual(calls,[second]);panel.setState({enabled:true});await panel.fillSelected();assert.deepEqual(calls,[second,second]);assert.equal(panel.state.notice,'Login form filled. Click the DMM login button manually.');assert.equal((await h.listAccounts()).find(a=>a.active).id,first);panel.componentWillUnmount();assert.equal(ready,null);
 });

 await test('manual fill remains available with automatic autofill off',async()=>{
   const x=await manualHarness();x.controls.enabled=false;x.service.setEnabled(false);
   assert.equal(x.service.hasInitialized,true);assert.equal(x.service.autoEnabled,false);
   const readiness=[];x.service.subscribeManualReadiness(v=>readiness.push(v));await tick();assert.deepEqual(readiness,[false,true]);
   const before=x.controls.scripts.length;await x.service.fillLoginForm(x.webview,0);assert.equal(x.controls.scripts.length,before);
   assert.equal(await x.fill(),'filled');assert.equal(x.guest.login.value,b.username);assert.equal(x.service.getLastFilledAccount(),x.id);
   x.service.destroy();assert.equal(x.service.getLastFilledAccount(),null);assert.equal(await x.fill(),'not-ready');
 });
 await test('automatic toggle cancels pending automatic fill but does not cancel explicit manual request',async()=>{
   const h=svc();const p=h.service.fillLoginForm(h.webview,0);h.disable();h.service.setEnabled(false);h.gate.resolve(a);await p;assert.equal(h.count(),0);assert.equal(h.service.hasInitialized,true);h.service.destroy();
   const x=await manualHarness();x.controls.gate=deferred();const pending=x.fill();await tick();x.controls.enabled=false;x.service.setEnabled(false);x.controls.gate.resolve();assert.equal(await pending,'filled');x.service.destroy();
 });
 await test('last filled account is evidence of fill only, never authentication',async()=>{
   const x=await manualHarness();const updates=[];const off=x.service.subscribeLastFilled(v=>updates.push(v));
   assert.equal(await x.fill(),'filled');assert.deepEqual(updates,[null,x.id]);assert.equal(x.h.getRuntimeAccountState().loggedInAccountId,null);
   x.service.cancelFill();assert.equal(x.service.getLastFilledAccount(),x.id);
   await x.h.editAccount(x.id,{...b,label:'Renamed'});await x.h.setActiveAccount(x.id);assert.equal(x.service.getLastFilledAccount(),x.id);x.service.publishLastFilled();assert.equal(updates.at(-1),x.id);
   off();x.service.destroy();assert.equal(x.service.fillListeners.size,0);
 });
 await test('automatic fill records active account only after confirmed guest fill',async()=>{
   const x=await manualHarness();x.guest.login.value='';x.guest.pass.value='';const active=(await x.h.listAccounts()).find(a=>a.active).id;
   await x.service.fillLoginForm(x.webview,0);assert.equal(x.service.getLastFilledAccount(),active);assert.equal(x.h.getRuntimeAccountState().loggedInAccountId,null);assert.equal(x.guest.login.value,a.username);x.service.destroy();
 });
 await test('last filled changes between manual and automatic fills, never on skipped or rejected fills',async()=>{
   const x=await manualHarness();const active=(await x.h.listAccounts()).find(a=>a.active).id;
   assert.equal(await x.fill(),'filled');assert.equal(x.service.getLastFilledAccount(),x.id);
   x.service.cancelFill();x.reloadGuest();await x.service.fillLoginForm(x.webview,0);assert.equal(x.service.getLastFilledAccount(),x.id);
   x.service.cancelFill();x.reloadGuest();x.guest.login.value='';x.guest.pass.value='';await x.service.fillLoginForm(x.webview,0);assert.equal(x.service.getLastFilledAccount(),active);
   const fresh=await x.h.readAccountList();x.guest.form.action='https://example.invalid/auth';assert.equal(await x.service.fillSelectedAccount(x.id,fresh.token),'not-ready');assert.equal(x.service.getLastFilledAccount(),active);
   x.guest.form.action='https://accounts.dmm.com/service/login/password/authenticate';assert.equal(await x.service.fillSelectedAccount(x.id,fresh.token),'filled');assert.equal(x.service.getLastFilledAccount(),x.id);x.service.destroy();
 });
 await test('last filled badge belongs to exactly one account row and is independent of selected and active',async()=>{
   const {panel,h}=ui();const service=panel.props.getService();let listener=null;let last=null;
   service.getLastFilledAccount=()=>last;service.subscribeLastFilled=fn=>{listener=fn;fn(last);return ()=>{listener=null}};
   panel.componentDidMount();await tick();const first=panel.state.selected;const second=await h.addAccount({...b,label:'Second'});await panel.reload();
   const rows=()=>{const tree=panel.render();const group=tree.children.flat(Infinity).find(n=>n?.props?.role==='group');return group.children.flat(Infinity)};
   const badges=()=>rows().filter(r=>JSON.stringify(r).includes('"Last filled"')).map(r=>r.props.key);
   assert.deepEqual(badges(),[]);last=second;listener(last);assert.deepEqual(badges(),[second]);assert.equal(panel.state.selected,first);assert.equal(panel.state.accounts.find(a=>a.active).id,first);
   last=first;listener(last);assert.deepEqual(badges(),[first]);panel.choose(second);assert.deepEqual(badges(),[first]);
   last=null;listener(last);assert.deepEqual(badges(),[]);panel.componentWillUnmount();assert.equal(listener,null);
 });
 const settle=()=>new Promise(r=>setTimeout(r,30));
 await test('account panels synchronize mutations without explicit reload and preserve selection',async()=>{
   const h=harness({[vault]:pack(a)});const p=ui(h).panel,q=ui(h).panel;p.componentDidMount();q.componentDidMount();await tick();const first=q.state.selected;
   p.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))p.changeDraft(k)({target:{value:v}});await p.save();await settle();assert.equal(q.state.accounts.length,2);assert.equal(q.state.selected,first);
   await p.activate();await settle();assert.equal(q.state.accounts.find(a=>a.active).id,p.state.selected);p.componentWillUnmount();q.componentWillUnmount();
 });
 await test('external account change preserves open draft and refreshes after discard',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;await panel.startEdit();panel.changeDraft('label')({target:{value:'Unsaved'}});
   await h.editAccount(id,{...a,label:'External'});await settle();assert.equal(panel.state.draft.label,'Unsaved');await panel.save();assert.equal(panel.state.error,'CONFIG_CHANGED');assert.equal(panel.state.draft.label,'Unsaved');
   panel.cancelEdit();panel.confirmAction();await settle();assert.equal(panel.state.accounts[0].label,'External');panel.componentWillUnmount();
 });
 await test('session-only panels synchronize without disk writes and recover contextual retry',async()=>{
   const h=harness({[vault]:pack(a)});const {panel}=ui(h);panel.componentDidMount();await tick();const original=h.main[vault];h.beginSessionMode();await tick();await h.addAccount(b);await settle();assert.equal(panel.state.accounts.length,1);assert.equal(h.main[vault],original);h.endSessionMode();await tick();
   h.controls.failDecrypt=true;await panel.reload();assert.equal(panel.state.loaded,false);assert.ok(JSON.stringify(panel.render()).includes('Retry'));h.controls.failDecrypt=false;await panel.reload();assert.equal(panel.state.loaded,true);assert.ok(!JSON.stringify(panel.render()).includes('Reload accounts'));panel.componentWillUnmount();
 });
 await test('stale manual request refreshes list but does not repeat the fill',async()=>{
   const {panel,h}=ui();const service=panel.props.getService();service.subscribeManualReadiness=fn=>{fn(true);return ()=>{}};let calls=0;service.fillSelectedAccount=async()=>{calls++;await h.addAccount(b);return 'account-changed'};
   panel.componentDidMount();await tick();await panel.fillSelected();assert.equal(calls,1);assert.equal(panel.state.accounts.length,2);assert.match(panel.state.fillMessage,/Review the updated list/);panel.componentWillUnmount();
 });
 await test('service initializes while automatic autofill is off and unload removes listeners',async()=>{
   const events=new Map();let disconnected=false;let injected=0;
   const webview={isConnected:true,getURL:()=> 'https://accounts.dmm.com/service/login/password',isLoading:()=>false,executeJavaScript:async()=>{injected++;return 'ready'},addEventListener:(e,f)=>events.set(e,f),removeEventListener:(e,f)=>{assert.equal(events.get(e),f);events.delete(e)}};
   const S=load('views/auto-login-service.es',{'./credential-storage':{isAutofillEnabled:()=>false}},{document:{querySelector:()=>webview,documentElement:{}},MutationObserver:class{observe(){} disconnect(){disconnected=true}}}).default;
   const service=new S();service.setEnabled(false);assert.equal(service.hasInitialized,true);assert.equal(events.size,5);assert.equal(service.fillTimer,null);
   const ready=[];service.subscribeManualReadiness(v=>ready.push(v));await tick();assert.deepEqual(ready,[false,true]);assert.equal(injected,1);
   service.destroy();assert.equal(events.size,0);assert.equal(disconnected,true);assert.equal(service.hasInitialized,false);assert.equal(service.fillListeners.size,0);
 });
 await test('persistent last fill survives a fresh storage and service instance without login page',async()=>{
   const x=await manualHarness();assert.equal(await x.fill(),'filled');const active=(await x.h.listAccounts()).find(a=>a.active).id;assert.notEqual(active,x.id);
   const persisted={...x.h.main};x.service.destroy();const h=harness(persisted);assert.equal(await h.readLastFilledAccount(),x.id);
   const S=load('views/auto-login-service.es',{'./credential-storage':h}).default;const service=new S();service.hasInitialized=true;
   await service.restoreLastFilled();assert.equal(service.getLastFilledAccount(),x.id);assert.equal(h.getRuntimeAccountState().loggedInAccountId,null);service.destroy();
 });
 await test('history is encrypted, unchanged on repeated fills, and clears on account deletion',async()=>{
   const h=harness({[vault]:pack(a)});assert.equal(await h.readLastFilledAccount(),null);const id=(await h.listAccounts())[0].id;await h.saveLastFilledAccount(id);const stored=h.main[vault];assert.ok(!stored.includes(id));assert.equal(await h.readLastFilledAccount(),id);await h.saveLastFilledAccount(id);assert.equal(h.main[vault],stored);
   await h.deleteAccount(id);assert.equal(await h.readLastFilledAccount(),null);assert.equal(await h.saveLastFilledAccount(id),false);
 });
 await test('temporary history never overwrites persistent fill history',async()=>{
   const h=harness({[vault]:pack(a)});const id=(await h.listAccounts())[0].id;await h.saveLastFilledAccount(id);const stored=h.main[vault];h.beginSessionMode();assert.equal(await h.readLastFilledAccount(),null);const temporary=await h.addAccount(b);await h.saveLastFilledAccount(temporary);assert.equal(await h.readLastFilledAccount(),temporary);assert.equal(h.main[vault],stored);h.endSessionMode();assert.equal(await h.readLastFilledAccount(),id);
 });
 await test('failed history write preserves encrypted credentials and reports failure without retrying fill',async()=>{
   const x=await manualHarness();const stored=x.h.main[vault];x.h.controls.failEncrypt=true;assert.equal(await x.fill(),'filled');assert.equal(x.service.getLastFilledAccount(),x.id);assert.equal(x.h.main[vault],stored);assert.equal(await x.h.readLastFilledAccount(),null);assert.equal(x.guest.login.value,b.username);x.service.destroy();
 });
 await test('history restore cannot overwrite a newer completed fill',async()=>{
   const gate=deferred();const S=load('views/auto-login-service.es',{'./credential-storage':{readLastFilledAccount:()=>gate.promise,saveLastFilledAccount:async()=>true}}).default;const service=new S();service.hasInitialized=true;const restore=service.restoreLastFilled();await service.recordFill('new');gate.resolve('old');await restore;assert.equal(service.getLastFilledAccount(),'new');service.destroy();
 });
 await test('contextual login form recheck is available only after a valid target probe',async()=>{
   const x=await manualHarness();const updates=[];x.guest.pass.form={};x.service.subscribeManualReadiness((ready,canCheck)=>updates.push([ready,canCheck]));await tick();assert.deepEqual(updates,[[false,false],[false,true]]);assert.equal(x.controls.reads,0);
   x.guest.pass.form=x.guest.form;await x.service.refreshReadiness();assert.deepEqual(updates.at(-1),[true,true]);x.service.destroy();assert.deepEqual(updates.at(-1),[false,false]);
 });
 await test('inferred saved account matches exactly and is independent of last fill and Active',async()=>{
   const h=harness({[vault]:pack(a)});const first=(await h.listAccounts())[0].id;const second=await h.addAccount(b);await h.saveLastFilledAccount(first);await h.saveInferredLogin(b.username);
   const list=await h.readAccountList();equal(list.lastLogin,{accountId:second});assert.equal(await h.readLastFilledAccount(),first);assert.equal(list.accounts.find(a=>a.active).id,first);equal((await harness({...h.main}).readAccountList()).lastLogin,{accountId:second});
 });
 await test('unsaved login history is username-only, masked even on reveal, and survives new storage instance',async()=>{
   const h=harness({[vault]:pack(a)});await h.saveInferredLogin(b.username);const list=await h.readAccountList(()=>true,true);assert.equal(list.accounts[0].username,a.username);assert.ok(!JSON.stringify(list).includes(b.username));equal(list.lastLogin,{maskedUsername:'n•••@example.invalid',ambiguous:false});
   const raw=JSON.parse(Buffer.from(h.main[vault].slice('safeStorage:v1:'.length),'base64').subarray(12));equal(raw.lastLogin,{username:b.username});equal((await harness({...h.main}).readAccountList()).lastLogin,list.lastLogin);
 });
 await test('holder conversion is explicit, token-guarded and does not activate or store an observed password',async()=>{
   const h=harness();await h.saveInferredLogin(b.username);const list=await h.readAccountList();const draft=await h.readHolderForConversion(()=>true,list.token);assert.equal(draft.username,b.username);assert.equal(draft.password,undefined);
   const id=(await h.convertLoginHolder({...b,label:'Converted'},()=>true,draft.token));const updated=await h.readAccountList();equal(updated.lastLogin,{accountId:id});assert.equal(updated.accounts[0].active,false);await rejected(h.readHolderForConversion(),'LOGIN_HISTORY_CHANGED');
 });
 await test('stale conversion cannot overwrite a newer holder or associate a different username',async()=>{
   const h=harness();await h.saveInferredLogin(b.username);const holder=await h.readHolderForConversion();await h.saveInferredLogin(a.username);await rejected(h.convertLoginHolder({...b,label:'Stale'},()=>true,holder.token),'CONFIG_CHANGED');
   const current=await h.readHolderForConversion();await rejected(h.convertLoginHolder({...b,label:'Wrong'},()=>true,current.token),'LOGIN_HISTORY_CHANGED');assert.equal((await h.listAccounts()).length,0);
 });
 await test('duplicate usernames do not select an arbitrary saved profile or allow duplicate conversion',async()=>{
   const h=harness({[vault]:pack(a)});const first=(await h.listAccounts())[0].id;const duplicate=await h.addAccount({...a,label:'Duplicate'});await h.saveInferredLogin(a.username);const list=await h.readAccountList();assert.equal(list.lastLogin.ambiguous,true);assert.equal(list.lastLogin.accountId,undefined);await rejected(h.readHolderForConversion(),'LOGIN_HISTORY_CHANGED');await h.deleteAccount(duplicate);equal((await h.readAccountList()).lastLogin,{accountId:first});
 });
 await test('new login replaces holder, clear preserves credentials and deleting or changing associated username clears history',async()=>{
   const h=harness({[vault]:pack(a)});const first=(await h.listAccounts())[0].id;await h.saveInferredLogin(b.username);await h.saveInferredLogin(a.username);equal((await h.readAccountList()).lastLogin,{accountId:first});await h.clearLoginHistory();assert.equal((await h.readAccountList()).lastLogin,null);equal(await h.readCredentials(),a);
   await h.saveInferredLogin(a.username);await h.editAccount(first,{...b,label:'Edited'});assert.equal((await h.readAccountList()).lastLogin,null);await h.saveInferredLogin(b.username);await h.deleteAccount(first);assert.equal((await h.readAccountList()).lastLogin,null);
 });
 await test('login history respects session mode, encryption failure and cancellation',async()=>{
   const h=harness({[vault]:pack(a)});await h.saveInferredLogin(b.username);const original=h.main[vault];h.beginSessionMode();assert.equal((await h.readAccountList()).lastLogin,null);await h.saveInferredLogin(a.username);assert.equal(h.main[vault],original);h.endSessionMode();assert.equal(h.main[vault],original);
   h.controls.failEncrypt=true;await rejected(h.saveInferredLogin(a.username),'ENCRYPT_FAILED');assert.equal(h.main[vault],original);h.controls.failEncrypt=false;await rejected(h.saveInferredLogin(a.username,()=>false),'OPERATION_CANCELLED');assert.equal(h.main[vault],original);
 });
 await test('panel always masks holder even on reveal; explicit conversion opens username-only draft and cancel remasks',async()=>{
   const h=harness({[vault]:pack(a)});await h.saveInferredLogin(b.username);const {panel}=ui(h);panel.componentDidMount();await tick();await panel.toggleUsernames();assert.ok(!JSON.stringify(panel.render()).includes(b.username));await panel.startConversion();assert.equal(panel.state.draft.username,b.username);assert.equal(panel.state.draft.password,'');panel.cancelEdit();assert.ok(!JSON.stringify(panel.render()).includes(b.username));await panel.startConversion();panel.changeDraft('label')({target:{value:'Converted'}});panel.changeDraft('password')({target:{value:b.password}});await panel.save();assert.equal(panel.state.lastLogin.accountId,panel.state.selected);assert.equal(panel.state.lastLogin.maskedUsername,undefined);panel.componentWillUnmount();
 });
 const {LoginObserver,guestScript,gamePage,dmmPage,servicePage,signedInScript}=require('../views/login-observer.cjs');
 const loginURL='https://accounts.dmm.com/service/login/password', authURL=loginURL+'/authenticate',gameURL='https://play.games.dmm.com/game/kancolle';
 function observerGuest(address=loginURL){
   const handlers=new Map();let options, reads=0;const form={action:authURL,method:'post',addEventListener(type,fn,o){options=o;handlers.set(type,fn);o.signal.addEventListener('abort',()=>handlers.delete(type))}};
   const login={form,get value(){reads++;return b.username}};const pass={form,get value(){throw Error('password read forbidden')}};
   const location=new URL(address);const document={querySelector:s=>s.startsWith('input#login_id')?login:s.startsWith('input#password')?pass:null};const context=vm.createContext({location,document,URL,AbortController,Date});
   return {form,login,pass,handlers,reads:()=>reads,options:()=>options,execute:s=>vm.runInContext(s,context),submit:(trusted=true,extra={})=>handlers.get('submit')?.({target:form,isTrusted:trusted,submitter:null,...extra})};
 }
 await test('guest observer validates exact form, reads only username on trusted submission, passive and one-shot',async()=>{
   const g=observerGuest();const result=g.execute(guestScript('test-key'));assert.equal(g.reads(),0);assert.equal(g.options().passive,true);g.submit(false);assert.equal(g.reads(),0);g.submit(true);const observed=await result;assert.equal(observed.username,b.username);assert.equal(observed.key,'test-key');assert.equal(g.reads(),1);assert.equal(g.handlers.size,0);assert.equal(observed.password,undefined);
   const bad=observerGuest();bad.form.action='https://example.invalid/auth';assert.equal(bad.execute(guestScript('other')),null);assert.equal(bad.reads(),0);assert.equal(observerGuest('https://example.invalid/').execute(guestScript('off')),null);
 });
 await test('guest rejects submitter override and revalidates form on submission; cleanup resolves without username',async()=>{
   const g=observerGuest();const promise=g.execute(guestScript('cleanup'));g.submit(true,{submitter:{hasAttribute:k=>k==='formaction',formAction:'https://example.invalid/'}});g.form.method='get';g.submit();assert.equal(g.reads(),0);g.execute('globalThis.cleanup()');assert.equal(await promise,null);assert.equal(g.handlers.size,0);
 });
 const settled=()=>new Promise(r=>setTimeout(r,40));
 const regionURL="https://special.dmm.com/not-available-in-your-region/", homeURL="https://www.dmm.com/", booksURL="https://book.dmm.com/", tokyoURL="https://play.games.dmm.com/game/tokyo_md_692438", artemisURL="https://artemis.games.dmm.com/member/pc/init-game-frame/tokyo_md_692438";
 const signedIn={signedIn:true,signedOut:false}, signedOut={signedIn:false,signedOut:true}, unknown={signedIn:false,signedOut:false};
 function observerHarness({address=loginURL,save,probe=()=>unknown,settleMs=5}={}){
   const g=observerGuest(address), events=new Map(), writes=[], traces=[], probes=[];let currentURL=address;const view={isConnected:true,getURL:()=>currentURL,isLoading:()=>false,addEventListener:(e,f)=>events.set(e,f),removeEventListener:(e,f)=>{assert.equal(events.get(e),f);events.delete(e)}};
   const wc={executeJavaScriptInIsolatedWorld:(_world,[script])=>{if(script.code.includes("const logoutLabel =")){probes.push(currentURL);return Promise.resolve(probe(currentURL))}return Promise.resolve(g.execute(script.code))}};
   const observer=new LoginObserver({settleMs,trace:code=>traces.push(code),save:save|| (async (username,active)=>{assert.equal(active(),true);writes.push(username)}),resolveContents:()=>wc,document:{querySelector:()=>view,documentElement:{}},MutationObserver:class{observe(){}disconnect(){}}});
   observer.start();return {observer,g,events,writes,traces,probes,redirect:(url)=>events.get("did-redirect-navigation")?.({isMainFrame:true,isInPlace:false,url}),depart:(url=authURL)=>events.get('did-start-navigation')?.({isMainFrame:true,isInPlace:false,url}),finish:(url)=>{currentURL=url;events.get('did-finish-load')?.({})},navigate:(url)=>{currentURL=url;events.get('dom-ready')?.({})}};
 }
 await test('observer promotes only after trusted submission plus recognized game load, including result arriving after navigation',async()=>{
   const x=observerHarness();x.g.submit();x.depart();x.finish(gameURL);await settled();assert.deepEqual(x.writes,[b.username]);x.observer.destroy();assert.equal(x.events.size,0);
   const y=observerHarness();y.g.submit();await tick();assert.deepEqual(y.writes,[]);y.depart();y.finish(gameURL);await settled();assert.deepEqual(y.writes,[b.username]);y.observer.destroy();
 });
 await test('failed or unrelated login navigation cannot promote candidate; game reload alone never captures',async()=>{
   for(const address of [loginURL,authURL,'https://example.invalid/']){
     const x=observerHarness();x.g.submit();await tick();x.depart();x.finish(address);x.depart(gameURL);x.finish(gameURL);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy();
   }
   const y=observerHarness({address:gameURL});assert.equal(y.g.handlers.size,0);y.depart(gameURL);y.finish(gameURL);await settled();assert.deepEqual(y.writes,[]);y.observer.destroy();assert.equal(gamePage('https://play.games.dmm.com.evil.invalid/game/kancolle'),false);
 });
 await test('observer reset and unload cancel pending inference and remove listeners',async()=>{
   const x=observerHarness();x.g.submit();x.depart();x.observer.reset();x.finish(gameURL);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy();assert.equal(x.events.size,0);
   const gate=deferred();let activeCheck;const y=observerHarness({save:async(_username,active)=>{activeCheck=active;await gate.promise;assert.equal(active(),false)}});y.g.submit();y.depart();y.finish(gameURL);await settled();assert.equal(activeCheck(),true);y.observer.destroy();gate.resolve();await tick();assert.equal(activeCheck(),false);
 });

 await test('general game destinations and strict HTTPS DMM boundaries',async()=>{
   for(const address of [gameURL,tokyoURL,artemisURL,gameURL+'/'])assert.equal(gamePage(address),true);
   for(const address of ['https://play.games.dmm.com/game/','https://play.games.dmm.com/game/x/y','https://play.games.dmm.com/game/%2f','http://play.games.dmm.com/game/x','https://play.games.dmm.com:444/game/x','https://user@play.games.dmm.com/game/x','https://exampledmm.com/game/x','https://dmm.com.example.com/game/x'])assert.equal(gamePage(address),false);
   for(const address of [homeURL,booksURL,'https://dlsoft.dmm.com/','https://dmm.com/'])assert.equal(servicePage(address),true);
   for(const address of [regionURL,loginURL,authURL,'https://exampledmm.com/','https://dmm.com.evil.invalid/','http://book.dmm.com/','https://book.dmm.com:444/'])assert.equal(servicePage(address),false);
 });
 await test('actual DOM probe returns only booleans and rejects mixed controls, external logout links and changed location',async()=>{
   const el=(text,href=null,aria=null)=>({textContent:text,href,getAttribute:k=>k==='aria-label'?aria:null});
   const probe=(elements,address=booksURL,expected=booksURL)=>JSON.parse(JSON.stringify(vm.runInNewContext(signedInScript(expected),{location:new URL(address),document:{querySelectorAll:()=>elements},URL})));
   equal(probe([el('ログアウト','https://www.dmm.com/my/-/login/logout/')]),signedIn);
   equal(probe([el('','https://www.dmm.com/my/-/login/logout/','Sign out')]),signedIn);
   equal(probe([el('ログイン')]),signedOut);
   equal(probe([el('ログイン'),el('ログアウト','https://www.dmm.com/my/-/login/logout/')]),unknown);
   equal(probe([el('ログアウト','https://dmm.com.evil.invalid/logout/')]),unknown);
   equal(probe([el('ログアウト','http://www.dmm.com/logout/')]),unknown);
   equal(probe([el('ログアウト','https://www.dmm.com/logout/')],homeURL),null);
 });
 await test('homepage and other DMM service login use passive signed-in DOM evidence',async()=>{
   for(const address of [homeURL,booksURL,'https://dlsoft.dmm.com/']){
     const x=observerHarness({probe:()=>signedIn});x.g.submit();x.depart();x.finish(address);await settled();assert.deepEqual(x.writes,[b.username]);assert.deepEqual(x.probes,[address]);assert.ok(x.traces.includes('DOM_SIGNED_IN'));assert.ok(x.traces.includes('LOGIN_INFERRED'));x.observer.destroy();
   }
 });
 await test('region lock alone never confirms; same candidate survives redirect to generic game',async()=>{
   const x=observerHarness();x.g.submit();x.depart();x.redirect(regionURL);x.finish(regionURL);await settled();assert.deepEqual(x.writes,[]);assert.deepEqual(x.probes,[]);x.depart(tokyoURL);x.events.get('did-fail-load')({isMainFrame:true,errorCode:-3,validatedURL:regionURL});x.finish(tokyoURL);await settled();assert.deepEqual(x.writes,[b.username]);assert.ok(x.traces.includes('REGION_LOCK_DETECTED'));assert.deepEqual(x.probes,[]);x.observer.destroy();
   const y=observerHarness();y.g.submit();y.depart();y.finish(artemisURL);await settled();assert.deepEqual(y.writes,[b.username]);y.observer.destroy();
 });
 await test('region lock followed by login return or unrelated redirect discards candidate',async()=>{
   for(const address of [loginURL,'https://example.invalid/']){const x=observerHarness();x.g.submit();x.depart();x.redirect(regionURL);x.finish(regionURL);x.depart(address);x.finish(address);x.depart(gameURL);x.finish(gameURL);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy()}
 });
 await test('signed-out DOM rejects candidate; inconclusive page does not confirm',async()=>{
   const x=observerHarness({probe:()=>signedOut});x.g.submit();x.depart();x.finish(homeURL);await settled();assert.ok(x.traces.includes('SIGNED_OUT_DOM'));x.depart(gameURL);x.finish(gameURL);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy();
   const y=observerHarness();y.g.submit();y.depart();y.finish(booksURL);await settled();assert.deepEqual(y.writes,[]);assert.ok(y.observer.run);y.depart(gameURL);y.finish(gameURL);await settled();assert.deepEqual(y.writes,[b.username]);y.observer.destroy();
 });
 await test('settling cancels game confirmation on redirect back to login',async()=>{
   const x=observerHarness();x.g.submit();x.depart();x.finish(tokyoURL);await tick();x.redirect(loginURL);x.finish(loginURL);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy();
 });
 await test('late DOM result cannot confirm stale candidate after navigation',async()=>{
   const gate=deferred(), x=observerHarness({probe:()=>gate.promise});x.g.submit();x.depart();x.finish(homeURL);await settled();assert.deepEqual(x.probes,[homeURL]);x.depart('https://example.invalid/');x.finish('https://example.invalid/');gate.resolve(signedIn);await settled();assert.deepEqual(x.writes,[]);x.observer.destroy();
 });
 await test('DOM checks are bounded and require observed submission; late DOM can resolve',async()=>{
   const x=observerHarness({probe:()=>signedIn});x.depart();x.finish(homeURL);await settled();assert.deepEqual(x.probes,[]);assert.deepEqual(x.writes,[]);x.observer.destroy();
   let calls=0;const y=observerHarness({probe:()=>++calls===2?signedIn:unknown});y.g.submit();y.depart();y.finish(booksURL);await new Promise(r=>setTimeout(r,450));assert.equal(calls,2);assert.deepEqual(y.writes,[b.username]);y.observer.destroy();
   const z=observerHarness();z.g.submit();z.depart();z.finish(homeURL);await new Promise(r=>setTimeout(r,2450));assert.equal(z.probes.length,4);z.finish(homeURL);await settled();assert.equal(z.probes.length,4);assert.deepEqual(z.writes,[]);assert.ok(z.traces.includes('LOGIN_NOT_CONFIRMED'));z.observer.destroy();
 });
 await test('empty account list produces masked holder after homepage submission and diagnostic codes contain no credentials',async()=>{
   const h=harness();const x=observerHarness({probe:()=>signedIn,save:h.saveInferredLogin});x.g.submit();x.depart();x.finish(homeURL);await settled();const list=await h.readAccountList(() => true, true);assert.equal(list.accounts.length,0);assert.ok(list.lastLogin.maskedUsername);assert.ok(!JSON.stringify(list).includes(b.username));assert.ok(!JSON.stringify(x.traces).includes(b.username));assert.ok(x.traces.includes('LOGIN_INFERRED'));x.observer.destroy();
 });
 await test('independent add reconciles a matching holder and invalid observation cannot persist',async()=>{
   const h=harness();await h.saveInferredLogin(b.username);const before=h.main[vault];assert.throws(()=>h.saveInferredLogin('bad\nusername'),e=>e.storageCode==='INVALID_CREDENTIALS');assert.equal(h.main[vault],before);const id=await h.addAccount({...b,label:'Added normally'});equal((await h.readAccountList()).lastLogin,{accountId:id});
 });
 await test('main-frame failure, including aborted navigation, prevents stale promotion',async()=>{
   const x=observerHarness();x.g.submit();await tick();x.depart();x.events.get('did-fail-load')({isMainFrame:true,errorCode:-3});x.finish(gameURL);await tick();assert.deepEqual(x.writes,[]);x.observer.destroy();
 });

}
run().catch(e=>{console.error(e);process.exitCode=1});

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
const key='poi-plugin-dmm-account-manager.', vault=key+'credentialVault';
const a={username:'dummy@example.invalid',password:'dummy\'"\\'},b={username:'new@example.invalid',password:'changed'};
const equal=(x,y)=>assert.deepEqual(JSON.parse(JSON.stringify(x)),y);
const pack=c=>'safeStorage:v1:'+Buffer.concat([Buffer.alloc(12),Buffer.from(JSON.stringify({version:1,credentials:c}))]).toString('base64');
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function harness(initial={},platform='win32'){
 const main={...initial}, disk={...initial}, renderer={...initial}, controls={};
 const flush=()=>{if(!controls.failDisk && !(controls.failDeleteDisk && main[key+'username']===undefined)){for(const k of Object.keys(disk))delete disk[k];Object.assign(disk,main)}};
 const readDisk=()=>{if(controls.failDiskRead)throw Error('dummy disk error');return {vault:disk[vault],username:disk[key+'username'],password:disk[key+'password']}};
 const proxy={get:k=>renderer[k],set:(k,v)=>{if(!controls.refuseWrite){main[k]=v;flush()}},delete:k=>{if(!controls.refuseDelete){delete main[k];flush()}}};
 const api={isAsyncEncryptionAvailable:async()=>{if(controls.availabilityFailures>0){controls.availabilityFailures--;return false}return !controls.unavailable},encryptStringAsync:async s=>{if(controls.encryptGate)await controls.encryptGate.promise;if(controls.failEncrypt)throw Error('dummy');return Buffer.concat([crypto.randomBytes(12),Buffer.from(s)])},decryptStringAsync:async bytes=>{if(controls.decryptGate)await controls.decryptGate.promise;if(controls.failDecrypt)throw Error('dummy');if(controls.temporaryFailures>0){controls.temporaryFailures--;throw Error('safeStorage.decryptStringAsync is temporarily unavailable. Please try again.')}return {result:bytes.subarray(12).toString(),shouldReEncrypt:!!controls.rotateAlways||!!controls.rotateOld&&bytes.subarray(0,12).equals(Buffer.alloc(12))}}};
 const remote={safeStorage:api,require:n=>n==='./lib/config'?proxy:n==='lodash/invoke'?(obj,method,k)=>{assert.equal(obj,proxy);assert.equal(method,'get');return main[k]}:n.endsWith('vault-writer.cjs')?{verify:(_,e)=>require('../views/vault-writer.cjs').verify({...proxy,get:k=>main[k]},e,readDisk),commit:(_,e,v)=>{const result=require('../views/vault-writer.cjs').commit({...proxy,get:k=>main[k]},e,v,readDisk);if(controls.lostCommitReply)throw Error('dummy remote reply lost');return result}}:null};
 const storage=load('views/credential-storage.es',{'@electron/remote':remote},{window:{config:proxy},process:{platform}});
 return {...storage,controls,main,disk,flush,renderer,api,proxy};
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
 await test('new package namespace isolates old vault, plaintext and setting',async()=>{
   const old='poi-plugin-auto-login.';
   const original={[old+'credentialVault']:pack(a),[old+'username']:a.username,[old+'password']:a.password,[old+'enabled']:false};
   const h=harness(original);
   assert.equal(h.PLUGIN_KEY,key.slice(0,-1));assert.equal(h.isAutofillEnabled(),true);
   equal(await h.readCredentials(),{username:'',password:''});equal(await h.listAccounts(),[]);
   assert.equal(h.main[vault],undefined);equal(h.main,original);
   const id=await h.addAccount({...b,label:'New'});await h.saveLastFilledAccount(id);
   equal(await h.readCredentials(),b);assert.equal(await h.readLastFilledAccount(),id);
   for(const [k,v] of Object.entries(original))assert.equal(h.main[k],v);
   assert.ok(h.main[vault].startsWith('safeStorage:v1:'));
   await h.deleteAccount(id);for(const [k,v] of Object.entries(original))assert.equal(h.main[k],v);
 });
 await test('migrate V1 to V2',async()=>{const h=harness({[vault]:pack(a)});equal(await h.readCredentials(),a);assert.ok(h.main[vault].startsWith('safeStorage:v1:'));assert.equal(JSON.parse(Buffer.from(h.main[vault].slice('safeStorage:v1:'.length),'base64').subarray(12)).version,2)});
 await test('plaintext migration with stale renderer',async()=>{const h=harness({[key+'username']:a.username,[key+'password']:a.password});equal(await h.readCredentials(),a);assert.equal(h.main[key+'username'],undefined);assert.equal(h.main[key+'password'],undefined);assert.equal(h.renderer[vault],undefined);equal(await h.readCredentials(),a)});
 await test('save and immediate read with stale renderer',async()=>{const h=harness({[vault]:pack(a)});await h.saveCredentials(b);equal(await h.readCredentials(),b);assert.equal(h.renderer[vault],pack(a))});
 await test('failed encryption preserves vault and queue recovers',async()=>{const h=harness({[vault]:pack(a)});h.controls.failEncrypt=true;await rejected(h.saveCredentials(b),'ENCRYPT_FAILED');assert.equal(h.main[vault],pack(a));h.controls.failEncrypt=false;await h.saveCredentials(b);equal(await h.readCredentials(),b)});
 await test('failed config write preserves vault',async()=>{const h=harness({[vault]:pack(a)});h.controls.refuseWrite=true;await rejected(h.saveCredentials(b),'CONFIG_VERIFY_FAILED');assert.equal(h.main[vault],pack(a))});
 await test('failed migration preserves plaintext for recovery',async()=>{const h=harness({[key+'username']:a.username,[key+'password']:a.password});h.controls.refuseWrite=true;await rejected(h.readCredentials(),'CONFIG_VERIFY_FAILED');assert.equal(h.main[key+'username'],a.username)});
 await test('swallowed disk-write failure cannot report account save success',async()=>{
   const h=harness({[vault]:pack(a)});await h.readCredentials();const old=h.disk[vault];h.controls.failDisk=true;
   await rejected(h.addAccount(b),'CONFIG_PERSIST_UNCONFIRMED');assert.notEqual(h.main[vault],old);assert.equal(h.disk[vault],old);
   await rejected(h.listAccounts(),'CONFIG_DISK_UNVERIFIED');await rejected(h.addAccount(b),'CONFIG_DISK_UNVERIFIED');assert.equal(h.disk[vault],old);
   h.controls.failDisk=false;h.flush();assert.equal((await h.listAccounts()).length,2);
 });
 await test('unverified migration does not remove plaintext recovery source',async()=>{
   const h=harness({[key+'username']:a.username,[key+'password']:a.password});h.controls.failDisk=true;
   await rejected(h.readCredentials(),'CONFIG_PERSIST_UNCONFIRMED');assert.equal(h.main[key+'username'],a.username);assert.equal(h.main[key+'password'],a.password);assert.equal(h.disk[vault],undefined);
 });
 await test('legacy cleanup must be confirmed on disk before continuing',async()=>{
   const h=harness({[key+'username']:a.username,[key+'password']:a.password});h.controls.failDeleteDisk=true;
   await rejected(h.readCredentials(),'CONFIG_PERSIST_UNCONFIRMED');assert.ok(h.disk[vault]);assert.equal(h.disk[key+'username'],a.username);assert.equal(h.main[key+'password'],a.password);
   await rejected(h.readCredentials(),'CONFIG_DISK_UNVERIFIED');
 });
 await test('disk read failure blocks mutation before updating memory',async()=>{
   const h=harness({[vault]:pack(a)});await h.readCredentials();const old=h.main[vault];h.controls.failDiskRead=true;
   await rejected(h.saveCredentials(b),'CONFIG_DISK_UNVERIFIED');assert.equal(h.main[vault],old);assert.equal(h.disk[vault],old);
 });
 await test('lost commit reply is unconfirmed even when write succeeded',async()=>{
   const h=harness({[vault]:pack(a)});await h.readCredentials();h.controls.lostCommitReply=true;
   await rejected(h.addAccount(b),'CONFIG_PERSIST_UNCONFIRMED');assert.equal(h.disk[vault],h.main[vault]);assert.equal((await h.listAccounts()).length,2);
 });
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
 function ui(h=harness({[vault]:pack(a)}), timerGlobals={}) {
   class Component { constructor(props){this.props=props} setState(update,cb){Object.assign(this.state,typeof update==='function'?update(this.state):update);if(cb)cb()} }
   const React={Component,Fragment:'Fragment',createElement(type,props,...children){return {type,props:props||{},children}}};
   const listeners=new Set(); const config={get:()=>true,set(){},addListener:(_,f)=>listeners.add(f),removeListener:(_,f)=>listeners.delete(f)};
   let life=0;let service={cancelFill(){},setEnabled(){}};
   const Panel=load('views/account-panel.es',{'react':React,'@blueprintjs/core':Object.fromEntries(['Button','Callout','FormGroup','InputGroup','Switch','Tag','Divider','Icon','Spinner'].map(x=>[x,x])),'./credential-storage':h},{window:{config},...timerGlobals}).default;
   const panel=new Panel({t:(x,options)=>options?.defaultValue??x,getService:()=>service,getLifecycle:()=>life});
   return {panel,h,listeners,unload(){life++;service=null;h.endSessionMode()}};
 }
 await test('five complete locale dictionaries cover panel and metadata without normalized collisions',async()=>{
   const metadata=require('../package.json'), en=require('../i18n/en-US.json');
   const normalize=s=>s.replace(/\.\W/g,'').replace(/\.$/,'').replace(/:\s/g,'').replace(/:$/g,'');
   const source=ts.createSourceFile('panel.tsx',fs.readFileSync(root+'views/account-panel.es','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
   const keys=new Set();function visit(n){if(ts.isStringLiteral(n)&&Object.hasOwn(en,n.text))keys.add(n.text);ts.forEachChild(n,visit)}visit(source);
   assert.equal(keys.size,60);keys.add(metadata.poiPlugin.title);keys.add(metadata.description);
   assert.equal(keys.size,62);assert.equal(metadata.poiPlugin.description,normalize(metadata.description));
   assert.equal(metadata.poiPlugin.i18nDir,'./i18n');assert.deepEqual(Object.keys(en).sort(),[...keys].sort());
   const files=fs.readdirSync(root+'i18n').sort();assert.deepEqual(files,['en-US.json','ja-JP.json','ko-KR.json','zh-CN.json','zh-TW.json']);
   for(const f of files){const d=JSON.parse(fs.readFileSync(root+'i18n/'+f,'utf8'));assert.deepEqual(Object.keys(d).sort(),[...keys].sort());assert.equal(new Set(Object.keys(d).map(normalize)).size,62);for(const [k,v] of Object.entries(d)){assert.equal(typeof v,'string');assert.ok(v.trim());assert.deepEqual(v.match(/\{\{[^}]+\}\}/g)||[],k.match(/\{\{[^}]+\}\}/g)||[])}}
   assert.ok(!fs.existsSync(root+'assets/i18n'));assert.ok(!metadata.files.includes('assets/i18n/'));
 });
 await test('panel translation uses host-normalized punctuation for dynamic success, warning and error messages',async()=>{
   const {panel}=ui();const d=require('../i18n/zh-TW.json');const normalize=s=>s.replace(/\.\W/g,'').replace(/\.$/,'').replace(/:\s/g,'').replace(/:$/g,'');const normalized=Object.fromEntries(Object.entries(d).map(([k,v])=>[normalize(k),v]));
   panel.props.t=(key,opts)=>{assert.equal(key,normalize(opts.defaultValue));assert.ok(Object.hasOwn(normalized,key),opts.defaultValue);return normalized[key]};
   Object.assign(panel.state,{busy:false,loaded:true,sessionMode:true,notice:'Account saved.',fillMessage:'Unable to fill login form. Check the page and try again.',error:'CONFIG_DISK_UNVERIFIED'});
   let output=JSON.stringify(panel.render());for(const k of ['Account saved.','Session-only mode: credentials are held in memory until plugin unload or poi exit. The existing disk vault is not changed.','Unable to fill login form. Check the page and try again.','Saved accounts could not be verified on disk.'])assert.ok(output.includes(d[k]),k);assert.ok(output.includes('CONFIG_DISK_UNVERIFIED'));
   Object.assign(panel.state,{busy:true,busyVisible:true});assert.ok(JSON.stringify(panel.render()).includes(d['Accessing secure credential storage...']));
   panel.props.t=(key,opts)=>opts.defaultValue;assert.ok(JSON.stringify(panel.render()).includes('Accessing secure credential storage...'));
 });
 const tick=()=>new Promise(r=>setImmediate(r));
 await test('account panel lists masked usernames only and edits one account',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();assert.equal(panel.state.loaded,true);assert.equal(panel.state.accounts.length,1);assert.equal(panel.state.accounts[0].maskedUsername,'du•••y@example.invalid');assert.equal(panel.state.accounts[0].password,undefined);assert.equal(panel.state.draft.password,'');await panel.startEdit();assert.equal(panel.state.draft.password,a.password);panel.changeDraft('username')({target:{value:b.username}});h.controls.failEncrypt=true;await panel.save();assert.equal(panel.state.draft.username,b.username);assert.equal(panel.state.dirty,true);assert.equal(panel.state.error,'ENCRYPT_FAILED');h.controls.failEncrypt=false;await panel.save();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');equal(await h.readCredentials(),{username:b.username,password:a.password});panel.componentWillUnmount()});
 await test('unconfirmed add closes draft, clears success and blocks repeated action until reload',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();panel.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))panel.changeDraft(k)({target:{value:v}});
   h.controls.failDisk=true;await panel.save();assert.equal(panel.state.error,'CONFIG_PERSIST_UNCONFIRMED');assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.notice,null);assert.equal(panel.state.loaded,false);assert.equal(panel.canManage(),false);
   await panel.reload();assert.equal(panel.state.error,'CONFIG_DISK_UNVERIFIED');assert.equal(panel.state.loaded,false);
   h.controls.failDisk=false;h.flush();await panel.reload();assert.equal(panel.state.loaded,true);assert.equal(panel.state.accounts.length,2);panel.componentWillUnmount();
 });
 await test('unmounted account panel ignores pending load',async()=>{const h=harness({[vault]:pack(a)});h.controls.decryptGate=deferred();const {panel,listeners}=ui(h);panel.componentDidMount();panel.componentWillUnmount();h.controls.decryptGate.resolve();await tick();assert.equal(panel.state.accounts.length,0);assert.equal(panel.state.draft.password,'');assert.equal(listeners.size,0)});
 await test('account panel add, select, activate and delete confirmed',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const first=panel.state.selected;panel.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();const second=panel.state.selected;assert.notEqual(first,second);equal(await h.readCredentials(),a);assert.equal(h.getRuntimeAccountState().selectedAccountId,second);await panel.activate();equal(await h.readCredentials(),b);panel.requestDelete();assert.equal((await h.listAccounts()).length,2);await panel.confirmAction();assert.equal(panel.state.selected,null);assert.equal(panel.state.accounts.length,1);equal(await h.readCredentials(),{username:'',password:''});assert.equal(h.getRuntimeAccountState().loggedInAccountId,null);panel.componentWillUnmount()});
 await test('account panel stale draft retained and delete confirmation cannot overwrite changed list',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;await panel.startEdit();panel.changeDraft('label')({target:{value:'Draft'}});await h.editAccount(id,{label:'External',...a});await panel.save();assert.equal(panel.state.error,'CONFIG_CHANGED');assert.equal(panel.state.draft.label,'Draft');panel.cancelEdit();assert.equal(panel.state.confirm.kind,'discard');panel.confirmAction();panel.requestDelete();await panel.confirmAction();assert.equal(panel.state.error,'CONFIG_CHANGED');assert.equal((await h.listAccounts()).length,1);await panel.reload();assert.equal(panel.state.accounts[0].label,'External');panel.componentWillUnmount()});
 await test('account panel session mode requires confirmation and preserves persistent vault',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();const original=h.main[vault];panel.requestMode();assert.equal(h.isSessionMode(),false);panel.confirmAction();await tick();assert.equal(h.isSessionMode(),true);assert.equal(panel.state.accounts.length,0);panel.startAdd();for(const [k,v] of Object.entries({label:'Temporary',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();assert.equal(panel.state.accounts.length,1);assert.equal(h.main[vault],original);panel.requestMode();assert.equal(h.isSessionMode(),true);panel.confirmAction();await tick();assert.equal(h.isSessionMode(),false);assert.equal(panel.state.accounts.length,1);assert.equal(panel.state.accounts[0].label,'Default Account');assert.equal(h.main[vault],original);panel.componentWillUnmount()});
 await test('failed list refresh after successful save does not retain a repeatable draft',async()=>{const h=harness({[vault]:pack(a)});const originalAdd=h.addAccount;h.addAccount=async(...args)=>{const id=await originalAdd(...args);h.controls.failDecrypt=true;return id};const {panel}=ui(h);panel.componentDidMount();await tick();panel.startAdd();for(const [k,v] of Object.entries({label:'Second',...b}))panel.changeDraft(k)({target:{value:v}});await panel.save();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);h.controls.failDecrypt=false;await panel.reload();assert.equal(panel.state.accounts.length,2);panel.componentWillUnmount()});
 await test('account panel cancelled by plugin unload ignores pending credentials',async()=>{const {panel,h,unload}=ui();panel.componentDidMount();await tick();h.controls.decryptGate=deferred();const pending=panel.startEdit();await tick();unload();h.controls.decryptGate.resolve();await pending;assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);panel.componentWillUnmount()});

 await test('idle account editor is cleared on storage mode change',async()=>{const {panel,h}=ui();panel.componentDidMount();await tick();await panel.startEdit();assert.equal(panel.state.draft.password,a.password);h.beginSessionMode();await tick();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.accounts.length,0);assert.equal(panel.state.sessionMode,true);panel.componentWillUnmount()});
 await test('idle account editor is cleared on plugin unload',async()=>{const {panel,unload}=ui();panel.componentDidMount();await tick();await panel.startEdit();unload();assert.equal(panel.state.editor,null);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.loaded,false);panel.componentWillUnmount()});

 await test('rendered account list contains no raw credential or guest controls',async()=>{const {panel}=ui();panel.componentDidMount();await tick();const list=JSON.stringify(panel.render());assert.ok(list.includes('Default Account'));assert.ok(list.includes('du•••y@example.invalid'));assert.ok(!list.includes(a.username));assert.ok(!list.includes(a.password));assert.ok(!list.includes('Switch DMM account'));assert.ok(list.includes('Fill login form'));panel.componentWillUnmount()});
 // Stage 4A: exercise the real render tree with deterministic delayed reads.
 const renderedNodes=(node)=>Array.isArray(node)?node.flatMap(renderedNodes):node && typeof node==='object'?[node,...renderedNodes(node.children)]:[];
 const findNode=(panel,predicate)=>renderedNodes(panel.render()).find(predicate);
 const statusText=panel=>JSON.stringify(findNode(panel,n=>n.props?.role==='status'));
 const pauseNextList=h=>{
   const original=h.readAccountList, entered=deferred(), resume=deferred();
   h.readAccountList=async(...args)=>{h.readAccountList=original;entered.resolve();await resume.promise;return original(...args)};
   return {entered:entered.promise,resume:resume.resolve};
 };
 await test('fast manual fill reserves compact status space and suppresses temporary loading notice',async()=>{
   const {panel}=ui();const service=panel.props.getService();const gate=deferred();let fills=0;
   service.subscribeManualReadiness=fn=>{fn(true);return ()=>{}};
   service.fillSelectedAccount=async()=>{fills++;return gate.promise};
   panel.componentDidMount();await tick();const before=findNode(panel,n=>n.props?.role==='status').props.style.minHeight;
   const pending=panel.fillSelected();assert.equal(panel.state.busy,true);assert.equal(panel.state.busyVisible,false);
   assert.ok(!statusText(panel).includes('Accessing secure credential storage'));assert.equal(findNode(panel,n=>n.props?.role==='status').props.style.minHeight,before);
   assert.equal(findNode(panel,n=>n.type==='Button'&&n.children?.includes('Fill login form')).props.disabled,true);
   await panel.fillSelected();assert.equal(fills,1);gate.resolve('filled');await pending;
   assert.ok(statusText(panel).includes('Login form filled.'));assert.equal(panel.busyTimer,null);assert.equal(panel.state.busyVisible,false);panel.componentWillUnmount();
 });
 await test('R2 compact header and simplified labels preserve last-fill explanation as tooltip only',async()=>{
   const {panel}=ui();const service=panel.props.getService();service.subscribeManualReadiness=fn=>{fn(true);return ()=>{}};
   panel.componentDidMount();await tick();panel.setState({lastFilledId:panel.state.selected});
   const tree=panel.render(),nodes=renderedNodes(tree),status=nodes.find(n=>n.props?.role==='status'),header=nodes.find(n=>n.children?.includes(status));
   assert.equal(header.children[0].type,'Switch');assert.equal(header.children[0].props.label,'Autofill');assert.equal(header.children[1],status);
   const visible=nodes.flatMap(n=>n.children.filter(c=>typeof c==='string')).join(' ');
   for(const word of ['Login form available.','Active account','Last filled','Manual login button click is required for security'])assert.ok(visible.includes(word),word);
   for(const word of ['DMM Account Manager','Encrypted storage','Fill replaces both fields.','Active autofill account','Last filled marks'])assert.ok(!visible.includes(word),word);
   const tag=nodes.find(n=>n.type==='Tag'&&n.children.includes('Last filled'));assert.match(tag.props.title,/not a verified DMM login/);panel.componentWillUnmount();
 });
 await test('R2 visual busy delay is scoped without unlocking controls or bypassing confirmation',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();const gate=pauseNextList(h),pending=panel.activate();await gate.entered;
   assert.match(panel.render().props.className,/dam-busy-appearance/);assert.equal(panel.canManage(),false);
   const nodes=renderedNodes(panel.render());for(const n of nodes.filter(n=>n.type==='Button'||n.type==='Switch'))assert.equal(n.props.disabled,true);
   const css=nodes.find(n=>n.type==='style').children.join('');assert.match(css,/\.dam-panel\.dam-busy-appearance \.bp6-button/);assert.match(css,/transition-delay: 300ms/);assert.doesNotMatch(css,/pointer-events/);
   gate.resume();await pending;assert.doesNotMatch(panel.render().props.className,/dam-busy-appearance/);assert.equal(panel.state.notice,'Active account updated.');
   panel.requestMode();assert.equal(h.isSessionMode(),false);const warning=findNode(panel,n=>n.type==='Callout'&&n.props.intent==='warning');assert.equal(warning.props.style.padding,'8px 10px');assert.match(JSON.stringify(warning),/Account details entered in this mode will not be saved and will be discarded when poi closes or the plugin is disabled\./);assert.match(JSON.stringify(warning),/Confirm/);assert.match(JSON.stringify(warning),/Cancel/);
   panel.confirmAction();await tick();assert.equal(h.isSessionMode(),true);assert.match(JSON.stringify(panel.render()),/existing disk vault is not changed/);panel.componentWillUnmount();
 });
 await test('slow loading indicator appears only after delay and is cancelled on completion or unload',async()=>{
   const timers=new Map();let next=0;
   const timerGlobals={setTimeout:(fn,delay)=>{if(delay!==300)return setTimeout(fn,delay);const id='busy-'+(++next);timers.set(id,fn);return id},clearTimeout:id=>{if(typeof id==='string')timers.delete(id);else clearTimeout(id)}};
   const {panel,h}=ui(harness({[vault]:pack(a)}),timerGlobals);panel.componentDidMount();await tick();assert.equal(timers.size,0);
   let gate=pauseNextList(h);let pending=panel.reload();await gate.entered;assert.ok(!statusText(panel).includes('Accessing secure credential storage'));
   assert.equal(timers.size,1);const [id,fire]=timers.entries().next().value;timers.delete(id);fire();assert.ok(statusText(panel).includes('Accessing secure credential storage'));
   gate.resume();await pending;assert.equal(panel.state.busyVisible,false);assert.equal(panel.busyTimer,null);assert.ok(!statusText(panel).includes('Accessing secure credential storage'));
   gate=pauseNextList(h);pending=panel.reload();await gate.entered;assert.equal(timers.size,1);panel.componentWillUnmount();assert.equal(timers.size,0);gate.resume();await pending;assert.equal(panel.state.pendingList,null);
 });
 await test('post-commit save retains disabled display rows without retaining working list or draft',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;await panel.startEdit();panel.changeDraft('label')({target:{value:'Renamed'}});
   const gate=pauseNextList(h);const pending=panel.save();await gate.entered;
   assert.equal(panel.state.loaded,false);assert.equal(panel.state.accounts.length,0);assert.equal(panel.listToken,undefined);assert.equal(panel.state.draft.password,'');assert.equal(panel.state.editor,null);
   assert.ok(panel.state.pendingList);assert.equal(panel.state.pendingList.accounts.length,1);assert.ok(!JSON.stringify(panel.state.pendingList).includes(a.password));assert.ok(!JSON.stringify(panel.state.pendingList).includes(a.username));
   const row=findNode(panel,n=>n.type==='Button'&&n.props?.key===id);assert.equal(row.props.disabled,true);assert.equal(row.props['aria-pressed'],true);assert.ok(JSON.stringify(row).includes('Default Account'));
   assert.ok(!statusText(panel).includes('Account saved.'));assert.equal(panel.canManage(),false);await panel.fillSelected();panel.choose(id);assert.equal(panel.state.selected,null);
   gate.resume();await pending;assert.equal(panel.state.pendingList,null);assert.equal(panel.state.loaded,true);assert.equal(panel.state.accounts[0].label,'Renamed');assert.ok(statusText(panel).includes('Account saved.'));panel.componentWillUnmount();
 });
 await test('activate and delete keep previous presentation locked until verified refresh',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();const id=panel.state.selected;
   let gate=pauseNextList(h);let pending=panel.activate();await gate.entered;assert.equal(panel.state.accounts.length,0);assert.equal(panel.listToken,undefined);assert.equal(panel.canManage(),false);
   assert.ok(findNode(panel,n=>n.props?.key===id&&n.props.disabled));assert.ok(!statusText(panel).includes('Active account updated.'));gate.resume();await pending;assert.equal(panel.state.pendingList,null);assert.equal(panel.state.accounts[0].active,false);
   panel.requestDelete();gate=pauseNextList(h);pending=panel.confirmAction();await gate.entered;assert.equal(panel.state.loaded,false);assert.ok(findNode(panel,n=>n.props?.key===id&&n.props.disabled));assert.ok(!statusText(panel).includes('Account deleted.'));
   gate.resume();await pending;assert.equal(panel.state.pendingList,null);assert.equal(panel.state.accounts.length,0);assert.ok(statusText(panel).includes('Account deleted.'));panel.componentWillUnmount();
 });
 await test('failed post-commit refresh removes display snapshot and leaves prominent error and retry',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();await panel.toggleUsernames();assert.equal(panel.state.showUsernames,true);const id=panel.state.selected;
   const gate=pauseNextList(h);const pending=panel.activate();await gate.entered;assert.ok(panel.state.pendingList);assert.ok(!JSON.stringify(panel.state.pendingList).includes(a.password));
   h.controls.failDecrypt=true;gate.resume();await pending;assert.equal(panel.state.pendingList,null);assert.equal(panel.state.loaded,false);assert.equal(panel.state.accounts.length,0);assert.equal(panel.canManage(),false);
   assert.ok(!findNode(panel,n=>n.props?.key===id));assert.ok(!JSON.stringify(panel.render()).includes(a.username));assert.ok(findNode(panel,n=>n.type==='Callout'&&n.props.intent==='danger'));assert.ok(JSON.stringify(panel.render()).includes('Retry'));
   h.controls.failDecrypt=false;await panel.reload();assert.equal(panel.state.loaded,true);panel.componentWillUnmount();
 });
 await test('mode changes discard pending display data immediately and ignore late refresh',async()=>{
   const {panel,h}=ui();panel.componentDidMount();await tick();await panel.toggleUsernames();const id=panel.state.selected;
   const gate=pauseNextList(h);const pending=panel.activate();await gate.entered;assert.ok(panel.state.pendingList);h.beginSessionMode();await tick();
   assert.equal(panel.state.pendingList,null);assert.equal(panel.state.showUsernames,false);assert.equal(panel.state.sessionMode,true);assert.ok(!findNode(panel,n=>n.props?.key===id));assert.ok(!JSON.stringify(panel.render()).includes(a.username));gate.resume();await pending;await tick();assert.equal(panel.state.accounts.length,0);assert.equal(panel.state.pendingList,null);assert.equal(panel.state.busyVisible,false);panel.componentWillUnmount();
 });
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
   await panel.fillSelected();assert.equal(calls.length,0);ready(true);panel.setState({enabled:false});await panel.fillSelected();assert.deepEqual(calls,[second]);panel.setState({enabled:true});await panel.fillSelected();assert.deepEqual(calls,[second,second]);assert.equal(panel.state.notice,'Login form filled.');assert.equal((await h.listAccounts()).find(a=>a.active).id,first);panel.componentWillUnmount();assert.equal(ready,null);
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
}
run().catch(e=>{console.error(e);process.exitCode=1});

'use strict'
// Actual AM source, frozen coordinator/engine and common witness/client.
// Account modules, host, guest and IPC are controlled; TypeScript is not Babel.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { EventEmitter } = require('node:events'), Module = require('node:module'), { spawnSync } = require('node:child_process')
const { performance } = require('node:perf_hooks')
const source = process.env.SIMPLE_AM || path.resolve(__dirname,'..')
const AM = 'poi-plugin-dmm-account-manager', RR = 'poi-plugin-dmm-region-redirect'
const GAME = 'https://play.games.dmm.com/game/kancolle', DENIAL = 'https://special.dmm.com/not-available-in-your-region/'
const tick = () => new Promise(r=>setImmediate(r)), sleep = ms=>new Promise(r=>setTimeout(r,ms))
const scenarios = ['cold-and-manual-reenable','row-first-enable','pending-unload','reentrant-pending-subscribe','reentrant-active-subscribe','disabled-peer','safe-mode','non-main','observable-change','invalid-publication','witness-loss']
if (process.argv[2] !== '--case') {
  const {test} = require('node:test')
  for(const name of scenarios) test(name,()=>{
    const r=spawnSync(process.execPath,[__filename,'--case',name],{encoding:'utf8',timeout:15000,env:process.env})
    assert.equal(r.status,0,r.stdout+'\n'+r.stderr)
    console.log(r.stdout.trim())
  })
} else run(process.argv[3]).catch(e=>{console.error(e);process.exitCode=1})
async function run(name) {
 const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'simple-entry-'))
 const normal=path.join(dir,'normal'), extra=path.join(dir,'extra'), pkg=path.join(normal,'node_modules',AM), entryFile=path.join(pkg,'index.es')
 fs.mkdirSync(path.join(extra,'node_modules'),{recursive:true});fs.mkdirSync(path.dirname(pkg),{recursive:true});fs.mkdirSync(pkg,{recursive:true});for(const rel of ['package.json',...JSON.parse(fs.readFileSync(path.join(source,'package.json'))).files]){const from=path.join(source,rel),to=path.join(pkg,rel);fs.mkdirSync(path.dirname(to),{recursive:true});fs.cpSync(from,to,{recursive:true})}
 const version='1.1.0', row={id:AM,packageName:AM,pluginPath:pkg,version,dmmRegionRedirectCoexistence:1,isInstalled:true,enabled:true}
 const peerPath=path.join(extra,'node_modules',RR),peerRow={id:RR,packageName:RR,pluginPath:peerPath,version:'1.2.0',dmmAccountManagerCoexistence:1,isInstalled:true,enabled:false}
 if(name==='disabled-peer'){fs.mkdirSync(peerPath);fs.writeFileSync(path.join(peerPath,'package.json'),JSON.stringify({name:RR,version:peerRow.version,main:'index.js',poiPlugin:{dmmAccountManagerCoexistence:1}}))}
 if(name==='cold-and-manual-reenable') for(let i=0;i<51;i++){const n='poi-plugin-fixture-'+i,p=path.join(normal,'node_modules',n);fs.mkdirSync(p);fs.writeFileSync(path.join(p,'package.json'),JSON.stringify({name:n,version:'1.0.0'}))}
 class View extends EventEmitter {url='about:blank';isConnected=true;loads=[];addEventListener(n,f){this.on(n,f)}removeEventListener(n,f){this.off(n,f)}getWebContentsId(){return 1}getURL(){return this.url}isLoading(){return false}loadURL(u){this.loads.push(u);return Promise.resolve()}navigate(denied){this.emit('did-start-navigation',{url:GAME,isMainFrame:true});this.url=denied?DENIAL:GAME;if(denied)this.emit('did-redirect-navigation',{url:DENIAL,isMainFrame:true});this.emit('did-navigate',{url:this.url,isMainFrame:true});this.emit('dom-ready')}}
 const view=new View(),config=new EventEmitter(),subs=new Set(),requests=[],retirements=[];let enabled=true,autofill=false,rows=[],hook=null,entry,lost=false
 const counts={created:0,destroyed:0,reads:0,subscriptions:0,ends:0,auto:[]}
 const host={isMain:name!=='non-main',isSafeMode:name==='safe-mode',PLUGIN_PATH:normal,PLUGIN_EXTRA_PATH:extra,config,performance:{now:()=>1000},document:{documentElement:{},querySelectorAll:()=>[view]},MutationObserver:class{observe(){}disconnect(){}},getStore:k=>k==='plugins'?rows:k==='config.poi.misc.homepage'?GAME:undefined}
 global.window=host
 const store={getState:()=>({plugins:rows}),subscribe(fn){subs.add(fn);if(hook){const f=hook;hook=null;f()}return()=>subs.delete(fn)}}
 const publish=v=>{rows=v;for(const fn of [...subs])fn()};const enable=v=>{enabled=v;config.emit('config.set',`plugin.${AM}.enable`)}
 config.get=(k,d)=>k===`plugin.${AM}.enable`?enabled:k===`plugin.${RR}.enable`?false:d
 class Auto {constructor(){counts.created++}setEnabled(v){counts.auto.push(v)}destroy(){counts.destroyed++}publishLastFilled(){}cancelFill(){}clearLastFilled(){}restoreLastFilled(){}refreshReadiness(){}}
 function subscription(){counts.subscriptions++;return()=>counts.subscriptions--}
 const mods={react:{},'react-i18next':{withTranslation:()=>x=>x},'./views/auto-login-service':Auto,'./views/account-panel':()=>{},'views/create-store':{store},'./views/credential-storage':{PLUGIN_KEY:AM,readCredentials:async()=>{counts.reads++},storageErrorCode:()=> 'TEST',isAutofillEnabled:()=>autofill,endSessionMode(){counts.ends++},subscribeStorageMode:subscription,subscribeAccountChanges:subscription}}
 const ipcMain=new EventEmitter(),contents=new EventEmitter(),channel='poi-plugin-dmm:coexistence:simple-witness:1';contents.mainFrame={detached:false};contents.isDestroyed=()=>false;global.mainWindow={webContents:contents,isDestroyed:()=>false}
 const coord=()=>require(path.join(pkg,'coexistence/coordination.cjs')).getCoordinator(host),snap=()=>coord().readSnapshot(),owner=()=>snap().owner?.role??null
 const electron={ipcMain,ipcRenderer:{sendSync(c,m){assert.equal(c,channel);if(lost&&m.op==='check')return null;if(m.op==='retire'){const s=snap();assert.equal(s.records.AM.token,m.token);assert.equal(s.records.AM.retired,true);assert.equal(s.records.AM.phase,'stopped');assert.equal(s.owner,null);assert.equal(s.restartRequired,false);assert.equal(s.uncertain,false);assert.equal(subs.size,0);assert.equal(view.eventNames().length,0)}const e={sender:contents,senderFrame:contents.mainFrame};ipcMain.emit(c,e,m);requests.push({op:m.op,activation:m.activation,token:m.token,ok:e.returnValue?.ok});if(m.op==='retire')retirements.push(e.returnValue?.ok);return e.returnValue}}}
 const oldLoad=Module._load, oldES=require.extensions['.es'],ts=require('typescript')
 Module._load=function(id,parent){if(id==='electron')return electron;if(id==='@electron/remote')return {require:f=>require(f)};if(parent?.filename===entryFile && Object.hasOwn(mods,id))return mods[id];return oldLoad.apply(this,arguments)}
 require.extensions['.es']=(m,f)=>{const out=ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:'index.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}});assert.deepEqual(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);m._compile(out.outputText,f)}
 const load=()=>{delete require.cache[entryFile];entry=require(entryFile);entry.pluginDidLoad()}
 const clean=()=>{assert.equal(subs.size,0);assert.equal(config.eventNames().length,0);assert.equal(view.eventNames().length,0);assert.equal(counts.subscriptions,0);assert.equal(counts.created,counts.destroyed)}
 const pending=()=>{assert.equal(requests.filter(x=>x.op==='begin').length,0);assert.equal(owner(),null);assert.equal(view.eventNames().length,0)}
 const manual=()=>{enabled=false;rows=[{...row,enabled:false}]}
 try {
  if(name==='cold-and-manual-reenable') {
   const start=performance.now();load();await tick();const startupMs=performance.now()-start;assert.equal(owner(),'AM');publish([row]);await tick()
   let ops=0;const originals=new Map();for(const k of ['openSync','lstatSync','realpathSync','opendirSync','readFileSync']){originals.set(k,fs[k]);fs[k]=function(f,...a){if(typeof f==='string'&&f.startsWith(dir+path.sep))ops++;return originals.get(k).call(this,f,...a)}}
   try{for(let i=0;i<100;i++){for(const fn of [...subs])fn();config.emit('config.set','unrelated');}publish([{...row}]);await tick();view.navigate(false);view.navigate(true);await sleep(550);assert.deepEqual(view.loads,[GAME]);assert.equal(ops,0)}finally{for(const [k,v] of originals)fs[k]=v}
   enable(false);await tick();entry.pluginWillUnload();clean();assert.equal(retirements.length,1);assert.equal(retirements[0],true);manual();const before=requests.length;load();await tick();assert.equal(requests.length,before);assert.equal(owner(),null);assert.equal(counts.created,2);enable(true);await tick();assert.equal(requests.length,before);assert.equal(owner(),null);publish([row]);await tick();assert.equal(owner(),'AM');view.navigate(false);view.navigate(true);await sleep(550);assert.deepEqual(view.loads,[GAME,GAME]);entry.pluginWillUnload();clean();assert.deepEqual(retirements,[true,true]);assert.equal(requests.filter(x=>x.op==='begin').length,2);console.log(JSON.stringify({name,startupMs,runtimeFilesystemCalls:ops,dispatches:view.loads.length,retirements}));return
  }
  if(['row-first-enable','pending-unload','reentrant-pending-subscribe','invalid-publication'].includes(name)) manual();else rows=name==='disabled-peer'?[row,peerRow]:[row]
  if(name==='reentrant-pending-subscribe'||name==='reentrant-active-subscribe') hook=()=>{entry.pluginWillUnload();entry.pluginDidLoad()}
  load();await tick()
  if(name==='row-first-enable'){pending();publish([row]);await tick();pending();enable(true);await tick();assert.equal(owner(),'AM')}
  else if(name==='pending-unload'){pending();autofill=true;config.emit('config.set',`${AM}.enabled`);assert.ok(counts.auto.includes(true));entry.pluginWillUnload();clean();enable(true);publish([row]);await tick();assert.equal(requests.length,0)}
  else if(name==='reentrant-pending-subscribe'){pending();clean();enable(true);publish([row]);await tick();assert.equal(requests.length,0)}
  else if(name==='reentrant-active-subscribe'){assert.deepEqual(retirements,[true]);assert.equal(owner(),null);clean()}
  else if(name==='invalid-publication'){pending();publish([{...row,version:'wrong'}]);enable(true);publish([row]);await tick();pending();assert.equal(subs.size,0)}
  else if(name==='observable-change'){assert.equal(owner(),'AM');view.navigate(false);view.navigate(true);publish([]);publish([row]);await sleep(550);assert.equal(view.loads.length,0);assert.equal(snap().restartRequired,true)}
  else if(name==='witness-loss'){assert.equal(owner(),'AM');view.navigate(false);view.navigate(true);lost=true;await sleep(550);assert.equal(view.loads.length,0);assert.equal(snap().restartRequired,true);lost=false;publish([{...row}]);await tick();assert.equal(owner(),null)}
  else if(name==='disabled-peer'){assert.equal(owner(),null);autofill=true;config.emit('config.set',`${AM}.enabled`);assert.ok(counts.auto.includes(true));view.navigate(false);view.navigate(true);await sleep(350);assert.equal(view.loads.length,0)}
  else {assert.equal(requests.length,0);assert.equal(owner(),null)}
  if(!['pending-unload','reentrant-pending-subscribe','reentrant-active-subscribe'].includes(name))entry.pluginWillUnload();clean()
  console.log(JSON.stringify({name,requests:requests.map(x=>x.op),retirements,dispatches:view.loads.length,accounts:counts.created}))
 } finally {Module._load=oldLoad;require.extensions['.es']=oldES;fs.rmSync(dir,{recursive:true,force:true})}
}

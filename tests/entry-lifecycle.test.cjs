'use strict'
// Source-level actual entry tests. Account modules and Electron transport are
// controlled fixtures. TypeScript transform is not the actual poi Babel hook.
const assert = require('node:assert/strict'), test = require('node:test')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), os = require('node:os')
const {EventEmitter} = require('node:events')
const ts = require('typescript')
const root = path.resolve(__dirname,'..')
const source = fs.readFileSync(path.join(root,'index.es'),'utf8')
function compile(source, filename, req, host, sink, timers, injected) {
  const out = ts.transpileModule(source,{fileName:'index.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.deepEqual(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[])
  const m={exports:{}}
  vm.compileFunction(out.outputText,['require','module','exports','__filename','__dirname','window','console','fixtureAdmission'],{filename})(req,m,m.exports,filename,path.dirname(filename),host,sink,injected)
  return m.exports
}
function hostFixture() {
  const events=[], config=new EventEmitter(), subs=new Set(), accountOff=[];let state={plugins:[]}, enabled=false, subHook=null, configHook=null, removeFault=false
  const nativeAdd=config.addListener.bind(config),nativeRemove=config.removeListener.bind(config)
  config.addListener=(e,f)=>{const v=nativeAdd(e,f);configHook?.(e,f);return v}
  config.removeListener=(e,f)=>{if(removeFault && e==='config.delete')throw Error('controlled removal failure');return nativeRemove(e,f)}
  config.get=(_p,d)=>d
  const store={getState:()=>state,subscribe(f){subs.add(f);subHook?.();return ()=>subs.delete(f)}}
  class Auto {setEnabled(v){events.push('auto:'+v)} destroy(){events.push('destroy')} publishLastFilled(){events.push('publish')}}
  const mods={react:{},'react-i18next':{withTranslation:()=>x=>x},'./views/auto-login-service':Auto,'./views/account-panel':()=>{},'views/create-store':{store},'./views/credential-storage':{
    PLUGIN_KEY:'poi-plugin-dmm-account-manager',readCredentials:async()=>{},storageErrorCode:()=> 'DUMMY',isAutofillEnabled:()=>enabled,endSessionMode:()=>events.push('session.end'),subscribeStorageMode:()=>()=>accountOff.push('mode'),subscribeAccountChanges:()=>()=>accountOff.push('accounts')}}
  const host={isMain:true,config,performance:{now:()=>1000},getStore:()=> 'https://play.games.dmm.com/game/kancolle'}
  const sink={log(){},info(){},warn(){},error(){}}
  return {host,events,subs,accountOff,sink,req(n){if(Object.hasOwn(mods,n))return mods[n];throw Error('unexpected host dependency '+n)},toggle(v){enabled=v;config.emit('config.set','poi-plugin-dmm-account-manager.enabled')},publish(rows){state={plugins:rows};for(const f of [...subs])f()},unrelated(){state={...state,unrelated:true};for(const f of [...subs])f()},onSubscribe(f){subHook=f},onConfig(f){configHook=f},failRemove(){removeFault=true}}
}
function mock({at, fail, retirement='ok'}={}) {
  const f=hostFixture();let entry,off=null,started=false,retired=false,stops=0;const {events}=f
  const reach=phase=>{events.push(phase);if(at===phase){entry.pluginWillUnload();entry.pluginDidLoad()}if(fail===phase)throw Error('fixture '+phase)}
  const activation={check:()=>true,publish:()=>true,retire(){assert.equal(started,false);events.push('retire');retired=true;return retirement==='ok'},hold(){events.push('hold')}}
  const create=opts=>{reach('create');return {start(){reach('start');if(stops)return;started=true;off=opts.subscribe(()=>events.push('hostChanged'))},stop(){stops++;reach('stop');off?.();off=null;started=false}}}
  const mods={
    './coexistence/compatibility.cjs':{AM:'poi-plugin-dmm-account-manager',prepare(){reach('prepare');return {self:{}}},inspectRows:()=>({kind:'missing'})},
    './coexistence/witness-client.cjs':{begin(){reach('begin');return activation}},
    './coexistence/coordination.cjs':{getCoordinator(){reach('coordinator');return {readSnapshot:()=>({})}}},
    './region-redirect/integration.cjs':{createIntegratedRedirect(_h,opts){return create(opts)}}
  }
  entry=compile(source,path.join(root,'index.es'),n=>Object.hasOwn(mods,n)?mods[n]:f.req(n),f.host,f.sink,null)
  return {...f,entry,stops:()=>stops,retired:()=>retired}
}
test('actual simplified entry: Autofill independent, filtered config/Redux events, unload ordering',()=>{
 const f=mock();f.entry.pluginDidLoad();f.entry.pluginDidLoad();f.toggle(true);f.toggle(false);f.unrelated();f.host.config.emit('config.set','unrelated');f.host.config.emit('config.delete','plugin');f.host.config.emit('config.set','plugin.poi-plugin-dmm-region-redirect.enable');f.publish([]);f.entry.pluginWillUnload();f.host.config.emit('config.delete','plugin');f.publish([])
 assert.deepEqual(f.events,['auto:false','prepare','begin','coordinator','create','start','auto:true','auto:false','hostChanged','hostChanged','hostChanged','stop','retire','session.end','destroy']);assert.equal(f.subs.size,0);assert.equal(f.host.config.eventNames().length,0);assert.deepEqual(f.accountOff,['mode','accounts'])
})
test('non-main and safe mode never prepare recovery',()=>{for(const host of [{isMain:false},{isSafeMode:true}]){const f=mock();Object.assign(f.host,host);f.entry.pluginDidLoad();f.entry.pluginWillUnload();assert.deepEqual(f.events,['auto:false','session.end','destroy'])}})
test('account initialization failure unloads without preparing recovery',()=>{const f=mock();f.onConfig(()=>{throw Error('controlled account init failure')});f.entry.pluginDidLoad();assert.deepEqual(f.events,['session.end','destroy']);assert.equal(f.host.config.eventNames().length,0);assert.deepEqual(f.accountOff,['mode','accounts'])})
test('recovery setup failure leaves account management and Autofill enabled independently',()=>{for(const fail of ['prepare','begin','coordinator','create']){const f=mock({fail});f.entry.pluginDidLoad();f.toggle(true);f.entry.pluginWillUnload();assert.ok(f.events.includes('auto:true'));assert.ok(!f.events.includes('start'));assert.ok(!f.events.includes('retire'));assert.equal(f.host.config.eventNames().length,0);if(fail==='coordinator'||fail==='create')assert.ok(f.events.includes('hold'))}})
test('reentrant unload retains exact frame through prepare, begin, coordinator, create and start',()=>{for(const at of ['prepare','begin','coordinator','create','start']){const f=mock({at});f.entry.pluginDidLoad();assert.equal(f.events.filter(e=>e==='auto:false').length,1,at);assert.equal(f.events.filter(e=>e==='destroy').length,1,at);assert.equal(f.host.config.eventNames().length,0,at);assert.equal(f.subs.size,0,at);if(at==='begin'||at==='coordinator')assert.ok(f.events.includes('hold'));if(at==='create'||at==='start'){assert.equal(f.stops(),1);assert.ok(f.retired());assert.ok(f.events.indexOf('retire')>f.events.indexOf('stop'))}else assert.equal(f.stops(),0);if(at!=='start')assert.ok(!f.events.includes('start'))}})
test('start and stop failures, reentrant stop, denied retirement and subscription cleanup uncertainty',()=>{
 for(const opts of [{fail:'start'},{fail:'stop'},{at:'stop'},{retirement:'hold'}]){const f=mock(opts);f.entry.pluginDidLoad();f.entry.pluginWillUnload();assert.equal(f.stops(),1);assert.ok(f.events.includes('destroy'));if(opts.fail==='stop'){assert.ok(f.events.includes('hold'));assert.ok(!f.retired())}else{assert.ok(f.retired());if(opts.retirement==='hold')assert.ok(f.events.includes('hold'))}}
 const f=mock();f.entry.pluginDidLoad();f.failRemove();f.entry.pluginWillUnload();assert.ok(f.events.includes('hold'));assert.ok(!f.retired());assert.ok(f.events.includes('destroy'))
})

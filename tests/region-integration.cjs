'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const ts = require('typescript')
const { createIntegratedRedirect, canRun } = require('../region-redirect/integration.cjs')
const { copyPackage } = require('./coexistence/test-support.cjs')
const C = require('../coexistence/compatibility.cjs')
const { getCoordinator } = require('../coexistence/coordination.cjs')
const { validateDestination, extractLoginDestination } = require('../region-redirect/lib/destination')
const DENIAL = 'https://special.dmm.com/not-available-in-your-region/'
const GAME = 'https://play.games.dmm.com/game/kancolle'
const OTHER = 'https://play.games.dmm.com/game/tokyo_md_692438'
const DLSOFT = 'https://dlsoft.dmm.com/'
const NAME = 'poi-plugin-dmm-region-redirect'
const fakeSink = () => ({ lines: [], info(v) { this.lines.push(v) }, warn(v) { this.lines.push(v) } })

function sandboxPaths(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'poi-3d-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { PLUGIN_PATH: path.join(root, 'plugins'), PLUGIN_EXTRA_PATH: path.join(root, 'plugins-extra') }
}
function install(host, extra = false) {
  const location = path.join(extra ? host.PLUGIN_EXTRA_PATH : host.PLUGIN_PATH, 'node_modules', NAME)
  fs.mkdirSync(location, { recursive: true })
  return location
}
function harness(t, { initial = 'about:blank', homepage = GAME, age = 60001, views = 1, debug = false, removeThrows = false, disconnectThrows = false } = {}) {
  let now = Date.now(), next = 0, observer = null, storeListener = null
  const timers = new Map(), sink = fakeSink(), loads = []
  const listeners = new Map()
  let url = initial, loading = false
  const view = {
    isConnected: true, getWebContentsId: () => 42,
    getURL: () => url, isLoading: () => loading,
    getWebContents: () => ({ id: 42, navigationHistory: {getActiveIndex: () => 0, length: () => 1} }),
    addEventListener(name, callback) { listeners.set(name, callback) },
    removeEventListener(name, callback) { if (removeThrows) throw Error('synthetic unbind fault'); if (listeners.get(name) === callback) listeners.delete(name) },
    loadURL(value) { loads.push(value); return Promise.resolve() }
  }
  const host = { ...sandboxPaths(t), isMain: true, POI_VERSION: '12.0.1', performance: {now: () => age}, getStore: () => homepage,
    document: { documentElement: {}, querySelectorAll: selector => {
      assert.equal(selector, 'webview.kancolle-webview')
      return views === 1 ? [view] : views === 2 ? [view, {}] : []
    } }, MutationObserver: class {
      constructor(cb) { this.cb = cb; observer = this }
      observe() {} disconnect() { if (disconnectThrows) throw Error('synthetic disconnect fault'); observer = null }
    } }
  fs.mkdirSync(path.join(host.PLUGIN_EXTRA_PATH,'node_modules'),{recursive:true})
  const selfRoot = path.join(host.PLUGIN_PATH,'node_modules','poi-plugin-dmm-account-manager')
  copyPackage(path.resolve(__dirname,'..'),selfRoot)
  const jobs = []
  const flush = () => { while (jobs.length) jobs.shift()() }
  let holds=0, rows=[]
  const opts={readPlugins:()=>rows,readEnabled:()=>true,schedule:cb=>jobs.push(cb),sink,env:{POI_DMM_REGION_REDIRECT_DEBUG:debug?'1':'0'},setTimer:(cb,delay)=>{const id=++next;timers.set(id,{cb,delay});return id},clearTimer:id=>timers.delete(id),subscribe:cb=>{storeListener=cb;return()=>{storeListener=null}}}
  // Actual simplified adapter and frozen engine; continuity is controlled here.
  let adapter=null
  const service={start(){if(!adapter){const p=C.prepare({host,role:'AM',root:selfRoot,version:C.ROLES.AM.version});if(!p){holds++;return}adapter=createIntegratedRedirect(host,{...opts,selfRoot,selfAtLoad:p.self,observeSelf:p.observeSelf,observePeer:p.observePeer,verifyOwn:()=>true,onRegistered:()=>true,verifyEligibility:v=>v.peer==='absent'})}adapter.start()},stop(){adapter?.stop()},fresh(){assert.equal(getCoordinator(host).readSnapshot().records.AM.retired,true);adapter=null;this.start()}}
  t.after(()=>service.stop())
  function emit(name, value, more = {}) {
    if (name === 'did-navigate') url = value
    listeners.get(name)?.({url: value, isMainFrame: true, ...more})
  }
  function denial(target) {
    emit('did-start-navigation', target)
    emit('did-redirect-navigation', DENIAL)
    emit('did-navigate', DENIAL)
    emit('dom-ready')
  }
  function fire() { for (const [id, timer] of [...timers]) { timers.delete(id); timer.cb() } }
  return { host, service, sink, listeners, timers, loads, emit, denial, fire, holds:()=>holds,
    observeConflict: () => { rows=[{packageName:NAME,id:NAME,isInstalled:true,enabled:true,version:"1.1.2"}];storeListener?.() }, storeChanged: () => { storeListener?.(); flush() }, isSubscribed: () => !!storeListener,
    isObserving: () => !!observer }
}

test('historical stable guard: normal and extra standalone installs block recovery, even if disabled', t => {
  const host = sandboxPaths(t)
  assert.equal(canRun(host), true)
  const normal = install(host)
  assert.equal(canRun(host), false)
  fs.rmSync(normal, {recursive:true})
  install(host, true)
  assert.equal(canRun(host), false)
})
test('historical stable guard: unknown host paths or filesystem access errors fail closed', t => {
  const host = sandboxPaths(t)
  assert.equal(canRun({}), false)
  assert.equal(canRun(host, () => { throw Object.assign(new Error(), {code:'EACCES'}) }), false)
  assert.equal(canRun({...host, PLUGIN_PATH:'relative'}), false)
})
test('standalone conflict prevents service start and does not consume startup marker', t => {
  const h = harness(t, {age: 1, initial: DENIAL})
  install(h.host)
  h.service.start()
  assert.equal(h.listeners.size, 0)
  assert.equal(h.isObserving(), false)
  assert.equal(h.host[Symbol.for('poi-plugin-dmm-region-redirect.startup-checked')], undefined)
  // An incomplete wildcard package prevents activation discovery. The fixture records the refusal.
  assert.ok(h.holds()>0);assert.equal(getCoordinator(h.host).readSnapshot().owner,null)
})
test('startup recovery targets configured game using unmodified upstream service', t => {
  const h = harness(t, {age: 1, initial: DENIAL, homepage: OTHER})
  h.service.start()
  assert.deepEqual([...h.timers.values()].map(t=>t.delay), [250])
  h.fire()
  assert.deepEqual(h.loads, [OTHER])
})
test('ordinary recovery preserves intended game instead of default KanColle', t => {
  const h = harness(t)
  h.service.start(); h.denial(OTHER); h.fire()
  assert.deepEqual(h.loads, [OTHER])
})
test('DLSoft retries its own validated destination once, never KanColle', t => {
  const h = harness(t)
  h.service.start(); h.denial(DLSOFT)
  assert.deepEqual([...h.timers.values()].map(t=>t.delay), [1000])
  h.fire(); h.denial(DLSOFT); h.fire()
  assert.deepEqual(h.loads, [DLSOFT])
  assert.ok(h.sink.lines.some(x=>x.endsWith('RETRY_LIMIT_REACHED')))
})
test('explicit login destination is validated and retained', t => {
  const h = harness(t)
  const login = 'https://accounts.dmm.com/service/login/password/=/path='+encodeURIComponent(OTHER)+'/channel=games'
  h.service.start(); h.emit('did-start-navigation',login); h.emit('did-navigate',login); h.emit('dom-ready')
  h.emit('did-start-navigation', DENIAL); h.emit('did-navigate',DENIAL); h.emit('dom-ready'); h.fire()
  assert.deepEqual(h.loads,[OTHER])
})
test('unrelated webview or ambiguous main view is never bound', t => {
  for (const views of [0,2]) {
    const h = harness(t,{views}); h.service.start(); h.denial(GAME); h.fire()
    assert.equal(h.listeners.size,0); assert.deepEqual(h.loads,[])
  }
})
test('unrelated external navigation does not trigger recovery', t => {
  const h = harness(t)
  h.service.start(); h.denial('https://example.invalid/'); h.fire()
  assert.deepEqual(h.loads,[])
})
test('disable cancels pending retry and removes all integration subscriptions', t => {
  const h = harness(t)
  h.service.start(); h.service.start(); h.denial(GAME)
  assert.equal(h.timers.size,1); assert.equal(h.isSubscribed(),true)
  h.service.stop(); h.service.stop(); h.fire()
  assert.equal(h.listeners.size,0); assert.equal(h.timers.size,0)
  assert.equal(h.isSubscribed(),false); assert.equal(h.isObserving(),false)
  assert.deepEqual(h.loads,[])
})
test('observable standalone installation cancels queued recovery before reconciliation', t => {
  const h = harness(t)
  h.service.start(); h.denial(GAME); install(h.host); h.observeConflict(); h.fire()
  assert.deepEqual(h.loads,[]); assert.equal(h.listeners.size,0)
})
test('plugin list change stops service on conflict; uninstall does not silently restart', t => {
  const h = harness(t)
  h.service.start(); const installed = install(h.host,true); h.observeConflict(); h.storeChanged()
  assert.equal(h.listeners.size,0); fs.rmSync(installed,{recursive:true}); h.storeChanged()
  assert.equal(h.listeners.size,0)
})
test('re-enable creates no additional cold startup recovery window', t => {
  const h = harness(t, {age:1,initial:DENIAL})
  h.service.start(); h.service.stop(); h.service.fresh(); assert.equal(getCoordinator(h.host).readSnapshot().dispatchValid,true); h.fire()
  assert.deepEqual(h.loads,[])
})
test('strict destination validation rejects deceptive domains, account routes and parameters', () => {
  for (const v of ['https://dmm.com.example.invalid/', 'https://accounts.dmm.com/', 'https://www.dmm.com/login/', GAME+'?token=dummy', 'http://games.dmm.com/']) assert.equal(validateDestination(v),null)
  assert.equal(extractLoginDestination('https://accounts.dmm.com/service/login/password/=/path=opaque'),null)
})
test('logging never emits a raw navigation URL or query value', t => {
  const h = harness(t)
  h.service.start(); h.denial(GAME); h.fire(); h.service.stop()
  assert.ok(h.sink.lines.length>0)
  assert.ok(h.sink.lines.every(x=>/^\[DMM Region Redirect\] [A-Z_]+$/.test(x)))
})

function loadEntry({ main = true, enabled = false, conflict = false, failure = false, wireHost = false } = {}) {
  const events = [], callbacks = new Map(), config = {
    addListener(e,f) { if(!callbacks.has(e)) callbacks.set(e,new Set()); callbacks.get(e).add(f) },
    removeListener(e,f) { assert.equal(callbacks.get(e)?.delete(f),true); if(!callbacks.get(e).size) callbacks.delete(e) }
  }
  const manager = new (require('node:events').EventEmitter)()
  const emitConfig = (p,event='config.set') => { for (const f of [...(callbacks.get(event)||[])]) f(p) }
  let options, unsubs=[]
  let state = {plugins:[]}, storeListener = null
  const store = {getState:()=>state, subscribe: f=>{ storeListener=f; return ()=>{storeListener=null} }}
  const fakeRedirect = {start:()=>{events.push('redirect.start'); if(failure)throw Error('dummy'); if(wireHost)unsubs=[options.subscribe(()=>events.push('redirect.hostChanged'))]},stop:()=>{events.push('redirect.stop');for(const u of unsubs)u();unsubs=[]}}
  class Auto {setEnabled(v){events.push('auto.enabled:'+v)} destroy(){events.push('auto.destroy')} }
  const mods = {react:{},'react-i18next':{withTranslation:()=>x=>x},'./views/auto-login-service':Auto,'./views/account-panel':()=>{},'views/create-store':{store},'views/services/plugin-manager':{default:manager},'./views/credential-storage':{
    PLUGIN_KEY:'poi-plugin-dmm-account-manager',readCredentials:async()=>{},storageErrorCode:()=> 'DUMMY',isAutofillEnabled:()=>enabled,endSessionMode:()=>events.push('session.end'),subscribeStorageMode:()=>()=>{},subscribeAccountChanges:()=>()=>{}
  }}
  config.get=(_k,d)=>d
  Object.assign(mods,{
    './coexistence/compatibility.cjs':{AM:C.AM,prepare:()=>({self:{}}),inspectRows:()=>({kind:'missing'})},
    './coexistence/witness-client.cjs':{begin:()=>({check:()=>true,publish:()=>true,retire:()=>true,hold(){}})},
    './coexistence/coordination.cjs':{getCoordinator:()=>({readSnapshot:()=>({})})},
    './region-redirect/integration.cjs':{createIntegratedRedirect(_host,opts){options=opts;return conflict?{start:()=>events.push('redirect.blocked'),stop:()=>{}}:fakeRedirect}}
  })
  const source=fs.readFileSync(path.join(__dirname,'../index.es'),'utf8')
  const out=ts.transpileModule(source,{fileName:'index.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)
  const m={exports:{}}
  vm.runInNewContext(out.outputText,{module:m,exports:m.exports,require:n=>{assert.ok(n in mods,n);return mods[n]},__dirname:path.resolve(__dirname,".."),window:{isMain:main,config,POI_VERSION:'12.0.1'},console:{log(){},warn(){},error(){}}})
  return { ...m.exports, events, callbacks, manager, emitConfig, publish(rows){state={plugins:rows};storeListener?.()}, toggle(v){enabled=v;emitConfig('poi-plugin-dmm-account-manager.enabled')} }
}
test('entry initializes redirect with Autofill off, toggle changes only autofill, unload stops both', () => {
  const h=loadEntry(); h.pluginDidLoad(); h.pluginDidLoad(); h.toggle(true);h.toggle(false);h.pluginWillUnload()
  assert.deepEqual(h.events,['auto.enabled:false','redirect.start','auto.enabled:true','auto.enabled:false','redirect.stop','session.end','auto.destroy']);assert.equal(h.callbacks.size,0)
})
test('entry does not initialize redirect in detached/non-main renderer', () => {
  const h=loadEntry({main:false});h.pluginDidLoad();h.pluginWillUnload();assert.deepEqual(h.events,['auto.enabled:false','session.end','auto.destroy'])
})
test('redirect initialization error does not disable autofill', () => {
  const h=loadEntry({failure:true});h.pluginDidLoad();h.toggle(true);h.pluginWillUnload();assert.deepEqual(h.events,['auto.enabled:false','redirect.start','redirect.stop','auto.enabled:true','session.end','auto.destroy'])
})
test('entry leaves autofill operational if standalone conflict blocks redirect', () => {
  const h=loadEntry({conflict:true});h.pluginDidLoad();h.toggle(true);h.pluginWillUnload();assert.deepEqual(h.events,['auto.enabled:false','redirect.blocked','auto.enabled:true','session.end','auto.destroy'])
})

// v1.1.1: reproduce the observed cold startup through the actual integration
// adapter. Use fictional authentication URLs and a simulated main webview.
const GAMES_HOME = 'https://games.dmm.com/'
const OPAQUE_AUTH = 'https://accounts.dmm.com/service/login/password/authenticate'
function coldLoginDenial(h, { direct = false } = {}) {
  const login = 'https://accounts.dmm.com/service/login/password/=/path=' + encodeURIComponent(GAMES_HOME) + '/channel=games'
  h.service.start()
  h.emit('did-navigate', login)
  h.emit('did-navigate-in-page', login)
  h.emit('did-navigate-in-page', login)
  h.emit('dom-ready')
  h.emit('did-start-navigation', OPAQUE_AUTH)
  if (!direct) h.emit('did-redirect-navigation', GAMES_HOME)
  h.emit('did-redirect-navigation', DENIAL)
  h.emit('did-navigate', DENIAL)
  h.emit('dom-ready')
}
test('v1.1.1 integrated cold login retains destination through new opaque start and retries once', t => {
  const h = harness(t, { age: 1, homepage: GAMES_HOME, debug: true })
  coldLoginDenial(h)
  assert.deepEqual([...h.timers.values()].map(t => t.delay), [250])
  h.fire()
  assert.deepEqual(h.loads, [GAMES_HOME])
  assert.ok(h.sink.lines.some(x => x.endsWith('STARTUP_DESTINATION_RETAINED')))
  h.emit('did-start-navigation', GAMES_HOME)
  h.emit('did-redirect-navigation', DENIAL)
  h.emit('did-navigate', DENIAL)
  h.emit('dom-ready'); h.fire()
  assert.deepEqual(h.loads, [GAMES_HOME])
  assert.equal(h.sink.lines.filter(x => x.endsWith('GAME_RECOVERY_STARTED')).length, 1)
})
test('v1.1.1 integrated opaque login can lead directly to denial with retained destination', t => {
  const h = harness(t, { age: 1, homepage: GAMES_HOME })
  coldLoginDenial(h, { direct: true }); h.fire()
  assert.deepEqual(h.loads, [GAMES_HOME])
})
test('v1.1.1 integrated pending post-login retry stops on unload or standalone conflict', t => {
  for (const conflict of [false, true]) {
    const h = harness(t, { age: 1, homepage: GAMES_HOME })
    coldLoginDenial(h)
    assert.equal(h.timers.size, 1)
    if (conflict) { install(h.host);h.observeConflict() } else h.service.stop()
    h.fire()
    assert.deepEqual(h.loads, [])
    assert.equal(h.listeners.size, 0)
  }
})

// Fault-inject the real frozen engine, rather than relying only on mock signals.
for (const fault of ['removeThrows','disconnectThrows']) test(`frozen service ${fault} retains an uncertain lease and rejects stale work`, t => {
  const h = harness(t,{[fault]:true}); h.service.start(); h.denial(GAME)
  const pending = [...h.timers.values()][0].cb
  h.service.stop(); const snapshot = getCoordinator(h.host).readSnapshot()
  assert.equal(snapshot.owner.role,'AM'); assert.equal(snapshot.uncertain,true); assert.equal(snapshot.restartRequired,true); assert.equal(snapshot.dispatchValid,false)
  pending(); h.service.start(); h.fire(); assert.deepEqual(h.loads,[])
})

test('entry wires plugin-list and manager enable events; superseded initial-publication listener is absent', () => {
  const h=loadEntry({wireHost:true}); h.pluginDidLoad()
  h.emitConfig('unrelated.setting'); h.toggle(true); h.emitConfig('plugin.poi-plugin-dmm-region-redirect.enable'); h.publish([]); h.manager.emit('initialized'); h.manager.emit('initialized')
  h.pluginWillUnload(); h.emitConfig('plugin.poi-plugin-dmm-region-redirect.enable'); h.publish([]); h.manager.emit('initialized')
  assert.deepEqual(h.events,['auto.enabled:false','redirect.start','auto.enabled:true','redirect.hostChanged','redirect.hostChanged','redirect.stop','session.end','auto.destroy'])
  assert.equal(h.callbacks.size,0);assert.equal(h.manager.listenerCount('initialized'),0)
})


test('recovery subscription reconciles relevant deletion and ancestor changes, not Autofill or unrelated config', () => {
  const h=loadEntry({wireHost:true});h.pluginDidLoad()
  for(const p of ['plugin','plugin.poi-plugin-dmm-account-manager','plugin.poi-plugin-dmm-region-redirect.enable']) h.emitConfig(p,'config.delete')
  h.emitConfig('unrelated.setting','config.delete');h.emitConfig('poi-plugin-dmm-account-manager.enabled','config.delete')
  assert.deepEqual(h.events,['auto.enabled:false','redirect.start','redirect.hostChanged','redirect.hostChanged','redirect.hostChanged'])
  h.pluginWillUnload();h.emitConfig('plugin','config.delete');assert.equal(h.callbacks.size,0)
  assert.deepEqual(h.events.slice(-3),['redirect.stop','session.end','auto.destroy'])
})

// RR-01-F1: same native-shaped chain through the unchanged AM adapter.
function f1Denial(h) {
  const old='https://accounts.dmm.com/service/login/password/=/path='+encodeURIComponent(GAME)+'/channel=games'
  const next='https://accounts.dmm.com/service/login/password/=/path=SYNTHETIC_PRIVATE_MARKER/channel=games'
  h.emit('did-start-navigation',old);h.emit('did-navigate',old)
  h.emit('did-start-navigation',next);h.emit('did-redirect-navigation',DENIAL)
  h.emit('did-fail-load',undefined,{errorCode:-3,validatedURL:old})
  h.emit('did-navigate',DENIAL);h.emit('dom-ready')
  assert.deepEqual([...h.timers.values()].map(t=>t.delay),[250])
}
test('F1 AM actual adapter dispatches corrected ordinary recovery once',t=>{const h=harness(t);h.service.start();f1Denial(h);h.fire();assert.deepEqual(h.loads,[GAME]);h.fire();assert.equal(h.loads.length,1)})
test('F1 AM actual adapter denies saved callback after service ownership retirement',t=>{const h=harness(t);h.service.start();f1Denial(h);const callback=[...h.timers.values()][0].cb;h.service.stop();callback();assert.deepEqual(h.loads,[]);assert.equal(getCoordinator(h.host).readSnapshot().owner,null)})

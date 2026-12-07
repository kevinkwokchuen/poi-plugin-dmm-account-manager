'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const ts = require('typescript')
const { createIntegratedRedirect, canRun } = require('../region-redirect/integration.cjs')
const { validateDestination, extractLoginDestination } = require('../region-redirect/lib/destination')
const DENIAL = 'https://special.dmm.com/not-available-in-your-region/'
const GAME = 'https://play.games.dmm.com/game/kancolle'
const OTHER = 'https://play.games.dmm.com/game/tokyo_md_692438'
const DLSOFT = 'https://dlsoft.dmm.com/'
const NAME = 'poi-plugin-dmm-region-redirect'
const fakeSink = () => ({ lines: [], info(v) { this.lines.push(v) }, warn(v) { this.lines.push(v) } })

function sandboxPaths(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-3d-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { PLUGIN_PATH: path.join(root, 'plugins'), PLUGIN_EXTRA_PATH: path.join(root, 'plugins-extra') }
}
function install(host, extra = false) {
  const location = path.join(extra ? host.PLUGIN_EXTRA_PATH : host.PLUGIN_PATH, 'node_modules', NAME)
  fs.mkdirSync(location, { recursive: true })
  return location
}
function harness(t, { initial = 'about:blank', homepage = GAME, age = 60001, views = 1, debug = false } = {}) {
  let now = Date.now(), next = 0, observer = null, storeListener = null
  const timers = new Map(), sink = fakeSink(), loads = []
  const listeners = new Map()
  let url = initial, loading = false
  const view = {
    isConnected: true, getWebContentsId: () => 42,
    getURL: () => url, isLoading: () => loading,
    getWebContents: () => ({ id: 42, navigationHistory: {getActiveIndex: () => 0, length: () => 1} }),
    addEventListener(name, callback) { listeners.set(name, callback) },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name) },
    loadURL(value) { loads.push(value); return Promise.resolve() }
  }
  const host = { ...sandboxPaths(t), performance: {now: () => age}, getStore: () => homepage,
    document: { documentElement: {}, querySelectorAll: selector => {
      assert.equal(selector, 'webview.kancolle-webview')
      return views === 1 ? [view] : views === 2 ? [view, {}] : []
    } }, MutationObserver: class {
      constructor(cb) { this.cb = cb; observer = this }
      observe() {} disconnect() { observer = null }
    } }
  const service = createIntegratedRedirect(host, { sink, env: { POI_DMM_REGION_REDIRECT_DEBUG: debug ? '1' : '0' },
    setTimer: (cb, delay) => { const id = ++next; timers.set(id, { cb, delay }); return id },
    clearTimer: id => timers.delete(id), subscribe: cb => { storeListener = cb; return () => { storeListener = null } } })
  t.after(() => service.stop())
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
  return { host, service, sink, listeners, timers, loads, emit, denial, fire,
    storeChanged: () => storeListener?.(), isSubscribed: () => !!storeListener,
    isObserving: () => !!observer }
}

test('normal and extra standalone installs block recovery, even if disabled', t => {
  const host = sandboxPaths(t)
  assert.equal(canRun(host), true)
  const normal = install(host)
  assert.equal(canRun(host), false)
  fs.rmSync(normal, {recursive:true})
  install(host, true)
  assert.equal(canRun(host), false)
})
test('unknown host paths or filesystem access errors fail closed', t => {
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
  assert.ok(h.sink.lines.some(x => x.endsWith('INTEGRATION_STANDALONE_PRESENT_OR_UNVERIFIED')))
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
test('new standalone installation cancels recovery before plugin list notification', t => {
  const h = harness(t)
  h.service.start(); h.denial(GAME); install(h.host); h.fire()
  assert.deepEqual(h.loads,[]); assert.equal(h.listeners.size,0)
})
test('plugin list change stops service on conflict; uninstall does not silently restart', t => {
  const h = harness(t)
  h.service.start(); const installed = install(h.host,true); h.storeChanged()
  assert.equal(h.listeners.size,0); fs.rmSync(installed,{recursive:true}); h.storeChanged()
  assert.equal(h.listeners.size,0)
})
test('re-enable creates no additional cold startup recovery window', t => {
  const h = harness(t, {age:1,initial:DENIAL})
  h.service.start(); h.service.stop(); h.service.start(); h.fire()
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

function loadEntry({ main = true, enabled = false, conflict = false, failure = false } = {}) {
  const events = [], callbacks = new Map(), config = { addListener: (e,f)=>callbacks.set(e,f), removeListener: (e,f)=>{assert.equal(callbacks.get(e),f); callbacks.delete(e)} }
  let state = {plugins:[]}, storeListener = null
  const store = {getState:()=>state, subscribe: f=>{ storeListener=f; return ()=>{storeListener=null} }}
  const fakeRedirect = {start:()=>{events.push('redirect.start'); if(failure)throw Error('dummy')},stop:()=>events.push('redirect.stop')}
  class Auto {setEnabled(v){events.push('auto.enabled:'+v)} destroy(){events.push('auto.destroy')} }
  const mods = {react:{},'react-i18next':{withTranslation:()=>x=>x},'./views/auto-login-service':Auto,'./views/account-panel':()=>{},'./region-redirect/integration.cjs':{createIntegratedRedirect:(_host,options)=>{if(conflict) return {start:()=>events.push('redirect.blocked'),stop:()=>{}}; return fakeRedirect}},'views/create-store':{store},'./views/credential-storage':{
    PLUGIN_KEY:'poi-plugin-dmm-account-manager',readCredentials:async()=>{},storageErrorCode:()=> 'DUMMY',isAutofillEnabled:()=>enabled,endSessionMode:()=>events.push('session.end'),subscribeStorageMode:()=>()=>{},subscribeAccountChanges:()=>()=>{}
  }}
  const source=fs.readFileSync(path.join(__dirname,'../index.es'),'utf8')
  const out=ts.transpileModule(source,{fileName:'index.jsx',reportDiagnostics:true,compilerOptions:{allowJs:true,jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}})
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0)
  const m={exports:{}}
  vm.runInNewContext(out.outputText,{module:m,exports:m.exports,require:n=>{assert.ok(n in mods,n);return mods[n]},window:{isMain:main,config},console:{log(){},warn(){},error(){}}})
  return { ...m.exports, events, callbacks, toggle(v){enabled=v;callbacks.get('config.set')?.('poi-plugin-dmm-account-manager.enabled')} }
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
    if (conflict) install(h.host); else h.service.stop()
    h.fire()
    assert.deepEqual(h.loads, [])
    assert.equal(h.listeners.size, 0)
  }
})

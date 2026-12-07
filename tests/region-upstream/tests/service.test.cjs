'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createRedirectService } = require('../lib/redirect-service')
const { NavigationContext } = require('../lib/navigation-context')
const game = 'https://play.games.dmm.com/game/kancolle'
const artemis = 'https://artemis.games.dmm.com/member/pc/init-game-frame/tokyo_md_692438'
const dl = 'https://dlsoft.dmm.com/'
const lock = 'https://special.dmm.com/not-available-in-your-region/'
const login = target => `https://accounts.dmm.com/service/login/password/=/path=${encodeURIComponent(target)}/channel=games`
class View extends EventEmitter {
  constructor(id=1,url='about:blank'){ super(); this.id=id;this.url=url;this.isConnected=true;this.loads=[] }
  addEventListener(n,f){this.on(n,f)}
  removeEventListener(n,f){this.off(n,f)}
  getWebContentsId(){if(!this.id)throw Error('not attached');return this.id}
  getURL(){return this.url}
  loadURL(url){this.loads.push(url);this.nav('did-start-navigation',url);return Promise.resolve()}
  nav(name,url,main=true,extra={}){ if(name==='did-navigate'&&main)this.url=url;this.emit(name,{url,isMainFrame:main,...extra}) }
  start(url){this.nav('did-start-navigation',url)}
  redirect(url){this.nav('did-redirect-navigation',url)}
  commit(url){this.nav('did-navigate',url)}
  ready(){this.emit('dom-ready')}
  denied(target){this.start(target);this.redirect(lock);this.commit(lock);this.ready()}
}
function setup(t,view=new View(),options={}){
  let time=0, sequence=0, jobs=new Map(), callback, views=[view], disconnected=false
  const logs=[]
  class Observer {constructor(cb){callback=cb}observe(){}disconnect(){disconnected=true}}
  const service=createRedirectService({document:{documentElement:{},querySelectorAll:()=>views},MutationObserver:Observer,now:()=>time,
    setTimer:(fn,delay)=>{const id=++sequence;jobs.set(id,{fn,at:time+delay});return id},clearTimer:id=>jobs.delete(id),log:code=>logs.push(code),...options})
  const tick=ms=>{const end=time+ms;while(true){const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;time=next[1].at;jobs.delete(next[0]);next[1].fn()}time=end}
  service.start();t.after(()=>service.stop())
  return {view,service,tick,logs,jobs,replace:xs=>{views=xs;callback()},disconnected:()=>disconnected}
}
test('game waits for dom-ready and 250ms, no preventDefault',t=>{const {view,tick}=setup(t);view.start(game);view.redirect(lock);view.commit(lock);tick(100);assert.deepEqual(view.loads,[]);view.ready();tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[game])})
test('DLSoft fallback preserves DLSoft, waits 1000ms',t=>{const {view,tick}=setup(t);view.denied(dl);tick(999);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[dl])})
test('Tokyo MD login path replaces initial game destination',t=>{const {view,tick}=setup(t);view.start(game);view.redirect(login(artemis));view.commit(login(artemis));view.ready();tick(120000);view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[artemis])})
test('login submission starts new destination and server denial',t=>{const {view,tick}=setup(t);view.start(login(artemis));view.commit(login(artemis));view.ready();view.start(artemis);view.redirect(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[artemis])})
test('existing validated login page can seed flow',t=>{const {view,tick}=setup(t,new View(1,login(artemis)));view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[artemis])})
test('startup already denied does not guess',t=>{const {view,tick}=setup(t,new View(1,lock));view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('direct lock after successful game does not use stale destination',t=>{const {view,tick}=setup(t);view.start(game);view.commit(game);view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('external navigation invalidates pending game',t=>{const {view,tick}=setup(t);view.start(game);view.redirect('https://example.test/');view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('DLSoft after KanColle uses only DLSoft',t=>{const {view,tick}=setup(t);view.start(game);view.commit(game);view.ready();view.denied(dl);tick(1000);assert.deepEqual(view.loads,[dl])})
test('RC4 pending public destination survives opaque login without a new target',t=>{const {view,tick}=setup(t);view.start(game);view.redirect(login('opaque'));view.redirect(game);view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[game])})
test('denial reload and repeated scripted attempt cannot loop',t=>{const {view,tick}=setup(t);view.denied(game);tick(250);view.redirect(lock);view.commit(lock);view.ready();tick(1000);view.start(lock);view.commit(lock);view.ready();tick(1000);view.denied(game);tick(1000);assert.deepEqual(view.loads,[game])})
test('successful retry releases budget for later independent navigation',t=>{const {view,tick}=setup(t);view.denied(game);tick(250);view.commit(game);view.ready();view.denied(dl);tick(1000);assert.deepEqual(view.loads,[game,dl])})
test('a normal committed page after denial releases the block',t=>{const {view,tick}=setup(t);view.denied(game);tick(250);view.redirect(lock);view.commit(lock);view.ready();view.start('https://www.dmm.com/');view.commit('https://www.dmm.com/');view.ready();view.denied(dl);tick(1000);assert.deepEqual(view.loads,[game,dl])})
test('normal document-ready before retry commit cannot re-arm',t=>{const {view,tick}=setup(t);view.denied(game);tick(250);view.url=game;view.ready();view.redirect(lock);view.commit(lock);view.ready();tick(1000);assert.deepEqual(view.loads,[game])})
test('navigation TTL',t=>{const {view,tick}=setup(t);view.start(game);tick(60000);view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('login TTL',t=>{const {view,tick}=setup(t);view.start(login(game));view.commit(login(game));view.ready();tick(900000);view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('document initialization TTL',t=>{const {view,tick}=setup(t);view.start(game);view.redirect(lock);view.commit(lock);tick(10000);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('deadline includes settling delay',t=>{const {view,tick}=setup(t);view.start(dl);view.redirect(lock);view.commit(lock);tick(9500);view.ready();tick(1000);assert.deepEqual(view.loads,[])})
test('duplicate ready does not schedule twice',t=>{const {view,tick,jobs}=setup(t);view.denied(game);view.ready();assert.equal(jobs.size,1);tick(250);assert.deepEqual(view.loads,[game])})
test('navigation away cancels delayed retry',t=>{const {view,tick}=setup(t);view.denied(dl);tick(500);view.start('https://www.dmm.com/');view.commit('https://www.dmm.com/');view.ready();tick(1000);assert.deepEqual(view.loads,[])})
test('subframe events cannot create or cancel main recovery',t=>{const {view,tick}=setup(t);view.denied(game);view.nav('did-start-navigation',dl,false);view.nav('did-redirect-navigation',lock,false);view.emit('did-fail-load',{isMainFrame:false});tick(250);assert.deepEqual(view.loads,[game])})
test('subframe denial alone ignored',t=>{const {view,tick}=setup(t);view.nav('did-start-navigation',game,false);view.nav('did-redirect-navigation',lock,false);view.nav('did-navigate',lock,false);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('unknown frame ignored',t=>{const {view,tick}=setup(t);view.emit('did-start-navigation',{url:game});view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('same-document event cancels pending recovery',t=>{const {view,tick}=setup(t);view.denied(game);view.nav('did-navigate-in-page',lock+'#hash');tick(250);assert.deepEqual(view.loads,[])})
test('failed load cancels pending retry',t=>{const {view,tick}=setup(t);view.denied(game);view.emit('did-fail-load',{isMainFrame:true});tick(250);assert.deepEqual(view.loads,[])})
test('unrelated webview or new window has no listeners',t=>{const {view,tick}=setup(t);const other=new View(2);other.denied(dl);tick(1000);assert.equal(other.listenerCount('dom-ready'),0);assert.deepEqual(other.loads,[]);assert.deepEqual(view.loads,[])})
test('replacement clears old timers and rebinds new view',t=>{const {view,tick,replace}=setup(t);view.denied(game);const replacement=new View(2);view.isConnected=false;replace([replacement]);tick(250);assert.deepEqual(view.loads,[]);assert.equal(view.listenerCount('dom-ready'),0);replacement.denied(dl);tick(1000);assert.deepEqual(replacement.loads,[dl])})
test('ambiguous selector fails closed',t=>{const {view,tick,replace}=setup(t);view.denied(game);const other=new View(2);replace([view,other]);tick(250);assert.deepEqual(view.loads,[]);assert.equal(other.listenerCount('dom-ready'),0)})
test('guest id change cancels pending recovery',t=>{const {view,tick}=setup(t);view.denied(game);view.id=2;tick(250);assert.deepEqual(view.loads,[])})
test('destroyed and crashed views do not retry',t=>{const {view,tick}=setup(t);view.denied(game);view.emit('render-process-gone');tick(250);assert.deepEqual(view.loads,[]);view.denied(game);tick(250);assert.deepEqual(view.loads,[])})
test('disable cancels timers, removes listeners, and re-enable works',t=>{const {view,tick,service,disconnected}=setup(t);view.denied(game);service.stop();assert.ok(disconnected());assert.equal(view.eventNames().length,0);tick(250);assert.deepEqual(view.loads,[]);service.start();view.denied(dl);tick(1000);assert.deepEqual(view.loads,[dl])})
test('missing guest id cannot redirect',t=>{const {view,tick}=setup(t,new View(0));view.denied(game);tick(2000);assert.deepEqual(view.loads,[])})
test('synchronous load error sanitized, no retry',t=>{const {view,tick,logs}=setup(t);view.loadURL=()=>{throw Error('SECRET URL')};view.denied(game);tick(250);view.start(lock);view.commit(lock);view.ready();tick(1000);assert.ok(logs.includes('RECOVERY_LOAD_FAILED'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))})
test('async load error sanitized',async t=>{const {view,tick,logs}=setup(t);view.loadURL=()=>Promise.reject(Error('SECRET URL'));view.denied(game);tick(250);await Promise.resolve();await Promise.resolve();assert.ok(logs.includes('RECOVERY_LOAD_FAILED'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))})
test('consume is atomic and generation-scoped',()=>{const c=new NavigationContext(()=>0);c.start(game);c.redirect(lock);c.commit(lock);const p=c.plan();assert.ok(p);assert.equal(c.consume(p),true);assert.equal(c.consume(p),false);c.start(game);assert.equal(c.plan(),null)})
test('retry that reaches login does not re-arm during subsequent denial',t=>{const {view,tick}=setup(t);view.denied(game);tick(250);view.redirect(login(game));view.commit(login(game));view.ready();view.denied(game);tick(1000);assert.deepEqual(view.loads,[game])})
test('reattaching a new guest to same element resets lifecycle',t=>{const {view,tick}=setup(t);view.denied(game);view.emit('destroyed');view.id=2;view.emit('did-attach');view.denied(dl);tick(1000);assert.deepEqual(view.loads,[dl])})
test('late rejection from previous successful flow cannot invalidate newer retry',async t=>{const {view,tick,logs}=setup(t);let rejectOld;view.loadURL=url=>{view.loads.push(url);view.start(url);return view.loads.length===1?new Promise((_,reject)=>{rejectOld=reject}):Promise.resolve()};view.denied(game);tick(250);view.commit(game);view.ready();view.denied(dl);tick(1000);rejectOld(Error('old failure'));await Promise.resolve();await Promise.resolve();assert.ok(!logs.includes('RECOVERY_LOAD_FAILED'));view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[game,dl])})
test('second denial emits one sanitized retry-limit code',t=>{const {view,tick,logs}=setup(t);view.denied(game);tick(250);view.redirect(lock);view.commit(lock);view.ready();view.start(lock);view.commit(lock);view.ready();assert.equal(logs.filter(x=>x==='RETRY_LIMIT_REACHED').length,1)})

// Startup allowance uses the configured homepage. History can veto a
// clearly conflicting destination but is not a requirement.
const startup = {startupHomepage:game,startupDeadline:60000}
function historyView(entries=[game,lock],index=1,loading=false){
  const v=new View(1,entries[index]);v.entries=entries;v.activeIndex=index;v.loading=loading
  v.isLoading=()=>v.loading
  v.getWebContents=()=>({id:v.id,navigationHistory:{length:()=>v.entries.length,getActiveIndex:()=>v.activeIndex,getEntryAtIndex:i=>({url:v.entries[i]})}})
  return v
}
test('R2 already-loaded cold startup denial recovers verified homepage',t=>{const {view,tick,logs}=setup(t,historyView(),startup);tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_DESTINATION_RECOVERED'));assert.ok(logs.includes('GAME_RECOVERY_STARTED'))})
test('R2 initial denial still loading waits for dom-ready',t=>{const {view,tick}=setup(t,historyView([game,lock],1,true),startup);tick(500);assert.deepEqual(view.loads,[]);view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R4 conflicting previous validated service vetoes fallback',t=>{const {view,tick,logs}=setup(t,historyView([dl,lock]),startup);tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_CONTEXT_UNVERIFIED'))})
test('R2 configured DLSoft homepage retries DLSoft not KanColle',t=>{const {view,tick}=setup(t,historyView([dl,lock]),{...startup,startupHomepage:dl});tick(999);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[dl])})
test('R4 accepts longer history with no immediate conflict',t=>{const {view,tick}=setup(t,historyView([dl,game,lock],2),startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R2 rejects history with forward entries',t=>{const {view,tick}=setup(t,historyView([game,lock,dl],1),startup);tick(2000);assert.deepEqual(view.loads,[])})
test('R4 accepts missing preceding history',t=>{const {view,tick}=setup(t,historyView([lock],0),startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R2 without validated config never guesses',t=>{const {view,tick}=setup(t,historyView(),{...startup,startupHomepage:'https://example.org/'});tick(2000);assert.deepEqual(view.loads,[])})
test('R4 missing history API does not prevent startup recovery',t=>{const v=historyView();v.getWebContents=()=>{throw Error('SECRET')};const {view,tick,logs}=setup(t,v,startup);tick(250);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_DESTINATION_RECOVERED'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))})
test('R2 mismatching guest id rejects history',t=>{const v=historyView();const get=v.getWebContents;v.getWebContents=()=>({...get(),id:2});const {view,tick}=setup(t,v,startup);tick(2000);assert.deepEqual(view.loads,[])})
test('R2 history changes before timer prevent recovery',t=>{const {view,tick}=setup(t,historyView(),startup);view.entries[0]=dl;tick(250);assert.deepEqual(view.loads,[])})
test('R2 expired startup window cannot seed',t=>{const {view,tick}=setup(t,historyView(),{...startup,startupDeadline:0});tick(2000);assert.deepEqual(view.loads,[])})
test('R2 startup deadline bounds settling delay',t=>{const {view,tick}=setup(t,historyView(),{...startup,startupDeadline:200});tick(2000);assert.deepEqual(view.loads,[])})
test('R2 later plugin re-enable cannot repeat history recovery',t=>{const {view,tick,service}=setup(t,historyView(),startup);service.stop();service.start();tick(2000);assert.deepEqual(view.loads,[])})
test('R2 replacement cannot inherit startup eligibility',t=>{const {view,tick,replace}=setup(t,historyView(),startup);const next=historyView();next.id=2;view.isConnected=false;replace([next]);tick(2000);assert.deepEqual(view.loads,[]);assert.deepEqual(next.loads,[])})
test('R2 normal observed DLSoft navigation wins over history',t=>{const {view,tick}=setup(t,historyView(),startup);view.denied(dl);tick(1000);assert.deepEqual(view.loads,[dl])})
test('R2 observed unrelated navigation disarms startup fallback',t=>{const v=historyView([game,lock],1,true);const {view,tick}=setup(t,v,startup);view.start('https://example.org/');view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('R2 initial homepage followed by direct lock can use two-entry history',t=>{const v=historyView([game],0);const {view,tick}=setup(t,v,startup);view.start(lock);view.entries.push(lock);view.activeIndex=1;view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R2 persistent denial after startup retry stops once',t=>{const {view,tick,logs}=setup(t,historyView(),startup);tick(250);view.redirect(lock);view.commit(lock);view.ready();tick(2000);view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[game]);assert.equal(logs.filter(x=>x==='RETRY_LIMIT_REACHED').length,1)})
test('R2 normal flow unaffected when startup seed cancelled',t=>{const {view,tick}=setup(t,historyView(),startup);view.start('https://www.dmm.com/');view.commit('https://www.dmm.com/');view.ready();tick(250);view.denied(game);tick(250);assert.deepEqual(view.loads,[game])})

// R3: remembered session starts on the game page without a login document.
test('R3 remembered session can recover after missed dom-ready via stop-loading',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.start(lock);view.entries.push(lock);view.activeIndex=1;view.commit(lock);view.loading=false;view.emit('did-stop-loading');tick(250);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_DESTINATION_RECOVERED'))})
test('R3 startup blank bootstrap does not invalidate first homepage',t=>{const v=historyView(['about:blank'],0,true);const {view,tick}=setup(t,v,startup);view.start('about:blank');view.commit('about:blank');view.ready();view.start(game);view.commit(game);view.entries=[game];view.ready();view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R3 later blank navigation invalidates startup context',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.start('about:blank');view.commit('about:blank');view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'))})
test('R3 unrelated navigation still disarms startup and emits reason',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.start(dl);view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.emit('did-stop-loading');tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'))})
test('R3 aborted initial homepage request can still use verified two-entry history',t=>{const v=historyView([game],0,true);const {view,tick}=setup(t,v,startup);view.start(lock);view.emit('did-fail-load',{isMainFrame:true,errorCode:-3,validatedURL:game});view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R3 non-abort load failure disarms startup',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.emit('did-fail-load',{isMainFrame:true,errorCode:-105,validatedURL:game});view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_LOAD_FAILED'))})
test('R3 stop-loading and dom-ready do not duplicate recovery',t=>{const v=historyView([game,lock],1,true);const {view,tick}=setup(t,v,startup);view.ready();view.loading=false;view.emit('did-stop-loading');view.ready();tick(250);view.emit('did-stop-loading');tick(2000);assert.deepEqual(view.loads,[game])})
test('R3 guest attached after initial binding can recover finished denial',t=>{const v=historyView();v.id=0;const {view,tick}=setup(t,v,startup);view.id=1;view.emit('did-attach');tick(250);assert.deepEqual(view.loads,[game])})
test('R4 stop-loading respects conflicting destination evidence',t=>{const v=historyView([dl,lock],1,true);const {view,tick,logs}=setup(t,v,startup);view.loading=false;view.emit('did-stop-loading');tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_CONTEXT_UNVERIFIED'))})

// R4: no requirement for a preceding history entry or history API.
test('R4 cold startup with no history API at all',t=>{const v=new View(1,lock);v.isLoading=()=>false;const {view,tick}=setup(t,v,startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R4 configured alternate game without history',t=>{const v=new View(1,lock);v.isLoading=()=>false;const {view,tick}=setup(t,v,{...startup,startupHomepage:artemis});tick(250);assert.deepEqual(view.loads,[artemis])})
test('R4 configured fallback homepage without history',t=>{const v=new View(1,lock);v.isLoading=()=>false;const {view,tick}=setup(t,v,{...startup,startupHomepage:dl});tick(999);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[dl])})
test('R4 trailing slash is not contradictory startup evidence',t=>{const {view,tick}=setup(t,historyView([game+'/',lock]),startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R4 unsupported previous destination blocks ambiguous fallback',t=>{const {view,tick}=setup(t,historyView(['https://example.org/',lock]),startup);tick(2000);assert.deepEqual(view.loads,[])})
test('R4 observed DLSoft denial wins even if old history conflicts',t=>{const {view,tick}=setup(t,historyView([game,lock],1,true),startup);view.denied(dl);tick(1000);assert.deepEqual(view.loads,[dl])})
test('R4 late attach to unrelated destination disarms startup',t=>{const v=new View(0,dl);v.isLoading=()=>false;const {view,tick}=setup(t,v,startup);view.id=1;view.emit('did-attach');view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('R4 missed ready on normal observed denial can use stop-loading',t=>{const v=new View();v.isLoading=()=>false;const {view,tick}=setup(t,v);view.start(dl);view.redirect(lock);view.commit(lock);view.emit('did-stop-loading');tick(1000);assert.deepEqual(view.loads,[dl])})
test('R4 pending startup retry cancelled when guest identity changes',t=>{const v=new View(1,lock);v.isLoading=()=>false;const {view,tick}=setup(t,v,startup);view.id=2;tick(2000);assert.deepEqual(view.loads,[])})
test('R4 pending startup retry cancelled by observed external navigation',t=>{const v=new View(1,lock);v.isLoading=()=>false;const {view,tick}=setup(t,v,startup);view.start('https://example.org/');view.commit('https://example.org/');view.ready();tick(2000);assert.deepEqual(view.loads,[])})

test('R4 same homepage with history query does not forward query or block startup',t=>{const {view,tick}=setup(t,historyView([game+'?example=1',lock]),startup);tick(250);assert.deepEqual(view.loads,[game])})

// R5: transient URL changes must not discard valid startup-only evidence.
test('R5 initial homepage query variant can recover original configured URL',t=>{const v=historyView([game+'?test=private'],0,true);const {view,tick,logs}=setup(t,v,startup);view.start(game+'?test=private');view.commit(game+'?test=private');view.ready();view.start(lock);view.commit(lock);view.entries=[game+'?test=private',lock];view.activeIndex=1;view.loading=false;view.ready();tick(250);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_TRACE_START_HOMEPAGE_VARIANT'));assert.ok(!logs.includes('STARTUP_NAVIGATION_CHANGED'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))})
test('R5 homepage same-document hash update preserves startup',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.nav('did-navigate-in-page',game+'#private');view.start(lock);view.commit(lock);view.entries=[game+'#private',lock];view.activeIndex=1;view.ready();tick(250);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_TRACE_IN_PAGE_HOMEPAGE_VARIANT'))})
test('R5 same-document start flag also preserves startup',t=>{const v=historyView([game],0,true);const {view,tick}=setup(t,v,startup);view.nav('did-start-navigation',game+'#test',true,{isInPlace:true});view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R5 denial same-document change does not cancel seeded startup retry',t=>{const {view,tick}=setup(t,historyView(),startup);view.nav('did-navigate-in-page',lock+'#test');view.url=lock+'#test';tick(250);assert.deepEqual(view.loads,[game]);view.redirect(lock);view.commit(lock);view.ready();tick(1000);assert.deepEqual(view.loads,[game])})
test('R5 same-document change to another path disarms startup',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.nav('did-navigate-in-page',game+'/different');view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'));assert.ok(logs.includes('STARTUP_TRACE_IN_PAGE_OTHER_PLAY_ROUTE'))})
test('R5 query on unrelated game cannot qualify as configured homepage',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.start('https://play.games.dmm.com/game/tokyo_md_692438?test=private');view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))})
test('R5 superseded homepage query variant does not disarm startup',t=>{const v=historyView([game],0,true);const {view,tick}=setup(t,v,startup);view.start(lock);view.emit('did-fail-load',{isMainFrame:true,errorCode:-3,validatedURL:game+'?test=private'});view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R5 same-document change does not forward arbitrary query or restart timer',t=>{const v=historyView([game,lock],1);const {view,tick}=setup(t,v,startup);tick(200);view.nav('did-navigate-in-page',lock+'?test=private');view.url=lock+'?test=private';tick(50);assert.deepEqual(view.loads,[game])})
test('R5 custom homepage query variant recovers only the custom homepage',t=>{const v=historyView([dl+'?test=private'],0,true);const {view,tick}=setup(t,v,{...startup,startupHomepage:dl});view.start(lock);view.commit(lock);view.entries=[dl+'?test=private',lock];view.activeIndex=1;view.ready();tick(1000);assert.deepEqual(view.loads,[dl])})
test('R5 startup trace does not leak unknown login token',t=>{const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup);view.start(login('PRIVATE_TOKEN'));view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_TRACE_START_OPAQUE_LOGIN'));assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)));assert.ok(!logs.some(x=>x.includes('PRIVATE_TOKEN')))})

// R6: reproduce the live trace, where a remembered session can pass through
// a login-destination URL without ever committing a login form.
const kanFrame = 'https://artemis.games.dmm.com/member/pc/init-game-frame/kancolle'
for (const [label,target,relation] of [['same URL',game,'MATCH'],['same game frame',kanFrame,'SAME_GAME']]) {
  test('R6 remembered startup trace: '+label,t=>{
    const v=historyView([game],0,true);const {view,tick,logs}=setup(t,v,startup)
    view.nav('did-navigate-in-page',game);view.nav('did-navigate-in-page',game);view.ready();tick(2000)
    view.start(login(target));view.start(lock);view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready()
    tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_LOGIN_'+relation));assert.ok(!logs.includes('STARTUP_NAVIGATION_CHANGED'))
    view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[game])
  })
}
test('R6 login start followed by denial commit only',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(login(kanFrame));view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R6 login start followed by denial ready without other navigation events',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(login(kanFrame));view.url=lock;view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R6 fully observed login redirect retains ordinary explicit destination',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(login(kanFrame));view.redirect(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[kanFrame])})
test('R6 compatible login history does not veto startup',t=>{const {view,tick}=setup(t,historyView([game,login(kanFrame),lock],2),startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R6 same game frame history does not veto startup',t=>{const {view,tick}=setup(t,historyView([kanFrame,lock]),startup);tick(250);assert.deepEqual(view.loads,[game])})
test('R6 different game login disarms homepage fallback, not ordinary recovery',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);view.start(login(artemis));view.redirect(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[artemis]);assert.ok(logs.includes('STARTUP_LOGIN_CONFLICT'));assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'))})
test('R6 different game login with missed redirect cannot retry homepage',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);view.start(login(artemis));view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_TRACE_READY_REGION_DENIAL'))})
test('R6 unrelated service login still disarms homepage fallback',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);view.start(login(dl));view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_LOGIN_CONFLICT'))})
test('R6 compatible login abort can preserve startup',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(login(kanFrame));view.start(lock);view.emit('did-fail-load',{isMainFrame:true,errorCode:-3,validatedURL:login(kanFrame)});view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[game])})
test('R6 later unrelated history still vetoes matching login fallback',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(login(kanFrame));view.start(lock);view.commit(lock);view.entries=[dl,lock];view.activeIndex=1;view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('R6 compatible login cannot extend startup deadline',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);tick(59900);view.start(login(kanFrame));view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])})
test('R6 startup login matching an alternate configured game',t=>{const tokyo='https://play.games.dmm.com/game/tokyo_md_692438';const {view,tick}=setup(t,historyView([tokyo],0,true),{...startup,startupHomepage:tokyo});view.start(login(artemis));view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[tokyo])})
test('R6 trace remains bounded after startup cancellation',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);view.start(dl);for(let i=0;i<100;i++)view.ready();assert.equal(logs.filter(x=>x.startsWith('STARTUP_TRACE_')).length,40);tick(60000);view.ready();assert.equal(logs.filter(x=>x.startsWith('STARTUP_TRACE_')).length,40)})

// R7/R8 regression scenarios retained; RC4 no longer requires a specific
// opaque redirect sequence or an observed return before denial.
const opaqueAuth = login('PRIVATE_OPAQUE_TOKEN')
function anchorStartup(view){view.nav('did-navigate-in-page',game);view.ready();view.start(login(kanFrame));view.start(login(kanFrame));view.redirect(opaqueAuth)}
function finishStartup(view){view.redirect(lock);view.emit('did-fail-load',{isMainFrame:true,errorCode:-3,validatedURL:game});view.commit(lock);view.entries=[game,lock];view.activeIndex=1;view.loading=false;view.ready()}
for(const route of [game,kanFrame]) test('R7 live startup chain through opaque login then '+route,t=>{
  const {view,tick,logs}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.redirect(route);finishStartup(view);tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_DESTINATION_RETAINED'));assert.ok(logs.includes('STARTUP_DESTINATION_RECOVERED'));assert.ok(!logs.some(x=>x.includes('PRIVATE_OPAQUE_TOKEN')));view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[game])
})
test('R7 multiple opaque redirects in anchored chain',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.redirect(login('ANOTHER_TOKEN'));view.redirect(kanFrame);finishStartup(view);tick(250);assert.deepEqual(view.loads,[game])})
for(const [name,route] of [['different game',artemis],['DLSoft',dl],['external','https://example.org/']])test('R7 opaque bridge must not return to '+name,t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.redirect(route);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'))})
test('RC4 anchored opaque transit can reach denial directly',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[game])})
test('R7 opaque URL opened independently is not a bridge',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);view.start(opaqueAuth);view.redirect(kanFrame);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[]);assert.ok(!logs.includes('STARTUP_DESTINATION_RETAINED'))})
test('R7 opaque redirect without matching login start is not a bridge',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);view.start(game);view.redirect(opaqueAuth);view.redirect(kanFrame);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[])})
test('RC4 committed opaque document preserves valid startup target',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.commit(opaqueAuth);view.redirect(kanFrame);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[game])})
test('RC4 startup ready on exact denial can use retained target when events were missed',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.url=lock;view.ready();tick(2000);assert.deepEqual(view.loads,[game])})
test('R7 conflicting history still vetoes after bridge',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.redirect(kanFrame);finishStartup(view);view.entries=[dl,lock];tick(2000);assert.deepEqual(view.loads,[])})
test('R7 expired startup bridge cannot recover',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);tick(60001);view.redirect(kanFrame);finishStartup(view);tick(2000);assert.deepEqual(view.loads,[])})
test('RC4 new denial navigation retains explicit destination',t=>{const {view,tick}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[kanFrame])})
test('R7 same-game redirect category is not OTHER_GAME',t=>{const {view,tick,logs}=setup(t,historyView([game],0,true),startup);anchorStartup(view);view.redirect(kanFrame);finishStartup(view);tick(250);assert.deepEqual(view.loads,[game]);assert.ok(logs.includes('STARTUP_TRACE_REDIRECT_SAME_GAME_ROUTE'));assert.ok(logs.includes('STARTUP_GAME_SAME_GAME'))})

// R8: the login anchor can be a server redirect, not only a start event.
const gamesHome = 'https://games.dmm.com/'
const gamesStartup = {...startup,startupHomepage:gamesHome}
function redirectedLogin(view, target=gamesHome) {
  view.redirect(login(target))
  view.redirect(opaqueAuth)
}
test('R8 reproduces DMM Games cold startup with missed initial start',t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),gamesStartup)
  redirectedLogin(view);view.redirect(gamesHome);view.redirect(lock)
  view.entries=[gamesHome,lock];view.activeIndex=1;view.commit(lock);view.ready()
  tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[gamesHome])
  assert.ok(logs.includes('STARTUP_LOGIN_MATCH'));assert.ok(logs.includes('STARTUP_DESTINATION_RETAINED'))
  assert.equal(logs.filter(x=>x==='GAME_RECOVERY_STARTED').length,1)
})
for(const target of [game,dl]) test('R8 redirected matching login also works for '+target,t=>{
  const {view,tick}=setup(t,historyView(['about:blank'],0,true),{...startup,startupHomepage:target})
  view.start(target);redirectedLogin(view,target);view.redirect(target);view.redirect(lock);view.entries=[target,lock];view.activeIndex=1;view.commit(lock);view.ready()
  const delay=target===dl?1000:250;tick(delay-1);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[target])
})
for(const route of [game,dl,'https://example.org/',lock]) test('RC4 redirected login retains only compatible destination; route '+route,t=>{
  const {view,tick,logs}=setup(t,historyView([gamesHome],0,true),gamesStartup)
  redirectedLogin(view);view.redirect(route);view.redirect(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,route===lock?[gamesHome]:[]);if(route!==lock)assert.ok(logs.includes('STARTUP_NAVIGATION_CHANGED'))
})
test('R8 conflicting redirected login cannot anchor startup',t=>{
  const {view,tick,logs}=setup(t,historyView([gamesHome],0,true),gamesStartup)
  redirectedLogin(view,game);view.redirect(gamesHome);view.redirect(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,[]);assert.ok(logs.includes('STARTUP_LOGIN_CONFLICT'));assert.ok(!logs.includes('STARTUP_DESTINATION_RETAINED'))
})
test('R8 independent opaque redirect remains rejected',t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),gamesStartup)
  view.redirect(opaqueAuth);view.redirect(gamesHome);view.redirect(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,[]);assert.ok(!logs.includes('STARTUP_DESTINATION_RETAINED'))
})
test('RC4 new matching public navigation preserves pending destination',t=>{
  const {view,tick,logs}=setup(t,historyView([gamesHome],0,true),gamesStartup)
  view.redirect(login(gamesHome));view.start(gamesHome);view.redirect(opaqueAuth);view.redirect(gamesHome);view.redirect(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,[gamesHome]);assert.ok(logs.includes('STARTUP_DESTINATION_RETAINED'))
})
test('R8 retry remains spent after persistent denial',t=>{
  const {view,tick,logs}=setup(t,historyView([gamesHome],0,true),gamesStartup)
  redirectedLogin(view);view.redirect(gamesHome);view.redirect(lock);view.commit(lock);view.ready();tick(250)
  view.redirect(lock);view.commit(lock);view.ready();tick(2000);view.start(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,[gamesHome]);assert.equal(logs.filter(x=>x==='GAME_RECOVERY_STARTED').length,1)
})

// v1.1.1 maintenance: committed login -> new opaque navigation, and the
// same anchored login evidence outside the one-time startup window.
function completeDenial(view) { view.redirect(lock); view.commit(lock); view.ready() }
function committedLogin(view,target=gamesHome) {
  view.start(login(target)); view.commit(login(target)); view.ready()
}
test('1.1.1 exact handoff: first committed explicit login, in-page updates, new opaque start',t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),gamesStartup)
  view.commit(login(gamesHome)); view.nav('did-navigate-in-page',login(gamesHome)); view.nav('did-navigate-in-page',login(gamesHome)); view.ready()
  view.start(opaqueAuth); view.redirect(gamesHome); view.redirect(lock)
  view.entries=[gamesHome,lock];view.activeIndex=1;view.commit(lock);view.ready()
  tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[gamesHome])
  assert.ok(logs.includes('STARTUP_TRACE_START_OPAQUE_LOGIN'));assert.ok(logs.includes('STARTUP_DESTINATION_RETAINED'))
  assert.ok(!logs.includes('STARTUP_NAVIGATION_CHANGED'));assert.equal(logs.filter(x=>x==='GAME_RECOVERY_STARTED').length,1)
  view.redirect(lock);view.commit(lock);view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000)
  assert.deepEqual(view.loads,[gamesHome]);assert.equal(logs.filter(x=>x==='RETRY_LIMIT_REACHED').length,1)
})
for(const target of [gamesHome,game,artemis,dl]) test('1.1.1 ordinary committed login retains '+target,t=>{
  const {view,tick}=setup(t);committedLogin(view,target);view.nav('did-navigate-in-page',login(target)+'#update')
  view.start(opaqueAuth);view.commit(opaqueAuth);view.ready();view.start(login('ANOTHER_TOKEN'));completeDenial(view)
  const delay=target===dl?1000:250;tick(delay-1);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[target])
  view.redirect(lock);view.commit(lock);view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[target])
})
test('1.1.1 startup login can span multiple committed opaque documents',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.commit(opaqueAuth);view.ready()
  view.start('https://accounts.dmm.com/service/login/');view.commit('https://accounts.dmm.com/service/login/');view.ready()
  view.entries=[login(gamesHome),opaqueAuth,lock];view.activeIndex=2;completeDenial(view);tick(250);assert.deepEqual(view.loads,[gamesHome])
})
test('1.1.1 explicit login same-document query update and ready retain anchor',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);const updated=login(gamesHome)+'?test=PRIVATE#hash';view.nav('did-navigate-in-page',updated);view.url=updated;view.ready();view.start(opaqueAuth);completeDenial(view);tick(250);assert.deepEqual(view.loads,[gamesHome])
})
test('1.1.1 ordinary initial login commit with no start can anchor',t=>{
  const {view,tick}=setup(t);view.commit(login(gamesHome));view.ready();view.start(opaqueAuth);completeDenial(view);tick(250);assert.deepEqual(view.loads,[gamesHome])
})
test('1.1.1 ordinary ready-only initial explicit login can anchor',t=>{
  const {view,tick}=setup(t);view.url=login(gamesHome);view.ready();view.start(opaqueAuth);completeDenial(view);tick(250);assert.deepEqual(view.loads,[gamesHome])
})
test('1.1.1 ready during matching login start can preserve ordinary evidence',t=>{
  const {view,tick}=setup(t);view.start(login(game));view.url=login(game);view.ready();view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[game])
})
test('1.1.1 login TTL not renewed by repeated opaque starts, redirects, commits or updates',t=>{
  const {view,tick}=setup(t);committedLogin(view);tick(899000);view.start(opaqueAuth);view.redirect(login('SECOND_TOKEN'));view.commit(opaqueAuth);view.ready();view.nav('did-navigate-in-page',opaqueAuth+'#update');tick(1000);view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 explicit same-document login update does not renew original TTL',t=>{
  const {view,tick}=setup(t);committedLogin(view);tick(899999);view.nav('did-navigate-in-page',login(gamesHome)+'#update');tick(1);view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 independently observed ordinary login can outlive startup deadline',t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),startup);committedLogin(view,kanFrame);tick(60001);view.start(opaqueAuth);view.commit(opaqueAuth);view.ready();completeDenial(view);tick(250);assert.deepEqual(view.loads,[kanFrame]);assert.ok(!logs.includes('STARTUP_DESTINATION_RECOVERED'))
})
test('1.1.1 startup-only redirect anchor cannot outlive startup deadline',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);view.redirect(login(gamesHome));view.redirect(opaqueAuth);tick(60001);view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 ordinary opaque history accepted only with live anchor',t=>{
  const {view,tick}=setup(t,historyView([''],0,true));committedLogin(view);view.start(opaqueAuth);view.commit(opaqueAuth);view.ready();view.entries=[opaqueAuth,lock];view.activeIndex=1;completeDenial(view);tick(250);assert.deepEqual(view.loads,[gamesHome])
})
test('1.1.1 opaque history alone cannot establish a startup destination',t=>{
  const {view,tick}=setup(t,historyView([opaqueAuth,lock]),gamesStartup);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 ordinary anchor respects history conflict at timer',t=>{
  const {view,tick}=setup(t,historyView([''],0,true));committedLogin(view);view.start(opaqueAuth);view.entries=[opaqueAuth,lock];view.activeIndex=1;completeDenial(view);view.entries=[dl,lock];tick(250);assert.deepEqual(view.loads,[])
})
test('1.1.1 ordinary anchor rejects forward history entries',t=>{
  const {view,tick}=setup(t,historyView([''],0,true));committedLogin(view);view.start(opaqueAuth);view.entries=[opaqueAuth,lock,dl];view.activeIndex=1;completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
for(const bad of ['https://example.org/',login('https://example.org/'),login('https://accounts.dmm.com/'),login('https://play.games.dmm.com/game/kancolle?private=yes'),'https://accounts.dmm.com/service/logout/','https://accounts.dmm.com/service/age-check/','https://accounts.dmm.com.evil.test/service/login/','https://accounts.dmm.co.jp/service/login/','http://accounts.dmm.com/service/login/','https://accounts.dmm.com:444/service/login/']) test('1.1.1 rejects unverified transit '+bad,t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.redirect(bad);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 ordinary anchor rejects conflicting redirect after opaque transit',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(opaqueAuth);view.redirect(dl);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 explicit conflicting new top-level destination uses only new target',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.start(dl);completeDenial(view);tick(1000);assert.deepEqual(view.loads,[dl])
})
test('1.1.1 completed matching public page ends anchored startup and ordinary login context',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.redirect(gamesHome);view.commit(gamesHome);view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 genuine failure cancels anchored login, including delayed commit of old login',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.emit('did-fail-load',{isMainFrame:true,errorCode:-105,validatedURL:opaqueAuth});view.commit(login(gamesHome));view.ready();view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 guest replacement cannot inherit old login anchor',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.id=2;view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 unload cancels anchored delayed recovery',t=>{
  const {view,tick,service}=setup(t);committedLogin(view);view.start(opaqueAuth);completeDenial(view);service.stop();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 ordinary denial reload does not renew ready deadline',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(opaqueAuth);view.redirect(lock);view.commit(lock);tick(9500);view.start(lock);view.commit(lock);tick(500);view.ready();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 startup denial ready deadline cannot be renewed by fallback',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.redirect(lock);view.commit(lock);tick(10000);view.ready();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 opaque flow remains spent through duplicate readiness and denial query/fragment changes',t=>{
  const {view,tick,logs}=setup(t);committedLogin(view);view.start(opaqueAuth);completeDenial(view);view.ready();tick(250);view.redirect(lock);view.commit(lock);view.ready();view.nav('did-navigate-in-page',lock+'#hash');view.url=lock+'?private=yes';view.ready();view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[gamesHome]);assert.equal(logs.filter(x=>x==='GAME_RECOVERY_STARTED').length,1)
})
test('1.1.1 completed external document cancels ordinary anchor even with missed commit',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(opaqueAuth);view.url='https://example.org/';view.ready();view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 completed public document cancels ordinary anchor even with missed commit',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(opaqueAuth);view.url=gamesHome;view.ready();view.start(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 conflicting same-document explicit login does not replace anchor',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.nav('did-navigate-in-page',login(dl)+'#different');view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('1.1.1 startup and ordinary evidence share retry budget after denial ready',t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),gamesStartup);committedLogin(view);view.start(opaqueAuth);view.redirect(lock);view.commit(lock);view.ready();view.ready();tick(250);assert.deepEqual(view.loads,[gamesHome]);view.redirect(lock);view.commit(lock);view.ready();view.nav('did-navigate-in-page',lock+'#fragment');tick(60001);view.start(opaqueAuth);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[gamesHome]);assert.equal(logs.filter(x=>x==='GAME_RECOVERY_STARTED').length,1)
})


// RC4: no password endpoint or opaque token allowlist.
for (const route of [
  'https://accounts.dmm.com/service/login',
  'https://accounts.dmm.com/service/login/password/authenticate',
  'https://accounts.dmm.com/service/login/password/fictional-next-step?test=PRIVATE#update',
  'https://accounts.dmm.com/service/login/password/=/path=FICTIONAL%25VALUE/channel=games',
  'https://accounts.dmm.com/service/login/another/fictional/path?state=OPAQUE',
  login('PRIVATE_TOKEN')+'/path=SECOND'
]) test('RC4 arbitrary login subroute retains existing target: '+route.split('?')[0],t=>{
  const {view,tick,logs}=setup(t,historyView([''],0,true),gamesStartup)
  view.commit(login(gamesHome));view.nav('did-navigate-in-page',login(gamesHome));view.nav('did-navigate-in-page',login(gamesHome));view.ready()
  view.start(route);view.redirect(gamesHome);view.redirect(lock)
  view.entries=[gamesHome,lock];view.activeIndex=1;view.commit(lock);view.ready()
  tick(249);assert.deepEqual(view.loads,[]);tick(1);assert.deepEqual(view.loads,[gamesHome])
  assert.ok(logs.includes('STARTUP_DESTINATION_RETAINED'));assert.ok(!logs.includes('STARTUP_NAVIGATION_CHANGED'))
  assert.ok(logs.every(x=>/^[A-Z_]+$/.test(x)))
  view.redirect(lock);view.commit(lock);view.ready();tick(2000);assert.deepEqual(view.loads,[gamesHome])
})
for(const route of ['https://accounts.dmm.com/service/login/password/fictional?token=PRIVATE','https://accounts.dmm.com/service/login']) test('RC4 transit without anchor creates no destination',t=>{
  const {view,tick}=setup(t,historyView([''],0,true),gamesStartup);view.start(route);view.redirect(gamesHome);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
for(const route of ['https://accounts.dmm.com/service/login-extra','https://accounts.dmm.com/service/login/../logout','https://accounts.dmm.com/service/login%2Fpassword','https://user@accounts.dmm.com/service/login','https://accounts.dmm.com./service/login','https://accounts.dmm.com/service/login/../../account']) test('RC4 excludes unrelated or ambiguous account route '+route,t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(route);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('RC4 public target retains original 60 second budget through neutral transit',t=>{
  const {view,tick}=setup(t);view.start(game);tick(59900);view.redirect(opaqueAuth);view.commit(opaqueAuth);view.ready();tick(100);completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('RC4 public target followed by neutral transit and direct denial needs no explicit login metadata',t=>{
  const {view,tick}=setup(t);view.start(game);view.redirect(opaqueAuth);view.commit(opaqueAuth);view.ready();view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[game])
})
test('RC4 ordinary observed login commit after public start retains its own destination',t=>{
  const {view,tick}=setup(t);view.start(game);view.commit(login(artemis));view.ready();view.start(opaqueAuth);completeDenial(view);tick(250);assert.deepEqual(view.loads,[artemis])
})
test('RC4 invalid explicit login target is not neutral transit',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(login('https://example.org/'));completeDenial(view);tick(2000);assert.deepEqual(view.loads,[])
})
test('RC4 ordinary anchor survives matching public redirect and new denial start',t=>{
  const {view,tick}=setup(t);committedLogin(view);view.start(opaqueAuth);view.redirect(gamesHome);view.start(lock);view.commit(lock);view.ready();tick(250);assert.deepEqual(view.loads,[gamesHome])
})

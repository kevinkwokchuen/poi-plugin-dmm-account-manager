'use strict'
const {test}=require('node:test'), assert=require('node:assert/strict')
const {EventEmitter}=require('node:events'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path')
const mainCode=fs.readFileSync(path.join(__dirname,'../coexistence/witness.cjs'),'utf8')
const clientCode=fs.readFileSync(path.join(__dirname,'../coexistence/witness-client.cjs'),'utf8')
const C=require('../coexistence/compatibility.cjs')
function fixture(){
  const ipcMain=new EventEmitter(), wc=new EventEmitter()
  wc.isDestroyed=()=>false; wc.mainFrame={}
  const main=vm.createContext({global:null}); main.global=main
  main.mainWindow={isDestroyed:()=>false,webContents:wc}
  function load(ctx,code,imports){
    ctx.module={exports:{}};ctx.require=name=>Object.hasOwn(imports,name)?imports[name]:require(name)
    vm.runInContext('(function(require,module){'+code+'\n})',ctx)(ctx.require,ctx.module);return ctx.module.exports
  }
  function mainModule(){return load(main,mainCode,{electron:{ipcMain}})}
  const requests=[];let sender=wc,frame=wc.mainFrame, hook=null
  const renderer=()=>vm.createContext({})
  let realm=renderer()
  const host={isMain:true}
  function client(){
    return load(realm,clientCode,{electron:{ipcRenderer:{sendSync(ch,m){
      requests.push(m.op)
      const e={sender,senderFrame:frame};ipcMain.emit(ch,e,m)
      return hook?hook(m,e.returnValue):e.returnValue
    }}},'@electron/remote':{require(){return mainModule()}}})
  }
  function begin(role,solo=true,config='configuration'){
    return client().begin({host,installation:{self:{kind:'reviewed',role,canonicalPath:path.resolve('/fixture',role)},peer:{kind:solo?'absent':'reviewed'},configurationKey:config}})
  }
  const stopped=(role,token,patch={})=>({records:{[role]:{token,phase:'stopped',retired:true}},owner:null,uncertain:false,restartRequired:false,...patch})
  return {begin,host,wc,ipcMain,requests,stopped,client,mainModule,replaceRenderer(){realm=renderer()},sender(v,f){sender=v;frame=f},hook(fn){hook=fn}}
}
test('standalone activation, publication, confirmed retirement, fresh same-role activation; stale client is inert',()=>{
  const f=fixture(), a=f.begin('RR')
  assert.ok(a);assert.equal(a.check(),true);assert.equal(a.publish('r1'),true);assert.equal(a.check(),true)
  assert.equal(a.retire(f.stopped('RR','r1'),true),true)
  const b=f.begin('RR');assert.ok(b);assert.equal(b.publish('r2'),true)
  const n=f.requests.length;assert.equal(a.check(),false);assert.equal(a.hold(),false);assert.equal(f.requests.length,n)
  assert.equal(b.check(),true);assert.equal(f.ipcMain.eventNames().length,1)
})
for(const first of ['AM','RR'])test('paired registration, peer-token check and restart on retirement: '+first,()=>{
  const f=fixture(), second=C.other(first), a=f.begin(first,false), b=f.begin(second,false)
  assert.ok(a&&b);assert.equal(a.publish(first),true);assert.equal(b.publish(second),true)
  assert.equal(a.check(second),true);assert.equal(b.check(first),true)
  assert.equal(a.retire(f.stopped(first,first),true),true)
  assert.equal(b.check(),false);assert.equal(f.begin(first,false),null)
})
test('duplicate begin without retirement holds both cached and recreated client',()=>{
  const f=fixture(), a=f.begin('AM');assert.ok(a);assert.equal(a.publish('t'),true)
  assert.equal(f.begin('AM'),null);assert.equal(a.check(),false)
  f.replaceRenderer();assert.equal(f.begin('AM'),null)
})
test('changed installation configuration on clean re-enable is held',()=>{
  const f=fixture(),a=f.begin('RR');a.publish('r')
  assert.equal(a.retire(f.stopped('RR','r'),true),true)
  assert.equal(f.begin('RR',true,'new configuration'),null)
})
test('retirement requires exact coordinator tombstone and confirmed cleanup',()=>{
  for(const [snapshot,confirmed] of [[{owner:{role:'RR'}},true],[{restartRequired:true},true],[{uncertain:true},true],[{},false]]){
    const f=fixture(), a=f.begin('RR');a.publish('r')
    assert.equal(a.retire(f.stopped('RR','r',snapshot),confirmed),false)
    assert.equal(a.check(),false);assert.equal(f.begin('RR'),null)
  }
  const f=fixture(),a=f.begin('RR');a.publish('r');assert.equal(a.retire(f.stopped('RR','wrong'),true),false)
})
test('lost check response latches shared renderer without mutating IPC',()=>{
  const f=fixture(),a=f.begin('AM',false),b=f.begin('RR',false);a.publish('a');b.publish('r')
  f.hook((m,r)=>m.op==='check'?undefined:r)
  const n=f.requests.length;assert.equal(a.check('r'),false);assert.equal(b.check('a'),false)
  assert.deepEqual(f.requests.slice(n),['check']);assert.equal(f.begin('AM',false),null)
})
test('lost publication response holds main process',()=>{
  const f=fixture(),a=f.begin('AM');f.hook((m,r)=>m.op==='publish'?undefined:r)
  assert.equal(a.publish('a'),false);assert.equal(f.requests.at(-1),'hold')
  f.hook(null);f.replaceRenderer();assert.equal(f.begin('AM'),null)
})
for(const event of ['render-process-gone','destroyed','did-start-navigation'])test('main continuity survives renderer loss: '+event,()=>{
  const f=fixture(),a=f.begin('RR');a.publish('r')
  f.wc.emit(event,{isMainFrame:true,isSameDocument:false})
  f.replaceRenderer();assert.equal(f.begin('RR'),null);assert.equal(a.check(),false)
})
test('subframe and detached sender cannot establish activation',()=>{
  for(const frame of [{},{detached:true}]){
    const f=fixture();f.sender(f.wc,frame);assert.equal(f.begin('RR'),null)
  }
  const f=fixture();f.sender({},f.wc.mainFrame);assert.equal(f.begin('RR'),null)
})
test('host guard and same-document navigation do not create spurious hold',()=>{
  const f=fixture();f.host.isMain=false;assert.equal(f.begin('RR'),null);assert.equal(f.requests.length,0)
  f.host.isMain=true;const a=f.begin('RR');a.publish('r')
  f.wc.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});assert.equal(a.check(),true)
  f.wc.emit('did-start-navigation',{isMainFrame:false,isSameDocument:false});assert.equal(a.check(),true)
  f.host.isSafeMode=true;assert.equal(a.check(),false)
})
test('main endpoint removal blocks continuation; install never repairs it',()=>{
  const f=fixture(),a=f.begin('RR');a.publish('r')
  f.ipcMain.removeAllListeners();assert.equal(f.mainModule().install(),false);assert.equal(a.check(),false)
})
test('cooperative peer token mismatch vetoes authorization',()=>{
  const f=fixture(),a=f.begin('AM',false),b=f.begin('RR',false);a.publish('a');b.publish('r')
  assert.equal(a.check('wrong'),false);assert.equal(b.check(),false)
})

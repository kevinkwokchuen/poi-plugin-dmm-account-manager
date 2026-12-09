'use strict'
const fs = require('node:fs'), assert=require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const C = require('../../coexistence/compatibility.cjs')
const {AM,RR} = C
const {getCoordinator} = require('../../coexistence/coordination.cjs')
const {createIntegratedRedirect} = require('../../region-redirect/integration.cjs')
const ROOT = path.resolve(__dirname,'../..')
const PEER = process.env.RR_CANDIDATE_ROOT
function copyPackage(src,dest) {
  fs.mkdirSync(dest,{recursive:true});fs.copyFileSync(path.join(src,'package.json'),path.join(dest,'package.json'))
}
function setup(t, {rr = true, disabled = false, serviceBehavior = {}, initialRows = []} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'am-s33-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const host = {isMain:true,POI_VERSION:'12.0.1',PLUGIN_PATH:path.join(root,'plugins'),PLUGIN_EXTRA_PATH:path.join(root,'extra')}
  fs.mkdirSync(path.join(host.PLUGIN_EXTRA_PATH,'node_modules'),{recursive:true})
  const selfRoot=path.join(host.PLUGIN_PATH,'node_modules',AM), rrRoot=path.join(host.PLUGIN_PATH,'node_modules',RR)
  copyPackage(ROOT,selfRoot)
  function installPeer(){
    if(PEER)copyPackage(PEER,rrRoot)
    else {const r=C.ROLES.RR;fs.mkdirSync(rrRoot,{recursive:true});fs.writeFileSync(path.join(rrRoot,'package.json'),JSON.stringify({name:r.name,version:r.version,main:r.main,poiPlugin:{[r.marker]:C.PROTOCOL}}))}
  }
  if(rr)installPeer()
  const prepare=()=>C.prepare({host,role:'AM',root:selfRoot,version:C.ROLES.AM.version})
  const selfAtLoad=prepare().self, rrVersion=C.ROLES.RR.version, rrBuild=`cooperative-v1:RR:${rrVersion}`
  const observePeer=()=>C.discover(host).RR
  let peerToken=null, witnessAvailable=true
  let rows = initialRows, enables = {[AM]:true,[RR]:!disabled}, listener = null, initialListener = null
  const jobs = [], timers = new Map(), counts={construct:0,start:0,stop:0,startup:0,dispatch:0}, lines=[]
  let nextTimer=0, timerCallback=null, rawLog=null, service
  const coordinator = getCoordinator(host)
  const flush = () => { let n=0; while(jobs.length) { if (++n>100) throw Error('reconciliation loop'); jobs.shift()() } }
  function row(enabled = enables[RR], additional = {}) { return {packageName:RR,id:RR,version:rrVersion,pluginPath:rrRoot,isInstalled:true,dmmAccountManagerCoexistence:1,enabled,...additional} }
  function amRow(additional = {}) {return {packageName:AM,id:AM,version:selfAtLoad.version,pluginPath:selfRoot,isInstalled:true,dmmRegionRedirectCoexistence:1,enabled:enables[AM],isRead:true,...additional}}
  function adapterOptions() {
    const installation=prepare()
    return {selfRoot,selfAtLoad:installation?.self,verifyOwn:()=>witnessAvailable && !!installation,onRegistered:()=>true,observeSelf:()=>installation?.self,observePeer:()=>installation?.peer??{kind:'unverified'},verifyEligibility:v=>witnessAvailable && (v.peer==='absent'||v.peerToken===peerToken),readPlugins:()=>rows,readEnabled:n=>enables[n],schedule:cb=>jobs.push(cb),subscribe:cb=>{listener=cb;return()=>{listener=null}},sink:{warn:x=>lines.push(x),info:x=>lines.push(x)},
      startup:()=>{counts.startup++;serviceBehavior.onStartup?.();return{}},setTimer:(cb,delay)=>{const id=++nextTimer;timerCallback=cb;timers.set(id,cb);return id},clearTimer:id=>timers.delete(id),
      makeService:options=>{
        counts.construct++; rawLog=options.log; serviceBehavior.onConstruct?.()
        if(serviceBehavior.constructThrows)throw Error('synthetic')
        let timer=null,active=false
        return {start(){counts.start++;active=true; if(serviceBehavior.startThrows)throw Error('synthetic'); if(serviceBehavior.discoveryFault)options.log('WEBVIEW_DISCOVERY_FAILED'); if(serviceBehavior.initFailed)options.log('SERVICE_INIT_FAILED'); if(!serviceBehavior.noStartSignal)options.log('SERVICE_ENABLED'); timer=options.setTimer(()=>counts.dispatch++,250)},
          stop(){counts.stop++; serviceBehavior.onStop?.(); if(!active)return;active=false;if(serviceBehavior.stopThrows)throw Error('synthetic'); if(timer!==null)options.clearTimer(timer); if(!serviceBehavior.noStopSignal)options.log('SERVICE_DISABLED')}}
      }}
  }
  function createAdapter(overrides={}) {
    const adapter=createIntegratedRedirect(host,{...adapterOptions(),...overrides});t.after(()=>adapter.stop());return adapter
  }
  function registerPeer({phase='suppressed'}={}) {
    const p=C.prepare({host,role:'RR',root:rrRoot,version:rrVersion});assert(p)
    const tok=coordinator.register(p.self,op=>({kind:op==='register'?'identity-verified':op==='inactive'?'inactive':op==='initialized'?'initialized':op==='release'?'cleaned':'eligible',peer:'absent'}));peerToken=tok
    if (!tok) throw Error('peer registration rejected')
    if (phase!=='waiting' && !coordinator.update(tok,{phase,intent:'none',reason:'PEER_PREFERRED'})) throw Error('peer phase rejected')
    return tok
  }
  const lazy={start(){if(!service)service=createAdapter();service.start()},stop(){service?.stop()},getStatus(){return service?.getStatus()}}
  return {host,selfRoot,selfAtLoad,rrRoot,installPeer,coordinator,counts,lines,service:lazy,createAdapter,adapterOptions,registerPeer,flush,row,amRow,
    setWitness:v=>{witnessAvailable=v}, setLegacy:()=>{const p=path.join(rrRoot,'package.json'),m=JSON.parse(fs.readFileSync(p));m.version='1.1.2';fs.writeFileSync(p,JSON.stringify(m))},
    setRows:v=>{rows=v;listener?.()},setEnabled:(n,v)=>{enables[n]=v;listener?.()},notify:()=>listener?.(),initialized:()=>{const f=initialListener;initialListener=null;f?.()},fire:()=>{for(const [id,cb] of [...timers]){timers.delete(id);cb()}},staleTimer:()=>timerCallback?.(),log:code=>rawLog?.(code),peer:observePeer,snapshot:()=>coordinator.readSnapshot()}
}
module.exports={setup,AM,RR,copyPackage}

'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {setup,AM,RR}=require('./test-support.cjs')
const locate=(host)=>require('../../coexistence/compatibility.cjs').discover(host).RR
const {createIntegratedRedirect}=require('../../region-redirect/integration.cjs')
test('AM R3: synchronous unload in subscribe disposes returned handle',t=>{
 const h=setup(t,{rr:false});let adapter,off=0,constructed=0
 adapter=createIntegratedRedirect(h.host,{...h.adapterOptions(),readPlugins:()=>[],readEnabled:()=>true,subscribe:()=>{adapter.stop();return()=>off++},schedule:()=>{},makeService:()=>{constructed++;throw Error('must not construct')},sink:{warn(){},info(){}}})
 t.after(()=>adapter.stop());adapter.start();assert.equal(constructed,0);assert.equal(h.snapshot().records.AM.retired,true);assert.equal(off,1)
})
test('AM R3: Darwin wildcard policy does not miss uppercase prefix alias (simulated platform, Linux fs)',t=>{
 const h=setup(t,{rr:false}),dir=path.join(h.host.PLUGIN_EXTRA_PATH,'node_modules','POI-PLUGIN-alias');fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:RR}));const original=Object.getOwnPropertyDescriptor(process,'platform');try{Object.defineProperty(process,'platform',{...original,value:'darwin'});assert.notEqual(locate(h.host,RR).kind,'absent');assert.equal(h.peer().kind,'unverified')}finally{Object.defineProperty(process,'platform',original)}
})

// AM R4 additional activation boundaries. Synthetic subscriptions and scheduler;
// no claim that these are reproduced native poi event orderings.
function adapterFor(t,h,overrides={}) {
 const options={...h.adapterOptions(),readPlugins:()=>[],readEnabled:n=>n===AM,subscribe:()=>()=>{},schedule:()=>{},makeService:()=>{throw Error('must not construct')},sink:{warn(){},info(){}},...overrides}
 const adapter=createIntegratedRedirect(h.host,options);t.after(()=>adapter.stop());return adapter
}
test('AM R4: S1 removed initial subscription: ordinary subscription still disposes late handle',t=>{
 const h=setup(t,{disabled:true});let a,hostOff=0,initialOff=0,constructed=0
 a=adapterFor(t,h,{subscribe:()=>{a.stop();return()=>hostOff++},subscribeInitial:()=>{initialOff++;throw Error('obsolete subscription must not register')},makeService:()=>{constructed++;throw Error('must not construct')}})
 a.start();assert.equal(hostOff,1);assert.equal(initialOff,0);assert.equal(constructed,0);assert.equal(h.snapshot().records.AM.retired,true);assert.equal(h.snapshot().owner,null)
})
test('AM R4: nested start during registration and late disposal cannot replace activation',t=>{
 const h=setup(t,{rr:false});let a,subscribes=0,off=0
 a=adapterFor(t,h,{subscribe:()=>{subscribes++;a.stop();a.start();return()=>{off++;a.start()}}})
 a.start();assert.equal(subscribes,1);assert.equal(off,1);assert.equal(h.snapshot().records.AM.retired,true);assert.equal(h.snapshot().owner,null)
})
test('AM R4: nested start from normal subscription cleanup is deferred until explicit reactivation',t=>{
 const h=setup(t,{rr:false});let a,subscribes=0,off=0,starts=0
 a=adapterFor(t,h,{subscribe:()=>{subscribes++;return()=>{off++;a.start()}},makeService:o=>({start(){starts++;o.log('SERVICE_ENABLED')},stop(){o.log('SERVICE_DISABLED')}})})
 a.start();assert.equal(starts,1);a.stop();assert.equal(subscribes,1);assert.equal(off,1);assert.equal(h.snapshot().records.AM.retired,true);a.start();assert.equal(starts,1);assert.equal(subscribes,1);a=adapterFor(t,h,{subscribe:()=>{subscribes++;return()=>{off++;a.start()}},makeService:o=>({start(){starts++;o.log('SERVICE_ENABLED')},stop(){o.log('SERVICE_DISABLED')}})});a.start();assert.equal(starts,2);assert.equal(subscribes,2);a.stop();assert.equal(off,2)
})
test('AM R4: stale host callback cannot schedule new activation work',t=>{
 const h=setup(t,{rr:false});let a,callbacks=[],jobs=[]
 a=adapterFor(t,h,{subscribe:cb=>{callbacks.push(cb);return()=>{}},schedule:cb=>jobs.push(cb),makeService:o=>({start(){o.log('SERVICE_ENABLED')},stop(){o.log('SERVICE_DISABLED')}})})
 a.start();a.stop();a=adapterFor(t,h,{subscribe:cb=>{callbacks.push(cb);return()=>{}},schedule:cb=>jobs.push(cb),makeService:o=>({start(){o.log('SERVICE_ENABLED')},stop(){o.log('SERVICE_DISABLED')}})});a.start();const n=jobs.length;callbacks[0]();assert.equal(jobs.length,n);while(jobs.length)jobs.shift()();callbacks[1]();assert.equal(jobs.length,1)
})
test('AM R4: synchronous scheduler cannot construct before subscription registration returns',t=>{
 const h=setup(t,{rr:false});let during=false,constructed=0
 const a=adapterFor(t,h,{subscribe:cb=>{during=true;cb();assert.equal(constructed,0);during=false;return()=>{}},schedule:cb=>cb(),makeService:o=>{assert.equal(during,false);constructed++;return{start(){o.log('SERVICE_ENABLED')},stop(){o.log('SERVICE_DISABLED')}}}})
 a.start();assert.equal(constructed,1);assert.equal(h.snapshot().dispatchValid,true)
})
test('AM R4: missing cleanup handle prevents recovery construction',t=>{
 const h=setup(t,{rr:false});let constructed=0;const a=adapterFor(t,h,{subscribe:()=>undefined,makeService:()=>{constructed++;throw Error('must not construct')}})
 a.start();assert.equal(constructed,0);assert.equal(h.snapshot().owner,null);assert.equal(h.snapshot().records.AM.retired,true)
})

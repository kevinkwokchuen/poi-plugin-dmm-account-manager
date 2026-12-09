'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const C = require('../coexistence/compatibility.cjs')
const { ROLES:R } = C
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'poi-compat-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const host = {isMain:true,PLUGIN_PATH:path.join(root,'one'),PLUGIN_EXTRA_PATH:path.join(root,'two')}
  for(const p of [host.PLUGIN_PATH,host.PLUGIN_EXTRA_PATH]) fs.mkdirSync(path.join(p,'node_modules'),{recursive:true})
  function add(role, {base=host.PLUGIN_PATH, name=R[role].name, patch={}} = {}) {
    const r = R[role], dir = path.join(base,'node_modules',name)
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:r.name,version:r.version,main:r.main,poiPlugin:{[r.marker]:1},...patch}))
    return dir
  }
  const prepare=(role,root,version=R[role].version)=>C.prepare({host,role,root,version})
  return {host,add,prepare}
}
const row = id => ({packageName:id.packageName,id:id.packageName,version:id.version,pluginPath:id.canonicalPath,[R[id.role].marker]:1,isInstalled:true,enabled:true})
test('solo in either root; own identity does not require a peer registration',t=>{
  const f=fixture(t), root=f.add('AM',{base:f.host.PLUGIN_EXTRA_PATH}), a=f.prepare('AM',root)
  assert.equal(a.self.kind,'reviewed'); assert.equal(a.peer.kind,'absent'); assert.equal(a.self.protocol,1)
  fs.rmSync(root,{recursive:true}); const rr=f.add('RR'), b=f.prepare('RR',rr)
  assert.equal(b.self.kind,'reviewed'); assert.equal(b.peer.kind,'absent')
})
test('explicit pair produces the same session configuration key in both roles',t=>{
  const f=fixture(t), a=f.prepare('AM',f.add('AM')), b=f.prepare('RR',f.add('RR'))
  const am=f.prepare('AM',a.self.canonicalPath)
  assert.equal(am.configurationKey,b.configurationKey); assert.equal(am.peer.buildId,b.self.buildId)
  assert.equal(b.peer.buildId,am.self.buildId); assert.ok(Object.isFrozen(am.self))
  assert.equal(a.peer.kind,'absent'); assert.notEqual(a.configurationKey,am.configurationKey)
})
test('old and unknown versions, wrong protocol or entry are incompatible',t=>{
  const f=fixture(t), root=f.add('AM')
  for(const patch of [{version:'1.1.2'},{version:'1.2.0-c2b-s3.2.1'},{version:'9.0.0'},{poiPlugin:{[R.RR.marker]:2}},{main:'other.js'}]) {
    f.add('RR',{patch}); assert.equal(f.prepare('AM',root).peer.kind,'unverified')
  }
})
test('duplicate, metadata alias and id collision block the affected role only',t=>{
  const f=fixture(t), a=f.add('AM'), rr=f.add('RR')
  const dup=f.add('RR',{base:f.host.PLUGIN_EXTRA_PATH}); assert.equal(f.prepare('AM',a).peer.kind,'unverified')
  fs.rmSync(dup,{recursive:true}); fs.rmSync(rr,{recursive:true})
  const alias=f.add('RR',{name:'poi-plugin-alias'}); assert.equal(f.prepare('AM',a).peer.kind,'unverified')
  fs.rmSync(alias,{recursive:true}); f.add('RR',{name:'poi-plugin-other',patch:{name:'poi-plugin-other',poiPlugin:{id:R.RR.name}}})
  assert.equal(f.prepare('AM',a).peer.kind,'unverified')
})
test('invalid roots, malformed manifests and manifest budget fail closed',t=>{
  const f=fixture(t), a=f.add('AM'), rr=f.add('RR'); const file=path.join(rr,'package.json')
  fs.writeFileSync(file,'{'); assert.equal(f.prepare('AM',a),null)
  fs.writeFileSync(file,' '.repeat(128*1024+1)); assert.equal(f.prepare('AM',a),null)
  fs.rmSync(rr,{recursive:true}); f.host.PLUGIN_EXTRA_PATH=f.host.PLUGIN_PATH; assert.equal(f.prepare('AM',a),null)
})
test('linked candidate and manifest do not establish an installation',t=>{
  const f=fixture(t), a=f.add('AM'), rr=f.add('RR'); const linked=path.join(f.host.PLUGIN_EXTRA_PATH,'node_modules',R.RR.name)
  fs.symlinkSync(rr,linked,'junction'); assert.equal(f.prepare('AM',a),null)
  fs.rmSync(linked,{recursive:true}); const p=path.join(rr,'package.json'); fs.renameSync(p,p+'.orig'); fs.symlinkSync(p+'.orig',p); assert.equal(f.prepare('AM',a),null)
})
test('non-main, safe mode, wrong root and wrong runtime version reject',t=>{
  const f=fixture(t), a=f.add('AM'); assert.equal(f.prepare('AM',a,'1.0.0'),null); assert.equal(f.prepare('AM',f.host.PLUGIN_PATH),null)
  f.host.isSafeMode=true; assert.equal(f.prepare('AM',a),null); f.host.isSafeMode=false; f.host.isMain=false; assert.equal(f.prepare('AM',a),null)
})
test('host rows: pending publication distinct from disabled, mismatch, and ambiguity',t=>{
  const f=fixture(t), a=f.add('AM'), id=f.prepare('AM',a).self, r=row(id)
  assert.equal(C.inspectRows([],id,'AM').kind,'missing'); assert.deepEqual(C.inspectRows([r],id,'AM'),{kind:'matched',enabled:true})
  assert.deepEqual(C.inspectRows([{...r,enabled:false}],id,'AM'),{kind:'matched',enabled:false})
  for(const patch of [{enabled:'true'},{version:'unknown'},{pluginPath:f.host.PLUGIN_EXTRA_PATH},{isUpdating:true},{isUninstalling:true},{linkedPlugin:'/linked'},{id:'alias'}]) assert.equal(C.inspectRows([{...r,...patch}],id,'AM').kind,'unverified')
  assert.equal(C.inspectRows([r,r],id,'AM').kind,'unverified'); assert.equal(C.inspectRows(null,id,'AM').kind,'unverified')
})
test('cooperative record matches the explicit role, version, path and token',t=>{
  const f=fixture(t), id=f.prepare('RR',f.add('RR')).self, r={...id,token:'one',retired:false}
  assert.equal(C.matchesRecord(r,id,'one'),true); assert.equal(C.matchesRecord(r,id,'two'),false)
  for(const patch of [{role:'AM'},{version:'old'},{buildId:'other'},{canonicalPath:f.host.PLUGIN_EXTRA_PATH},{retired:true}]) assert.equal(C.matchesRecord({...r,...patch},id),false)
})
test('activation discovery reads each manifest once and runtime helpers make zero filesystem calls',t=>{
  const f=fixture(t), a=f.add('AM'); f.add('RR');
  for(let i=0;i<50;i++) { const p=path.join(f.host.PLUGIN_PATH,'node_modules','poi-plugin-extra-'+i); fs.mkdirSync(p); fs.writeFileSync(path.join(p,'package.json'),JSON.stringify({name:path.basename(p),version:'1.0.0'})) }
  let opens=0; const old=fs.openSync; fs.openSync=(...args)=>{opens++;return old(...args)}; let activation
  try {activation=f.prepare('AM',a)} finally {fs.openSync=old}
  assert.ok(activation); assert.equal(opens,52)
  const keys=['openSync','realpathSync','lstatSync','statSync','opendirSync','readFileSync','readSync','fstatSync','readdirSync']; const prior=keys.map(k=>fs[k]); let calls=0
  try {for(const k of keys)fs[k]=()=>{calls++;throw Error('disk access')}
    for(let i=0;i<100;i++){const self=activation.observeSelf(), peer=activation.observePeer(); assert.equal(C.inspectRows([row(self)],self,'AM').enabled,true); assert.equal(C.matchesRecord({...peer,token:'x'},peer,'x'),true)}
    assert.equal(calls,0)
  } finally {keys.forEach((k,i)=>fs[k]=prior[i])}
})
test('late installation is outside the captured disk observation; re-enable discovery is fresh',t=>{
  const f=fixture(t), a=f.add('AM'), before=f.prepare('AM',a); f.add('RR'); assert.equal(before.observePeer().kind,'absent');
  const after=f.prepare('AM',a); assert.equal(after.peer.kind,'reviewed'); assert.notEqual(before.configurationKey,after.configurationKey)
  assert.equal(C.inspectRows([row(after.peer)],before.peer,'RR').kind,'unverified')
})
test('host monitor accepts pending publication then latches observed disappearance',t=>{
  const f=fixture(t), a=f.prepare('AM',f.add('AM')); let rows=[]
  const m=C.monitor({host:f.host,role:'AM',...a,readPlugins:()=>rows,readEnabled:()=>true})
  assert.equal(m.note(),true); rows=[row(a.self)]; assert.equal(m.note(),true)
  rows=[]; assert.equal(m.check(),false); assert.equal(m.note(),false)
  rows=[row(a.self)]; assert.equal(m.check(),false)
})
test('solo disable is cleanup-only and cannot return to enabled within same activation',t=>{
  const f=fixture(t), a=f.prepare('RR',f.add('RR')); let enabled=true
  const m=C.monitor({host:f.host,role:'RR',...a,readPlugins:()=>[{...row(a.self),enabled}],readEnabled:()=>enabled})
  assert.equal(m.note(),true); enabled=false; assert.equal(m.note(),true)
  enabled=true; assert.equal(m.note(),false); assert.equal(m.check(),false)
})
test('paired disable and transient host mismatch latch even if rows restored before reconciliation',t=>{
  const f=fixture(t), root=f.add('AM'); f.add('RR'); const a=f.prepare('AM',root); let rows=[row(a.self),row(a.peer)], rr=true
  const options={host:f.host,role:'AM',...a,readPlugins:()=>rows,readEnabled:name=>name===C.RR?rr:true}
  let m=C.monitor(options); assert.equal(m.note(),true); rr=false; assert.equal(m.note(),false); rr=true; assert.equal(m.check(),false)
  m=C.monitor(options); assert.equal(m.note(),true); rows=[row(a.self),{...row(a.peer),isUpdating:true}]; assert.equal(m.note(),false)
  rows=[row(a.self),row(a.peer)]; assert.equal(m.check(),false)
})

test('stable rejects exact Simple.1 peer in either role',t=>{
  for(const role of ['AM','RR']) {
    const f=fixture(t), other=role==='AM'?'RR':'AM', root=f.add(role);
    f.add(other,{patch:{version:R[other].version+'-c2b-simple.1'}});
    assert.equal(f.prepare(role,root).peer.kind,'unverified');
  }
})

test('stable rejects exact Simple.2 peer in either role',t=>{
  for(const role of ['AM','RR']) {
    const f=fixture(t), other=role==='AM'?'RR':'AM', root=f.add(role);
    f.add(other,{patch:{version:R[other].version+'-c2b-simple.2'}});
    assert.equal(f.prepare(role,root).peer.kind,'unverified');
  }
})

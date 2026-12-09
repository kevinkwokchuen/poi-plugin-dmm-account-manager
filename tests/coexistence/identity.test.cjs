'use strict'
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path')
const {setup,RR}=require('./test-support.cjs')
const C=require('../../coexistence/compatibility.cjs');const locate=(host)=>C.discover(host).RR
test('unique reviewed package produces deterministic identity fingerprint',t=>{const h=setup(t);const a=h.peer(),b=h.peer();assert.equal(a.kind,'reviewed');assert.equal(a.fingerprint,b.fingerprint);assert.equal(a.fingerprint,`cooperative-v1:RR:${C.ROLES.RR.version}`)})
test('legacy, unknown version or undeclared capability is never accepted by marker alone',t=>{const h=setup(t);for(const version of ['1.1.2','1.2.1']){const p=path.join(h.rrRoot,'package.json');const m=JSON.parse(fs.readFileSync(p));m.version=version;fs.writeFileSync(p,JSON.stringify(m));assert.equal(h.peer().kind,'unverified')}})
test('wrong main, marker or package id blocks cooperative identity',t=>{const h=setup(t);const p=path.join(h.rrRoot,'package.json');const original=JSON.parse(fs.readFileSync(p));for(const m of [{...original,main:'other.js'},{...original,poiPlugin:{}},{...original,poiPlugin:{...original.poiPlugin,id:'other'}}]){fs.writeFileSync(p,JSON.stringify(m));assert.equal(h.peer().kind,'unverified')}})
test('duplicates in both roots and invalid root fail closed',t=>{const h=setup(t);fs.mkdirSync(path.join(h.host.PLUGIN_EXTRA_PATH,'node_modules',RR),{recursive:true});assert.equal(h.peer().kind,'unverified');assert.equal(locate({...h.host,PLUGIN_PATH:'relative'},RR).kind,'unverified')})
test('oversized manifest is unverified',t=>{const h=setup(t);fs.writeFileSync(path.join(h.rrRoot,'package.json'),' '.repeat(130*1024));assert.equal(h.peer().kind,'unverified')})
test('symlink package is not positively absent (where symlinks available)',t=>{const h=setup(t);fs.rmSync(h.rrRoot,{recursive:true});const target=path.join(path.dirname(h.rrRoot),'synthetic-link-target');fs.mkdirSync(target);try{fs.symlinkSync(target,h.rrRoot,'junction')}catch(e){if(['EPERM','EACCES','ENOSYS'].includes(e.code)){t.skip('symlink unavailable');return}throw e}assert.equal(locate(h.host,RR).kind,'unverified');fs.rmSync(target,{recursive:true});assert.equal(locate(h.host,RR).kind,'unverified')})

// Production counterparts for the historical row/flag eligibility controls.
// Direct candidate adapter + common admission evidence; controlled RR publication.
const current = require('./test-support.cjs')
for(const patch of [{version:'other'},{pluginPath:'/wrong/path'},{isUpdating:true}])test('production: inconsistent peer row '+Object.keys(patch)[0]+' holds even if restored',t=>{
 const h=current.setup(t);h.registerPeer();h.setRows([h.amRow(),h.row(true,patch)]);h.service.start();h.flush();assert.equal(h.counts.construct,0);assert.equal(h.snapshot().owner,null);h.setRows([h.amRow(),h.row(true)]);h.flush();assert.equal(h.counts.construct,0)
})
test('production: disabled peer config or row cannot grant recovery under S1',t=>{
  const h=current.setup(t,{disabled:true});h.service.start();h.flush();assert.equal(h.snapshot().owner,null);h.setRows([h.amRow(),h.row(false)]);h.flush();assert.equal(h.counts.construct,0);assert.equal(h.snapshot().owner,null)
})

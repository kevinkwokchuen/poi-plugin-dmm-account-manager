// Actual CSON parsing and filesystem read-back using disposable dummy data.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const cson = require('cson')
const writer = require('../views/vault-writer.cjs')
const ns = 'poi-plugin-dmm-account-manager'
const key = ns + '.credentialVault'
const old = 'safeStorage:v1:ZHVtbXktb2xk'
const fresh = 'safeStorage:v1:ZHVtbXktbmV3'
function fixture(t, initial = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dam-disk-test-'))
  const previous = { ROOT: global.ROOT, EXROOT: global.EXROOT }
  global.ROOT = __dirname
  global.EXROOT = dir
  t.after(() => { Object.assign(global, previous); fs.rmSync(dir, { recursive: true, force: true }) })
  const file = path.join(dir, 'config.cson')
  const store = { [ns]: { ...initial }, 'poi-plugin-auto-login': { credentialVault: 'old-namespace' }, poi: { dummy: true } }
  let mode = 'normal', writes = 0
  function flush() { writes++; if (mode === 'normal') fs.writeFileSync(file, cson.stringify(store, undefined, 2)); else if (mode === 'partial') fs.writeFileSync(file, '"broken: [') }
  const config = { get: k => store[ns][k.slice(ns.length + 1)], set: (k,v) => {store[ns][k.slice(ns.length + 1)] = v;flush()}, delete: k => {delete store[ns][k.slice(ns.length + 1)];flush()} }
  flush()
  return { file, store, config, expected: { vault: initial.credentialVault, username: initial.username, password: initial.password }, setMode: v => {mode = v}, writes: () => writes, flush }
}
test('uses host CSON and verifies encrypted replacement without changing other namespaces', t => {
  const x = fixture(t, { credentialVault: old })
  assert.equal(writer.commit(x.config, x.expected, fresh), null)
  const disk = cson.parse(fs.readFileSync(x.file, 'utf8'))
  assert.equal(disk[ns].credentialVault, fresh)
  assert.equal(disk['poi-plugin-auto-login'].credentialVault, 'old-namespace')
  assert.equal(disk.poi.dummy, true)
})
test('host swallowing disk write failure is detected using actual file', t => {
  const x = fixture(t, { credentialVault: old }); x.setMode('skip')
  assert.equal(writer.commit(x.config,x.expected,fresh),'CONFIG_PERSIST_UNCONFIRMED')
  assert.equal(x.config.get(key),fresh)
  assert.equal(cson.parse(fs.readFileSync(x.file,'utf8'))[ns].credentialVault,old)
  const count=x.writes(); assert.equal(writer.commit(x.config,{vault:fresh},old),'CONFIG_DISK_UNVERIFIED');assert.equal(x.writes(),count)
})
test('partial write cannot be mistaken for success',t=>{
  const x=fixture(t,{credentialVault:old});x.setMode('partial');assert.equal(writer.commit(x.config,x.expected,fresh),'CONFIG_PERSIST_UNCONFIRMED');assert.equal(writer.verify(x.config,{vault:fresh}),'CONFIG_DISK_UNVERIFIED')
})
test('malformed config is not overwritten even when memory has no vault',t=>{
  const x=fixture(t);fs.writeFileSync(x.file,'not: [');const count=x.writes();assert.equal(writer.commit(x.config,x.expected,fresh),'CONFIG_DISK_UNVERIFIED');assert.equal(x.writes(),count)
})
test('missing config is accepted only with empty expected vault fields',t=>{
  const x=fixture(t);fs.unlinkSync(x.file);assert.equal(writer.commit(x.config,x.expected,fresh),null);fs.unlinkSync(x.file);assert.equal(writer.verify(x.config,{vault:fresh}),'CONFIG_DISK_UNVERIFIED')
})
test('legacy cleanup follows verified replacement and is itself verified',t=>{
  const x=fixture(t,{username:'dummy',password:'dummy-only'});assert.equal(writer.commit(x.config,x.expected,fresh),null);const disk=cson.parse(fs.readFileSync(x.file,'utf8'));assert.deepEqual(disk[ns],{credentialVault:fresh});assert.equal(writer.verify(x.config,{vault:fresh}),null)
})
test('unreadable path and wrong namespace shape fail closed',t=>{
  const x=fixture(t);fs.writeFileSync(x.file,cson.stringify({[ns]:'invalid'}));assert.equal(writer.verify(x.config,x.expected),'CONFIG_DISK_UNVERIFIED');fs.unlinkSync(x.file);fs.mkdirSync(x.file);assert.equal(writer.verify(x.config,x.expected),'CONFIG_DISK_UNVERIFIED')
})

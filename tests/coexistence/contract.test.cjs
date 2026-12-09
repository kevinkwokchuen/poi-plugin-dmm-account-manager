'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { getCoordinator, REGISTRY_KEY, PACKAGES } = require('../../coexistence/coordination.cjs')
const fixtures = require('./contract-fixtures.json')

function setup() {
  const host = {}, api = getCoordinator(host), tokens = {}, leases = {}, saved = {}, evidence = { AM: {}, RR: {} }
  const calls = []
  function verifier(role) {
    return (op, context) => {
      calls.push({ role, op })
      const e = evidence[role]
      if (e.throw) throw new Error('synthetic verifier failure')
      if (op === 'register') return { kind: e.verdict || 'identity-verified' }
      if (op === 'inactive') return { kind: e.verdict || 'inactive' }
      if (op === 'initialized') return { kind: e.verdict || 'initialized' }
      if (op === 'release') return { kind: e.verdict || 'cleaned' }
      const peer = e.peer || 'absent'
      if (peer === 'boolean') return true
      if (!['absent', 'inactive', 'legacy-blocked', 'suppressed'].includes(peer)) return { kind: 'hold' }
      const p = context.snapshot.records[role === 'AM' ? 'RR' : 'AM']
      return { kind: 'eligible', peer, peerToken: e.wrongToken ? 'wrong' : p?.token, peerBuildId: e.wrongBuild ? 'wrong' : p?.buildId,
        peerFingerprint: e.noFingerprint ? undefined : e.fingerprint ?? (['inactive', 'legacy-blocked'].includes(peer) ? `synthetic-reviewed-${peer}` : undefined) }
    }
  }
  function register(role, extra = {}) {
    const token = api.register({ role, packageName: PACKAGES[role], version: '0.0.0-test',
      canonicalPath: `/synthetic/${role}`, buildId: `${role}-fixture`, ...extra }, verifier(role))
    if (token) tokens[role] = token
    return token
  }
  function invariants(before, s) {
    assert.ok(s.generation >= before.generation)
    assert.ok(s.revision >= before.revision)
    for (const key of ['everClaimed', 'everAttemptedStart', 'coexistenceSeen', 'restartRequired', 'uncertain']) if (before[key]) assert.equal(s[key], true, `sticky ${key}`)
    const running = Object.values(s.records).filter(r => r?.phase === 'running')
    assert.ok(running.length <= 1)
    if (running.length) assert.equal(running[0].token, s.owner?.token)
    if (s.owner) assert.equal(s.records[s.owner.role].token, s.owner.token)
    if (s.dispatchValid) { assert.equal(running.length, 1); assert.equal(s.restartRequired, false); assert.equal(s.uncertain, false) }
    for (const r of Object.values(s.records)) if (r?.retired) assert.equal(r.phase, 'stopped')
  }
  function run(step) {
    const { action, role, expect } = step
    const before = api.readSnapshot()
    if (role) evidence[role] = { peer: evidence[role].peer, ...step }
    const e = role && evidence[role]
    if (role && !Object.hasOwn(step, 'peer')) e.peer = e.peer || 'absent'
    const token = step.saved ? saved[step.saved].token : tokens[role]
    const lease = step.saved ? saved[step.saved].lease : leases[role]
    let actual
    switch (action) {
      case 'register': actual = register(role); break
      case 'update': actual = api.update(token, step.patch, { fixture: true }); break
      case 'claim': actual = api.tryClaim(token, { fixture: true }); if (actual) leases[role] = actual; break
      case 'start': actual = api.markAttemptedStart(lease, { fixture: true }); if (actual) assert.equal(actual.allowStartupOptions, step.startup); break
      case 'running': actual = api.update(token, { phase: 'running' }, { fixture: true }); break
      case 'dispatch': actual = api.canDispatch(lease, { fixture: true }); break
      case 'invalidate': actual = api.invalidate(lease, step.reason); break
      case 'release': actual = api.release(lease, { fixture: true }); break
      case 'retire': actual = api.retire(token, { fixture: true }); break
      case 'hold': actual = api.hold(token); break
      case 'save': saved[step.name] = { token, lease }; break
      case 'check': {
        const s = api.readSnapshot()
        for (const [k, value] of Object.entries(step.state)) {
          const v = k === 'ownerRole' ? s.owner?.role ?? null : k.endsWith('Phase') ? s.records[k.slice(0, -5)]?.phase ?? null : s[k]
          assert.equal(v, value, k)
        }
        break
      }
      default: assert.fail(`unknown fixture action: ${action}`)
    }
    if (expect !== undefined) assert.equal(Boolean(actual), expect, `${action} ${role || ''}`)
    invariants(before, api.readSnapshot())
    assert.equal(getCoordinator(host), api, "valid coordinator remains attachable")
    return actual
  }
  return { host, api, run, evidence, calls, register, tokens, leases }
}

assert.equal(fixtures.schema, 1)
for (const fixture of fixtures.cases) test(`contract: ${fixture.id}`, () => {
  const h = setup()
  for (const [i, step] of fixture.steps.entries()) {
    try { h.run(step) } catch (e) { e.message = `step ${i + 1} (${step.action} ${step.role || ''}): ${e.message}`; throw e }
  }
})

test('separate require copies attach exactly the same immutable renderer registry', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poi-coexistence-'))
  try {
    const source = require.resolve('../../coexistence/coordination.cjs')
    const copy = path.join(tmp, 'coordination.cjs')
    fs.copyFileSync(source, copy)
    const a = {}, first = getCoordinator(a), second = require(copy).getCoordinator(a)
    assert.equal(first, second)
    assert.notEqual(first, getCoordinator({}))
    const d = Object.getOwnPropertyDescriptor(a, REGISTRY_KEY)
    assert.equal(d.configurable, false); assert.equal(d.writable, false); assert.equal(d.enumerable, false)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
})

test('malformed, inherited, incompatible or accessor registry is rejected without replacing it', () => {
  for (const value of [null, {}, Object.freeze({ protocol: 2 }), Object.freeze({ protocol: 1 })]) {
    const host = {}
    Object.defineProperty(host, REGISTRY_KEY, { value })
    assert.equal(getCoordinator(host), null)
    assert.equal(host[REGISTRY_KEY], value)
  }
  assert.equal(getCoordinator(Object.create({ [REGISTRY_KEY]: {} })), null)
  let reads = 0; const host = {}
  Object.defineProperty(host, REGISTRY_KEY, { get() { reads++; return {} } })
  assert.equal(getCoordinator(host), null); assert.equal(reads, 0)
  assert.equal(getCoordinator(Object.freeze({})), null)
})

test('structurally invalid snapshot is not accepted even with method names and correct protocol', () => {
  const h = setup(), host = {}, bad = Object.freeze({ ...h.api, readSnapshot: () => ({ ...h.api.readSnapshot(), owner: { role: 'RR', token: 'fake', generation: 0 } }) })
  Object.defineProperty(host, REGISTRY_KEY, { value: bad })
  assert.equal(getCoordinator(host), null)
})

test('snapshots, identity and leases are defensive frozen copies', () => {
  const h = setup(); h.run({ action: 'register', role: 'RR', expect: true }); h.run({ action: 'update', role: 'RR', patch: { intent: 'claim' }, expect: true }); h.run({ action: 'claim', role: 'RR', expect: true })
  const a = h.api.readSnapshot(), b = h.api.readSnapshot()
  assert.notEqual(a, b); assert.notEqual(a.records.RR, b.records.RR)
  assert.throws(() => { a.records.RR.phase = 'stopped' }, TypeError)
  assert.throws(() => { a.owner.token = 'forged' }, TypeError)
  assert.throws(() => { h.leases.RR.generation = 99 }, TypeError)
  assert.equal(h.api.readSnapshot().records.RR.phase, 'claiming')
})

test('reentrant mutations from verifiers are rejected, errors fail closed', () => {
  const h = setup(); let nested
  const token = h.api.register({ role: 'RR', packageName: PACKAGES.RR, version: '0.0.0-test', canonicalPath: '/synthetic/RR', buildId: 'RR-test' }, (op, c) => {
    if (op === 'register') { nested = h.api.update(c.token, { intent: 'claim' }); return { kind: 'identity-verified' } }
    throw new Error('synthetic')
  })
  assert.ok(token); assert.equal(nested, false)
  assert.equal(h.api.update(token, { intent: 'claim' }), true)
  assert.equal(h.api.tryClaim(token), null)
  assert.equal(h.api.readSnapshot().owner, null)
})

test('nested notifications queue, deduplicate no-op updates, isolate throwing listeners and unsubscribe', () => {
  const h = setup(); const token = h.register('RR'); let depth = 0, maxDepth = 0; const observed = []
  h.api.subscribe(() => { throw new Error('synthetic subscriber failure') })
  const off = h.api.subscribe(s => {
    depth++; maxDepth = Math.max(depth, maxDepth); observed.push(s.records.RR.intent)
    if (s.records.RR.intent === 'claim') h.api.update(token, { intent: 'none' })
    depth--
  })
  assert.equal(h.api.update(token, { intent: 'claim' }), true)
  assert.deepEqual(observed, ['claim', 'none']); assert.equal(maxDepth, 1)
  h.api.update(token, { intent: 'none' }); assert.equal(observed.length, 2)
  off(); h.api.update(token, { intent: 'claim' }); assert.equal(observed.length, 2)
})

test('notification invalidates claim before service construction, retiring lease still usable', () => {
  const h = setup(), token = h.register('RR'); h.api.update(token, { intent: 'claim' })
  const lease = h.api.tryClaim(token); assert.ok(lease)
  const off = h.api.subscribe(s => { if (s.everAttemptedStart && s.records.RR.phase === 'claiming') h.api.invalidate(lease, 'RESTART_REQUIRED') })
  assert.equal(h.api.markAttemptedStart(lease), null)
  assert.equal(h.api.readSnapshot().records.RR.phase, 'stopping')
  assert.ok(h.api.readSnapshot().generation > lease.generation)
  assert.equal(h.api.canDispatch(lease), false)
  h.evidence.RR.verdict = 'never-created'; assert.equal(h.api.release(lease), true)
  assert.equal(h.api.readSnapshot().restartRequired, true); off()
})

test('fresh renderer creates no sticky history, but helper cannot prove full host restart', () => {
  const h = setup(), token = h.register('RR'); h.api.hold(token)
  assert.equal(getCoordinator(h.host).readSnapshot().restartRequired, true)
  assert.equal(getCoordinator({}).readSnapshot().restartRequired, false)
})

test('identity fields cannot be overwritten and stale unknown token cannot hold', () => {
  const h = setup(), token = h.register('RR')
  assert.equal(h.api.update(token, { version: '2.0.0' }), false)
  assert.equal(h.api.hold('unknown'), false)
  assert.equal(h.api.readSnapshot().restartRequired, false)
  assert.equal(h.register('AM', { packageName: PACKAGES.RR }), null)
})

test('a released activation cannot reclaim: clean reload requires a fresh token', () => {
  const h = setup(), token = h.register('RR'); h.api.update(token, { intent: 'claim' })
  const lease = h.api.tryClaim(token); assert.ok(lease); assert.ok(h.api.markAttemptedStart(lease)); assert.ok(h.api.update(token, { phase: 'running' }))
  assert.ok(h.api.invalidate(lease, 'NONE')); assert.ok(h.api.release(lease)); h.api.update(token, { intent: 'claim' })
  assert.equal(h.api.tryClaim(token), null); assert.ok(h.api.retire(token))
  const fresh = h.register('RR'); assert.notEqual(fresh, token); h.api.update(fresh, { intent: 'claim' }); assert.ok(h.api.tryClaim(fresh))
})

test('peer uncertainty revokes owner, clean retiring owner can release but uncertainty survives', () => {
  const h = setup(), rr = h.register('RR'); h.api.update(rr, { phase: 'suppressed', intent: 'yield' })
  const am = h.register('AM'); h.api.update(am, { intent: 'claim' }); h.evidence.AM.peer = 'suppressed'
  const lease = h.api.tryClaim(am); assert.ok(lease); assert.ok(h.api.markAttemptedStart(lease)); assert.ok(h.api.update(am, { phase: 'running' }))
  assert.ok(h.api.update(rr, { phase: 'uncertain', reason: 'CLEANUP_FAILED' }))
  assert.equal(h.api.readSnapshot().records.AM.phase, 'stopping'); assert.equal(h.api.canDispatch(lease), false)
  assert.ok(h.api.release(lease)); assert.ok(h.api.retire(am))
  assert.equal(h.api.readSnapshot().owner, null); assert.equal(h.api.readSnapshot().uncertain, true)
  assert.equal(h.api.retire(rr), false)
})

test('malformed verifier result with throwing property fails closed', () => {
  const h = setup(); const token = h.api.register({ role: 'RR', packageName: PACKAGES.RR, version: '0.0.0-test', canonicalPath: '/synthetic/RR', buildId: 'RR-test' }, op => op === 'register' ? { kind: 'identity-verified' } : { get kind() { throw new Error('synthetic') } })
  assert.ok(token); h.api.update(token, { intent: 'claim' }); assert.equal(h.api.tryClaim(token), null)
})

// AM-C2A-01/02/03: focused R2 regressions in addition to all original cases.
function pairedClaim(phase = 'suppressed') {
  const h = setup(), rr = h.register('RR')
  assert.ok(h.api.update(rr, { phase, intent: phase === 'suppressed' ? 'yield' : 'none' }))
  const am = h.register('AM'); assert.ok(h.api.update(am, { intent: 'claim' }))
  h.evidence.AM.peer = phase === 'suppressed' ? 'suppressed' : 'inactive'
  const lease = h.api.tryClaim(am); assert.ok(lease)
  return { ...h, rr, am, lease }
}
function assertRetiring(h) {
  const s = h.api.readSnapshot()
  assert.deepEqual(s.owner, h.lease); assert.equal(s.records.AM.phase, 'stopping')
  assert.equal(s.dispatchValid, false); assert.equal(s.restartRequired, true)
  assert.ok(s.generation > h.lease.generation)
}
test('R2 AM-C2A-01: withdrawal during start notification revokes construction permission', () => {
  const h = pairedClaim(); let withdrew = false
  h.api.subscribe(s => {
    if (s.everAttemptedStart && !withdrew) { withdrew = true; h.api.update(h.rr, { phase: 'waiting', intent: 'none' }) }
  })
  assert.equal(h.api.markAttemptedStart(h.lease), null); assert.ok(withdrew)
  assertRetiring(h); assert.equal(h.api.readSnapshot().everAttemptedStart, true)
  h.evidence.AM.verdict = 'never-created'; assert.ok(h.api.release(h.lease)); assert.ok(h.api.readSnapshot().restartRequired)
})
test('R2 AM-C2A-01: replacement of inactive peer during start notification revokes construction', () => {
  const h = pairedClaim('stopped'); let changed = false, replacement = null
  h.api.subscribe(s => {
    if (s.everAttemptedStart && !changed) {
      changed = true; h.api.retire(h.rr); replacement = h.register('RR', { buildId: 'RR-replacement' }); h.api.update(replacement, { phase: 'stopped' })
    }
  })
  assert.equal(h.api.markAttemptedStart(h.lease), null); assert.ok(replacement); assertRetiring(h)
  assert.notEqual(replacement, h.rr); assert.ok(h.api.readSnapshot().everAttemptedStart)
})
test('R2 AM-C2A-01: fresh start verifier evidence is rechecked after notification without success notification gap', () => {
  const h = pairedClaim(); let count = 0
  h.api.subscribe(s => { if (s.everAttemptedStart) { count++; h.evidence.AM.peer = 'unknown' } })
  assert.equal(h.api.markAttemptedStart(h.lease), null); assertRetiring(h); assert.ok(count >= 1)
  const good = pairedClaim(); let notifications = 0
  good.api.subscribe(() => notifications++)
  assert.deepEqual(good.api.markAttemptedStart(good.lease), { allowStartupOptions: true })
  assert.equal(notifications, 1); assert.equal(good.calls.filter(c => c.role === 'AM' && c.op === 'start').length, 2)
})
test('R2 AM-C2A-01: construction and dispatch cannot be authorized inside subscriber delivery', () => {
  const h = pairedClaim(); let nestedStart, nestedDispatch, nestedRunning
  const off = h.api.subscribe(() => {
    nestedStart = h.api.markAttemptedStart(h.lease)
    nestedRunning = h.api.update(h.am, { phase: 'running' })
    nestedDispatch = h.api.canDispatch(h.lease)
  })
  h.api.update(h.am, { reason: 'PEER_NOT_READY' }); off()
  assert.equal(nestedStart, null); assert.equal(nestedRunning, false); assert.equal(nestedDispatch, false)
  assert.equal(h.api.readSnapshot().everAttemptedStart, false)
  assert.ok(h.api.markAttemptedStart(h.lease)); assert.ok(h.api.update(h.am, { phase: 'running' })); assert.ok(h.api.canDispatch(h.lease))
})
test('R2 AM-C2A-01: peer proof lost before or during running publication does not report success', () => {
  for (const timing of ['before', 'during']) {
    const h = pairedClaim(); assert.ok(h.api.markAttemptedStart(h.lease))
    if (timing === 'before') h.api.update(h.rr, { phase: 'waiting', intent: 'none' })
    else h.api.subscribe(s => { if (s.records.AM.phase === 'running') h.api.update(h.rr, { phase: 'waiting', intent: 'none' }) })
    assert.equal(h.api.update(h.am, { phase: 'running' }), false, timing); assertRetiring(h)
    assert.ok(h.api.release(h.lease)); assert.ok(h.api.readSnapshot().restartRequired)
  }
})
test('R2 AM-C2A-02: replacement of inactive peer invalidates dispatch even with same reviewed build', () => {
  for (const extra of [{}, { buildId: 'RR-replacement' }, { canonicalPath: '/synthetic/RR-other' }]) {
    const h = pairedClaim('stopped'); assert.ok(h.api.markAttemptedStart(h.lease)); assert.ok(h.api.update(h.am, { phase: 'running' }))
    assert.ok(h.api.retire(h.rr)); const rr = h.register('RR', extra); assert.ok(rr); assert.notEqual(rr, h.rr)
    assert.ok(h.api.update(rr, { phase: 'stopped' })); assert.equal(h.api.canDispatch(h.lease), false); assertRetiring(h)
  }
})
test('R2 AM-C2A-02: retiring an inactive peer invalidates its previous live identity', () => {
  const h = pairedClaim('stopped'); assert.ok(h.api.markAttemptedStart(h.lease)); assert.ok(h.api.update(h.am, { phase: 'running' }))
  assert.ok(h.api.retire(h.rr)); assert.equal(h.api.canDispatch(h.lease), false); assertRetiring(h)
})
test('R2 AM-C2A-02: invalid or missing no-record fingerprint cannot authorize construction', () => {
  for (const fingerprint of [undefined, '', 'x'.repeat(513), '\n']) {
    const h = setup(); const token = h.register('RR'); assert.ok(h.api.update(token, { intent: 'claim' }))
    h.evidence.RR = { peer: 'inactive', noFingerprint: fingerprint === undefined, fingerprint }
    assert.equal(h.api.tryClaim(token), null)
  }
})
test('R2 AM-C2A-03: inconsistent registry snapshots are rejected untouched', () => {
  const h = pairedClaim(); assert.ok(h.api.markAttemptedStart(h.lease)); assert.ok(h.api.update(h.am, { phase: 'running' }))
  const s = h.api.readSnapshot()
  for (const patch of [
    { everAttemptedStart: false, lastAttemptedRole: null },
    { lastAttemptedRole: 'RR' },
    { records: { ...s.records, RR: { ...s.records.RR, token: s.records.AM.token } } },
    { uncertain: true, restartRequired: false, dispatchValid: false },
    { restartRequired: true, dispatchValid: false },
    { dispatchValid: false },
    { records: { ...s.records, RR: { ...s.records.RR, phase: 'uncertain' } } },
    { records: { ...s.records, AM: { ...s.records.AM, intent: 'none' } } },
    { coexistenceSeen: false },
  ]) {
    const host = {}, bad = Object.freeze({ ...h.api, readSnapshot: () => Object.freeze({ ...s, ...patch }) })
    Object.defineProperty(host, REGISTRY_KEY, { value: bad })
    assert.equal(getCoordinator(host), null, JSON.stringify(patch)); assert.equal(host[REGISTRY_KEY], bad)
  }
})
test('R2 AM-C2A-03: legitimate retiring lease with advanced generation and sticky uncertainty is reusable for cleanup', () => {
  const h = pairedClaim(); assert.ok(h.api.markAttemptedStart(h.lease)); assert.ok(h.api.update(h.am, { phase: 'running' }))
  assert.ok(h.api.update(h.rr, { phase: 'uncertain', reason: 'CLEANUP_FAILED' })); assertRetiring(h)
  assert.equal(getCoordinator(h.host), h.api); assert.ok(h.api.release(h.lease)); assert.ok(h.api.readSnapshot().uncertain)
  assert.equal(getCoordinator(h.host), h.api)
})

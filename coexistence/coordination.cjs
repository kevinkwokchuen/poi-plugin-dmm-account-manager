'use strict'

// Shared AM/RR protocol 1. No host, filesystem, recovery or UI dependencies.
// Cooperative coordinator: verification functions belong to reviewed adapters.
const { randomUUID } = require('node:crypto')
const REGISTRY_KEY = Symbol.for('poi-plugin-dmm.coexistence.v1')
const PROTOCOL = 1
const PACKAGES = Object.freeze({ AM: 'poi-plugin-dmm-account-manager', RR: 'poi-plugin-dmm-region-redirect' })
const REASONS = Object.freeze(['NONE', 'LEGACY_FALLBACK', 'PEER_PREFERRED', 'PEER_NOT_READY', 'UNVERIFIED', 'INIT_FAILED', 'CLEANUP_FAILED', 'RESTART_REQUIRED'])
const PHASES = Object.freeze(['waiting', 'claiming', 'running', 'suppressed', 'stopping', 'stopped', 'uncertain'])
const INTENTS = Object.freeze(['claim', 'yield', 'none'])
const OPS = Object.freeze(['register', 'readSnapshot', 'update', 'tryClaim', 'markAttemptedStart', 'canDispatch', 'invalidate', 'hold', 'release', 'retire', 'subscribe'])
const other = role => role === 'AM' ? 'RR' : 'AM'
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const validRole = role => typeof role === 'string' && own(PACKAGES, role)
const text = (v, max = 512) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\x00-\x1f\x7f]/.test(v)
const sameLease = (a, b) => !!a && !!b && a.role === b.role && a.token === b.token && a.generation === b.generation
const frozen = obj => Object.freeze(obj)

function createCoordinator() {
  const records = { AM: null, RR: null }
  const listeners = new Set()
  let owner = null, generation = 0, revision = 0
  let everClaimed = false, everAttemptedStart = false, lastAttemptedRole = null
  let coexistenceSeen = false, restartRequired = false, uncertain = false
  let mutating = false, notifying = false, pending = false
  const publicRecord = r => r && frozen({ ...r.identity, token: r.token, phase: r.phase,
    intent: r.intent, reason: r.reason, retired: r.retired })
  function readSnapshot() {
    return frozen({ protocol: PROTOCOL, generation, revision,
      owner: owner && frozen({ ...owner.lease }), dispatchValid: !!owner && owner.valid && records[owner.lease.role]?.phase === 'running' && !uncertain && !restartRequired,
      records: frozen({ AM: publicRecord(records.AM), RR: publicRecord(records.RR) }),
      everClaimed, everAttemptedStart, lastAttemptedRole, coexistenceSeen, restartRequired, uncertain })
  }
  function changed() {
    if (revision >= Number.MAX_SAFE_INTEGER) {
      uncertain = true; restartRequired = true
      if (owner) owner.valid = false
    } else revision++
    pending = true
  }
  // Nested mutations queue another snapshot delivery, not recursive notifications.
  function notify() {
    if (notifying || mutating) return
    notifying = true
    try {
      while (pending) {
        pending = false
        const snapshot = readSnapshot()
        for (const listener of [...listeners]) {
          if (!listeners.has(listener)) continue
          try { listener(snapshot) } catch (_) { /* isolate peer observers */ }
        }
      }
    } finally { notifying = false }
  }
  function atomic(fn, fallback = false) {
    // Verification is synchronous. Verifiers cannot reenter mutating operations.
    if (mutating) return fallback
    mutating = true
    try { return fn() } finally { mutating = false; notify() }
  }
  function find(token) {
    return Object.values(records).find(r => r && !r.retired && r.token === token) || null
  }
  function verify(r, operation, proof) {
    try {
      const result = r.verify(operation, frozen({ identity: r.identity, token: r.token,
        snapshot: readSnapshot(), proof }))
      return result && typeof result === 'object' ? frozen({ kind: result.kind, peer: result.peer, peerToken: result.peerToken, peerBuildId: result.peerBuildId, peerFingerprint: result.peerFingerprint }) : null
    } catch (_) { return null }
  }
  function nextGeneration() {
    if (!Number.isSafeInteger(generation) || generation >= Number.MAX_SAFE_INTEGER) {
      uncertain = true; restartRequired = true
      if (owner) owner.valid = false
      changed(); return false
    }
    generation++; return true
  }
  function setRecord(r, patch) {
    let dirty = false
    for (const [k, v] of Object.entries(patch)) if (r[k] !== v) { r[k] = v; dirty = true }
    if (dirty) changed()
  }
  function register(identity, verifier) {
    return atomic(() => {
      if (!identity || !validRole(identity.role) || identity.packageName !== PACKAGES[identity.role] ||
          !text(identity.version, 128) || !text(identity.canonicalPath, 4096) || !text(identity.buildId) || typeof verifier !== 'function') return null
      const current = records[identity.role]
      if (current && !current.retired) return null
      const r = { identity: frozen({ role: identity.role, packageName: identity.packageName,
        version: identity.version, canonicalPath: identity.canonicalPath, buildId: identity.buildId }),
        token: randomUUID(), verify: verifier, phase: 'waiting', intent: 'none', reason: 'NONE', retired: false, claimed: false }
      if (verify(r, 'register', null)?.kind !== 'identity-verified') return null
      if (current && !nextGeneration()) return null
      records[identity.role] = r; changed()
      return r.token
    }, null)
  }
  // An adapter supplies typed, positively verified host evidence. A peer marker,
  // config boolean, timeout, or empty registry is not a valid verdict on its own.
  function eligibility(r, operation, proof) {
    const v = verify(r, operation, proof)
    if (!v || v.kind !== 'eligible') return null
    const peer = records[other(r.identity.role)]
    const inactive = !peer || peer.retired || peer.phase === 'stopped'
    if (v.peer === 'absent') {
      // A retired tombstone may remain after verified removal, but a live
      // registration (even stopped) contradicts absence.
      if (peer && !peer.retired) return null
    } else if (v.peer === 'inactive') {
      if (!inactive) return null
    } else if (v.peer === 'legacy-blocked') {
      if (r.identity.role !== 'RR' || (peer && !peer.retired)) return null
    } else if (v.peer === 'suppressed') {
      if (r.identity.role !== 'AM' || !peer || peer.retired || peer.phase !== 'suppressed') return null
    } else return null
    // Bind continuity to the actual registered peer, not just its eligibility
    // category. For an installed peer without a current registration, the
    // adapter must provide a stable, verified, opaque installation fingerprint.
    // A fingerprint is not proof by itself and contains no account/navigation data.
    if (v.peer !== 'absent') {
      if (peer && !peer.retired && (v.peerToken !== peer.token || v.peerBuildId !== peer.identity.buildId)) return null
      if ((!peer || peer.retired) && !text(v.peerFingerprint)) return null
      if (v.peerFingerprint !== undefined && !text(v.peerFingerprint)) return null
    }
    return frozen({ kind: v.peer, token: peer?.token ?? null, buildId: peer?.identity.buildId ?? null,
      version: peer?.identity.version ?? null, canonicalPath: peer?.identity.canonicalPath ?? null,
      retired: peer?.retired ?? null, fingerprint: v.peer === 'absent' ? null : v.peerFingerprint ?? null })
  }
  const samePeer = (a, b) => !!a && !!b && ['kind', 'token', 'buildId', 'version', 'canonicalPath', 'retired', 'fingerprint'].every(k => a[k] === b[k])
  function eligibleOwner(lease, phase, operation, proof) {
    if (!owner || !sameLease(owner.lease, lease) || !owner.valid || uncertain || restartRequired) return false
    const r = find(lease.token)
    if (!r || r.phase !== phase) return false
    if (!samePeer(eligibility(r, operation, proof), owner.peer)) {
      invalidateInternal(r, 'UNVERIFIED'); return false
    }
    return true
  }
  function tryClaim(token, proof) {
    return atomic(() => {
      const r = find(token)
      if (!r || r.claimed || owner || uncertain || restartRequired || !['waiting', 'stopped'].includes(r.phase) || r.intent !== 'claim') return null
      const peer = eligibility(r, 'claim', proof)
      if (!peer) return null
      // After first attempt, only the pre-existing clean same-role solo toggle is
      // permitted. Even a positively cleaned cross-provider handoff needs restart.
      if (everAttemptedStart && (lastAttemptedRole !== r.identity.role || coexistenceSeen || peer.kind !== 'absent')) {
        restartRequired = true; changed(); setRecord(r, { reason: 'RESTART_REQUIRED' }); return null
      }
      if (!nextGeneration()) return null
      owner = { lease: frozen({ role: r.identity.role, token, generation }), valid: true, attempted: false, peer }
      everClaimed = true; r.claimed = true
      if (peer.kind !== 'absent') coexistenceSeen = true
      setRecord(r, { phase: 'claiming', reason: peer.kind === 'legacy-blocked' ? 'LEGACY_FALLBACK' : 'NONE' }); changed()
      return owner.lease
    }, null)
  }
  function markAttemptedStart(lease, proof) {
    // Lifecycle reconciliation must run outside subscriber delivery. A nested
    // call cannot drain pending notifications before granting permission.
    if (notifying) return null
    const result = atomic(() => {
      if (!owner || owner.attempted || !eligibleOwner(lease, 'claiming', 'start', proof)) return null
      const r = find(lease.token)
      const allowStartupOptions = !everAttemptedStart
      everAttemptedStart = true; lastAttemptedRole = r.identity.role; owner.attempted = true; changed()
      return frozen({ allowStartupOptions })
    }, null)
    // Notification can withdraw eligibility without invalidating the lease.
    // Recheck fresh evidence after delivery. The success path makes no mutation
    // and emits no new notification; failure retains retiring cleanup authority.
    return result && atomic(() => eligibleOwner(lease, 'claiming', 'start', proof), false) ? result : null
  }
  function invalidateInternal(r, reason) {
    if (!owner || owner.lease.token !== r.token) return false
    if (owner.valid) { owner.valid = false; nextGeneration(); changed() }
    if (reason !== 'NONE' && !restartRequired) { restartRequired = true; changed() }
    if (r.phase !== 'uncertain') setRecord(r, { phase: 'stopping', intent: 'none', reason })
    return true
  }
  function invalidate(lease, reason = 'RESTART_REQUIRED') {
    return atomic(() => {
      if (!owner || !sameLease(owner.lease, lease) || !['NONE', 'UNVERIFIED', 'RESTART_REQUIRED'].includes(reason)) return false
      const r = find(lease.token)
      if (!r) return false
      // NONE only for verified ordinary unload; release verifier checks cleanup.
      // Cross-provider claims remain blocked by sticky history regardless.
      return invalidateInternal(r, reason)
    })
  }
  function hold(token) {
    return atomic(() => {
      const r = find(token)
      if (!r) return false
      if (!restartRequired) { restartRequired = true; nextGeneration(); changed() }
      if (owner && owner.valid) {
        const current = find(owner.lease.token)
        if (current) invalidateInternal(current, 'RESTART_REQUIRED')
      }
      if (r.phase !== 'uncertain' && (!owner || owner.lease.token !== token)) setRecord(r, { reason: 'RESTART_REQUIRED' })
      return true
    })
  }
  function makeUncertain(r, reason) {
    if (owner && owner.valid) {
      if (owner.lease.token === r.token) { owner.valid = false; nextGeneration() }
      else {
        const current = find(owner.lease.token)
        if (current) invalidateInternal(current, 'UNVERIFIED')
      }
    }
    uncertain = true; restartRequired = true; changed()
    setRecord(r, { phase: 'uncertain', intent: 'none', reason })
  }
  function update(token, patch, proof) {
    const wantsRunning = patch?.phase === 'running'
    if (wantsRunning && notifying) return false
    let runningLease = null
    const result = atomic(() => {
      const r = find(token)
      if (!r || !patch || typeof patch !== 'object' || r.phase === 'uncertain' ||
          Object.keys(patch).some(k => !['phase', 'intent', 'reason'].includes(k))) return false
      const phase = own(patch, 'phase') ? patch.phase : r.phase
      const intent = own(patch, 'intent') ? patch.intent : r.intent
      const reason = own(patch, 'reason') ? patch.reason : r.reason
      if (!PHASES.includes(phase) || !INTENTS.includes(intent) || !REASONS.includes(reason)) return false
      const owns = !!owner && owner.lease.token === token
      if (phase === 'uncertain') {
        if (!['INIT_FAILED', 'CLEANUP_FAILED', 'UNVERIFIED'].includes(reason)) return false
        makeUncertain(r, reason); return true
      }
      if (owns) {
        if (phase !== r.phase) {
          if (r.phase !== 'claiming' || phase !== 'running' || !owner.valid || !owner.attempted || uncertain || restartRequired) return false
          if (verify(r, 'initialized', proof)?.kind !== 'initialized') { makeUncertain(r, 'INIT_FAILED'); return false }
          if (!eligibleOwner(owner.lease, 'claiming', 'dispatch', proof)) return false
        }
        if (['claiming', 'running'].includes(phase) && intent !== 'claim') return false // invalidate first, not a phase-only release
      } else {
        if (!['waiting', 'suppressed', 'stopped'].includes(phase)) return false
        if (phase !== r.phase && ['suppressed', 'stopped'].includes(phase) && verify(r, 'inactive', proof)?.kind !== 'inactive') return false
        if (phase === 'suppressed' && intent === 'claim') return false
        if (phase === 'suppressed' && !coexistenceSeen) { coexistenceSeen = true; changed() }
      }
      setRecord(r, { phase, intent, reason })
      if (wantsRunning && owns && phase === 'running') runningLease = owner.lease
      return true
    })
    // Like construction permission, a running transition can notify a peer
    // that withdraws eligibility. Do not report success on stale proof.
    if (result && runningLease) return atomic(() => eligibleOwner(runningLease, 'running', 'dispatch', proof))
    return result
  }
  function canDispatch(lease, proof) {
    if (notifying) return false
    return atomic(() => eligibleOwner(lease, 'running', 'dispatch', proof))
  }
  function release(lease, proof) {
    return atomic(() => {
      // Invalidation changes global generation, not the retiring lease's identity.
      if (!owner || !sameLease(owner.lease, lease)) return false
      const r = find(lease.token)
      if (!r || r.phase === 'uncertain') return false
      if (r.phase !== 'stopping' || owner.valid) return false
      const verdict = verify(r, 'release', proof)?.kind
      if (verdict !== 'cleaned' && verdict !== 'never-created') { makeUncertain(r, 'CLEANUP_FAILED'); return false }
      owner = null; changed()
      setRecord(r, { phase: 'stopped', intent: 'none', reason: restartRequired ? 'RESTART_REQUIRED' : 'NONE' })
      return true
    })
  }
  function retire(token, proof) {
    return atomic(() => {
      const r = find(token)
      if (!r || (owner && owner.lease.token === token) || r.phase === 'uncertain' || !['waiting', 'stopped', 'suppressed'].includes(r.phase)) return false
      if (verify(r, 'inactive', proof)?.kind !== 'inactive') return false
      if (!nextGeneration()) return false
      r.verify = null // do not retain cleanly retired adapter closures
      setRecord(r, { phase: 'stopped', retired: true, intent: 'none' }); return true
    })
  }
  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Invalid coexistence listener')
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return frozen({ protocol: PROTOCOL, register, readSnapshot, update, tryClaim, markAttemptedStart,
    canDispatch, invalidate, hold, release, retire, subscribe })
}

function validRegistry(value) {
  try {
    if (!value || value.protocol !== PROTOCOL || !Object.isFrozen(value) || !OPS.every(k => typeof value[k] === 'function')) return false
    const s = value.readSnapshot()
    if (!s || s.protocol !== PROTOCOL || !Number.isSafeInteger(s.generation) || s.generation < 0 ||
        !Number.isSafeInteger(s.revision) || s.revision < 0 || !s.records ||
        !['everClaimed', 'everAttemptedStart', 'coexistenceSeen', 'restartRequired', 'uncertain', 'dispatchValid'].every(k => typeof s[k] === 'boolean')) return false
    if (s.lastAttemptedRole !== null && !validRole(s.lastAttemptedRole)) return false
    if (s.everAttemptedStart !== (s.lastAttemptedRole !== null) || (s.everAttemptedStart && !s.everClaimed) ||
        (s.everClaimed && s.generation === 0) || (s.uncertain && !s.restartRequired)) return false
    const seenTokens = new Set()
    for (const role of Object.keys(PACKAGES)) {
      if (!own(s.records, role)) return false
      const r = s.records[role]
      if (r !== null && (!r || r.role !== role || r.packageName !== PACKAGES[role] || !text(r.token) ||
          !text(r.version, 128) || !text(r.canonicalPath, 4096) || !text(r.buildId) || !PHASES.includes(r.phase) ||
          !INTENTS.includes(r.intent) || !REASONS.includes(r.reason) || typeof r.retired !== 'boolean' || (r.retired && (r.phase !== 'stopped' || r.intent !== 'none')))) return false
      if (r) {
        if (seenTokens.has(r.token)) return false
        seenTokens.add(r.token)
        if (r.phase === 'uncertain' && !s.uncertain) return false
        if (['claiming', 'running'].includes(r.phase) && r.intent !== 'claim') return false
        if (r.phase === 'suppressed' && (r.intent === 'claim' || !s.coexistenceSeen)) return false
      }
    }
    if (s.everAttemptedStart && !s.records[s.lastAttemptedRole]) return false
    if (s.owner !== null) {
      if (!s.owner || !validRole(s.owner.role) || !text(s.owner.token) || !Number.isSafeInteger(s.owner.generation) || s.owner.generation <= 0 || s.owner.generation > s.generation) return false
      const r = s.records[s.owner.role]
      if (!r || r.retired || r.token !== s.owner.token || !['claiming', 'running', 'stopping', 'uncertain'].includes(r.phase) || !s.everClaimed) return false
      if (s.everAttemptedStart && s.lastAttemptedRole !== r.role) return false
      if (r.phase === 'running' && (!s.everAttemptedStart || s.lastAttemptedRole !== r.role)) return false
      if (['claiming', 'running'].includes(r.phase) && (s.uncertain || s.restartRequired)) return false
    }
    if (Object.values(s.records).filter(r => r && ['claiming', 'running', 'stopping'].includes(r.phase)).some(r => !s.owner || s.owner.role !== r.role || s.owner.token !== r.token)) return false
    if (s.dispatchValid !== (!!s.owner && !s.uncertain && !s.restartRequired && s.records[s.owner.role].phase === 'running')) return false
    return true
  } catch (_) { return false }
}
function getCoordinator(host) {
  // Do not replace a malformed/incompatible registry, inherited registry, or accessor.
  if (!host || (typeof host !== 'object' && typeof host !== 'function')) return null
  try {
    const d = Object.getOwnPropertyDescriptor(host, REGISTRY_KEY)
    if (d) return own(d, 'value') && !d.writable && !d.configurable && validRegistry(d.value) ? d.value : null
    if (REGISTRY_KEY in host) return null
    const api = createCoordinator()
    Object.defineProperty(host, REGISTRY_KEY, { value: api, enumerable: false, writable: false, configurable: false })
    return api
  } catch (_) { return null }
}
module.exports = frozen({ PROTOCOL, REGISTRY_KEY, PACKAGES, REASONS, getCoordinator })

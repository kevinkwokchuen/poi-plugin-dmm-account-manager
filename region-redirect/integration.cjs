'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createRedirectService } = require('./lib/redirect-service')
const { startupOptions } = require('./lib/startup-options')
const { createLogger, debugEnabled } = require('./lib/logger')
const STANDALONE = 'poi-plugin-dmm-region-redirect'
const PREFIX = '[DMM Region Redirect] '

// Historical v1.0.0 absence predicate retained as a regression reference.
// It is not sufficient authorization for the new adapter.
function canRun(host, stat = fs.lstatSync) {
  try {
    for (const root of [host.PLUGIN_PATH, host.PLUGIN_EXTRA_PATH]) {
      if (typeof root !== 'string' || !path.isAbsolute(root)) return false
      try {
        stat(path.join(root, 'node_modules', STANDALONE))
        return false // including dangling symlinks or incomplete installs
      } catch (error) {
        if (error?.code !== 'ENOENT') return false
      }
    }
    return true
  } catch (_) { return false }
}

const { getCoordinator } = require('../coexistence/coordination.cjs')
const { AM, RR, pathEqual, inspectRows, matchesRecord, monitor } = require('../coexistence/compatibility.cjs')
// Simplified coexistence: observations are fixed for an activation.
// Fresh host and lifecycle checks remain mandatory; no disk verification here.

function createIntegratedRedirect(host, {
  makeService = createRedirectService, startup = startupOptions, sink = console,
  env = typeof process === 'undefined' ? undefined : process.env,
  setTimer = setTimeout, clearTimer = clearTimeout,
  subscribe = null, readPlugins = () => host.getStore('plugins'),
  readEnabled = name => host.config.get(`plugin.${name}.enable`,true),
  schedule = queueMicrotask, selfRoot, selfAtLoad,
  verifyOwn, verifyEligibility, onRegistered, observeSelf, observePeer
} = {}) {
  let active = false, coordinator = null, token = null, lease = null, instance = null
  let hostUnsubscribe = null, registryUnsubscribe = null, queued = false, reconciling = false
  let starting = false, stopping = false, registering = false, retiring = false, loading = false, unloading = false, pendingLoadNotification = false
  let constructionAttempted = false, initialized = false, cleaned = false, fault = false
  let enabledSignal = false, disabledSignal = false, initFailed = false, call = null, stopAttempted = false
  let status = 'NONE', lastWarning = null, activation = 0, dispatchAllowed = false
  let initialPeer = null, activated = false, hostView = null
  const log = createLogger({ debug: debugEnabled(env), sink })
  function warning(code) { if (lastWarning === code) return; lastWarning = code; try { sink.warn(PREFIX + code) } catch (_) {} }
  function getStatus() { return { reason:status, standalonePresent:observePeerIdentity().kind !== 'absent', running:dispatchAllowed } }
  function enqueue() {
    if (!active || queued) return
    if (loading) { pendingLoadNotification = true; return }
    queued = true
    const current = activation
    schedule(() => {
      if (current !== activation) return
      queued = false
      if (active) reconcile()
    })
  }
  function mainHost() { return host.isMain === true && host.isSafeMode !== true }
  function validSelf() {
    try {
      if (!mainHost() || !selfAtLoad || typeof verifyOwn !== 'function' || verifyOwn() !== true) return false
      const current = observeSelf()
      return mainHost() && current?.kind === 'reviewed' && current.fingerprint === selfAtLoad.fingerprint &&
        current.version === selfAtLoad.version && current.buildId === selfAtLoad.buildId && current.main === selfAtLoad.main &&
        pathEqual(current.canonicalPath,selfAtLoad.canonicalPath) && pathEqual(current.canonicalPath,selfRoot)
    } catch (_) { return false }
  }
  function observePeerIdentity() {
    try { const peer = observePeer(); return ['absent','reviewed'].includes(peer?.kind) ? peer : {kind:'unverified'} }
    catch (_) { return {kind:'unverified'} }
  }
  const samePeerIdentity = (a,b) => !!a && !!b && a.kind === b.kind && a.fingerprint === b.fingerprint
  function eligible(snapshot) {
    if (!active || fault || !validSelf() || hostView?.check() !== true) return null
    try {
      const peer = observePeerIdentity()
      if (readEnabled(AM) !== true || !samePeerIdentity(initialPeer,peer)) return null
      const plugins = readPlugins()
      if (!Array.isArray(plugins)) return null
      const ownRow = inspectRows(plugins,selfAtLoad,'AM')
      const peerRow = inspectRows(plugins,peer,'RR')
      // Missing rows before first host publication are not evidence of absence.
      // The host monitor vetoes previously published rows disappearing.
      if (ownRow.kind === 'unverified' || (ownRow.kind === 'matched' && ownRow.enabled !== true)) return null
      const r = snapshot.records.RR
      let verdict = null
      if (peer.kind === 'absent' && peerRow.kind === 'missing' && (!r || r.retired)) verdict = {kind:'eligible',peer:'absent'}
      if (peer.kind === 'reviewed' && peer.protocol === 1 && readEnabled(RR) === true &&
          (peerRow.kind === 'missing' || (peerRow.kind === 'matched' && peerRow.enabled === true)) &&
          matchesRecord(r,peer) && r.phase === 'suppressed') {
        verdict = {kind:'eligible',peer:'suppressed',peerToken:r.token,peerBuildId:r.buildId,peerFingerprint:peer.fingerprint}
      }
      // No legacy or inactive-peer route. Publication is additional proof,
      // not a substitute for the host rows, config or positive suppression.
      return verdict && verifyEligibility(verdict,snapshot) === true && hostView.check() === true && active ? verdict : null
    } catch (_) { return null }
  }
  function soloDisabling(snapshot) {
    // Config false can be published before pluginWillUnload. This is intent
    // to stop, not proof of cleanup. Only the existing clean solo case avoids
    // a restart hold; peer presence/uncertainty never authorizes a handoff.
    try {
      if (!active || fault || readEnabled(AM) !== false || !validSelf() || hostView?.check() !== true || snapshot.coexistenceSeen || snapshot.restartRequired || snapshot.uncertain ||
          initialPeer?.kind !== 'absent' || observePeerIdentity().kind !== 'absent' ||
          (snapshot.records.RR && !snapshot.records.RR.retired) || readEnabled(AM) !== false) return false
      const plugins = readPlugins()
      return inspectRows(plugins,initialPeer,'RR').kind === 'missing' &&
        inspectRows(plugins,selfAtLoad,'AM').kind === 'matched' && readEnabled(AM) === false
    } catch (_) { return false }
  }
  function verify(operation, context) {
    if (operation === 'register') return active && validSelf() && active ? {kind:'identity-verified'} : null
    if (operation === 'inactive') return !constructionAttempted || (cleaned && !fault) ? {kind:'inactive'} : null
    if (operation === 'initialized') return initialized && !fault ? {kind:'initialized'} : null
    if (operation === 'release') return !constructionAttempted ? {kind:'never-created'} : cleaned && !fault ? {kind:'cleaned'} : null
    if (['claim','start','dispatch'].includes(operation)) return eligible(context.snapshot)
    return null
  }
  function observe(code) {
    // Log observation must never recursively enter a lifecycle operation.
    if (code === 'SERVICE_ENABLED' && call === 'start') enabledSignal = true
    if (code === 'SERVICE_DISABLED' && call === 'stop') disabledSignal = true
    if (code === 'SERVICE_INIT_FAILED') { initFailed = true; fault = true; dispatchAllowed = false; enqueue() }
    if (code === 'WEBVIEW_DISCOVERY_FAILED') { fault = true; dispatchAllowed = false; enqueue() }
    log(code)
  }
  function finalizeRetirement() {
    if (active || lease || !token || !coordinator || starting || stopping || registering || reconciling || retiring || loading || unloading) return
    retiring = true
    try {
      const record = coordinator.readSnapshot().records.AM
      if (record?.token === token && !record.retired) coordinator.retire(token,null)
    } finally { retiring = false }
  }
  function stopOwned(reason = 'NONE') {
    dispatchAllowed = false
    if (!lease || !coordinator || stopping) return
    stopping = true
    try {
      const retiringLease = lease
      coordinator.invalidate(retiringLease,reason)
      if (instance && !stopAttempted) {
        stopAttempted = true; disabledSignal = false; call = 'stop'
        try { instance.stop(); cleaned = disabledSignal && !fault } catch (_) { fault = true; cleaned = false }
        finally { call = null }
      }
      if (constructionAttempted && (!cleaned || fault)) {
        status = fault && initFailed ? 'INIT_FAILED' : 'CLEANUP_FAILED'
        coordinator.update(token,{phase:'uncertain',intent:'none',reason:status})
        warning(status === 'INIT_FAILED' ? 'COEXISTENCE_INIT_FAILED' : 'COEXISTENCE_CLEANUP_FAILED')
        // Keep the instance/reference and exact retiring lease as a tombstone.
        return
      }
      if (!coordinator.release(retiringLease,null)) {
        status = 'CLEANUP_FAILED'; fault = true
        coordinator.update(token,{phase:'uncertain',intent:'none',reason:status})
        warning('COEXISTENCE_CLEANUP_FAILED'); return
      }
      lease = null; instance = null
      status = coordinator.readSnapshot().restartRequired ? 'RESTART_REQUIRED' : 'NONE'
      if (status === 'RESTART_REQUIRED') warning('COEXISTENCE_RESTART_REQUIRED')
    } finally { stopping = false; finalizeRetirement() }
  }
  function startOwned() {
    const initialVerdict = eligible(coordinator.readSnapshot())
    const startEligibility = initialVerdict && JSON.stringify(initialVerdict)
    const permit = coordinator.markAttemptedStart(lease,null)
    if (!permit) { stopOwned('RESTART_REQUIRED'); return }
    const exact = lease, current = activation
    function stillEligible() {
      const snapshot = coordinator.readSnapshot()
      const owner = snapshot.owner
      return active && current === activation && lease === exact && owner?.role === exact.role &&
        owner.token === exact.token && owner.generation === exact.generation &&
        !snapshot.restartRequired && !snapshot.uncertain && snapshot.records.AM?.phase === 'claiming' &&
        startEligibility !== null && JSON.stringify(eligible(snapshot)) === startEligibility
    }
    starting = true
    try {
      // Host calls in startupOptions and the factory may synchronously change
      // lifecycle state. Revalidate the exact claim and peer before each step.
      const options = permit.allowStartupOptions ? startup(host,log) : {}
      if (stillEligible()) {
        constructionAttempted = true
        instance = makeService({document:host.document,MutationObserver:host.MutationObserver,...options,log:observe,
          setTimer:(callback,delay)=>setTimer(()=>{
            if (!active || current !== activation || !dispatchAllowed || lease !== exact) return
            if (soloDisabling(coordinator.readSnapshot())) { stopOwned('NONE'); return }
            if (!coordinator.canDispatch(exact,null)) { stopOwned('RESTART_REQUIRED'); return }
            callback()
          },delay), clearTimer})
        if (stillEligible()) {
          call = 'start'; instance.start(); call = null
          initialized = enabledSignal && !fault && !initFailed
        } else fault = true // constructed but never initialized; no assumed cleanup
      }
    } catch (_) { call = null; fault = true; initFailed = true; initialized = false }
    finally { starting = false }
    if (!active || !constructionAttempted) {
      stopOwned('RESTART_REQUIRED')
      return
    }
    if (!initialized) { fault = true; initFailed = true; stopOwned('RESTART_REQUIRED'); return }
    if (!coordinator.update(token,{phase:'running',intent:'claim',reason:'NONE'},null)) { stopOwned('RESTART_REQUIRED'); return }
    dispatchAllowed = true; status = 'NONE'
  }
  function reconcile() {
    if (!active || !coordinator || !token || reconciling) return
    reconciling = true
    try {
      const snapshot = coordinator.readSnapshot()
      if (lease) {
        if (soloDisabling(snapshot)) stopOwned('NONE')
        else if (fault || snapshot.restartRequired || !coordinator.canDispatch(lease,null)) stopOwned('RESTART_REQUIRED')
        return
      }
      if (snapshot.restartRequired || snapshot.uncertain) { status = 'RESTART_REQUIRED'; warning('COEXISTENCE_RESTART_REQUIRED'); return }
      const verdict = eligible(snapshot)
      if (!verdict) {
        const peer = observePeerIdentity()
        if (!validSelf() || hostView?.check() !== true || peer.kind === 'unverified' || !samePeerIdentity(initialPeer,peer)) {
          status = 'UNVERIFIED'; coordinator.hold(token)
          warning('INTEGRATION_STANDALONE_PRESENT_OR_UNVERIFIED')
        } else status = 'PEER_NOT_READY'
        return
      }
      coordinator.update(token,{intent:'claim',reason:'NONE'})
      if (!active) return
      lease = coordinator.tryClaim(token,null)
      if (lease) startOwned()
      else if (coordinator.readSnapshot().restartRequired) { status = 'RESTART_REQUIRED'; warning('COEXISTENCE_RESTART_REQUIRED') }
    } catch (_) {
      if (lease) { fault = true; initFailed = true; stopOwned('RESTART_REQUIRED') }
      else { status = 'UNVERIFIED'; coordinator.hold(token); warning('COEXISTENCE_UNVERIFIED') }
    } finally { reconciling = false; finalizeRetirement() }
  }
  function start() {
    if (activated || active || starting || stopping || registering || reconciling || retiring || loading || unloading) return
    activated = true
    if (lease) { status = 'RESTART_REQUIRED'; warning('COEXISTENCE_RESTART_REQUIRED'); return }
    loading = true
    active = true; activation++; queued = false; pendingLoadNotification = false
    constructionAttempted = initialized = cleaned = fault = enabledSignal = disabledSignal = initFailed = stopAttempted = dispatchAllowed = false
    status = 'NONE'; lastWarning = null; lease = null; instance = null; token = null; initialPeer = null
    try {
      if ([verifyOwn,verifyEligibility,onRegistered,observeSelf,observePeer].some(fn=>typeof fn !== 'function') || !validSelf() || !(coordinator = getCoordinator(host))) {
        status = 'UNVERIFIED'
        warning('COEXISTENCE_UNVERIFIED')
        stop(); return
      }
      initialPeer = observePeerIdentity()
      hostView = monitor({host,role:'AM',self:selfAtLoad,peer:initialPeer,readPlugins,readEnabled})
      hostView.note()
      if (!active) return
      registering = true
      try { token = coordinator.register({role:'AM',packageName:AM,version:selfAtLoad.version,canonicalPath:selfAtLoad.canonicalPath,buildId:selfAtLoad.buildId},verify) } finally { registering = false }
      if (!active) { finalizeRetirement(); return }
      if (!token) { status = 'RESTART_REQUIRED'; warning('COEXISTENCE_RESTART_REQUIRED'); stop(); return }
      let published = false
      try { published = onRegistered(token) === true } catch (_) {}
      if (!published || !active) { coordinator.hold(token); status = 'UNVERIFIED'; warning('COEXISTENCE_UNVERIFIED'); stop(); return }
      // A host subscription may synchronously unload before returning its handle.
      // The activation frame remains responsible for disposing late handles and
      // prevents a nested start from overwriting the retiring activation.
      const current = activation
      const stillActive = () => active && activation === current
      const notify = () => { if (stillActive()) enqueue() }
      const capture = off => {
        if (typeof off !== 'function') throw Error('Invalid subscription')
        if (stillActive()) return off
        try { off() } catch (_) { warning('INTEGRATION_CLEANUP_FAILED') }
        return null
      }
      registryUnsubscribe = capture(coordinator.subscribe(notify))
      if (!stillActive()) return
      if (subscribe) hostUnsubscribe = capture(subscribe(() => { if (stillActive()) { hostView.note(); notify() } }))
      if (!stillActive()) return
      hostView.note()
      if (!stillActive()) return
      coordinator.update(token,{intent:'claim',reason:'NONE'})
      reconcile()
    } catch (_) { status = 'UNVERIFIED'; warning('COEXISTENCE_UNVERIFIED'); stop() }
    finally {
      loading = false
      finalizeRetirement()
      if (pendingLoadNotification) { pendingLoadNotification = false; enqueue() }
    }
  }
  function stop() {
    if (!active) return
    unloading = true
    active = false; activation++; queued = false; dispatchAllowed = false
    const subscriptions = [hostUnsubscribe,registryUnsubscribe]
    hostUnsubscribe = registryUnsubscribe = null
    try {
      for (const unsubscribe of subscriptions) { try { unsubscribe?.() } catch (_) { warning('INTEGRATION_CLEANUP_FAILED') } }
      // A synchronous unload during startup must not release an instance
      // whose factory has not returned. The startup frame owns final cleanup.
      if (stopping || registering || reconciling && !lease) return
      if (starting) {
        if (lease) coordinator.invalidate(lease,'RESTART_REQUIRED')
        return
      }
      if (lease) {
        const snapshot = coordinator.readSnapshot()
        // An ordinary no-peer toggle retains its legacy behavior. Coexistence
        // transitions after attempted startup stay held until restart.
        stopOwned(snapshot.coexistenceSeen || !validSelf() || hostView?.check() !== true || initialPeer?.kind !== 'absent' || observePeerIdentity().kind !== 'absent' ? 'RESTART_REQUIRED' : 'NONE')
      }
      finalizeRetirement()
    } catch (_) { warning('COEXISTENCE_CLEANUP_FAILED') }
    finally { unloading = false; finalizeRetirement() }
  }
  return {start,stop,getStatus}
}
module.exports = {createIntegratedRedirect,canRun}

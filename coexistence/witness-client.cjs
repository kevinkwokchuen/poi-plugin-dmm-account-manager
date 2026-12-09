'use strict'
// No ownership grant, provenance proof, filesystem scan, polling or cache.
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { ipcRenderer } = require('electron')
const remote = require('@electron/remote')
const channel = 'poi-plugin-dmm:coexistence:simple-witness:1'
const key = Symbol.for('poi-plugin-dmm.coexistence.simple.renderer-hold.v1')
function realm() {
  if (!Object.hasOwn(globalThis,key)) {
    let held = false
    Object.defineProperty(globalThis,key,{value:Object.freeze({
      held:()=>held, hold:()=>{held=true}
    })})
  }
  return globalThis[key]
}
// installation is the exact activation-local result of compatibility.prepare().
function begin({host, installation} = {}) {
  if (host?.isMain !== true || host.isSafeMode === true) return null
  const state = realm(), self = installation?.self, peer = installation?.peer
  if (state.held()) return null
  if (self?.kind !== 'reviewed' || !['AM','RR'].includes(self.role) ||
      typeof self.canonicalPath !== 'string' || !path.isAbsolute(self.canonicalPath) || !['absent','reviewed'].includes(peer?.kind) ||
      typeof installation.configurationKey !== 'string') { state.hold(); return null }
  let activation, token = null, retired = false
  function send(op,fields={}) {
    const m = {protocol:1,request:randomUUID(),op,role:self.role,activation,...fields}
    try {
      const r = ipcRenderer.sendSync(channel,m)
      if (r?.protocol === 1 && r.request === m.request && r.ok === true) return r
    } catch (_) {}
    state.hold()
    return null
  }
  function hold() {
    if (retired) return false
    state.hold()
    send('hold')
    return false
  }
  try {
    // Cooperative main module, no generated bootstrap or evaluated-byte binding.
    if (remote.require(path.join(self.canonicalPath,'coexistence','witness.cjs')).install() !== true) {
      state.hold(); return null
    }
    const r = send('begin',{configurationKey:installation.configurationKey,solo:peer.kind==='absent'})
    if (!r || typeof r.activation !== 'string' || !r.activation) { hold(); return null }
    activation = r.activation
  } catch (_) { state.hold(); return null }
  const live = () => !retired && !state.held() && host.isMain === true && host.isSafeMode !== true
  function check(peerToken = null) {
    // Read-only coordinator verifier: failure latches locally, never sends hold.
    return live() && !!send('check',{token,peerToken}) && live()
  }
  function publish(coordinatorToken) {
    if (!live() || token !== null || typeof coordinatorToken !== 'string' || !coordinatorToken) return false
    if (!send('publish',{token:coordinatorToken}) || !live()) return hold()
    token = coordinatorToken
    return true
  }
  function retire(snapshot, cleanupConfirmed) {
    if (retired) return false
    // Entry frame must finish all cleanup, including its host subscriptions.
    // Never infer cleanup from disappearance of a record.
    const r = snapshot?.records?.[self.role]
    if (!live() || cleanupConfirmed !== true || !token ||
        snapshot?.owner?.role === self.role || snapshot?.uncertain || snapshot?.restartRequired ||
        r?.token !== token || r.retired !== true || r.phase !== 'stopped') return hold()
    if (!send('retire',{token,clean:true}) || !live()) return hold()
    retired = true
    if (peer.kind !== 'absent') state.hold()
    return true
  }
  return Object.freeze({check,publish,retire,hold})
}
module.exports = Object.freeze({begin})

'use strict'
// Cooperative process continuity only. The coordinator alone grants recovery.
const { randomUUID } = require('node:crypto')
const { ipcMain } = require('electron')
const channel = 'poi-plugin-dmm:coexistence:simple-witness:1'
const key = Symbol.for('poi-plugin-dmm.coexistence.simple.witness.v1')
const validRole = r => r === 'AM' || r === 'RR'
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max
function install() {
  try {
    const old = Object.getOwnPropertyDescriptor(globalThis,key)
    if (old) return !old.configurable && !old.writable && old.value?.current() === true
    if (ipcMain.listenerCount(channel)) return false
    let held = false, contents, configuration, soloRole
    const roles = {AM:null, RR:null}
    const hold = () => { held = true }
    const current = () => {
      const listeners = ipcMain.listeners(channel)
      if (listeners.length !== 1 || listeners[0] !== handler) hold()
      return !held
    }
    function handler(event,m) {
      const reply = (ok, activation) => { event.returnValue = {protocol:1, request:m?.request, ok, activation} }
      try {
        const win = global.mainWindow
        const wc = win?.isDestroyed() === false ? win.webContents : null
        if (!wc || wc.isDestroyed() || event.sender !== wc || !event.senderFrame ||
            event.senderFrame.detached || event.senderFrame !== wc.mainFrame) return reply(false)
        if (!current() || (contents && contents !== wc)) { hold(); return reply(false) }
        if (!m || m.protocol !== 1 || !text(m.request,64) || !validRole(m.role)) return reply(false)
        if (m.op === 'hold') { hold(); return reply(false) }
        if (m.op === 'begin') {
          if (!text(m.configurationKey,16384) || typeof m.solo !== 'boolean' ||
              roles[m.role] || (configuration !== undefined && configuration !== m.configurationKey) ||
              (configuration !== undefined && soloRole !== (m.solo ? m.role : null))) {
            hold(); return reply(false)
          }
          if (!contents) {
            contents = wc
            wc.once('render-process-gone',hold)
            wc.once('destroyed',hold)
            wc.on('did-start-navigation',details => {
              if (details.isMainFrame && !details.isSameDocument) hold()
            })
          }
          configuration = m.configurationKey
          soloRole = m.solo ? m.role : null
          const activation = randomUUID()
          roles[m.role] = {activation, token:null}
          return reply(true,activation)
        }
        const r = roles[m.role]
        if (!r || r.activation !== m.activation) return reply(false)
        if (m.op === 'publish') {
          if (r.token !== null || !text(m.token,128)) { hold(); return reply(false) }
          r.token = m.token
        } else if (m.op === 'check') {
          if (r.token !== m.token) return reply(false)
          if (m.peerToken !== null && (!text(m.peerToken,128) ||
              roles[m.role === 'AM' ? 'RR' : 'AM']?.token !== m.peerToken)) return reply(false)
        } else if (m.op === 'retire') {
          if (r.token !== m.token || m.clean !== true) { hold(); return reply(false) }
          roles[m.role] = null
          // Only a confirmed same-role standalone retirement can reopen.
          if (soloRole !== m.role) hold()
        } else return reply(false)
        return reply(true)
      } catch (_) { hold(); return reply(false) }
    }
    Object.defineProperty(globalThis,key,{value:Object.freeze({current})})
    ipcMain.on(channel,handler)
    return current()
  } catch (_) { return false }
}
module.exports = Object.freeze({install})

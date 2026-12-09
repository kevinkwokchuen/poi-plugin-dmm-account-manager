import React from 'react'
import { withTranslation } from 'react-i18next'
import AutoLoginService from './views/auto-login-service'
import AccountPanel from './views/account-panel'
import { PLUGIN_KEY, readCredentials, storageErrorCode, isAutofillEnabled, endSessionMode, subscribeStorageMode, subscribeAccountChanges } from './views/credential-storage'

// Cooperative version declaration from the loaded entry, not current disk metadata.
const RECOVERY_VERSION = '1.1.0'

// Provide access to the existing service without exposing the game webview to UI code.
const getService = () => service
const getLifecycle = () => lifecycle
const ConnectedPanel = props => <AccountPanel {...props} getService={getService} getLifecycle={getLifecycle} />
export const reactClass = withTranslation('poi-plugin-dmm-account-manager')(ConnectedPanel)

// Service singleton. The config subscription lives for the entire plugin lifetime,
// including while the internal autofill switch is off.
let service = null
let recoveryFrame = null
let unloading = false
let lifecycle = 0
let configListener = null
let unsubscribeMode = null
let unsubscribeAccounts = null

// Retain the exact frame through synchronous host callbacks and late handles.
function holdRecovery(frame) {
  if (frame.holdReported || !frame.continuity) return
  frame.holdReported = true
  try { frame.continuity.hold() } catch (_) {}
}

function closeRecovery(frame) {
  if (!frame || frame.closed) return
  frame.cancelled = true
  if (frame.closing) return
  frame.closing = true
  try {
    if (frame.pendingOff) {
      const off = frame.pendingOff
      frame.pendingOff = null
      off()
    }
    if (frame.adapter && !frame.stopCalled) {
      frame.stopCalled = true
      try { frame.adapter.stop() } catch (_) { frame.stopFailed = true; holdRecovery(frame) }
    }
    if (frame.opening) return
    // Only retire the exact stopped coordinator record after all recovery
    // subscriptions and adapter cleanup. Uncertain cleanup holds the session.
    if (frame.continuity && frame.adapter && !frame.stopFailed && !frame.holdReported) {
      try {
        if (frame.continuity.retire(frame.coordinator.readSnapshot(), true) !== true) holdRecovery(frame)
      } catch (_) { holdRecovery(frame) }
    } else holdRecovery(frame)
    frame.closed = true
    if (recoveryFrame === frame) recoveryFrame = null
  } finally { frame.closing = false }
}

function startRecovery(instance) {
  if (recoveryFrame || service !== instance || unloading || window.isMain !== true || window.isSafeMode === true) return
  const frame = { opening: true, cancelled: false, closing: false, closed: false,
    stopCalled: false, stopFailed: false, holdReported: false, continuity: null,
    coordinator: null, adapter: null, pendingOff: null, waiting: false }
  recoveryFrame = frame
  const current = () => recoveryFrame === frame && !frame.cancelled && service === instance && !unloading
  const fail = () => { frame.cancelled = true; console.warn('[DMM Region Redirect] INTEGRATION_INIT_FAILED') }
  try {
    const C = require('./coexistence/compatibility.cjs')
    const installation = C.prepare({ host: window, role: 'AM', root: __dirname, version: RECOVERY_VERSION })
    if (!installation || !current()) { frame.cancelled = true; return }
    const { store } = require('views/create-store')
    const readPlugins = () => store.getState().plugins
    const readEnabled = name => window.config.get(`plugin.${name}.enable`, true)
    // The same filtered host subscription serves pending publication or the
    // running adapter. Pending subscriptions are disposed before startup.
    const subscribe = callback => {
      let unsubscribe = null
      const registered = []
      const changed = path => {
        if (path === 'plugin' || path === 'plugin.poi-plugin-dmm-account-manager' || path === 'plugin.poi-plugin-dmm-region-redirect' ||
            path === 'plugin.poi-plugin-dmm-account-manager.enable' || path === 'plugin.poi-plugin-dmm-region-redirect.enable') callback()
      }
      const cleanup = () => {
        let failed = false
        for (const event of registered) {
          try { window.config.removeListener(event, changed) } catch (_) { failed = true }
        }
        try { unsubscribe?.() } catch (_) { failed = true }
        if (failed) {
          frame.stopFailed = true
          holdRecovery(frame)
          console.warn('[DMM Region Redirect] INTEGRATION_CLEANUP_FAILED')
        }
      }
      try {
        let previous = readPlugins()
        unsubscribe = store.subscribe(() => {
          const next = readPlugins()
          if (next !== previous) { previous = next; callback() }
        })
        if (typeof unsubscribe !== 'function') throw Error('Invalid subscription')
        for (const event of ['config.set', 'config.delete']) {
          registered.push(event)
          window.config.addListener(event, changed)
        }
      } catch (error) { frame.stopFailed = true; holdRecovery(frame); cleanup(); throw error }
      return cleanup
    }
    // SIMPLE-01: manual enable invokes pluginDidLoad before config and Redux
    // publication. Wait for matching positive publication if either is still
    // disabled. Cold startup with true config and no row remains supported.
    function readiness() {
      if (!current() || window.isMain !== true || window.isSafeMode === true) return 'invalid'
      const enabled = readEnabled(C.AM)
      const row = C.inspectRows(readPlugins(), installation.self, 'AM')
      if (![true,false].includes(enabled) || row.kind === 'unverified') return 'invalid'
      if (enabled === true && (row.enabled === true || (!frame.waiting && row.kind === 'missing'))) return 'ready'
      return 'pending'
    }
    function activate() {
      if (!current() || frame.adapter || frame.stopFailed) return
      const ready = readiness()
      if (ready === 'invalid') { frame.cancelled = true; return }
      if (ready !== 'ready') return
      if (frame.pendingOff) {
        const off = frame.pendingOff
        frame.pendingOff = null
        off()
      }
      if (!current() || frame.stopFailed || readiness() !== 'ready') { frame.cancelled = true; return }
      const W = require('./coexistence/witness-client.cjs')
      if (!current()) return
      frame.continuity = W.begin({ host: window, installation })
      if (!frame.continuity || !current()) { frame.cancelled = true; return }
      const { getCoordinator } = require('./coexistence/coordination.cjs')
      frame.coordinator = getCoordinator(window)
      if (!frame.coordinator || !current()) { frame.cancelled = true; return }
      const { createIntegratedRedirect } = require('./region-redirect/integration.cjs')
      if (!current()) return
      frame.adapter = createIntegratedRedirect(window, {
        selfRoot: __dirname, selfAtLoad: installation.self,
        observeSelf: installation.observeSelf, observePeer: installation.observePeer,
        verifyOwn: () => frame.continuity.check(),
        onRegistered: token => frame.continuity.publish(token),
        verifyEligibility: verdict => verdict.peer === 'absent' ? frame.continuity.check() :
          verdict.peer === 'suppressed' && typeof verdict.peerToken === 'string' && frame.continuity.check(verdict.peerToken),
        readPlugins, readEnabled, subscribe
      })
      if (current()) frame.adapter.start()
    }
    const ready = readiness()
    if (ready === 'invalid') { frame.cancelled = true; return }
    if (ready === 'pending') {
      frame.waiting = true
      frame.pendingOff = subscribe(() => {
        if (!current() || frame.opening) return
        frame.opening = true
        try { activate() } catch (_) { fail() }
        finally {
          frame.opening = false
          if (!current() || frame.stopFailed) closeRecovery(frame)
        }
      })
    }
    // Recheck after subscription registration, including synchronous callbacks.
    activate()
  } catch (_) { fail() }
  finally {
    frame.opening = false
    if (!current() || frame.stopFailed || (!frame.adapter && !frame.pendingOff)) closeRecovery(frame)
  }
}

export const pluginDidLoad = () => {
  if (service || recoveryFrame || unloading) return
  console.log('[auto-login] Plugin loading')
  const instance = new AutoLoginService()
  service = instance
  unsubscribeMode = subscribeStorageMode(() => { instance.cancelFill(); instance.clearLastFilled(); instance.restoreLastFilled(); instance.refreshReadiness() })
  unsubscribeAccounts = subscribeAccountChanges(() => instance.publishLastFilled())
  // Migrate even if autofill is disabled, without blocking plugin startup.
  readCredentials(() => service === instance).catch(error => {
    if (service === instance) console.warn('[auto-login] Secure credential storage unavailable [' + storageErrorCode(error) + ']')
  })
  try {
    configListener = path => {
      if (service !== instance) return
      if (path === `${PLUGIN_KEY}.credentialVault` || path === PLUGIN_KEY) instance.publishLastFilled()
      if (path === `${PLUGIN_KEY}.enabled` || path === PLUGIN_KEY) {
        // Read a primitive, not a remote object; also ignore stale event payloads.
        try { instance.setEnabled(isAutofillEnabled()) } catch (error) {
          instance.setEnabled(false)
          console.warn('[auto-login] Unable to read service setting [' + storageErrorCode(error) + ']')
        }
      }
    }
    window.config.addListener('config.set', configListener)
    instance.setEnabled(isAutofillEnabled())
  } catch (_) {
    pluginWillUnload()
    console.error('[auto-login] Error initializing service')
    return
  }
  // Recovery is independent of Autofill and credential availability.
  startRecovery(instance)
}

export const pluginWillUnload = () => {
  if (unloading) return
  unloading = true
  try {
    console.log('[auto-login] Plugin unloading')
    closeRecovery(recoveryFrame)
    const instance = service
    service = null
    lifecycle++
    if (unsubscribeMode) unsubscribeMode()
    if (unsubscribeAccounts) unsubscribeAccounts()
    unsubscribeMode = unsubscribeAccounts = null
    endSessionMode()
    if (configListener) {
      try {
        window.config.removeListener('config.set', configListener)
      } catch (_) {
        console.warn('[auto-login] Error removing configuration listener')
      }
      configListener = null
    }
    if (instance) instance.destroy()
  } finally { unloading = false }
}

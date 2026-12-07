import React from 'react'
import { withTranslation } from 'react-i18next'
import AutoLoginService from './views/auto-login-service'
import AccountPanel from './views/account-panel'
import { createIntegratedRedirect } from './region-redirect/integration.cjs'
import { PLUGIN_KEY, readCredentials, storageErrorCode, isAutofillEnabled, endSessionMode, subscribeStorageMode, subscribeAccountChanges } from './views/credential-storage'

// Provide access to the existing service without exposing the game webview to UI code.
const getService = () => service
const getLifecycle = () => lifecycle
const ConnectedPanel = props => <AccountPanel {...props} getService={getService} getLifecycle={getLifecycle} />
export const reactClass = withTranslation('poi-plugin-dmm-account-manager')(ConnectedPanel)

// Service singleton. The config subscription lives for the entire plugin lifetime,
// including while the internal autofill switch is off.
let service = null
let redirect = null
let lifecycle = 0
let configListener = null
let unsubscribeMode = null
let unsubscribeAccounts = null

export const pluginDidLoad = () => {
  if (service) return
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
  try {
    if (window.isMain === true) {
      // Subscribe only to plugin-list changes, not each unrelated Redux update.
      const { store } = require('views/create-store')
      redirect = createIntegratedRedirect(window, { subscribe: callback => {
        let previous = store.getState().plugins
        return store.subscribe(() => {
          const next = store.getState().plugins
          if (next !== previous) { previous = next; callback() }
        })
      } })
      redirect.start()
    }
  } catch (_) {
    if (redirect) redirect.stop()
    redirect = null
    console.warn('[DMM Region Redirect] INTEGRATION_INIT_FAILED')
  }
}

export const pluginWillUnload = () => {
  console.log('[auto-login] Plugin unloading')
  if (redirect) redirect.stop()
  redirect = null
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
}

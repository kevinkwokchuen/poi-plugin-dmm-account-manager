'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createRedirectService } = require('./lib/redirect-service')
const { startupOptions } = require('./lib/startup-options')
const { createLogger, debugEnabled } = require('./lib/logger')
const STANDALONE = 'poi-plugin-dmm-region-redirect'
const PREFIX = '[DMM Region Redirect] '

// poi 12.0.1 loads normal and extra plugins before publishing the initial
// Redux plugin list. Check both package directories, not only enabled state.
// Conservative policy: a standalone installation blocks integrated recovery,
// even when disabled. No config writes, removal, or changes to other plugins.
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

function createIntegratedRedirect(host, {
  makeService = createRedirectService, check = canRun,
  startup = startupOptions, sink = console,
  env = typeof process === 'undefined' ? undefined : process.env,
  setTimer = setTimeout, clearTimer = clearTimeout,
  subscribe = null
} = {}) {
  let instance = null
  let started = false
  let unsubscribe = null
  let blocked = false
  const log = createLogger({ debug: debugEnabled(env), sink })
  function warning(code) { try { sink.warn(PREFIX + code) } catch (_) {} }
  function stopInstance() {
    const current = instance
    instance = null
    if (current) {
      try { current.stop() } catch (_) { warning('INTEGRATION_CLEANUP_FAILED') }
    }
  }
  function allowed() {
    if (blocked) return false
    let ok = false
    try { ok = check(host) === true } catch (_) {}
    if (!ok) {
      blocked = true
      stopInstance()
      warning('INTEGRATION_STANDALONE_PRESENT_OR_UNVERIFIED')
    }
    return ok
  }
  function start() {
    if (started) return
    started = true
    // Latch conflict for this activation. Do not start unexpectedly after an
    // uninstall or grant a new startup opportunity mid-session.
    if (!allowed()) return
    try {
      if (subscribe) unsubscribe = subscribe(() => {
        if (started && !blocked) allowed()
      })
      instance = makeService({ document: host.document,
        MutationObserver: host.MutationObserver,
        ...startup(host, log), log,
        // Recheck installation just before a pending recovery executes, so a
        // package added during a session cannot race the Redux notification.
        setTimer: (callback, delay) => setTimer(() => {
          if (started && allowed()) callback()
        }, delay), clearTimer })
      instance.start()
    } catch (_) {
      stop()
      warning('INTEGRATION_INIT_FAILED')
    }
  }
  function stop() {
    started = false
    stopInstance()
    if (unsubscribe) {
      try { unsubscribe() } catch (_) { warning('INTEGRATION_CLEANUP_FAILED') }
    }
    unsubscribe = null
  }
  return { start, stop }
}
module.exports = { createIntegratedRedirect, canRun }

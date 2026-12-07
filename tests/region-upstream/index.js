'use strict'
const { createRedirectService } = require('./lib/redirect-service')
let service = null
const { startupOptions } = require('./lib/startup-options')
const { createLogger, debugEnabled } = require('./lib/logger')
function pluginDidLoad() {
  if (service) return
  const log = createLogger({ debug: debugEnabled(typeof process === 'undefined' ? undefined : process.env) })
  try {
    service = createRedirectService({ document: window.document, MutationObserver: window.MutationObserver,
      ...startupOptions(window, log), log })
    service.start()
  } catch (_) {
    service = null
    log('SERVICE_INIT_FAILED')
  }
}
function pluginWillUnload() {
  if (!service) return
  service.stop()
  service = null
}
module.exports = { pluginDidLoad, pluginWillUnload }

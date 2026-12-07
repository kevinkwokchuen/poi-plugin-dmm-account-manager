'use strict'
const PREFIX = '[DMM Region Redirect] '
const normal = new Set([
  'SERVICE_ENABLED', 'SERVICE_DISABLED', 'SERVICE_INIT_FAILED',
  'WEBVIEW_BOUND', 'WEBVIEW_GONE', 'WEBVIEW_DISCOVERY_FAILED',
  'GAME_RECOVERY_STARTED', 'FALLBACK_RECOVERY_STARTED',
  'RETRY_LIMIT_REACHED', 'RECOVERY_LOAD_FAILED'
])
const diagnostic = new Set([
  'WEBVIEW_ATTACHED', 'STARTUP_ELIGIBLE', 'STARTUP_ALREADY_CHECKED',
  'STARTUP_WINDOW_EXPIRED', 'STARTUP_CONFIG_UNAVAILABLE', 'STARTUP_HOMEPAGE_INVALID',
  'STARTUP_NAVIGATION_CHANGED', 'STARTUP_LOAD_FAILED', 'STARTUP_DESTINATION_RECOVERED',
  'STARTUP_CONTEXT_UNVERIFIED', 'STARTUP_AUTH_BRIDGE', 'STARTUP_AUTH_RETURN_MATCH',
  'STARTUP_AUTH_RETURN_UNVERIFIED', 'STARTUP_LOGIN_MATCH', 'STARTUP_LOGIN_SAME_GAME',
  'STARTUP_LOGIN_CONFLICT', 'STARTUP_GAME_MATCH', 'STARTUP_GAME_SAME_GAME', 'STARTUP_GAME_CONFLICT'
])
const phases = ['BIND', 'ATTACH', 'IN_PAGE', 'START', 'REDIRECT', 'COMMIT', 'FAIL', 'READY']
const classes = ['BLANK', 'REGION_DENIAL', 'HOMEPAGE_VARIANT', 'HOMEPAGE', 'UNVERIFIED_URL',
  'LOGIN_DESTINATION', 'OPAQUE_LOGIN', 'SAME_GAME_ROUTE', 'OTHER_GAME', 'OTHER_SERVICE',
  'OTHER_PLAY_ROUTE', 'OTHER_ARTEMIS_ROUTE', 'OTHER_GAMES_ROUTE', 'OTHER_DMM_ROUTE', 'EXTERNAL']
for (const phase of phases) for (const category of classes) diagnostic.add(`STARTUP_TRACE_${phase}_${category}`)
const warnings = new Set(['SERVICE_INIT_FAILED', 'WEBVIEW_DISCOVERY_FAILED', 'WEBVIEW_GONE', 'RECOVERY_LOAD_FAILED'])

// Only predetermined event codes may cross the logging boundary, even in debug mode.
// The debug flag is read once per activation; no new plugin setting or persistent state.
function createLogger({ debug = false, sink = console } = {}) {
  return code => {
    if (!normal.has(code) && !(debug === true && diagnostic.has(code))) return
    try {
      const method = warnings.has(code) ? 'warn' : 'info'
      sink[method](PREFIX + code)
    } catch (_) { /* logging must never affect navigation */ }
  }
}
function debugEnabled(env) {
  try { return env?.POI_DMM_REGION_REDIRECT_DEBUG === '1' } catch (_) { return false }
}
module.exports = { createLogger, debugEnabled }

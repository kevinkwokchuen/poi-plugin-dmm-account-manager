'use strict'
const { validateDestination } = require('./destination')
const STARTUP_MARK = Symbol.for('poi-plugin-dmm-region-redirect.startup-checked')
const WINDOW_MS = 60000
// Mirrors the default in poi v12.0.1 KanGameWrapper. Used only during
// the one-time startup window, never as a normal browsing fallback.
const POI_DEFAULT_HOMEPAGE = 'https://play.games.dmm.com/game/kancolle'
function startupOptions(host, log = () => {}, now = Date.now) {
  try {
    if (host[STARTUP_MARK]) { log('STARTUP_ALREADY_CHECKED'); return {} }
    host[STARTUP_MARK] = true
    const age = host.performance.now()
    if (!Number.isFinite(age) || age < 0 || age >= WINDOW_MS) { log('STARTUP_WINDOW_EXPIRED'); return {} }
    // Read the same Redux setting used by KanGameWrapper. Older hosts
    // expose config.get instead. Do not invent a default if neither API exists.
    let homepage
    if (typeof host.getStore === 'function') homepage = host.getStore('config.poi.misc.homepage')
    else if (typeof host.config?.get === 'function') homepage = host.config.get('poi.misc.homepage', POI_DEFAULT_HOMEPAGE)
    else { log('STARTUP_CONFIG_UNAVAILABLE'); return {} }
    if (homepage === undefined) homepage = POI_DEFAULT_HOMEPAGE
    if (!validateDestination(homepage)) { log('STARTUP_HOMEPAGE_INVALID'); return {} }
    log('STARTUP_ELIGIBLE')
    return { startupHomepage: homepage, startupDeadline: now() + (WINDOW_MS - age) }
  } catch (_) { log('STARTUP_CONFIG_UNAVAILABLE'); return {} }
}
module.exports = { startupOptions, POI_DEFAULT_HOMEPAGE }

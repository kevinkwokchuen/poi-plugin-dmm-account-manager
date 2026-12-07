'use strict'
const { NavigationContext } = require('./navigation-context')
const { isRegionUnavailable, validateDestination, extractLoginDestination, matchesStartupRoute, startupURLClass, startupDestinationRelation, compatibleStartupRoute } = require('./destination')
const SELECTOR = 'webview.kancolle-webview'

// Use the renderer's webview DOM events directly. No global WebContents scan,
// remote listeners, guest script injection, or polling.
function createRedirectService({ document, MutationObserver, now = () => Date.now(),
  setTimer = setTimeout, clearTimer = clearTimeout, log = () => {},
  startupHomepage = null, startupDeadline = null }) {
  const startupDestination = validateDestination(startupHomepage)
  let startupAvailable = !!startupDestination && Number.isFinite(startupDeadline) && now() < startupDeadline
  let active = false
  let observer = null
  let binding = null
  const emit = code => { try { log(code) } catch (_) {} }
  function findView() {
    const views = document.querySelectorAll(SELECTOR)
    return views.length === 1 && views[0].isConnected ? views[0] : null
  }
  function idOf(view) {
    try {
      const id = view.getWebContentsId()
      return Number.isSafeInteger(id) && id > 0 ? id : null
    } catch (_) { return null }
  }
  function currentURL(view) {
    try { return view.getURL() } catch (_) { return null }
  }
  function cancel(b) {
    if (b.timer !== null) clearTimer(b.timer)
    b.timer = null
  }
  function reset(b) { cancel(b); b.attempt++; b.startup = false; b.startupSeeded = false; b.state.reset() }
  function unbind() {
    if (!binding) return
    const b = binding
    binding = null
    reset(b)
    for (const [name, handler] of Object.entries(b.handlers)) b.view.removeEventListener(name, handler)
  }
  function bind(view) {
    const b = { view, id: idOf(view), state: new NavigationContext(now), timer: null, handlers: {}, dead: false, attempt: 0 }
    b.startup = startupAvailable && now() < startupDeadline
    b.startupSeeded = false
    b.startupSeen = false
    b.startupLoginAnchored = false
    b.startupOpaquePending = false
    b.startupTraceRemaining = b.startup ? 40 : 0
    startupAvailable = false // Only the first binding; never a replacement or re-enable.
    binding = b
    // Require live selector membership and the same guest identity before any
    // action. Events prior to attachment may lack an id; never recover then.
    function validBinding() {
      if (!active || binding !== b || b.dead || findView() !== view) return false
      const id = idOf(view)
      if (id === null) return false
      if (b.id !== null && b.id !== id) reset(b)
      b.id = id
      return true
    }
    // History is optional negative evidence, not a prerequisite. A missing
    // API, absent preceding entry or extra entries cannot veto startup alone.
    // If a different validated service is visible, or the user went back in
    // history, do not assume the configured homepage caused this denial.
    function conflictingHistory() {
      try {
        const wc = view.getWebContents()
        if (wc.id !== b.id) return true
        const h = wc.navigationHistory
        const index = h.getActiveIndex()
        if (index >= 0 && index < h.length() - 1) return true
        if (index <= 0) return false
        const previous = h.getEntryAtIndex(index - 1)?.url
        const dest = validateDestination(previous)
        if (dest) return startupDestinationRelation(dest, startupDestination) === 'CONFLICT'
        // A known login URL can establish a conflicting target as well;
        // do not read or retain login tokens from ambiguous history.
        const login = extractLoginDestination(previous)
        if (login) return startupDestinationRelation(login, startupDestination) === 'CONFLICT'
        if (typeof previous === 'string' && previous !== 'about:blank' && !isRegionUnavailable(previous)) {
          // Query/fragment variants of the configured public page are not
          // a conflicting destination. Never use their parameters as a target.
          return !matchesStartupRoute(previous, startupDestination)
        }
      } catch (_) { /* optional evidence unavailable */ }
      return false
    }
    function startupCanRecover() {
      return !!startupDestination && now() < startupDeadline &&
        isRegionUnavailable(currentURL(view)) && !conflictingHistory()
    }
    function disarmStartup(code) {
      if (b.startup) { b.startup = false; b.startupLoginAnchored = false; b.startupOpaquePending = false; emit(code) }
    }
    // Report event and route class only, not URLs, parameters, IDs or errors.
    // Trace the short startup window so an unexpected live transition is
    // diagnosable even if it disarms eligibility before denial arrives.
    function traceStartup(phase, url) {
      if (b.startupTraceRemaining > 0 && now() < startupDeadline) {
        b.startupTraceRemaining--
        emit('STARTUP_TRACE_' + phase + '_' + startupURLClass(url, startupDestination))
      }
    }
    function restrictStartup(url, phase = 'other') {
      if (!b.startup) return
      if (now() >= startupDeadline) { disarmStartup('STARTUP_WINDOW_EXPIRED'); return }
      if (url === 'about:blank' && !b.startupSeen) return
      const login = extractLoginDestination(url)
      const relation = login && startupDestinationRelation(login, startupDestination)
      if (login) emit('STARTUP_LOGIN_' + relation)
      // A matching explicit login destination can anchor a chain at its
      // start or during a server redirect (including a missed initial start).
      // An opaque account URL is transit evidence, never a target.
      if (phase === 'start') {
        if (b.startupOpaquePending) { disarmStartup('STARTUP_AUTH_RETURN_UNVERIFIED'); return }
        b.startupLoginAnchored = !!login && relation !== 'CONFLICT'
        b.startupOpaquePending = false
      } else if (phase === 'redirect' && login && relation !== 'CONFLICT') {
        b.startupLoginAnchored = true
      }
      if (phase === 'redirect' && b.startupLoginAnchored &&
          startupURLClass(url, startupDestination) === 'OPAQUE_LOGIN') {
        b.startupOpaquePending = true
        emit('STARTUP_AUTH_BRIDGE')
        return
      }
      if (b.startupOpaquePending) {
        // Require an observed return to a compatible public game/service
        // route in the same redirect chain. Do not retry on opaque denial,
        // commit, or an unrelated destination.
        if (phase === 'redirect' && !login && compatibleStartupRoute(url, startupDestination)) {
          b.startupOpaquePending = false
          emit('STARTUP_AUTH_RETURN_MATCH')
        } else if (phase === 'redirect' && login && relation !== 'CONFLICT') {
          return
        } else {
          disarmStartup('STARTUP_AUTH_RETURN_UNVERIFIED')
          return
        }
      }
      if (phase === 'redirect' && !login) {
        const dest = validateDestination(url)
        if (dest && dest.kind === 'game') emit('STARTUP_GAME_' + startupDestinationRelation(dest, startupDestination))
      }
      if (isRegionUnavailable(url) || compatibleStartupRoute(url, startupDestination)) {
        b.startupSeen = true
        // A committed document ends the server-redirect chain.
        if (phase === 'commit' || phase === 'ready') b.startupLoginAnchored = false
        return
      }
      disarmStartup('STARTUP_NAVIGATION_CHANGED')
    }
    function startupReadyCheck() {
      if (!validBinding() || !isRegionUnavailable(currentURL(view))) return
      if (!b.startup && !b.state.plan()) return
      try { if (view.isLoading() === false) b.handlers['dom-ready']() } catch (_) { /* wait for real dom-ready */ }
    }
    function navigation(event, type) {
      if (!event || event.isMainFrame !== true || typeof event.url !== 'string' || !validBinding()) return
      const inPage = type === 'inPage' || event.isInPlace === true || event.isSameDocument === true
      traceStartup(inPage ? 'IN_PAGE' : type === 'start' ? 'START' : 'REDIRECT', event.url)
      // A same-document update of the configured route is not a new
      // destination. For an already scheduled startup denial, a fragment or
      // query change on that same denial page cannot renew the retry budget.
      if (inPage && (b.startup || b.startupSeeded)) {
        if (b.startupSeeded && isRegionUnavailable(event.url) && isRegionUnavailable(currentURL(view))) return
        if (b.startup && (compatibleStartupRoute(event.url, startupDestination) || isRegionUnavailable(event.url))) {
          restrictStartup(event.url)
          b.state.inPage() // ordinary evidence is still invalidated
          return
        }
      }
      cancel(b)
      // Homepage recovery is only for the initial homepage/denial sequence.
      // Any other observed top-level navigation permanently disarms it.
      if (b.startupSeeded) { b.startupSeeded = false; b.state.clearEvidence() }
      if (inPage) disarmStartup('STARTUP_NAVIGATION_CHANGED')
      else restrictStartup(event.url, type)
      if (inPage) b.state.inPage()
      else b.state[type](event.url)
    }
    b.handlers = {
      'did-attach': () => {
        const id = idOf(view)
        if (b.dead && id !== null && id !== b.id) { reset(b); b.dead = false; b.id = id }
        if (validBinding()) {
          emit('WEBVIEW_ATTACHED')
          const url = currentURL(view)
          traceStartup('ATTACH', url)
          if (url && url !== 'about:blank') restrictStartup(url)
          startupReadyCheck()
        }
      },
      'did-start-navigation': e => navigation(e, 'start'),
      'did-redirect-navigation': e => navigation(e, 'redirect'),
      'did-navigate': e => {
        // This webview event is main-frame-only by Electron's contract.
        if (!e || e.isMainFrame === false || typeof e.url !== 'string' || !validBinding()) return
        traceStartup('COMMIT', e.url)
        cancel(b)
        restrictStartup(e.url, 'commit')
        if (b.startupSeeded) { b.startupSeeded = false; b.state.clearEvidence() }
        const wasRetrying = b.state.retrying
        b.state.commit(e.url)
        if (wasRetrying && b.state.blocked && isRegionUnavailable(e.url)) emit('RETRY_LIMIT_REACHED')
      },
      'did-navigate-in-page': e => navigation(e, 'inPage'),
      'did-fail-load': e => {
        if (e?.isMainFrame === true && validBinding()) {
          cancel(b)
          // A superseded initial homepage request may report ERR_ABORTED.
          // Keep only the startup evidence, never an ordinary retry budget.
          traceStartup('FAIL', e.validatedURL)
          const expectedAbort = b.startup && e.errorCode === -3 &&
            compatibleStartupRoute(e.validatedURL, startupDestination)
          if (!expectedAbort) disarmStartup('STARTUP_LOAD_FAILED')
          b.startupSeeded = false; b.state.fail()
        }
      },
      'did-stop-loading': startupReadyCheck,
      'dom-ready': () => {
        if (!validBinding()) return
        const url = currentURL(view)
        traceStartup('READY', url)
        if (!url) { reset(b); return }
        if (!isRegionUnavailable(url)) {
          restrictStartup(url, 'ready')
          if (b.startupSeeded) { b.startupSeeded = false; b.state.clearEvidence() }
          cancel(b)
          const wasRetrying = b.state.retrying
          b.state.normalReady(url)
          if (wasRetrying && !b.state.retrying) b.attempt++
          return
        }
        if (b.timer !== null) return
        let plan = b.state.plan()
        if (b.startupOpaquePending) disarmStartup('STARTUP_AUTH_RETURN_UNVERIFIED')
        if (!plan && b.startup) {
          b.startup = false // One startup opportunity, never re-arm from history.
          // A login start can be observed without its commit/redirect events.
          // Replace only compatible, unspent evidence with the configured
          // startup destination when the actual guest is now at denial.
          const evidence = b.state.context
          const compatibleEvidence = !evidence || startupDestinationRelation(evidence, startupDestination) !== 'CONFLICT'
          const canRecover = startupCanRecover() && compatibleEvidence
          if (canRecover && !b.state.consumed && !b.state.retrying && !b.state.blocked) {
            b.state.clearEvidence()
          }
          if (canRecover && b.state.seedStartupDenial(startupDestination, startupDeadline)) {
            b.startupSeeded = true
            emit('STARTUP_DESTINATION_RECOVERED')
            plan = b.state.plan()
          } else emit('STARTUP_CONTEXT_UNVERIFIED')
        }
        if (!plan) return
        b.startup = false
        const expectedId = b.id
        b.timer = setTimer(() => {
          b.timer = null
          if (!validBinding() || b.id !== expectedId || !isRegionUnavailable(currentURL(view))) return
          if (b.startupSeeded && !startupCanRecover()) {
            b.startupSeeded = false; b.state.clearEvidence(); emit('STARTUP_CONTEXT_UNVERIFIED'); return
          }
          if (!b.state.consume(plan)) return
          b.startupSeeded = false
          // Consumed BEFORE loadURL; its own events cannot re-arm the budget.
          const attempt = ++b.attempt
          emit(plan.kind === 'game' ? 'GAME_RECOVERY_STARTED' : 'FALLBACK_RECOVERY_STARTED')
          try {
            Promise.resolve(view.loadURL(plan.url)).catch(() => {
              if (active && binding === b && b.attempt === attempt && b.state.retrying) { b.state.fail(); emit('RECOVERY_LOAD_FAILED') }
            })
          } catch (_) { b.state.fail(); emit('RECOVERY_LOAD_FAILED') }
        }, plan.delay)
      },
      'render-process-gone': () => { reset(b); b.dead = true; emit('WEBVIEW_GONE') },
      'destroyed': () => { reset(b); b.dead = true; emit('WEBVIEW_GONE') }
    }
    for (const [name, handler] of Object.entries(b.handlers)) view.addEventListener(name, handler)
    // The existing login seeding path is unchanged. On initial startup only,
    // a fully loaded denial may have missed all of the DOM navigation events.
    if (b.id !== null) b.state.seedLogin(currentURL(view))
    emit('WEBVIEW_BOUND')
    const initialURL = currentURL(view)
    traceStartup('BIND', initialURL)
    if (initialURL && initialURL !== 'about:blank') restrictStartup(initialURL)
    startupReadyCheck()
  }
  function reconcile() {
    if (!active) return
    try {
      const view = findView()
      if (binding && binding.view === view) return
      unbind()
      if (view) bind(view)
    } catch (_) { unbind(); emit('WEBVIEW_DISCOVERY_FAILED') }
  }
  function start() {
    if (active) return
    active = true
    try {
      observer = new MutationObserver(records => {
        // Avoid a full document query on unrelated host UI updates.
        if (!records || records.some(record => {
          if (record.type === 'attributes') return record.target.tagName === 'WEBVIEW'
          return [...record.addedNodes, ...record.removedNodes].some(node =>
            node === binding?.view || (binding && node.contains?.(binding.view)) || node.matches?.(SELECTOR) || node.querySelector?.(SELECTOR))
        })) reconcile()
      })
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
      reconcile()
      emit('SERVICE_ENABLED')
    } catch (_) { stop(); emit('SERVICE_INIT_FAILED') }
  }
  function stop() {
    if (!active) return
    active = false
    startupAvailable = false
    if (observer) observer.disconnect()
    observer = null
    unbind()
    emit('SERVICE_DISABLED')
  }
  return { start, stop }
}
module.exports = { createRedirectService, SELECTOR }

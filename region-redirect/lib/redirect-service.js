'use strict'
const { NavigationContext } = require('./navigation-context')
const { isRegionUnavailable, validateDestination, extractLoginDestination, matchesStartupRoute, startupURLClass, startupDestinationRelation, compatibleStartupRoute, isLoginTransit, loginDestinationEvidence } = require('./destination')
const SELECTOR = 'webview.kancolle-webview'

// Match only reproducible, parameter-free public login identities. Retain a
// fixed form and the already validated destination, never a raw login URL.
// Other encodings/channels remain on the original fail-closed path.
const LOGIN_FORMS = ['', '/', '/channel=games', '/channel=games/']
function publicLoginURL(context, form) {
  return 'https://accounts.dmm.com/service/login/password/=/path=' +
    encodeURIComponent(context.url) + form
}
function publicLoginForm(url, context) {
  if (!context?.login) return null
  const prefix = publicLoginURL(context, '')
  return LOGIN_FORMS.find(form => url === prefix + form) ?? null
}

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
  function reset(b) { cancel(b); b.attempt++; b.startup = false; b.startupSeeded = false; b.startupTargetObserved = false; b.denialAt = null; b.abortCandidate = null; b.state.reset() }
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
    b.startupTargetObserved = false
    b.denialAt = null
    b.abortCandidate = null
    b.startupTraceRemaining = b.startup ? 40 : 0
    startupAvailable = false // Only the first binding; never a replacement or re-enable.
    binding = b
    // Require live selector membership and the same guest identity before any
    // action. Events prior to attachment may lack an id; never recover then.
    function validBinding() {
      if (!active || binding !== b || b.dead || findView() !== view) { b.abortCandidate = null; return false }
      const id = idOf(view)
      if (id === null) { b.abortCandidate = null; return false }
      if (b.id !== null && b.id !== id) reset(b)
      b.id = id
      return true
    }
    // History is optional negative evidence, not a prerequisite. A missing
    // API, absent preceding entry or extra entries cannot veto startup alone.
    // If a different validated service is visible, or the user went back in
    // history, do not assume the configured homepage caused this denial.
    function conflictingHistory(target = startupDestination, anchored = b.startupTargetObserved) {
      try {
        const wc = view.getWebContents()
        if (wc.id !== b.id) return true
        const h = wc.navigationHistory
        const index = h.getActiveIndex()
        if (index >= 0 && index < h.length() - 1) return true
        if (index <= 0) return false
        const previous = h.getEntryAtIndex(index - 1)?.url
        const dest = validateDestination(previous)
        if (dest) return startupDestinationRelation(dest, target) === 'CONFLICT'
        // A known login URL can establish a conflicting target as well;
        // do not read or retain login tokens from ambiguous history.
        const login = loginDestinationEvidence(previous)
        if (login) return startupDestinationRelation(login, target) === 'CONFLICT'
        if (typeof previous === 'string' && previous !== 'about:blank' && !isRegionUnavailable(previous)) {
          // Query/fragment variants of the configured public page are not
          // a conflicting destination. Never use their parameters as a target.
          return !(matchesStartupRoute(previous, target) || (anchored && isLoginTransit(previous)))
        }
      } catch (_) { /* optional evidence unavailable */ }
      return false
    }
    function startupCanRecover() {
      return !!startupDestination && now() < startupDeadline &&
        isRegionUnavailable(currentURL(view)) && !conflictingHistory()
    }
    function disarmStartup(code) {
      if (b.startup) { b.startup = false; b.startupTargetObserved = false; emit(code) }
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
      // An explicitly validated target is sufficient. Login-family URLs are
      // neutral transit, never targets. No endpoint/return-chain state.
      if (login && relation !== 'CONFLICT') b.startupTargetObserved = true
      if (b.startupTargetObserved && isLoginTransit(url)) {
        const explicit = loginDestinationEvidence(url)
        if (!explicit || startupDestinationRelation(explicit, startupDestination) !== 'CONFLICT') {
          b.startupSeen = true
          if (!login) emit('STARTUP_DESTINATION_RETAINED')
          return
        }
      }
      if (phase === 'redirect' && !login) {
        const dest = validateDestination(url)
        if (dest && dest.kind === 'game') emit('STARTUP_GAME_' + startupDestinationRelation(dest, startupDestination))
      }
      if (isRegionUnavailable(url) || compatibleStartupRoute(url, startupDestination)) {
        b.startupSeen = true
        // A completed public document ends an explicitly anchored flow.
        // Keep the original initial homepage client-redirect allowance.
        if (!login && !isRegionUnavailable(url) && b.startupTargetObserved &&
            (phase === 'commit' || phase === 'ready')) disarmStartup('STARTUP_NAVIGATION_CHANGED')
        return
      }
      disarmStartup('STARTUP_NAVIGATION_CHANGED')
    }
    function startupReadyCheck() {
      if (!validBinding() || !isRegionUnavailable(currentURL(view))) return
      if (!b.startup && !b.state.plan()) return
      try { if (view.isLoading() === false) b.handlers['dom-ready']() } catch (_) { /* wait for real dom-ready */ }
    }
    // Recognize only the N3-shaped observed chain: explicit login start and
    // commit, distinct opaque login start, direct denial redirect, then the
    // old document's abort before successor commit/readiness. No request ID
    // exists in these webview events. Never reconstruct cleared evidence.
    function eligibleAbortContext() {
      const state = b.state
      return !b.startup && !b.startupSeeded && !state.retrying && !state.blocked &&
        !state.consumed && state.context?.login
    }
    function observeAbortNavigation(url, type) {
      const previous = b.abortCandidate
      b.abortCandidate = null
      if (!eligibleAbortContext()) return
      const context = b.state.context
      if (type === 'start') {
        if (previous?.phase === 'committed' && previous.context === context &&
            isLoginTransit(url) && !loginDestinationEvidence(url) &&
            url !== publicLoginURL(context, previous.form)) {
          previous.phase = 'successor'; b.abortCandidate = previous
        } else {
          const form = publicLoginForm(url, context)
          if (form !== null) b.abortCandidate = { context, form, phase: 'started' }
        }
      } else if (type === 'redirect' && previous?.phase === 'successor' &&
          previous.context === context && isRegionUnavailable(url) && b.state.denialAt !== null) {
        previous.phase = 'denial'; b.abortCandidate = previous
      }
    }
    function observeAbortCommit(url) {
      const previous = b.abortCandidate
      b.abortCandidate = null
      if (previous?.phase === 'started' && eligibleAbortContext() &&
          previous.context === b.state.context && url === publicLoginURL(previous.context, previous.form)) {
        previous.phase = 'committed'; b.abortCandidate = previous
      }
    }
    function supersededAbort(event) {
      const previous = b.abortCandidate
      b.abortCandidate = null // One use; repeated/ambiguous aborts still fail closed.
      return event.errorCode === -3 && previous?.phase === 'denial' &&
        eligibleAbortContext() && previous.context === b.state.context &&
        b.timer === null && b.state.denialAt !== null && !b.state.committedDenial &&
        event.validatedURL === publicLoginURL(previous.context, previous.form) && b.state.valid()
    }
    function navigation(event, type) {
      if (event?.isMainFrame === false) return
      if (event?.isMainFrame !== true || typeof event.url !== 'string' || !validBinding()) { b.abortCandidate = null; return }
      const inPage = type === 'inPage' || event.isInPlace === true || event.isSameDocument === true
      if (inPage) b.abortCandidate = null
      traceStartup(inPage ? 'IN_PAGE' : type === 'start' ? 'START' : 'REDIRECT', event.url)
      // A same-document update of the configured route is not a new
      // destination. For an already scheduled startup denial, a fragment or
      // query change on that same denial page cannot renew the retry budget.
      if (inPage && b.startupSeeded && isRegionUnavailable(event.url) && isRegionUnavailable(currentURL(view))) return
      cancel(b)
      // Homepage recovery is only for the initial homepage/denial sequence.
      // Any other observed top-level navigation permanently disarms it.
      if (b.startupSeeded) { b.startupSeeded = false; b.state.clearEvidence() }
      if (!inPage) b.denialAt = isRegionUnavailable(event.url) ? (b.denialAt ?? now()) : null
      restrictStartup(event.url, inPage ? 'inPage' : type)
      if (inPage) b.state.inPage(event.url)
      else {
        b.state[type](event.url)
        observeAbortNavigation(event.url, type)
      }
    }
    b.handlers = {
      'did-attach': () => {
        b.abortCandidate = null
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
        if (e?.isMainFrame === false) return
        if (!e || typeof e.url !== 'string' || !validBinding()) { b.abortCandidate = null; return }
        traceStartup('COMMIT', e.url)
        cancel(b)
        restrictStartup(e.url, 'commit')
        b.denialAt = isRegionUnavailable(e.url) ? (b.denialAt ?? now()) : null
        if (b.startupSeeded) { b.startupSeeded = false; b.state.clearEvidence() }
        const wasRetrying = b.state.retrying
        b.state.commit(e.url)
        observeAbortCommit(e.url)
        if (wasRetrying && b.state.blocked && isRegionUnavailable(e.url)) emit('RETRY_LIMIT_REACHED')
      },
      'did-navigate-in-page': e => navigation(e, 'inPage'),
      'did-fail-load': e => {
        if (e?.isMainFrame !== true && e?.isMainFrame !== false) b.abortCandidate = null
        if (e?.isMainFrame === true && validBinding()) {
          if (supersededAbort(e)) return
          cancel(b)
          // A superseded initial homepage request may report ERR_ABORTED.
          // Keep only the startup evidence, never an ordinary retry budget.
          traceStartup('FAIL', e.validatedURL)
          const expectedAbort = b.startup && e.errorCode === -3 &&
            compatibleStartupRoute(e.validatedURL, startupDestination)
          if (!expectedAbort) { disarmStartup('STARTUP_LOAD_FAILED'); b.denialAt = null }
          b.startupSeeded = false; b.state.fail()
        }
      },
      'did-stop-loading': () => { b.abortCandidate = null; startupReadyCheck() },
      'dom-ready': () => {
        if (!validBinding()) return
        b.abortCandidate = null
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
          if (canRecover && b.state.seedStartupDenial(startupDestination, startupDeadline, b.denialAt ?? now())) {
            b.startupSeeded = true
            emit('STARTUP_DESTINATION_RECOVERED')
            plan = b.state.plan()
          } else emit('STARTUP_CONTEXT_UNVERIFIED')
        }
        if (!plan) return
        const checkHistory = b.state.context.login || b.state.continuationObserved
        const target = { url: plan.url, kind: plan.kind }
        if (checkHistory && conflictingHistory(target, true)) {
          b.state.clearEvidence(); b.startup = false; emit('STARTUP_CONTEXT_UNVERIFIED'); return
        }
        b.startup = false
        const expectedId = b.id
        b.timer = setTimer(() => {
          b.timer = null
          if (!validBinding() || b.id !== expectedId || !isRegionUnavailable(currentURL(view))) return
          if (b.startupSeeded && !startupCanRecover()) {
            b.startupSeeded = false; b.state.clearEvidence(); emit('STARTUP_CONTEXT_UNVERIFIED'); return
          }
          if (checkHistory && conflictingHistory(target, true)) {
            b.state.clearEvidence(); emit('STARTUP_CONTEXT_UNVERIFIED'); return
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

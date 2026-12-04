'use strict'
const { randomUUID, randomInt } = require('crypto')
const { validObservedUsername } = require('./account-vault.cjs')
const WEBVIEW = 'webview.kancolle-webview'
const ORIGIN = 'https://accounts.dmm.com'
const LOGIN = '/service/login/password'
const AUTH = LOGIN + '/authenticate'
const ATTEMPT_WINDOW = 120000
const DEPARTURE_WINDOW = 10000
const RETRIES = [350, 700, 1200]
const SETTLE_MS = 750
const DOM_RETRIES = [350, 700, 1200]
function url(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null } catch (_) { return null }
}
function loginPage(value) {
  const u = url(value)
  return !!u && u.origin === ORIGIN && (u.pathname === LOGIN || u.pathname === LOGIN + '/' || u.pathname.startsWith(LOGIN + '/=/'))
}
function gamePage(value) {
  const u = url(value)
  return !!u && ((u.origin === 'https://play.games.dmm.com' && /^\/game\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) || (u.origin === 'https://artemis.games.dmm.com' && /^\/member\/pc\/init-game-frame\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)))
}
function regionLock(value) {
  const u = url(value)
  return !!u && u.origin === 'https://special.dmm.com' && /^\/not-available-in-your-region\/?$/.test(u.pathname)
}
function dmmPage(value) {
  const u = url(value)
  return !!u && (u.hostname === 'dmm.com' || u.hostname.endsWith('.dmm.com'))
}
function accountPage(value) {
  const u = url(value)
  return !!u && u.origin === ORIGIN
}
function servicePage(value) {
  return dmmPage(value) && !accountPage(value) && !regionLock(value)
}
// Return booleans only, not DOM contents, link destinations or user data.
// The exact expected document is checked again inside the isolated world.
function signedInScript(expected) {
  return `(() => {
    if (location.href !== ${JSON.stringify(expected)} || location.protocol !== 'https:' ||
        !(location.hostname === 'dmm.com' || location.hostname.endsWith('.dmm.com'))) return null;
    const elements = Array.from(document.querySelectorAll('a, button, [role="button"], [role="menuitem"]'));
    const hasLabel = pattern => elements.some(el => [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].some(v => pattern.test((v || '').trim())));
    const logoutLabel = hasLabel(/^(ログアウト|Log out|Logout|Sign out)$/i);
    const loginLabel = hasLabel(/^(ログイン|Log in|Login|Sign in)$/i);
    const logoutLink = elements.some(el => {
      if (!el.href) return false;
      try {
        const u = new URL(el.href, location.href);
        return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
          (u.hostname === 'dmm.com' || u.hostname.endsWith('.dmm.com')) && /\\/logout(?:\\/|$)/i.test(u.pathname);
      } catch (_) { return false; }
    });
    return { signedIn: logoutLabel && logoutLink && !loginLabel, signedOut: loginLabel && !logoutLabel && !logoutLink };
  })()`
}
function guestScript(key) {
  // Password element is used only for form validation; never read its value.
  return `(() => {
    const key = ${JSON.stringify(key)};
    const origin = ${JSON.stringify(ORIGIN)}, path = ${JSON.stringify(LOGIN)}, auth = ${JSON.stringify(AUTH)};
    function validated() {
      if (location.origin !== origin || !(location.pathname === path || location.pathname === path + '/' || location.pathname.startsWith(path + '/=/'))) return null;
      const login = document.querySelector('input#login_id[name="login_id"][type="email"]');
      const pass = document.querySelector('input#password[name="password"][type="password"]');
      if (!login || !pass || !login.form || login.form !== pass.form) return null;
      const form = login.form, action = new URL(form.action);
      if (action.origin !== origin || action.pathname !== auth || form.method.toLowerCase() !== 'post') return null;
      return { login, form };
    }
    const initial = validated();
    if (!initial) return null;
    return new Promise(resolve => {
      const controller = new AbortController();
      const finish = value => { controller.abort(); delete globalThis[key]; resolve(value); };
      globalThis[key] = () => finish(null);
      initial.form.addEventListener('submit', event => {
        const current = validated();
        if (!event.isTrusted || !current || current.login !== initial.login || current.form !== initial.form || event.target !== initial.form) return;
        const button = event.submitter;
        if (button && ((button.hasAttribute('formaction') && (new URL(button.formAction).origin !== origin || new URL(button.formAction).pathname !== auth)) || (button.hasAttribute('formmethod') && button.formMethod.toLowerCase() !== 'post'))) return;
        const username = current.login.value;
        if (typeof username !== 'string' || !username || username.length > 320) { finish(null); return; }
        finish({ key, username, submittedAt: Date.now() });
      }, { capture: true, passive: true, signal: controller.signal });
    });
  })()`
}
class LoginObserver {
  constructor({ save, resolveContents, warn = () => {}, trace = () => {}, settleMs = SETTLE_MS, document: doc = globalThis.document, MutationObserver: Observer = globalThis.MutationObserver }) {
    this.save = save; this.resolveContents = resolveContents; this.warn = warn; this.trace = trace; this.settleMs = settleMs; this.doc = doc; this.Observer = Observer
    this.live = false; this.view = null; this.run = null; this.retry = null; this.listeners = null
  }
  start() {
    if (this.live) return
    this.live = true
    this.mutation = new this.Observer(() => { if (!this.view || !this.view.isConnected || this.doc.querySelector(WEBVIEW) !== this.view) this.attach() })
    this.mutation.observe(this.doc.documentElement, { childList: true, subtree: true })
    this.attach()
  }
  target(view) { return this.live && view && this.view === view && view.isConnected && this.doc.querySelector(WEBVIEW) === view }
  current(run) { return this.run === run && this.target(run.view) }
  report(code) { try { this.trace(code) } catch (_) {} }
  invalidate(run) {
    clearTimeout(run.checkTimer); run.checkTimer = null; run.epoch++; run.evidence = null; run.loadedAddress = null; run.checking = false; run.checked = false
  }
  cancel(reason) {
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    const run = this.run; this.run = null
    if (!run) return
    if (reason) this.report(reason)
    clearTimeout(run.timer)
    this.invalidate(run)
    run.username = null
    // Random private key prevents late cleanup from affecting another document.
    try {
      if (loginPage(run.view.getURL())) Promise.resolve(run.wc.executeJavaScriptInIsolatedWorld(run.world, [{ code: `typeof globalThis[${JSON.stringify(run.key)}] === 'function' && globalThis[${JSON.stringify(run.key)}]()` }])).catch(() => {})
    } catch (_) {}
  }
  reset() { this.cancel(); if (this.live) this.arm() }
  detach() {
    this.cancel()
    if (this.view && this.listeners) for (const [event, fn] of Object.entries(this.listeners)) this.view.removeEventListener(event, fn)
    this.view = null; this.listeners = null
  }
  destroy() { this.live = false; this.detach(); this.mutation?.disconnect(); this.mutation = null }
  attach() {
    const view = this.doc.querySelector(WEBVIEW)
    if (view === this.view) return
    this.detach()
    if (!view || !this.live) return
    this.view = view
    this.listeners = {
      'did-start-navigation': e => this.navigation(e),
      'did-redirect-navigation': e => this.navigation(e),
      'dom-ready': () => this.ready(false),
      'did-finish-load': () => this.ready(true),
      'did-stop-loading': () => this.ready(false),
      'did-fail-load': e => {
        if (!e.isMainFrame) return
        // A region redirect may abort the region-lock document. Only this
        // exact previously observed destination may be interrupted safely.
        if (e.errorCode === -3 && this.run?.sawRegion && regionLock(e.validatedURL)) return
        this.cancel('NAVIGATION_FAILED')
      },
      'did-navigate-in-page': e => {
        if (!e.isMainFrame) return
        const run = this.run
        if (!run?.departedAt || !dmmPage(e.url) || loginPage(e.url) || accountPage(e.url)) { this.cancel('IN_PAGE_RESET'); this.arm(); return }
        this.invalidate(run); if (run.saving) { this.cancel('NAVIGATION_CHANGED'); return }
        this.ready(true)
      },
      'render-process-gone': () => this.cancel()
    }
    for (const [event, fn] of Object.entries(this.listeners)) view.addEventListener(event, fn)
    this.arm()
  }
  navigation(event) {
    if (!event.isMainFrame || event.isInPlace) return
    const run = this.run
    if (!run) return
    if (loginPage(event.url)) { this.cancel('LOGIN_FORM_RETURNED'); return }
    if (!dmmPage(event.url)) { this.cancel('UNSUPPORTED_DESTINATION'); return }
    if (run.saving) { this.cancel('NAVIGATION_CHANGED'); return }
    this.invalidate(run)
    if (regionLock(event.url) && !run.sawRegion) { run.sawRegion = true; this.report('REGION_LOCK_DETECTED') }
    if (!run.departedAt) {
      run.departedAt = Date.now()
      clearTimeout(run.timer)
      run.timer = setTimeout(() => { if (this.current(run)) this.cancel('LOGIN_TIMEOUT') }, ATTEMPT_WINDOW)
    }
  }
  ready(finished) {
    const view = this.view
    if (!this.target(view)) return
    try {
      const address = view.getURL()
      if (loginPage(address)) { if (this.run?.departedAt) this.cancel('LOGIN_FORM_RETURNED'); this.arm(); return }
      const run = this.run
      if (!run) return
      if (!dmmPage(address)) { this.cancel('UNSUPPORTED_DESTINATION'); return }
      if (!finished || !run.departedAt) return
      if (regionLock(address)) {
        if (!run.sawRegion) { run.sawRegion = true; this.report('REGION_LOCK_DETECTED') }
        return
      }
      // Loaded authentication/challenge/error pages are not evidence.
      if (accountPage(address)) { this.cancel('AUTHENTICATION_PAGE_LOADED'); return }
      run.loadedAddress = address
      this.beginCheck(run)
    } catch (_) { this.cancel('OBSERVER_FAILED') }
  }
  beginCheck(run) {
    if (!run.username || !run.loadedAddress || run.checked || run.checking || run.evidence || run.saving) return
    if (!this.validCheck(run, run.loadedAddress, run.epoch)) return
    run.checking = true
    this.scheduleCheck(run, run.loadedAddress, run.epoch, this.settleMs, 0)
  }
  validCheck(run, address, epoch) {
    try { return this.current(run) && run.epoch === epoch && run.view.getURL() === address } catch (_) { return false }
  }
  scheduleCheck(run, address, epoch, delay, attempt) {
    run.checkTimer = setTimeout(() => { run.checkTimer = null; this.checkDestination(run, address, epoch, attempt) }, delay)
  }
  async checkDestination(run, address, epoch, attempt) {
    if (!this.validCheck(run, address, epoch)) return
    let result = null
    try {
      const loading = typeof run.view.isLoadingMainFrame === 'function' && run.view.isLoadingMainFrame()
      if (!loading) {
        if (gamePage(address)) result = { signedIn: true }
        else if (servicePage(address)) result = await run.wc.executeJavaScriptInIsolatedWorld(run.world, [{ code: signedInScript(address) }])
      }
    } catch (_) { if (this.validCheck(run, address, epoch)) this.report('DOM_PROBE_FAILED') }
    if (!this.validCheck(run, address, epoch)) return
    if (result?.signedIn === true && result?.signedOut !== true) {
      run.checking = false; run.checked = true; run.evidence = { address, epoch }
      this.report(gamePage(address) ? 'GAME_DESTINATION' : 'DOM_SIGNED_IN')
      this.promote(run)
    } else if (result?.signedOut === true && result?.signedIn !== true) {
      this.cancel('SIGNED_OUT_DOM')
    } else if (attempt < DOM_RETRIES.length) {
      this.scheduleCheck(run, address, epoch, DOM_RETRIES[attempt], attempt + 1)
    } else {
      run.checking = false; run.checked = true
      this.report('LOGIN_NOT_CONFIRMED')
      // Other DMM destinations remain inconclusive until navigation or timeout.
    }
  }
  arm(attempt = 0) {
    if (this.run || this.retry !== null || !this.target(this.view)) return
    const view = this.view
    try {
      if (!loginPage(view.getURL())) return
      const wc = this.resolveContents(view)
      if (!wc || typeof wc.executeJavaScriptInIsolatedWorld !== 'function') return
      const run = { view, wc, world: randomInt(1000, 100000), key: 'poi-login-' + randomUUID(), username: null, departedAt: 0, evidence: null, loadedAddress: null, epoch: 0, checkTimer: null, checking: false, checked: false, sawRegion: false, saving: false, timer: null }
      this.run = run
      Promise.resolve(wc.executeJavaScriptInIsolatedWorld(run.world, [{ code: guestScript(run.key) }])).then(value => {
        if (!this.current(run)) return
        if (!value || value.key !== run.key || !validObservedUsername(value.username) || !Number.isFinite(value.submittedAt)) {
          const departed = !!run.departedAt; this.cancel()
          if (!departed && attempt < RETRIES.length) this.retry = setTimeout(() => { this.retry = null; this.arm(attempt + 1) }, RETRIES[attempt])
          return
        }
        const now = Date.now()
        if (value.submittedAt > now || now - value.submittedAt > ATTEMPT_WINDOW || (run.departedAt && (run.departedAt < value.submittedAt || run.departedAt - value.submittedAt > DEPARTURE_WINDOW))) { this.cancel(); return }
        run.username = value.username; run.submittedAt = value.submittedAt
        this.report('SUBMISSION_OBSERVED')
        this.beginCheck(run)
        if (!run.departedAt) {
          clearTimeout(run.timer)
          run.timer = setTimeout(() => { if (this.current(run)) { this.cancel('DEPARTURE_TIMEOUT'); this.arm() } }, DEPARTURE_WINDOW)
        }
        this.promote(run)
      }).catch(() => { if (this.current(run)) this.cancel() })
    } catch (_) { this.cancel() }
  }
  async promote(run) {
    if (!this.current(run) || !run.evidence || !run.username || !run.departedAt || run.saving) return
    if (run.departedAt < run.submittedAt || run.departedAt - run.submittedAt > DEPARTURE_WINDOW || Date.now() - run.submittedAt > ATTEMPT_WINDOW) { this.cancel(); return }
    const { address, epoch } = run.evidence
    const active = () => this.validCheck(run, address, epoch)
    if (!active()) { this.cancel('NAVIGATION_CHANGED'); return }
    run.saving = true
    try { await this.save(run.username, active); if (active()) this.report('LOGIN_INFERRED') }
    catch (_) { if (this.current(run)) this.warn() }
    finally { if (this.current(run)) this.cancel() }
  }
}
module.exports = { LoginObserver, guestScript, loginPage, gamePage, regionLock, dmmPage, servicePage, signedInScript }

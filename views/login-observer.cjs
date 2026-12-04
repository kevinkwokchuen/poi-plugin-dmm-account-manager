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
function url(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null } catch (_) { return null }
}
function loginPage(value) {
  const u = url(value)
  return !!u && u.origin === ORIGIN && (u.pathname === LOGIN || u.pathname === LOGIN + '/' || u.pathname.startsWith(LOGIN + '/=/'))
}
function gamePage(value) {
  const u = url(value)
  return !!u && ((u.origin === 'https://play.games.dmm.com' && /^\/game\/kancolle\/?$/.test(u.pathname)) || (u.origin === 'https://artemis.games.dmm.com' && /^\/member\/pc\/init-game-frame\/kancolle\/?$/.test(u.pathname)))
}
function regionLock(value) {
  const u = url(value)
  return !!u && u.origin === 'https://special.dmm.com' && /^\/not-available-in-your-region\/?$/.test(u.pathname)
}
function dmmPage(value) {
  const u = url(value)
  return !!u && (u.hostname === 'dmm.com' || u.hostname.endsWith('.dmm.com'))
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
  constructor({ save, resolveContents, warn = () => {}, document: doc = globalThis.document, MutationObserver: Observer = globalThis.MutationObserver }) {
    this.save = save; this.resolveContents = resolveContents; this.warn = warn; this.doc = doc; this.Observer = Observer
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
  cancel() {
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    const run = this.run; this.run = null
    if (!run) return
    clearTimeout(run.timer)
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
      'dom-ready': () => this.ready(false),
      'did-finish-load': () => this.ready(true),
      'did-stop-loading': () => this.ready(false),
      'did-fail-load': e => { if (e.isMainFrame) this.cancel() },
      'did-navigate-in-page': e => { if (e.isMainFrame) { this.cancel(); this.arm() } },
      'render-process-gone': () => this.cancel()
    }
    for (const [event, fn] of Object.entries(this.listeners)) view.addEventListener(event, fn)
    this.arm()
  }
  navigation(event) {
    if (!event.isMainFrame || event.isInPlace) return
    const run = this.run
    if (!run) return
    if (loginPage(event.url) || regionLock(event.url) || !dmmPage(event.url)) { this.cancel(); return }
    if (!run.departedAt) {
      run.departedAt = Date.now()
      clearTimeout(run.timer)
      run.timer = setTimeout(() => { if (this.current(run)) this.cancel() }, ATTEMPT_WINDOW)
    }
  }
  ready(finished) {
    const view = this.view
    if (!this.target(view)) return
    try {
      const address = view.getURL()
      if (loginPage(address)) { if (this.run?.departedAt) this.cancel(); this.arm(); return }
      const run = this.run
      if (!run) return
      if (!dmmPage(address) || regionLock(address)) { this.cancel(); return }
      // An actual loaded non-game page (error/MFA/other account page) is
      // insufficient evidence. Only redirects without an intermediate load
      // can lead to an inference. Conservative false negatives are preferred.
      if (finished && run.departedAt) {
        if (gamePage(address)) { run.arrived = true; this.promote(run) }
        else this.cancel()
      }
    } catch (_) { this.cancel() }
  }
  arm(attempt = 0) {
    if (this.run || this.retry !== null || !this.target(this.view)) return
    const view = this.view
    try {
      if (!loginPage(view.getURL())) return
      const wc = this.resolveContents(view)
      if (!wc || typeof wc.executeJavaScriptInIsolatedWorld !== 'function') return
      const run = { view, wc, world: randomInt(1000, 100000), key: 'poi-login-' + randomUUID(), username: null, departedAt: 0, arrived: false, saving: false, timer: null }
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
        if (!run.departedAt) {
          clearTimeout(run.timer)
          run.timer = setTimeout(() => { if (this.current(run)) { this.cancel(); this.arm() } }, DEPARTURE_WINDOW)
        }
        this.promote(run)
      }).catch(() => { if (this.current(run)) this.cancel() })
    } catch (_) { this.cancel() }
  }
  async promote(run) {
    if (!this.current(run) || !run.arrived || !run.username || !run.departedAt || run.saving) return
    if (run.departedAt < run.submittedAt || run.departedAt - run.submittedAt > DEPARTURE_WINDOW || Date.now() - run.submittedAt > ATTEMPT_WINDOW) { this.cancel(); return }
    try { if (!gamePage(run.view.getURL())) { this.cancel(); return } } catch (_) { this.cancel(); return }
    run.saving = true
    try { await this.save(run.username, () => this.current(run)) }
    catch (_) { if (this.current(run)) this.warn() }
    finally { if (this.current(run)) this.cancel() }
  }
}
module.exports = { LoginObserver, guestScript, loginPage, gamePage }

import { getActiveAccount, getAccount, isCredentialSnapshotCurrent, storageErrorCode, isAutofillEnabled, readLastFilledAccount, saveLastFilledAccount } from './credential-storage'
const ORIGIN = 'https://accounts.dmm.com'
const LOGIN_PATH = '/service/login/password'
const AUTH_PATH = LOGIN_PATH + '/authenticate'
const WEBVIEW = 'webview.kancolle-webview'
const READY_EVENTS = ['dom-ready', 'did-finish-load', 'did-stop-loading']
const RETRY_DELAYS = [350, 700, 1200]

function isLoginURL(value) {
  try {
    const url = new URL(value)
    return url.origin === ORIGIN && !url.username && !url.password &&
      (url.pathname === LOGIN_PATH || url.pathname === LOGIN_PATH + '/' ||
       url.pathname.startsWith(LOGIN_PATH + '/=/'))
  } catch (_) {
    return false
  }
}

// Credential-free guest validation. This is used both for panel readiness and
// immediately before manual filling; no guest UI is created.
function guestValidation(beforeForm = '') {
  return `          const origin = ${JSON.stringify(ORIGIN)};
          const loginPath = ${JSON.stringify(LOGIN_PATH)};
          const authPath = ${JSON.stringify(AUTH_PATH)};
          if (location.origin !== origin || !(location.pathname === loginPath ||
              location.pathname === loginPath + '/' ||
              location.pathname.startsWith(loginPath + '/=/'))) return 'rejected';
          ${beforeForm}
          const login = document.querySelector('input#login_id[name="login_id"][type="email"]');
          const pass = document.querySelector('input#password[name="password"][type="password"]');
          if (!login || !pass) return 'not-ready';
          if (!login.form || login.form !== pass.form) return 'rejected';
          const form = login.form;
          const action = new URL(form.action);
          if (action.origin !== origin || action.pathname !== authPath ||
              form.method.toLowerCase() !== 'post') return 'rejected';
`
}

async function probeGuest(webview, script) {
  let timer
  try {
    return await Promise.race([
      webview.executeJavaScript(script),
      new Promise(resolve => { timer = setTimeout(() => resolve('not-ready'), 3000) })
    ])
  } finally { if (timer !== undefined) clearTimeout(timer) }
}

class AutoLoginService {
  constructor() {
    this.hasInitialized = false
    this.generation = 0
    this.navigation = 0
    this.retryTimer = null
    this.fillTimer = null
    this.webview = null
    this.loadListener = null
    this.navigationListener = null
    this.inPageListener = null
    this.observer = null
    this.completed = false
    this.inFlight = null
    this.manualReady = false
    this.manualCheckAvailable = false
    this.readinessListeners = new Set()
    this.readinessTimer = null
    this.readinessRun = null
    this.manualSequence = 0
    this.autoEnabled = true
    this.autoEpoch = 0
    this.lastFilled = null
    this.historyEpoch = 0
    this.fillListeners = new Set()
  }

  setEnabled(enabled) {
    const next = enabled === true
    if (!this.hasInitialized) {
      this.autoEnabled = next
      this.initialize()
      return
    }
    if (next === this.autoEnabled) return
    this.autoEnabled = next
    this.autoEpoch++
    if (this.fillTimer !== null) clearTimeout(this.fillTimer)
    this.fillTimer = null
    if (next) {
      this.completed = false
      this.newActivation()
      this.scheduleFill(this.webview)
    }
    this.refreshReadiness()
  }

  newActivation() {
    this.activation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  }

  initialize() {
    if (this.hasInitialized) return
    this.hasInitialized = true
    this.generation++
    this.restoreLastFilled()
    // Only a new document or an explicit reactivation permits another fill.
    this.newActivation()
    console.log('[auto-login] Service initialized')
    this.observer = new MutationObserver(() => {
      if (!this.webview || !this.webview.isConnected) this.autoFillCredentials()
    })
    this.observer.observe(document.documentElement, { childList: true, subtree: true })
    this.autoFillCredentials()
  }

  cancelFill() {
    if (this.fillTimer !== null) clearTimeout(this.fillTimer)
    this.fillTimer = null
    this.navigation++
    this.completed = false
    this.inFlight = null
    this.clearReadiness()
  }

  detachWebview() {
    this.cancelFill()
    if (this.webview) {
      for (const event of READY_EVENTS) this.webview.removeEventListener(event, this.loadListener)
      this.webview.removeEventListener('did-start-navigation', this.navigationListener)
      this.webview.removeEventListener('did-navigate-in-page', this.inPageListener)
    }
    this.webview = null
    this.loadListener = null
    this.navigationListener = null
    this.inPageListener = null
  }

  autoFillCredentials() {
    if (!this.hasInitialized) return
    const webview = document.querySelector(WEBVIEW)
    if (webview && webview === this.webview) return
    this.detachWebview()
    if (!webview) {
      if (this.retryTimer === null) {
        const generation = this.generation
        this.retryTimer = setTimeout(() => {
          if (!this.hasInitialized || generation !== this.generation) return
          this.retryTimer = null
          this.autoFillCredentials()
        }, 2000)
      }
      return
    }
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.webview = webview
    this.navigationListener = event => {
      if (event.isMainFrame && !event.isInPlace) this.cancelFill()
      else if (event.isMainFrame) this.clearReadiness()
    }
    this.loadListener = event => {
      // Some reload paths may not emit a navigation event on the element.
      // A fresh DOM gets a fresh marker; same-document events cannot refill it.
      if (event.type === 'dom-ready') this.cancelFill()
      else this.completed = false
      this.scheduleFill(webview)
      this.refreshReadiness()
    }
    this.inPageListener = event => { if (event.isMainFrame) this.refreshReadiness() }
    webview.addEventListener('did-start-navigation', this.navigationListener)
    webview.addEventListener('did-navigate-in-page', this.inPageListener)
    for (const event of READY_EVENTS) webview.addEventListener(event, this.loadListener)
    // Also handle enabling while the login page is already open.
    this.scheduleFill(webview)
    this.refreshReadiness()
  }

  publishReadiness(ready, canCheck = false) {
    if (this.manualReady === ready && this.manualCheckAvailable === canCheck) return
    this.manualReady = ready
    this.manualCheckAvailable = canCheck
    for (const listener of [...this.readinessListeners]) {
      try { listener(ready, canCheck) } catch (_) { /* panel failure must not affect service */ }
    }
  }

  clearReadiness() {
    if (this.readinessTimer !== null) clearTimeout(this.readinessTimer)
    this.readinessTimer = null
    this.readinessRun = null
    this.publishReadiness(false)
  }

  subscribeManualReadiness(listener) {
    this.readinessListeners.add(listener)
    listener(this.manualReady, this.manualCheckAvailable)
    this.refreshReadiness()
    return () => {
      this.readinessListeners.delete(listener)
      if (!this.readinessListeners.size) this.clearReadiness()
    }
  }

  validTarget(webview) {
    return !!(this.hasInitialized && webview && webview === this.webview &&
      webview.isConnected && (typeof document === 'undefined' || document.querySelector(WEBVIEW) === webview) &&
      isLoginURL(webview.getURL()) && !webview.isLoading())
  }

  async refreshReadiness(attempt = 0) {
    if (!this.readinessListeners.size || this.readinessRun) return
    if (this.readinessTimer !== null) clearTimeout(this.readinessTimer)
    this.readinessTimer = null
    const webview = this.webview
    try { if (!this.validTarget(webview)) { this.publishReadiness(false); return } }
    catch (_) { this.publishReadiness(false); return }
    const run = {}
    const navigation = this.navigation
    const generation = this.generation
    this.readinessRun = run
    let result = 'not-ready'
    try {
      result = await probeGuest(webview, `(() => { ${guestValidation()} return 'ready'; })()`)
    } catch (_) { /* never log guest errors */ }
    if (this.readinessRun !== run) return
    this.readinessRun = null
    try {
      if (this.navigation !== navigation || this.generation !== generation || !this.validTarget(webview)) {
        this.publishReadiness(false)
        return
      }
    } catch (_) { this.publishReadiness(false); return }
    this.publishReadiness(result === 'ready', true)
    if (result === 'not-ready' && attempt + 1 < RETRY_DELAYS.length && this.readinessListeners.size) {
      this.readinessTimer = setTimeout(() => this.refreshReadiness(attempt + 1), RETRY_DELAYS[attempt])
    }
  }

  // A completed fill is local evidence only; it does not authenticate an account.
  getLastFilledAccount() {
    // Historical account ID, not a live vault snapshot. Renaming an account,
    // editing another account or changing Active must not erase the last fill.
    return this.lastFilled
  }

  publishLastFilled() {
    const id = this.getLastFilledAccount()
    for (const listener of [...this.fillListeners]) {
      try { listener(id) } catch (_) { /* isolate UI */ }
    }
  }

  subscribeLastFilled(listener) {
    this.fillListeners.add(listener)
    listener(this.getLastFilledAccount())
    return () => this.fillListeners.delete(listener)
  }

  clearLastFilled() {
    this.historyEpoch++
    this.lastFilled = null
    this.publishLastFilled()
  }

  async restoreLastFilled() {
    const epoch = ++this.historyEpoch
    const current = () => this.hasInitialized && this.historyEpoch === epoch
    try {
      const id = await readLastFilledAccount(current)
      if (current()) { this.lastFilled = id; this.publishLastFilled() }
    } catch (_) { /* no identity inference when secure storage is unavailable */ }
  }

  async recordFill(id) {
    if (typeof id !== 'string') return
    const epoch = ++this.historyEpoch
    const current = () => this.hasInitialized && this.historyEpoch === epoch
    this.lastFilled = id
    this.publishLastFilled()
    try {
      // A confirmed fill remains historical evidence even if the page navigates
      // immediately afterwards. Only a newer fill or lifecycle/mode change cancels persistence.
      if (!await saveLastFilledAccount(id, current) && current()) this.clearLastFilled()
    } catch (error) {
      if (current()) console.warn('[auto-login] Last filled history not saved [' + storageErrorCode(error) + ']')
    }
  }

  // One explicit request; never retry credential injection automatically. The
  // panel passes its list snapshot and lifecycle guard, not raw credentials.
  async fillSelectedAccount(id, listToken, callerActive = () => true) {
    const webview = this.webview
    if (this.inFlight) return 'busy'
    const run = {}
    const generation = this.generation
    const navigation = this.navigation
    this.inFlight = run
    const active = () => this.inFlight === run && generation === this.generation &&
      navigation === this.navigation && callerActive() && this.validTarget(webview)
    try {
      if (!active()) return 'not-ready'
      if (!isCredentialSnapshotCurrent(listToken)) return 'account-changed'
      // Bind the operation to this document. A same-URL reload loses this marker.
      const challenge = this.activation + ':manual:' + (++this.manualSequence)
      const preflight = await probeGuest(webview, `(() => {
        ${guestValidation()}
        document[Symbol.for('poi-plugin-dmm-account-manager.manual')] = ${JSON.stringify(challenge)};
        return 'ready';
      })()`)
      if (!active()) return 'cancelled'
      if (preflight !== 'ready') { this.publishReadiness(false); this.refreshReadiness(); return 'not-ready' }
      if (!isCredentialSnapshotCurrent(listToken)) return 'account-changed'
      const credentials = await getAccount(id, active)
      if (!active()) return 'cancelled'
      if (!isCredentialSnapshotCurrent(listToken) || !isCredentialSnapshotCurrent(credentials.token)) return 'account-changed'
      const { username, password } = credentials
      if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) return 'credentials-unavailable'
      // A manual request takes priority over a scheduled automatic attempt.
      // Do not cancel a native injection already in flight (blocked above).
      if (this.fillTimer !== null) clearTimeout(this.fillTimer)
      this.fillTimer = null
      const result = await webview.executeJavaScript(`(() => {
        ${guestValidation()}
        const manual = Symbol.for('poi-plugin-dmm-account-manager.manual');
        if (document[manual] !== ${JSON.stringify(challenge)}) return 'rejected';
        delete document[manual];
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        // Mark before events so the automatic service cannot refill this document.
        document[Symbol.for('poi-plugin-dmm-account-manager.autofill')] = ${JSON.stringify(this.activation)};
        setter.call(login, ${JSON.stringify(username)});
        setter.call(pass, ${JSON.stringify(password)});
        for (const input of [login, pass]) {
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return 'filled';
      })()`)
      if (!active()) return 'cancelled'
      if (result === 'filled') { this.completed = true; await this.recordFill(id); return 'filled' }
      this.publishReadiness(false)
      this.refreshReadiness()
      return 'not-ready'
    } catch (_) {
      // Never log the exception or injected script.
      return 'failed'
    } finally {
      if (this.inFlight === run) this.inFlight = null
    }
  }

  scheduleFill(webview, attempt = 0) {
    if (!this.hasInitialized || !this.autoEnabled || !webview || webview !== this.webview || this.completed || this.inFlight) return
    if (this.fillTimer !== null) clearTimeout(this.fillTimer)
    const generation = this.generation
    const navigation = this.navigation
    this.fillTimer = setTimeout(() => {
      if (generation !== this.generation || navigation !== this.navigation) return
      this.fillTimer = null
      this.fillLoginForm(webview, attempt)
    }, RETRY_DELAYS[attempt])
  }

  async fillLoginForm(webview, attempt) {
    if (!this.hasInitialized || !this.autoEnabled || !webview || webview !== this.webview || this.completed || this.inFlight) return
    const generation = this.generation
    const navigation = this.navigation
    const run = {}
    const autoEpoch = this.autoEpoch
    this.inFlight = run
    const active = () => this.hasInitialized && this.autoEnabled && autoEpoch === this.autoEpoch && generation === this.generation &&
      navigation === this.navigation && webview === this.webview && this.inFlight === run
    let result = 'not-ready'
    try {
      if (!isAutofillEnabled()) return
      if (!isLoginURL(webview.getURL())) return
      // Let the existing bounded retry logic handle loading documents.
      if (!webview.isLoading()) {
        let credentials
        try {
          credentials = await getActiveAccount(active)
        } catch (error) {
          if (!active()) return
          console.warn('[auto-login] Secure credential storage unavailable; autofill blocked [' + storageErrorCode(error) + ']')
          // Reuse the bounded, cancellable page-readiness retries.
          throw new Error('Credential storage unavailable')
        }
        // Decryption can finish after a navigation, disable, or replacement.
        // Revalidate before handing any credentials to the webview.
        if (!active() || !webview.isConnected || !isAutofillEnabled() || !isLoginURL(webview.getURL())) return
        if (webview.isLoading() || !isCredentialSnapshotCurrent(credentials.token)) throw new Error('Page or account changed')
        const { username, password } = credentials
        if (typeof username !== 'string' || !username ||
            typeof password !== 'string' || !password) return
        result = await webview.executeJavaScript(`(() => {
          ${guestValidation(`
          const marker = Symbol.for('poi-plugin-dmm-account-manager.autofill');
          const activation = ${JSON.stringify(this.activation)};
          if (document[marker] === activation) return 'already-filled';
          `)}
          const username = ${JSON.stringify(username)};
          const password = ${JSON.stringify(password)};
          if ((login.value && login.value !== username) || pass.value) {
            document[marker] = activation;
            return 'existing-values';
          }
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          // Mark this document before dispatching events; no continuous refilling.
          document[marker] = activation;
          if (!login.value) setter.call(login, username);
          setter.call(pass, password);
          for (const input of [login, pass]) {
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }
          // Leave DMM's remember-me checkbox and submission entirely to the user.
          return 'filled';
        })()`)
        if (result === 'filled' && active()) await this.recordFill(credentials.id)
      }
    } catch (_) {
      // Never log errors containing injected source, URLs or credentials.
    } finally {
      if (this.inFlight === run) {
        this.inFlight = null
        if (autoEpoch !== this.autoEpoch && this.autoEnabled && navigation === this.navigation &&
            generation === this.generation) this.scheduleFill(webview)
      }
    }
    if (!this.hasInitialized || generation !== this.generation || navigation !== this.navigation || webview !== this.webview) return
    this.refreshReadiness()
    if (autoEpoch !== this.autoEpoch) return
    if (!this.autoEnabled) return
    if (result === 'filled' || result === 'already-filled' || result === 'existing-values' || result === 'rejected') {
      this.completed = true
      if (result === 'filled') console.log('[auto-login] Login form filled')
      if (result === 'rejected') console.log('[auto-login] Login form did not pass validation')
    } else if (attempt + 1 < RETRY_DELAYS.length) {
      this.scheduleFill(webview, attempt + 1)
    } else {
      console.log('[auto-login] Login form not ready; waiting for next page-load event')
    }
  }

  destroy() {
    this.hasInitialized = false
    this.generation++
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (this.observer) this.observer.disconnect()
    this.observer = null
    this.detachWebview()
    this.clearLastFilled()
    this.readinessListeners.clear()
    this.fillListeners.clear()
    console.log('[auto-login] Service disabled')
  }
}

export default AutoLoginService

import { getActiveAccount, isCredentialSnapshotCurrent, storageErrorCode, isAutofillEnabled } from './credential-storage'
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
    this.observer = null
    this.completed = false
    this.inFlight = null
  }

  setEnabled(enabled) {
    if (enabled === true) this.initialize()
    else if (this.hasInitialized) this.destroy()
  }

  initialize() {
    if (this.hasInitialized) return
    this.hasInitialized = true
    this.generation++
    // Only a new document or an explicit reactivation permits another fill.
    this.activation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
    console.log('[auto-login] Service enabled')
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
  }

  detachWebview() {
    this.cancelFill()
    if (this.webview) {
      for (const event of READY_EVENTS) this.webview.removeEventListener(event, this.loadListener)
      this.webview.removeEventListener('did-start-navigation', this.navigationListener)
    }
    this.webview = null
    this.loadListener = null
    this.navigationListener = null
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
    }
    this.loadListener = event => {
      // Some reload paths may not emit a navigation event on the element.
      // A fresh DOM gets a fresh marker; same-document events cannot refill it.
      if (event.type === 'dom-ready') this.cancelFill()
      else this.completed = false
      this.scheduleFill(webview)
    }
    webview.addEventListener('did-start-navigation', this.navigationListener)
    for (const event of READY_EVENTS) webview.addEventListener(event, this.loadListener)
    // Also handle enabling while the login page is already open.
    this.scheduleFill(webview)
  }

  scheduleFill(webview, attempt = 0) {
    if (!this.hasInitialized || webview !== this.webview || this.completed || this.inFlight) return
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
    if (!this.hasInitialized || webview !== this.webview || this.completed || this.inFlight) return
    const generation = this.generation
    const navigation = this.navigation
    const run = {}
    this.inFlight = run
    const active = () => this.hasInitialized && generation === this.generation &&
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
          const origin = ${JSON.stringify(ORIGIN)};
          const loginPath = ${JSON.stringify(LOGIN_PATH)};
          const authPath = ${JSON.stringify(AUTH_PATH)};
          if (location.origin !== origin || !(location.pathname === loginPath ||
              location.pathname === loginPath + '/' ||
              location.pathname.startsWith(loginPath + '/=/'))) return 'rejected';
          const marker = Symbol.for('poi-plugin-auto-login.autofill');
          const activation = ${JSON.stringify(this.activation)};
          if (document[marker] === activation) return 'already-filled';
          const login = document.querySelector('input#login_id[name="login_id"][type="email"]');
          const pass = document.querySelector('input#password[name="password"][type="password"]');
          if (!login || !pass) return 'not-ready';
          if (!login.form || login.form !== pass.form) return 'rejected';
          const form = login.form;
          const action = new URL(form.action);
          if (action.origin !== origin || action.pathname !== authPath ||
              form.method.toLowerCase() !== 'post') return 'rejected';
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
      }
    } catch (_) {
      // Never log errors containing injected source, URLs or credentials.
    } finally {
      if (this.inFlight === run) this.inFlight = null
    }
    if (!this.hasInitialized || generation !== this.generation || navigation !== this.navigation || webview !== this.webview) return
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
    console.log('[auto-login] Service disabled')
  }
}

export default AutoLoginService

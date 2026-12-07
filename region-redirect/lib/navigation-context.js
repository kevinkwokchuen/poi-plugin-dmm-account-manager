'use strict'
const { isRegionUnavailable, validateDestination, extractLoginDestination } = require('./destination')
const NAV_TTL = 60_000
const LOGIN_TTL = 900_000
const READY_TTL = 10_000
const DELAYS = { game: 250, fallback: 1000 }

class NavigationContext {
  constructor(now = () => Date.now()) {
    this.now = now
    this.generation = 0
    this.reset()
  }
  reset() {
    this.generation++
    this.context = null
    this.denialAt = null
    this.committedDenial = false
    this.consumed = false
    this.retrying = false
    this.blocked = false
    this.loginCommitted = false
    this.navigationObserved = false
    this.normalCommitted = false
  }
  clearEvidence() {
    this.context = null
    this.denialAt = null
    this.committedDenial = false
    this.loginCommitted = false
  }
  valid() { return !!this.context && this.now() < this.context.expires }
  track(destination, login) {
    this.context = { ...destination, login, expires: this.now() + (login ? LOGIN_TTL : NAV_TTL) }
    this.loginCommitted = false
  }
  seedLogin(url) {
    const dest = extractLoginDestination(url)
    if (dest && !this.consumed && !this.blocked) {
      this.track(dest, true)
      this.loginCommitted = true
    }
  }
  seedStartupDenial(destination, deadline) {
    if (!destination || this.context || this.consumed || this.retrying || this.blocked || this.now() >= deadline) return false
    this.generation++
    this.track(destination, false)
    this.context.expires = Math.min(this.context.expires, deadline)
    this.denialAt = this.now()
    this.committedDenial = true
    return true
  }
  start(url) {
    this.generation++
    this.navigationObserved = true
    this.normalCommitted = false
    this.denialAt = null
    this.committedDenial = false
    // An automatic recovery (including its client/server redirects) must not
    // create a fresh allowance. After repeated denial wait for a normal page.
    if (this.retrying || this.blocked) return
    this.consumed = false
    if (isRegionUnavailable(url)) {
      if (!(this.valid() && this.context.login && this.loginCommitted)) this.clearEvidence()
      if (this.valid()) this.denialAt = this.now()
      this.loginCommitted = false
      return
    }
    const login = extractLoginDestination(url)
    const dest = login || validateDestination(url)
    const previousExpiry = login && this.valid() && this.context.login && this.context.url === login.url ? this.context.expires : null
    this.clearEvidence()
    if (dest) {
      this.track(dest, !!login)
      if (previousExpiry !== null) this.context.expires = previousExpiry
    }
  }
  redirect(url) {
    this.generation++
    this.committedDenial = false
    this.normalCommitted = false
    if (this.retrying || this.blocked) return
    if (!this.navigationObserved) { this.clearEvidence(); return }
    if (isRegionUnavailable(url)) {
      if (this.valid() && this.denialAt === null) this.denialAt = this.now()
      return
    }
    const login = extractLoginDestination(url)
    const dest = login || validateDestination(url)
    // Require an observed eligible start. Do not rehabilitate an invalidated
    // or opaque login flow based solely on a later server redirect.
    if (!this.valid() || !dest) { this.clearEvidence(); return }
    this.denialAt = null
    if (login) {
      // Avoid indefinitely extending the same login context.
      if (this.context.login && this.context.url === login.url) return
      this.track(login, true)
    } else if (this.context.login && this.context.url === dest.url) {
      // Retain the explicit login target and its original expiration.
      this.loginCommitted = false
    } else {
      // A server redirect can establish a different, validated service target.
      const expires = this.context.expires
      this.track(dest, false)
      this.context.expires = Math.min(this.context.expires, expires)
    }
  }
  commit(url) {
    this.generation++
    this.normalCommitted = !isRegionUnavailable(url)
    if (isRegionUnavailable(url)) {
      if (this.retrying || this.blocked) {
        this.retrying = false
        this.blocked = true
        this.clearEvidence()
      } else if (this.navigationObserved && this.valid() && this.denialAt !== null) {
        this.committedDenial = true
      } else this.clearEvidence()
      return
    }
    this.committedDenial = false
    this.denialAt = null
    if (this.retrying || this.blocked) return // release only on normal dom-ready
    const login = extractLoginDestination(url)
    if (login && this.valid() && this.context.login && login.url === this.context.url) {
      this.loginCommitted = true
    } else this.clearEvidence()
  }
  inPage() {
    this.generation++
    this.clearEvidence()
    this.normalCommitted = false
    // Do not reset a spent retry via hash/history manipulation.
  }
  fail() {
    this.generation++
    this.clearEvidence()
    if (this.retrying || this.consumed) this.blocked = true
    this.retrying = false
    this.navigationObserved = false
    this.normalCommitted = false
  }
  normalReady(url) {
    // A completed validated public destination ends the retry flow. A login
    // or unknown intermediate page does not. Never re-arm on a
    // same-document event or repeated denial.
    if (!validateDestination(url) || !this.normalCommitted) return
    if (this.retrying || this.blocked) this.reset()
  }
  plan() {
    if (this.retrying || this.blocked || this.consumed || !this.committedDenial || !this.valid() || this.denialAt === null) return null
    const delay = DELAYS[this.context.kind]
    if (this.now() + delay >= Math.min(this.context.expires, this.denialAt + READY_TTL)) return null
    return { generation: this.generation, url: this.context.url, kind: this.context.kind, delay }
  }
  consume(plan) {
    if (!plan || plan.generation !== this.generation || this.retrying || this.blocked || this.consumed ||
        !this.committedDenial || !this.valid() || this.denialAt === null ||
        this.now() >= this.denialAt + READY_TTL || plan.url !== this.context.url) return false
    this.consumed = true
    this.retrying = true
    this.clearEvidence()
    return true
  }
}
module.exports = { NavigationContext, NAV_TTL, LOGIN_TTL, READY_TTL, DELAYS }

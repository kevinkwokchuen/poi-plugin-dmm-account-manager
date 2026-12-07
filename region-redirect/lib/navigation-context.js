'use strict'
const { isRegionUnavailable, validateDestination, extractLoginDestination, isLoginTransit, loginDestinationEvidence, startupDestinationRelation } = require('./destination')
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
    this.continuationObserved = false
    this.navigationObserved = false
    this.normalCommitted = false
    this.firstObservation = true
  }
  clearEvidence() {
    this.context = null
    this.denialAt = null
    this.committedDenial = false
    this.continuationObserved = false
  }
  valid() { return !!this.context && this.now() < this.context.expires }
  track(destination, login) {
    this.context = { ...destination, login, expires: this.now() + (login ? LOGIN_TTL : NAV_TTL) }
    this.continuationObserved = false
  }
  matches(destination) { return startupDestinationRelation(destination, this.context) !== 'CONFLICT' }
  retain(url) {
    if (!this.valid() || !isLoginTransit(url)) return false
    const explicit = loginDestinationEvidence(url)
    if (explicit && !this.matches(explicit)) return false
    // A first fully validated explicit login target can establish the
    // existing 15-minute budget via the normal destination path.
    if (!this.context.login && extractLoginDestination(url)) return false
    this.continuationObserved = true
    return true
  }
  seedLogin(url) {
    const dest = extractLoginDestination(url)
    if (dest && !this.consumed && !this.blocked) {
      this.track(dest, true)
      this.continuationObserved = true
      this.navigationObserved = true
      this.firstObservation = false
    }
  }
  seedStartupDenial(destination, deadline, denialAt = this.now()) {
    if (!destination || this.context || this.consumed || this.retrying || this.blocked || this.now() >= deadline) return false
    this.generation++
    this.track(destination, false)
    this.context.expires = Math.min(this.context.expires, deadline)
    this.denialAt = denialAt
    this.committedDenial = true
    return true
  }
  start(url) {
    this.generation++
    this.navigationObserved = true
    this.firstObservation = false
    this.normalCommitted = false
    const previousDenialAt = this.denialAt
    this.denialAt = null
    this.committedDenial = false
    // An automatic recovery (including its client/server redirects) must not
    // create a fresh allowance. After repeated denial wait for a normal page.
    if (this.retrying || this.blocked) return
    this.consumed = false
    if (isRegionUnavailable(url)) {
      if (!(this.valid() && this.continuationObserved)) this.clearEvidence()
      if (this.valid()) this.denialAt = previousDenialAt ?? this.now()
      return
    }
    const login = extractLoginDestination(url)
    const dest = login || validateDestination(url)
    if (this.retain(url)) return
    if (this.valid() && dest && this.matches(dest) && this.continuationObserved && !login) return
    this.clearEvidence()
    if (dest) this.track(dest, !!login)
  }
  redirect(url) {
    this.generation++
    this.committedDenial = false
    this.normalCommitted = false
    this.firstObservation = false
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
    this.denialAt = null
    if (this.retain(url)) return
    if (!this.valid() || !dest) { this.clearEvidence(); return }
    // A conflicting target ends the old anchored flow; no stale retry.
    if (this.valid() && this.continuationObserved && !this.matches(dest)) {
      this.clearEvidence(); return
    }
    if (login) {
      // Avoid indefinitely extending the same login context.
      if (this.context.login && this.matches(login)) return
      this.track(login, true)
    } else if ((this.context.login || this.continuationObserved) && this.matches(dest)) {
      // Keep the original destination and deadline until document completion.
      return
    } else {
      // A server redirect can establish a different, validated service target.
      const expires = this.context.expires
      this.track(dest, false)
      this.context.expires = Math.min(this.context.expires, expires)
    }
  }
  commit(url) {
    this.generation++
    const first = this.firstObservation
    this.firstObservation = false
    this.normalCommitted = !isRegionUnavailable(url)
    if (isRegionUnavailable(url)) {
      if (this.retrying || this.blocked) {
        this.retrying = false
        this.blocked = true
        this.clearEvidence()
      } else if (this.navigationObserved && this.valid() && (this.denialAt !== null || this.continuationObserved)) {
        this.denialAt ??= this.now()
        this.committedDenial = true
      } else this.clearEvidence()
      return
    }
    this.committedDenial = false
    this.denialAt = null
    if (this.retrying || this.blocked) return // release only on normal dom-ready
    const login = extractLoginDestination(url)
    if (this.retain(url)) return
    if (login && (first || (this.valid() && !this.continuationObserved))) this.seedLogin(url)
    else this.clearEvidence()
  }
  inPage(url) {
    this.generation++
    this.firstObservation = false
    this.normalCommitted = false
    if (!this.retrying && !this.blocked && !this.committedDenial && this.retain(url)) return
    this.clearEvidence()
    // Do not reset a spent retry via hash/history manipulation.
  }
  fail() {
    this.generation++
    this.firstObservation = false
    this.clearEvidence()
    if (this.retrying || this.consumed) this.blocked = true
    this.retrying = false
    this.navigationObserved = false
    this.normalCommitted = false
  }
  normalReady(url) {
    // Completed public or unrelated documents clear pending evidence.
    // Only a committed validated public document releases a spent retry.
    if (!this.retrying && !this.blocked) {
      const login = extractLoginDestination(url)
      if (this.valid() && this.retain(url)) return
      if (login && (this.firstObservation || (this.valid() && !this.continuationObserved))) this.seedLogin(url)
      else this.clearEvidence()
    }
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

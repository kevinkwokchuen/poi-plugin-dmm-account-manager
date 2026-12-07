'use strict'

// Only ordinary HTTPS destinations are eligible. Do not retain raw login URLs.
function parse(value) {
  if (typeof value !== 'string' || value.length > 8192 ||
      !/^https:\/\//i.test(value) || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    // Reject ambiguous raw authority and dot-segment normalization.
    const raw = /^https:\/\/([^/?#]+)([^?#]*)/i.exec(value)
    if (!raw || !/^[a-z0-9.-]+(?::443)?$/i.test(raw[1]) ||
        /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(raw[2])) return null
    return u
  } catch (_) { return null }
}

function isRegionUnavailable(value) {
  const u = parse(value)
  return !!u && u.hostname === 'special.dmm.com' &&
    u.pathname.replace(/\/+$/, '') === '/not-available-in-your-region'
}

const gameId = '[A-Za-z0-9_-]{1,128}'
const playPath = new RegExp('^/game/' + gameId + '/?$')
const artemisPath = new RegExp('^/member/pc/init-game-frame/' + gameId + '/?$')
// Restrict generic fallback to ordinary public-looking, parameter-free paths.
// This is not a guarantee that every such path is read-only.
const sensitive = /^(?:accounts?|auth(?:entication|orization)?|oauth2?|sso|login|logout|signin|signout|sign-in|sign-out|register|registration|password|token|session|api|payment[s]?|pay|billing|checkout|cart|purchase|buy|reserve|subscribe|unsubscribe|order[s]?|transaction[s]?|wallet|credit|point[s]?|callback|redirect|delete|remove|update|submit|confirm|cancel|action|download|admin|member|mypage|my-page|settings|profile)(?:[._-].*)?$/i
const publicRoute = /^(?:catalog|category|categories|item|items|product|products|list|detail|search|top|home|store|shop|digital|pc|news|guide)$/i
const safePath = /^\/(?:[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*(?:\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)*\/?)?$/

function validateDestination(value) {
  const u = parse(value)
  if (!u || /[?#]/.test(value)) return null
  const h = u.hostname
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*dmm\.com$/.test(h)) return null
  const p = u.pathname
  if ((h === 'games.dmm.com' && p === '/') ||
      (h === 'play.games.dmm.com' && playPath.test(p)) ||
      (h === 'artemis.games.dmm.com' && artemisPath.test(p))) {
    return { url: u.href, kind: 'game' }
  }
  // Game/account/denial endpoints are not generic service fallback routes.
  if (['special.dmm.com', 'play.games.dmm.com', 'artemis.games.dmm.com'].includes(h) ||
      h.split('.').slice(0, -2).some(part => sensitive.test(part)) ||
      !safePath.test(p) || p.length > 512 || p.split('/').some(part => part.length > 128 || sensitive.test(part)) ||
      (p !== '/' && !publicRoute.test(p.split('/')[1]))) return null
  return { url: u.href, kind: 'fallback' }
}

function explicitLoginPath(u) {
  if (!u || u.hostname !== 'accounts.dmm.com') return null
  // Recognize only the existing explicit destination format, not opaque tokens.
  const match = /^\/service\/login\/password\/=\/path=([^/]+)(?:\/channel=[A-Za-z0-9_-]{1,64})?\/?$/.exec(u.pathname)
  if (!match) return null
  try { return decodeURIComponent(match[1]) } catch (_) { return null }
}

function extractLoginDestination(value) {
  const u = parse(value)
  if (!u || /[?#]/.test(value)) return null
  return validateDestination(explicitLoginPath(u))
}

// A neutral login context is not a retry destination. Only the exact HTTPS
// account host and a segment-bounded login family are relevant; no endpoint,
// query, or opaque token interpretation is needed for retention.
function isLoginTransit(value) {
  const u = parse(value)
  return !!u && u.hostname === 'accounts.dmm.com' &&
    (u.pathname === '/service/login' || u.pathname.startsWith('/service/login/'))
}

// An explicit destination in a same-document URL variant is evidence only.
// Never establish a new target from a query/fragment-bearing URL.
function loginDestinationEvidence(value) {
  const u = parse(value)
  const explicit = explicitLoginPath(u)
  const destination = validateDestination(explicit)
  // A recognizable but disallowed explicit URL is conflicting evidence,
  // not opaque transit. Do not return or retain that URL.
  return destination || (typeof explicit === 'string' && /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(explicit)
    ? { url: null, kind: 'invalid' } : null)
}

// Compare the public route, not its transient query or fragment. The
// configured destination must already have passed strict target validation.
// This helper is evidence-only and never returns a navigation target.
function matchesStartupRoute(value, configured) {
  const u = parse(value)
  const target = configured && parse(configured.url)
  return !!u && !!target && u.origin === target.origin &&
    u.pathname.replace(/\/$/, '') === target.pathname.replace(/\/$/, '')
}

// Evidence only: the public game page and its Artemis frame represent the
// same game when their strictly validated, case-sensitive IDs are identical.
// Never use this relation to construct or rewrite a retry URL.
function startupDestinationRelation(destination, configured) {
  if (!destination || !configured) return 'CONFLICT'
  if (matchesStartupRoute(destination.url, configured)) return 'MATCH'
  const gameKey = value => {
    const u = parse(value)
    if (!u) return null
    if (u.hostname === 'play.games.dmm.com' && playPath.test(u.pathname)) return u.pathname.split('/')[2]
    if (u.hostname === 'artemis.games.dmm.com' && artemisPath.test(u.pathname)) return u.pathname.split('/')[4]
    return null
  }
  const a = gameKey(destination.url), b = gameKey(configured.url)
  return a !== null && a === b ? 'SAME_GAME' : 'CONFLICT'
}

function compatibleStartupRoute(value, configured) {
  if (matchesStartupRoute(value, configured)) return true
  const destination = extractLoginDestination(value) || validateDestination(value)
  return startupDestinationRelation(destination, configured) !== 'CONFLICT'
}

function startupURLClass(value, configured) {
  if (value === 'about:blank') return 'BLANK'
  if (isRegionUnavailable(value)) return 'REGION_DENIAL'
  if (matchesStartupRoute(value, configured)) return /[?#]/.test(value) ? 'HOMEPAGE_VARIANT' : 'HOMEPAGE'
  const u = parse(value)
  if (!u) return 'UNVERIFIED_URL'
  if (u.hostname === 'accounts.dmm.com') return extractLoginDestination(value) ? 'LOGIN_DESTINATION' : 'OPAQUE_LOGIN'
  const dest = validateDestination(value)
  if (dest) return dest.kind === 'game' ? (startupDestinationRelation(dest, configured) === 'SAME_GAME' ? 'SAME_GAME_ROUTE' : 'OTHER_GAME') : 'OTHER_SERVICE'
  if (u.hostname === 'play.games.dmm.com') return 'OTHER_PLAY_ROUTE'
  if (u.hostname === 'artemis.games.dmm.com') return 'OTHER_ARTEMIS_ROUTE'
  if (u.hostname === 'games.dmm.com') return 'OTHER_GAMES_ROUTE'
  if (u.hostname === 'dmm.com' || u.hostname.endsWith('.dmm.com')) return 'OTHER_DMM_ROUTE'
  return 'EXTERNAL'
}

module.exports = { isRegionUnavailable, validateDestination, extractLoginDestination, matchesStartupRoute, startupURLClass, startupDestinationRelation, compatibleStartupRoute, isLoginTransit, loginDestinationEvidence }

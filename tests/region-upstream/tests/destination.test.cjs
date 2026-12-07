'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { validateDestination: validate, extractLoginDestination: login, isRegionUnavailable: region } = require('../lib/destination')
const lock = 'https://special.dmm.com/not-available-in-your-region/'
const game = 'https://play.games.dmm.com/game/kancolle'
const artemis = 'https://artemis.games.dmm.com/member/pc/init-game-frame/tokyo_md_692438'
const makeLogin = target => `https://accounts.dmm.com/service/login/password/=/path=${encodeURIComponent(target)}/channel=games`
for (const url of [game, game+'/', 'https://games.dmm.com/', 'https://play.games.dmm.com/game/tokyo_md_692438', artemis]) {
  test('recognized game: '+url, () => assert.deepEqual(validate(url), {url,kind:'game'}))
}
for (const url of ['https://dlsoft.dmm.com/', 'https://www.dmm.com/', 'https://new-service.dmm.com/catalog/item-123', 'https://games.dmm.com/list/']) {
  test('fallback: '+url, () => assert.deepEqual(validate(url),{url,kind:'fallback'}))
}
for (const [i,url] of [
  null, '', 'http://dlsoft.dmm.com/', 'https://dlsoft.dmm.com.evil.test/', 'https://evildmm.com/',
  'https://dlsoft.dmm.com@evil.test/', 'https://evil.test@dlsoft.dmm.com/', 'https://dlsoft.dmm.com:8443/',
  'https://dlsoft.dmm.com./', 'https://%64lsoft.dmm.com/', 'https://dlsoft.dmm.com\\@evil.test/',
  ' https://dlsoft.dmm.com/', 'https://dlsoft.dmm.com/a/../', 'https://dlsoft.dmm.com/%2e%2e/',
  'https://dlsoft.dmm.com/?token=secret', 'https://dlsoft.dmm.com/#private', 'https://dlsoft.dmm.com/?',
  'https://accounts.dmm.com/', 'https://api.dmm.com/', 'https://dlsoft.dmm.com/checkout/',
  'https://dlsoft.dmm.com/logout/', 'https://dlsoft.dmm.com/%6cogout/', 'https://dlsoft.dmm.com/=/cid=foo',
  lock, 'https://special.dmm.com/', 'https://play.games.dmm.com/game/', 'https://artemis.games.dmm.com/member/pc/init-game-frame/a/b',
  'https://play.games.dmm.com/game/foo?x=1', 'https://play.games.dmm.com/game/foo%2fbar'
].entries()) test('reject invalid or unsafe destination '+i, () => assert.equal(validate(url),null))
test('exact denial page including trailing slash/query', () => {
  assert.equal(region(lock),true); assert.equal(region(lock+'?test=1'),true)
  assert.equal(region(lock.slice(0,-1)),true)
  for(const x of [lock+'other', 'http://special.dmm.com/not-available-in-your-region/',lock.replace('special.dmm.com','special.dmm.com.evil.test'),lock.replace('special.dmm.com','special.dmm.com:8443')]) assert.equal(region(x),false)
})
test('observed login syntax preserves Artemis destination',()=>assert.deepEqual(login(makeLogin(artemis)),{url:artemis,kind:'game'}))
test('explicit fallback login path',()=>assert.deepEqual(login(makeLogin('https://dlsoft.dmm.com/')),{url:'https://dlsoft.dmm.com/',kind:'fallback'}))
for(const [i,url] of [makeLogin('opaque-token'),makeLogin('https://evil.test/'),makeLogin(game).replace('accounts.dmm.com','accounts.dmm.com.evil.test'),makeLogin(game)+'/path='+encodeURIComponent(artemis),makeLogin(game)+'?foo=bar',makeLogin(encodeURIComponent(game)),makeLogin('https://accounts.dmm.com/'), 'https://accounts.dmm.com/service/login/password/=/path=%ZZ/channel=games','https://accounts.dmm.com/service/login/password/'].entries()) test('reject unsupported login '+i,()=>assert.equal(login(url),null))
test('unknown service fallback is limited to root or public route families',()=>{
  assert.equal(validate('https://unknown.dmm.com/buy'),null)
  assert.equal(validate('https://unknown.dmm.com/arbitrary-endpoint'),null)
  assert.equal(validate('https://unknown.dmm.com/catalog/submit'),null)
  assert.deepEqual(validate('https://unknown.dmm.com/'),{url:'https://unknown.dmm.com/',kind:'fallback'})
})

const { isLoginTransit, loginDestinationEvidence } = require('../lib/destination')
test('RC4 login family is neutral evidence, never a navigation target', () => {
  for (const route of [
    'https://accounts.dmm.com/service/login',
    'https://accounts.dmm.com/service/login/password/anything?state=PRIVATE',
    'https://accounts.dmm.com/service/login/unknown/future/step#PRIVATE'
  ]) {
    assert.equal(isLoginTransit(route), true)
    assert.equal(validate(route), null)
    assert.equal(login(route), null)
  }
})
test('RC4 explicit invalid target signals conflict without retaining raw value', () => {
  assert.deepEqual(loginDestinationEvidence(makeLogin('https://example.org/')), {url:null,kind:'invalid'})
  assert.deepEqual(loginDestinationEvidence(makeLogin(game)+'#update'), {url:game,kind:'game'})
  assert.equal(loginDestinationEvidence(makeLogin('PRIVATE_TOKEN')), null)
})

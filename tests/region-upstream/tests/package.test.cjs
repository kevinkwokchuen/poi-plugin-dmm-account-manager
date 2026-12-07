'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const metadata = require('../package.json')
const en = require('../assets/i18n/en-US.json')
test('RC1 English metadata resource includes exact current title and description', () => {
  for (const k of [metadata.poiPlugin.title, metadata.poiPlugin.description]) assert.equal(en[k], k)
  assert.ok(metadata.files.includes('assets/i18n/'))
})
test('RC1 package retains standalone lifecycle and zero runtime dependencies', () => {
  assert.equal(typeof require('../index').pluginDidLoad, 'function')
  assert.equal(typeof require('../index').pluginWillUnload, 'function')
  assert.deepEqual(metadata.dependencies || {}, {})
})

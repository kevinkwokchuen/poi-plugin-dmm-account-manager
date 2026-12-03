// Only encrypted data is persisted by this module. Legacy plaintext is read
// solely for migration, never as a fallback for autofill.
const { Buffer } = require('buffer')

export const PLUGIN_KEY = 'poi-plugin-auto-login'
const VAULT_KEY = `${PLUGIN_KEY}.credentialVault`
const USER_KEY = `${PLUGIN_KEY}.username`
const PASS_KEY = `${PLUGIN_KEY}.password`
const PREFIX = 'safeStorage:v1:'

const ERROR_CODES = new Set([
  'REMOTE_ACCESS', 'STORAGE_UNAVAILABLE', 'UNSAFE_BACKEND', 'VAULT_FORMAT',
  'DECRYPT_FAILED', 'RECORD_INVALID', 'ENCRYPT_FAILED', 'VERIFY_FAILED',
  'CONFIG_READ_FAILED', 'CONFIG_WRITE_FAILED', 'CONFIG_VERIFY_FAILED',
  'LEGACY_CLEANUP_FAILED', 'INVALID_CREDENTIALS', 'API_UNAVAILABLE',
  'CONFIG_CHANGED', 'OPERATION_CANCELLED', 'TEMPORARY_UNAVAILABLE', 'STORAGE_TIMEOUT', 'ROTATION_REQUIRED'
])

function fail(code) {
  const error = new Error(code)
  error.storageCode = code
  throw error
}

export function storageErrorCode(error) {
  return error && ERROR_CODES.has(error.storageCode) ? error.storageCode : 'UNKNOWN'
}

function checked(code, operation) {
  try { return operation() } catch (_) { fail(code) }
}

// poi 12 replaces the renderer's config.get with a Redux snapshot reader.
// config.set/delete still run in the main process and config events are
// delivered asynchronously, so immediate reads of that snapshot can be stale.
// remote.require returns a cached proxy; calling config.get directly on it
// can therefore still invoke the renderer replacement. Invoke the original
// method in the main process, passing the remote config object by reference.
function configGet(key) {
  return checked('CONFIG_READ_FAILED', () => {
    const remote = require('@electron/remote')
    const config = remote.require('./lib/config')
    const invoke = remote.require('lodash/invoke')
    return invoke(config, 'get', key)
  })
}

// Bound a hung native call without committing anything after its timeout.
async function checkedAsync(code, operation) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => { timer = setTimeout(() => {
        const error = new Error('STORAGE_TIMEOUT')
        error.storageCode = 'STORAGE_TIMEOUT'
        reject(error)
      }, 8000) })
    ])
  } catch (error) {
    if (error && error.storageCode === 'STORAGE_TIMEOUT') fail('STORAGE_TIMEOUT')
    // Electron 44 rejects temporary decryption failures with this message.
    // Inspect it locally only; never log raw errors or decrypted contents.
    if (code === 'DECRYPT_FAILED' && error && typeof error.message === 'string' &&
        error.message.includes('safeStorage.decryptStringAsync is temporarily unavailable')) fail('TEMPORARY_UNAVAILABLE')
    fail(code)
  } finally { clearTimeout(timer) }
}

async function retryTemporary(operation, active) {
  for (let attempt = 0; ; attempt++) {
    ensureActive(active)
    try { return await operation() } catch (error) {
      const code = storageErrorCode(error)
      if (attempt >= 2 || !['STORAGE_UNAVAILABLE', 'TEMPORARY_UNAVAILABLE'].includes(code)) throw error
      await new Promise(resolve => setTimeout(resolve, [300, 900][attempt]))
    }
  }
}

// Serialize operations within this renderer. A failed operation must not
// poison the queue. Other renderers are checked again before committing.
let tail = Promise.resolve()
function enqueue(operation) {
  const next = tail.then(operation)
  tail = next.then(() => undefined, () => undefined)
  return next
}

function ensureActive(active) {
  if (!active()) fail('OPERATION_CANCELLED')
}

export function isAutofillEnabled() {
  return configGet(`${PLUGIN_KEY}.enabled`) !== false
}

async function storage() {
  const api = checked('REMOTE_ACCESS', () => require('@electron/remote').safeStorage)
  if (!api || !['isAsyncEncryptionAvailable', 'encryptStringAsync', 'decryptStringAsync']
    .every(name => typeof api[name] === 'function')) fail('API_UNAVAILABLE')
  // Electron 44 does not expose the selected asynchronous Linux key provider.
  // A synchronous backend label or a successful round trip is not proof of
  // secure async storage. Fail closed until we can establish that guarantee.
  if (!['win32', 'darwin'].includes(process.platform)) fail('UNSAFE_BACKEND')
  if (!await checkedAsync('STORAGE_UNAVAILABLE', () => api.isAsyncEncryptionAvailable())) fail('STORAGE_UNAVAILABLE')
  return api
}

function validCredentials(value) {
  return value && typeof value.username === 'string' && typeof value.password === 'string'
}

async function decode(value, api) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) fail('VAULT_FORMAT')
  const encoded = value.slice(PREFIX.length)
  const bytes = Buffer.from(encoded, 'base64')
  if (!bytes.length || bytes.toString('base64') !== encoded) fail('VAULT_FORMAT')
  const decrypted = await checkedAsync('DECRYPT_FAILED', () => api.decryptStringAsync(bytes))
  if (!decrypted || typeof decrypted.result !== 'string' || typeof decrypted.shouldReEncrypt !== 'boolean') fail('DECRYPT_FAILED')
  const data = checked('RECORD_INVALID', () => JSON.parse(decrypted.result))
  if (!data || data.version !== 1 || !validCredentials(data.credentials)) fail('RECORD_INVALID')
  return { credentials: { username: data.credentials.username, password: data.credentials.password }, shouldReEncrypt: decrypted.shouldReEncrypt }
}

async function persist(credentials, api, expected, active) {
  if (!validCredentials(credentials)) fail('INVALID_CREDENTIALS')
  const data = JSON.stringify({ version: 1, credentials: { username: credentials.username, password: credentials.password } })
  const encrypted = await checkedAsync('ENCRYPT_FAILED', () => api.encryptStringAsync(data))
  if (!Buffer.isBuffer(encrypted) || !encrypted.length) fail('ENCRYPT_FAILED')
  const value = PREFIX + encrypted.toString('base64')
  const check = await decode(value, api)
  if (check.shouldReEncrypt) fail('ROTATION_REQUIRED')
  if (check.credentials.username !== credentials.username || check.credentials.password !== credentials.password) fail('VERIFY_FAILED')
  // Do not commit if the caller was cancelled or the source changed while
  // awaiting encryption. This is a best-effort cross-renderer conflict check.
  ensureActive(active)
  if (configGet(VAULT_KEY) !== expected.vault ||
      configGet(USER_KEY) !== expected.username ||
      configGet(PASS_KEY) !== expected.password) fail('CONFIG_CHANGED')
  // No writes until the candidate ciphertext has passed verification.
  checked('CONFIG_WRITE_FAILED', () => window.config.set(VAULT_KEY, value))
  if (configGet(VAULT_KEY) !== value) fail('CONFIG_VERIFY_FAILED')
  return value
}

function clearLegacy() {
  for (const key of [USER_KEY, PASS_KEY]) {
    if (configGet(key) !== undefined) checked('LEGACY_CLEANUP_FAILED', () => window.config.delete(key))
    if (configGet(key) !== undefined) fail('LEGACY_CLEANUP_FAILED')
  }
}

function snapshot() {
  return { vault: configGet(VAULT_KEY), username: configGet(USER_KEY), password: configGet(PASS_KEY) }
}

function ensureUnchanged(expected) {
  const now = snapshot()
  if (now.vault !== expected.vault || now.username !== expected.username || now.password !== expected.password) fail('CONFIG_CHANGED')
}

async function readInternal(api, active) {
  ensureActive(active)
  const expected = snapshot()
  if (expected.vault !== undefined) {
    const decoded = await retryTemporary(() => decode(expected.vault, api), active)
    ensureActive(active)
    ensureUnchanged(expected)
    if (decoded.shouldReEncrypt) {
      // Only replace the original after a verified encryption using the current key.
      // If rotation fails, block this read and retain the old record when possible.
      const written = await persist(decoded.credentials, api, expected, active)
      if (configGet(VAULT_KEY) !== written || configGet(USER_KEY) !== expected.username || configGet(PASS_KEY) !== expected.password) fail('CONFIG_CHANGED')
    }
    clearLegacy()
    return decoded.credentials
  }
  if (expected.username === undefined && expected.password === undefined) return { username: '', password: '' }
  const credentials = { username: expected.username === undefined ? '' : expected.username, password: expected.password === undefined ? '' : expected.password }
  if (!validCredentials(credentials)) fail('INVALID_CREDENTIALS')
  const written = await persist(credentials, api, expected, active)
  // The commit has completed; remove the migrated plaintext only if the
  // source still matches. A later read can retry interrupted cleanup.
  if (configGet(VAULT_KEY) !== written || configGet(USER_KEY) !== expected.username || configGet(PASS_KEY) !== expected.password) fail('CONFIG_CHANGED')
  clearLegacy()
  return credentials
}

// Session mode is deliberately renderer-local, never persisted or automatically
// activated. It shadows the disk vault until explicitly exited or plugin unload.
let sessionMode = false
let sessionCredentials = null
let modeGeneration = 0
export function isSessionMode() { return sessionMode }
export function beginSessionMode() {
  modeGeneration++
  sessionMode = true
  sessionCredentials = null
}
export function endSessionMode() {
  modeGeneration++
  sessionMode = false
  sessionCredentials = null
}
function guard(active) {
  const generation = modeGeneration
  return () => active() && modeGeneration === generation
}

export function readCredentials(active = () => true) {
  const current = guard(active)
  return enqueue(async () => {
    ensureActive(current)
    if (sessionMode) return sessionCredentials ? { ...sessionCredentials } : { username: '', password: '' }
    const api = await retryTemporary(storage, current)
    return readInternal(api, current)
  })
}

export function saveCredentials(credentials, active = () => true) {
  const draft = { username: credentials.username, password: credentials.password }
  const current = guard(active)
  return enqueue(async () => {
    ensureActive(current)
    if (!validCredentials(draft)) fail('INVALID_CREDENTIALS')
    if (sessionMode) {
      sessionCredentials = draft
      return
    }
    const api = await retryTemporary(storage, current)
    await readInternal(api, current)
    ensureActive(current)
    await persist(draft, api, snapshot(), current)
  })
}

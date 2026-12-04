// Only encrypted data is persisted by this module. Legacy plaintext is read
// solely for migration, never as a fallback for autofill.
const accounts = require('./account-vault.cjs')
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
  'CONFIG_CHANGED', 'NO_ACTIVE_ACCOUNT', 'OPERATION_CANCELLED', 'TEMPORARY_UNAVAILABLE', 'STORAGE_TIMEOUT', 'ROTATION_REQUIRED', 'LOGIN_HISTORY_CHANGED'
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
  const prefix = typeof value === 'string' && [PREFIX, 'safeStorage:v2:'].find(p => value.startsWith(p))
  if (!prefix) fail('VAULT_FORMAT')
  const encoded = value.slice(prefix.length)
  const bytes = Buffer.from(encoded, 'base64')
  if (!bytes.length || bytes.toString('base64') !== encoded) fail('VAULT_FORMAT')
  const decrypted = await checkedAsync('DECRYPT_FAILED', () => api.decryptStringAsync(bytes))
  if (!decrypted || typeof decrypted.result !== 'string' || typeof decrypted.shouldReEncrypt !== 'boolean') fail('DECRYPT_FAILED')
  const data = checked('RECORD_INVALID', () => JSON.parse(decrypted.result))
  if (data && data.version === 1 && prefix === PREFIX) {
    if (!validCredentials(data.credentials)) fail('RECORD_INVALID')
    const vault = accounts.emptyVault()
    if (data.credentials.username || data.credentials.password) accounts.add(vault, data.credentials)
    return { vault, rewrite: true }
  }
  if (!data || data.version !== 2 || !Array.isArray(data.accounts)) fail('RECORD_INVALID')
  const ids = new Set()
  let rewrite = decrypted.shouldReEncrypt || prefix !== PREFIX
  for (const entry of data.accounts) {
    if (!validCredentials(entry) || typeof entry.id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.id) ||
        ids.has(entry.id)) fail('RECORD_INVALID')
    // Compatibility with the preliminary R3 candidate only.
    if (entry.label === undefined && prefix !== PREFIX) {
      entry.label = accounts.DEFAULT_LABEL
      rewrite = true
    }
    if (typeof entry.label !== 'string' || !entry.label.trim()) fail('RECORD_INVALID')
    ids.add(entry.id)
  }
  if (data.activeAccountId !== null && !ids.has(data.activeAccountId)) fail('RECORD_INVALID')
  // Optional V2 metadata. Old V2 vaults have no history. Never infer from Active.
  if (data.lastFilledAccountId !== undefined && !ids.has(data.lastFilledAccountId)) {
    // An older V2 build may delete an account without clearing this metadata.
    delete data.lastFilledAccountId
    rewrite = true
  }
  if (data.lastLogin !== undefined) {
    const history = data.lastLogin
    if (!history || typeof history !== 'object' || Object.keys(history).length !== 1 ||
        !(typeof history.accountId === 'string' || accounts.validObservedUsername(history.username))) fail('RECORD_INVALID')
    if (history.accountId !== undefined && !ids.has(history.accountId)) {
      delete data.lastLogin
      rewrite = true
    }
  }
  return { vault: data, rewrite }
}

function commit(expected, replacement) {
  const remote = require('@electron/remote')
  const writer = remote.require(require('path').join(__dirname, 'vault-writer.cjs'))
  const error = writer.commit(remote.require('./lib/config'), expected, replacement)
  if (error) fail(error)
}

async function persist(vault, api, expected, active) {
  const data = JSON.stringify(vault)
  const encrypted = await checkedAsync('ENCRYPT_FAILED', () => api.encryptStringAsync(data))
  if (!Buffer.isBuffer(encrypted) || !encrypted.length) fail('ENCRYPT_FAILED')
  const value = PREFIX + encrypted.toString('base64')
  const check = await decode(value, api)
  if (check.rewrite) fail('ROTATION_REQUIRED')
  if (JSON.stringify(check.vault) !== data) fail('VERIFY_FAILED')
  ensureActive(active)
  commit(expected, value)
  return value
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
    let written = expected.vault
    if (decoded.rewrite) written = await persist(decoded.vault, api, expected, active)
    else if (expected.username !== undefined || expected.password !== undefined) commit(expected, null)
    return { vault: decoded.vault, expected: { vault: written } }
  }
  const vault = accounts.emptyVault()
  if (expected.username !== undefined || expected.password !== undefined) {
    const credentials = { username: expected.username ?? '', password: expected.password ?? '' }
    if (!validCredentials(credentials)) fail('INVALID_CREDENTIALS')
    if (credentials.username || credentials.password) accounts.add(vault, credentials)
    const written = await persist(vault, api, expected, active)
    return { vault, expected: { vault: written } }
  }
  return { vault, expected }
}

// Session mode is deliberately renderer-local, never persisted or automatically
// activated. It shadows the disk vault until explicitly exited or plugin unload.
let sessionMode = false
let sessionVault = accounts.emptyVault()
let modeGeneration = 0
let sessionRevision = 0
const draftTokens = new WeakMap()
const modeListeners = new Set()
const accountListeners = new Set()
export function subscribeAccountChanges(listener) {
  accountListeners.add(listener)
  return () => accountListeners.delete(listener)
}
function notifyAccountChanges() {
  for (const listener of [...accountListeners]) {
    try { listener() } catch (_) { /* isolate UI from storage */ }
  }
}
// Panels in poi's main-renderer portals share the same session mode. Invalidate
// open drafts on mode changes and unload, not just on the next attempted save.
export function subscribeStorageMode(listener) {
  modeListeners.add(listener)
  return () => modeListeners.delete(listener)
}
function notifyStorageMode() {
  for (const listener of [...modeListeners]) {
    try { listener() } catch (_) { /* UI failure must not prevent storage invalidation */ }
  }
}
export function isSessionMode() { return sessionMode }
export function beginSessionMode() {
  modeGeneration++
  sessionRevision++
  selectedAccountId = null
  sessionMode = true
  sessionVault = accounts.emptyVault()
  notifyStorageMode()
}
export function endSessionMode() {
  modeGeneration++
  sessionRevision++
  selectedAccountId = null
  sessionMode = false
  sessionVault = accounts.emptyVault()
  notifyStorageMode()
}
function guard(active) {
  const generation = modeGeneration
  return () => active() && modeGeneration === generation
}

// A token identifies the exact stored record and storage mode used for a draft
// or an autofill read. Tokens expose neither ciphertext nor credentials.
function tokenFor(expected) {
  const token = {}
  draftTokens.set(token, { mode: modeGeneration, session: sessionMode,
    revision: sessionRevision, expected })
  return token
}
export function isCredentialSnapshotCurrent(token) {
  const state = draftTokens.get(token)
  if (!state || state.mode !== modeGeneration || state.session !== sessionMode) return false
  if (sessionMode) return state.revision === sessionRevision
  const now = snapshot()
  return now.vault === state.expected.vault && now.username === state.expected.username && now.password === state.expected.password
}
function read(operation, active = () => true) {
  const current = guard(active)
  return enqueue(async () => {
    ensureActive(current)
    if (sessionMode) return operation(sessionVault, tokenFor(null))
    const api = await retryTemporary(storage, current)
    const { vault, expected } = await readInternal(api, current)
    ensureActive(current)
    ensureUnchanged(expected)
    return operation(vault, tokenFor(expected))
  })
}
export function readCredentials(active = () => true) {
  return read(vault => accounts.activeCredentials(vault), active)
}
export function readCredentialDraft(active = () => true) {
  return read((vault, token) => ({ ...accounts.activeCredentials(vault), token }), active)
}
export const getActiveAccount = (active = () => true) => read((vault, token) => ({ ...accounts.activeCredentials(vault), id: vault.activeAccountId, token }), active)
export const listAccounts = (active = () => true) => read(vault => accounts.list(vault), active)
// Account management actions can validate the exact list the user reviewed.
export const readAccountList = (active = () => true, reveal = false) => read((vault, token) => ({ accounts: accounts.list(vault, reveal === true), lastLogin: accounts.loginProjection(vault), token }), active)
export const getAccount = (id, active = () => true) => read((vault, token) => ({ ...accounts.account(vault, id), token }), active)

function change(operation, active, token) {
  const current = guard(active)
  return enqueue(async () => {
    ensureActive(current)
    if (token !== undefined && !isCredentialSnapshotCurrent(token)) fail('CONFIG_CHANGED')
    if (sessionMode) {
      const result = operation(sessionVault)
      sessionRevision++
      notifyAccountChanges()
      return { result, token: tokenFor(null) }
    }
    const api = await retryTemporary(storage, current)
    const { vault, expected } = await readInternal(api, current)
    ensureActive(current)
    // Migration or rotation may itself change ciphertext; a stale draft must
    // be reloaded rather than overwriting a newer account selection or edit.
    if (token !== undefined && !isCredentialSnapshotCurrent(token)) fail('CONFIG_CHANGED')
    const result = operation(vault)
    const written = await persist(vault, api, expected, current)
    notifyAccountChanges()
    ensureActive(current)
    return { result, token: tokenFor({ vault: written }) }
  })
}

export async function saveCredentials(credentials, active = () => true, token) {
  const draft = { ...credentials }
  const result = await change(vault => {
    if (!validCredentials(draft)) fail('INVALID_CREDENTIALS')
    if (vault.activeAccountId === null) {
      if (vault.accounts.length) fail('NO_ACTIVE_ACCOUNT')
      if (draft.username || draft.password) accounts.add(vault, draft)
    } else accounts.edit(vault, vault.activeAccountId, draft)
  }, active, token)
  return result.token
}

export const addAccount = async (credentials, active = () => true) => {
  const draft = { ...credentials }
  return (await change(v => accounts.add(v, draft), active)).result
}
export const editAccount = async (id, credentials, active = () => true, token) => {
  const draft = { ...credentials }
  return (await change(v => accounts.edit(v, id, draft), active, token)).result
}
export const deleteAccount = async (id, active = () => true, token) => (await change(v => accounts.remove(v, id), active, token)).result
export const activateAccount = async (id, active = () => true, token) => (await change(v => accounts.activate(v, id), active, token)).result
export const setActiveAccount = activateAccount
export const updateAccount = editAccount
export const clearActiveAccount = (active = () => true, token) => activateAccount(null, active, token)

// The only persisted fill evidence is a saved account UUID, inside the same
// encrypted vault. No credentials, login traffic or session tokens are collected.
export const readLastFilledAccount = (active = () => true) => read(v => v.lastFilledAccountId ?? null, active)
export function saveLastFilledAccount(id, active = () => true) {
  const current = guard(active)
  return enqueue(async () => {
    ensureActive(current)
    if (sessionMode) {
      if (!sessionVault.accounts.some(a => a.id === id)) return false
      sessionVault.lastFilledAccountId = id
      return true
    }
    const api = await retryTemporary(storage, current)
    const { vault, expected } = await readInternal(api, current)
    ensureActive(current)
    if (!vault.accounts.some(a => a.id === id)) return false
    if (vault.lastFilledAccountId === id) return true
    vault.lastFilledAccountId = id
    await persist(vault, api, expected, current)
    notifyAccountChanges()
    return true
  })
}

// Inferred login evidence is encrypted in the same V2 record, or in the
// isolated in-memory session vault. Ordinary list reads never reveal the holder.
export function saveInferredLogin(username, active = () => true) {
  if (!accounts.validObservedUsername(username)) fail('INVALID_CREDENTIALS')
  return change(v => { v.lastLogin = accounts.matchLogin(v, username) }, active)
}
export function clearLoginHistory(active = () => true, token) {
  return change(v => { delete v.lastLogin }, active, token)
}
export function readHolderForConversion(active = () => true, listToken) {
  return read((v, token) => {
    if (listToken !== undefined && !isCredentialSnapshotCurrent(listToken)) fail('CONFIG_CHANGED')
    if (!v.lastLogin?.username || v.accounts.some(a => a.username === v.lastLogin.username)) fail('LOGIN_HISTORY_CHANGED')
    return { username: v.lastLogin.username, token }
  }, active)
}
export function convertLoginHolder(credentials, active = () => true, token) {
  const draft = { ...credentials }
  return change(v => {
    if (!v.lastLogin?.username || draft.username !== v.lastLogin.username ||
        v.accounts.some(a => a.username === draft.username)) fail('LOGIN_HISTORY_CHANGED')
    if (!validCredentials(draft) || !draft.password || !draft.label?.trim()) fail('INVALID_CREDENTIALS')
    const previousActive = v.activeAccountId
    const id = accounts.add(v, draft)
    v.activeAccountId = previousActive // Explicit conversion never activates an account.
    v.lastLogin = { accountId: id }
    return id
  }, active, token).then(r => r.result)
}

// Selection is UI state. Login identity is set only by a caller that has
// observed a successful login; filling a form does not establish identity.
let selectedAccountId = null
let loggedInAccountId = null
export function selectAccount(id) { selectedAccountId = id }
export function recordLoggedInAccount(id) { loggedInAccountId = id }
export function getRuntimeAccountState() { return { selectedAccountId, loggedInAccountId } }

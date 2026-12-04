'use strict'

const { randomUUID } = require('crypto')
const DEFAULT_LABEL = 'Default Account'
function emptyVault() { return { version: 2, activeAccountId: null, accounts: [] } }
function account(vault, id) {
  const entry = vault.accounts.find(item => item.id === id)
  if (!entry) throw new Error('Unknown account')
  return entry
}
function credentials(value) {
  if (!value || typeof value.username !== 'string' || typeof value.password !== 'string') throw new Error('Invalid credentials')
  return { username: value.username, password: value.password }
}
function label(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid label')
  return value.trim()
}
function add(vault, value) {
  const entry = { id: randomUUID(), label: label(value.label ?? DEFAULT_LABEL), ...credentials(value) }
  vault.accounts.push(entry)
  if (vault.accounts.length === 1) vault.activeAccountId = entry.id
  reconcileLogin(vault)
  return entry.id
}
function edit(vault, id, value) {
  const entry = account(vault, id)
  const updates = credentials(value)
  if (value.label !== undefined) updates.label = label(value.label)
  if (vault.lastLogin?.accountId === id && entry.username !== updates.username) delete vault.lastLogin
  Object.assign(entry, updates)
  reconcileLogin(vault)
}
function activate(vault, id) { vault.activeAccountId = id === null ? null : account(vault, id).id }
function remove(vault, id) {
  const entry = account(vault, id)
  vault.accounts.splice(vault.accounts.indexOf(entry), 1)
  if (vault.activeAccountId === id) activate(vault, null)
  if (vault.lastFilledAccountId === id) delete vault.lastFilledAccountId
  if (vault.lastLogin?.accountId === id) delete vault.lastLogin
  reconcileLogin(vault)
}
function activeCredentials(vault) {
  return vault.activeAccountId === null ? { username: '', password: '' } : credentials(account(vault, vault.activeAccountId))
}
function maskedUsername(username) {
  if (!username) return ''
  // Mask the local part; always conceal at least one character. Keep the
  // domain visible for email-like usernames, but do not treat malformed ones as email.
  const email = /^([^@\s]+)@([^@\s]+)$/.exec(username)
  const chars = Array.from(email ? email[1] : username)
  const n = chars.length
  const head = n >= 6 ? 3 : n >= 4 ? 2 : n >= 2 ? 1 : 0
  const tail = n >= 6 ? 2 : n >= 4 ? 1 : 0
  return chars.slice(0, head).join('') + '•••' + (tail ? chars.slice(-tail).join('') : '') + (email ? '@' + email[2] : '')
}
function list(vault, reveal = false) {
  return vault.accounts.map(({id, label, username}) => ({id, label, maskedUsername: maskedUsername(username),
    active: id === vault.activeAccountId, ...(reveal === true ? { username } : {})}))
}
// Compare exact submitted strings. Do not guess case folding or pick among duplicates.
function validObservedUsername(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 320 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}
function matchLogin(vault, username) {
  const matches = vault.accounts.filter(a => a.username === username)
  return matches.length === 1 ? { accountId: matches[0].id } : { username }
}
function reconcileLogin(vault) {
  if (vault.lastLogin?.username !== undefined) vault.lastLogin = matchLogin(vault, vault.lastLogin.username)
  else if (vault.lastLogin?.accountId) {
    const entry = vault.accounts.find(a => a.id === vault.lastLogin.accountId)
    if (!entry) delete vault.lastLogin
    else if (vault.accounts.filter(a => a.username === entry.username).length !== 1)
      vault.lastLogin = { username: entry.username }
  }
}
function loginProjection(vault) {
  if (vault.lastLogin?.accountId) return { accountId: vault.lastLogin.accountId }
  if (vault.lastLogin?.username !== undefined) return { maskedUsername: maskedUsername(vault.lastLogin.username), ambiguous: vault.accounts.filter(a => a.username === vault.lastLogin.username).length > 1 }
  return null
}
module.exports = { DEFAULT_LABEL, emptyVault, account, add, edit, activate, remove, activeCredentials, list, validObservedUsername, matchLogin, loginProjection }

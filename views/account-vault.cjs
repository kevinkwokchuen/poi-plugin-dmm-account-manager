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
  return entry.id
}
function edit(vault, id, value) {
  const entry = account(vault, id)
  const updates = credentials(value)
  if (value.label !== undefined) updates.label = label(value.label)
  Object.assign(entry, updates)
}
function activate(vault, id) { vault.activeAccountId = id === null ? null : account(vault, id).id }
function remove(vault, id) {
  const entry = account(vault, id)
  vault.accounts.splice(vault.accounts.indexOf(entry), 1)
  if (vault.activeAccountId === id) activate(vault, null)
  if (vault.lastFilledAccountId === id) delete vault.lastFilledAccountId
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
module.exports = { DEFAULT_LABEL, emptyVault, account, add, edit, activate, remove, activeCredentials, list }

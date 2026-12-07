// Execute in Electron main. Poi remains the only configuration writer.
const fs = require('fs')
const path = require('path')
const { createRequire } = require('module')
const base = 'poi-plugin-dmm-account-manager'
const keys = { vault: `${base}.credentialVault`, username: `${base}.username`, password: `${base}.password` }
const fields = Object.keys(keys)
const same = (a, b) => fields.every(k => a[k] === b[k])
const snapshot = config => Object.fromEntries(fields.map(k => [k, config.get(keys[k])]))
const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype

// Use poi's own main-process configuration path and CSON parser. Resolve the
// host library from ROOT, not from the externally installed plugin directory.
// Never return the parsed configuration or raw errors to the renderer.
function readDisk() {
  if (typeof global.EXROOT !== 'string' || !path.isAbsolute(global.EXROOT) ||
      typeof global.ROOT !== 'string' || !path.isAbsolute(global.ROOT)) throw Error('CONFIG_PATH')
  let contents
  try { contents = fs.readFileSync(path.join(global.EXROOT, 'config.cson'), 'utf8') }
  catch (error) {
    if (error && error.code === 'ENOENT') return {} // valid only against an empty expected snapshot
    throw error
  }
  if (!contents.trim()) throw Error('CONFIG_EMPTY')
  const cson = createRequire(path.join(global.ROOT, 'package.json'))('cson')
  const data = cson.parse(contents)
  // cson.parse returns an Error object on malformed input instead of throwing.
  if (!plain(data)) throw Error('CONFIG_PARSE')
  const section = Object.hasOwn(data, base) ? data[base] : {}
  if (!plain(section)) throw Error('CONFIG_SECTION')
  return { vault: section.credentialVault, username: section.username, password: section.password }
}

function verify(config, expected, read = readDisk) {
  try {
    if (!same(snapshot(config), expected)) return 'CONFIG_CHANGED'
    return same(read(), expected) ? null : 'CONFIG_DISK_UNVERIFIED'
  } catch (_) { return 'CONFIG_DISK_UNVERIFIED' }
}

function commit(config, expected, replacement, read = readDisk) {
  const before = verify(config, expected, read)
  if (before) return before
  let attempted = false
  try {
    const next = { vault: expected.vault, username: expected.username, password: expected.password }
    if (replacement !== null) {
      attempted = true
      config.set(keys.vault, replacement)
      // A host refusal with no observed change is distinguishable from a
      // memory-only mutation. Never proceed to delete legacy data in either case.
      if (config.get(keys.vault) !== replacement) {
        return verify(config, expected, read) === null ? 'CONFIG_VERIFY_FAILED' : 'CONFIG_PERSIST_UNCONFIRMED'
      }
      next.vault = replacement
      if (verify(config, next, read)) return 'CONFIG_PERSIST_UNCONFIRMED'
    }
    for (const field of ['username', 'password']) {
      if (config.get(keys[field]) !== undefined) {
        attempted = true
        config.delete(keys[field])
        next[field] = undefined
        if (verify(config, next, read)) return 'CONFIG_PERSIST_UNCONFIRMED'
      }
    }
    return null
  } catch (_) { return attempted ? 'CONFIG_PERSIST_UNCONFIRMED' : 'CONFIG_WRITE_FAILED' }
}
exports.verify = verify
exports.commit = commit

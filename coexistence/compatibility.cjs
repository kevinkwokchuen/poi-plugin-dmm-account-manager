'use strict'
// Cooperative compatibility, not authentication of installed executable bytes.
// Only discover() touches disk. Call it at initial activation or clean solo re-enable.
const fs = require('node:fs')
const path = require('node:path')
const ROLES = Object.freeze({
  AM: Object.freeze({ name: 'poi-plugin-dmm-account-manager', version: '1.1.0', main: 'index.es', marker: 'dmmRegionRedirectCoexistence' }),
  RR: Object.freeze({ name: 'poi-plugin-dmm-region-redirect', version: '1.2.0', main: 'index.js', marker: 'dmmAccountManagerCoexistence' })
})
const PROTOCOL = 1
const AM = ROLES.AM.name, RR = ROLES.RR.name
const roles = Object.keys(ROLES)
const other = role => role === 'AM' ? 'RR' : 'AM'
const key = p => process.platform === 'win32' ? path.normalize(p).toLowerCase() : path.normalize(p)
const pathEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && key(a) === key(b)
const nameEqual = (a,b) => typeof a === 'string' && (['win32','darwin'].includes(process.platform) ? a.toLowerCase() === b.toLowerCase() : a === b)
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const bad = Object.freeze({ kind: 'unverified' }), absent = Object.freeze({ kind: 'absent' })
const requireTrue = value => { if (!value) throw Error('Unverified installation') }
const same = (a,b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
function directory(p) {
  const s = fs.lstatSync(p)
  requireTrue(s.isDirectory() && !s.isSymbolicLink() && pathEqual(fs.realpathSync(p),p))
  return p
}
function canonicalRoot(p) {
  requireTrue(typeof p === 'string' && path.isAbsolute(p) && path.normalize(p) === p)
  let current = path.parse(p).root
  for (const part of p.slice(current.length).split(path.sep).filter(Boolean)) current = directory(path.join(current,part))
  return current
}
function readManifest(root) {
  const file = path.join(directory(root),'package.json'), s = fs.lstatSync(file)
  requireTrue(s.isFile() && !s.isSymbolicLink() && s.size <= 128*1024 && pathEqual(fs.realpathSync(file),file))
  const fd = fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const before = fs.fstatSync(fd)
    requireTrue(before.isFile() && same(before,s))
    const buffer = Buffer.alloc(before.size+1)
    let n = 0, got
    while (n < buffer.length && (got = fs.readSync(fd,buffer,n,buffer.length-n,null)) > 0) n += got
    requireTrue(n === before.size && same(before,fs.fstatSync(fd)) && same(before,fs.lstatSync(file)))
    const raw = buffer.subarray(0,n), text = raw.toString('utf8')
    requireTrue(Buffer.from(text).equals(raw))
    const m = JSON.parse(text)
    requireTrue(plain(m) && typeof m.name === 'string' && (!Object.hasOwn(m,'poiPlugin') || plain(m.poiPlugin)) && (!Object.hasOwn(m.poiPlugin || {},'id') || typeof m.poiPlugin.id === 'string'))
    return { m, bytes:n }
  } finally { fs.closeSync(fd) }
}
function identity(role, root, m) {
  const r = ROLES[role]
  if (m.version !== r.version || m.main !== r.main || m.poiPlugin?.[r.marker] !== PROTOCOL) return bad
  // Legacy coordinator field names: these identify a cooperative version, NOT a byte digest.
  const buildId = `cooperative-v${PROTOCOL}:${role}:${r.version}`
  return Object.freeze({ kind:'reviewed', role, packageName:r.name, version:r.version, main:r.main,
    canonicalPath:root, protocol:PROTOCOL, buildId, fingerprint:buildId })
}
function discover(host) {
  try {
    const found = { AM:[], RR:[] }, seen = []
    let entries = 0, candidates = 0, bytes = 0
    for (const root of [host.PLUGIN_PATH,host.PLUGIN_EXTRA_PATH]) {
      const modules = directory(path.join(canonicalRoot(root),'node_modules'))
      requireTrue(!seen.some(p=>pathEqual(p,modules)))
      seen.push(modules)
      const before = fs.lstatSync(modules), dir = fs.opendirSync(modules)
      try {
        let e
        while ((e = dir.readSync()) !== null) {
          requireTrue(++entries <= 8192)
          if (!(['win32','darwin'].includes(process.platform) ? /^poi-plugin-/i : /^poi-plugin-/).test(e.name)) continue
          requireTrue(++candidates <= 256)
          const root = path.join(modules,e.name), {m,bytes:n} = readManifest(root)
          requireTrue((bytes += n) <= 8*1024*1024)
          const id = m.poiPlugin?.id ?? m.name
          for (const role of roles) {
            const name = ROLES[role].name
            if ([e.name,m.name,id].some(v=>nameEqual(v,name))) {
              found[role].push(e.name === name && m.name === name && id === name ? identity(role,root,m) : bad)
            }
          }
        }
      } finally { dir.closeSync() }
      requireTrue(same(before,fs.lstatSync(modules)))
    }
    const result = role => found[role].length === 0 ? absent : found[role].length === 1 ? found[role][0] : bad
    return Object.freeze({ AM:result('AM'), RR:result('RR') })
  } catch (_) { return Object.freeze({ AM:bad, RR:bad }) }
}
function matchesRecord(record, id, token) {
  return id?.kind === 'reviewed' && !!record && !record.retired && record.role === id.role &&
    record.packageName === id.packageName && record.version === id.version && record.buildId === id.buildId &&
    pathEqual(record.canonicalPath,id.canonicalPath) && (token === undefined || record.token === token)
}
function rowMatches(row, id) {
  return id?.kind === 'reviewed' && !!row && row.packageName === id.packageName && row.id === id.packageName &&
    row.version === id.version && pathEqual(row.pluginPath,id.canonicalPath) && row[ROLES[id.role].marker] === PROTOCOL &&
    row.isInstalled === true && ['isBroken','isUpdating','isUninstalling','needRollback','linkedPlugin'].every(k=>row[k] === undefined || row[k] === false || row[k] === null)
}
// Frozen activation observations. Do not use a new discovery result to authorize an
// existing activation. Cross-activation configuration comparison belongs to continuity.
function prepare({ host, role, root, version } = {}) {
  if (!Object.hasOwn(ROLES,role) || host?.isMain !== true || host.isSafeMode === true || version !== ROLES[role].version) return null
  const installed = discover(host), self = installed[role], peer = installed[other(role)]
  if (self.kind !== 'reviewed' || !pathEqual(root,self.canonicalPath)) return null
  const configurationKey = JSON.stringify(roles.map(r=>{
    const id = installed[r]
    return id.kind === 'reviewed' ? [r,id.version,key(id.canonicalPath)] : [r,id.kind]
  }))
  return Object.freeze({ self, peer, configurationKey, observeSelf:()=>self, observePeer:()=>peer })
}
// Pure, current host observation; no disk access, no mutation. Missing rows are
// possible before initial host publication.
function inspectRows(rows, id, role) {
  if (!Array.isArray(rows) || !ROLES[role]) return { kind:'unverified' }
  const name = ROLES[role].name
  const found = rows.filter(row=>nameEqual(row?.id,name) || nameEqual(row?.packageName,name))
  if (!found.length) return { kind:'missing' }
  if (found.length !== 1 || !rowMatches(found[0],id) || ![true,false].includes(found[0].enabled)) return { kind:'unverified' }
  return { kind:'matched', enabled:found[0].enabled }
}
// One small activation-local guard over observable host lifecycle state. Call note()
// on initial setup and each existing filtered host notification, before scheduling
// reconciliation. check() is read-only for use within coordinator verifiers.
// An ordinary solo disable is allowed to clean up, never to dispatch.
function monitor({ host, role, self, peer, readPlugins, readEnabled }) {
  let held = false, selfSeen = false, peerSeen = false, disabling = false
  function inspect() {
    try {
      if (held || host.isMain !== true || host.isSafeMode === true) return null
      const rows = readPlugins(), own = inspectRows(rows,self,role), foreign = inspectRows(rows,peer,other(role))
      const enabled = readEnabled(ROLES[role].name)
      if (own.kind === 'unverified' || foreign.kind === 'unverified' ||
          (selfSeen && own.kind !== 'matched') || (peerSeen && foreign.kind !== 'matched')) return null
      if (enabled !== true && enabled !== false) return null
      if (enabled === true && (disabling || (own.kind === 'matched' && own.enabled !== true))) return null
      if (peer.kind === 'absent') {
        if (foreign.kind !== 'missing' || (enabled === false && own.kind !== 'matched')) return null
      } else if (peer.kind !== 'reviewed' || enabled !== true || readEnabled(ROLES[other(role)].name) !== true ||
                 (foreign.kind === 'matched' && foreign.enabled !== true)) return null
      return held ? null : { own, foreign, enabled }
    } catch (_) { return null }
  }
  return Object.freeze({
    check: () => inspect() !== null,
    note() {
      const v = inspect()
      if (!v) { held = true; return false }
      selfSeen ||= v.own.kind === 'matched'; peerSeen ||= v.foreign.kind === 'matched'
      disabling ||= v.enabled === false
      return true
    }
  })
}
module.exports = Object.freeze({ ROLES, PROTOCOL, AM, RR, other, pathEqual, discover, prepare, matchesRecord, rowMatches, inspectRows, monitor })

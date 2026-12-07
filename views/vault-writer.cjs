// This module executes in Electron main. All comparisons and mutations finish
// in one synchronous call, including cleanup after a verified replacement.
exports.commit = function commit(config, expected, replacement) {
  const base = 'poi-plugin-dmm-account-manager.'
  const vault = base + 'credentialVault'
  const user = base + 'username'
  const pass = base + 'password'
  try {
    if (config.get(vault) !== expected.vault || config.get(user) !== expected.username ||
        config.get(pass) !== expected.password) return 'CONFIG_CHANGED'
    if (replacement !== null) {
      config.set(vault, replacement)
      if (config.get(vault) !== replacement) return 'CONFIG_VERIFY_FAILED'
    }
    for (const key of [user, pass]) {
      if (config.get(key) !== undefined) config.delete(key)
      if (config.get(key) !== undefined) return 'LEGACY_CLEANUP_FAILED'
    }
    return null
  } catch (_) { return 'CONFIG_WRITE_FAILED' }
}

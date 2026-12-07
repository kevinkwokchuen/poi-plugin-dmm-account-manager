import React from 'react'
import { Button, Callout, FormGroup, InputGroup, Switch, Tag, Divider, Icon, Spinner } from '@blueprintjs/core'
import { PLUGIN_KEY, readAccountList, getAccount, addAccount, editAccount,
  deleteAccount, setActiveAccount, selectAccount, isAutofillEnabled, storageErrorCode,
  isSessionMode, beginSessionMode, endSessionMode, subscribeStorageMode, subscribeAccountChanges, isCredentialSnapshotCurrent } from './credential-storage'

const emptyDraft = () => ({ label: '', username: '', password: '' })
const wrap = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }
const BUSY_INDICATOR_DELAY = 300
const diskIssue = code => ['CONFIG_PERSIST_UNCONFIRMED', 'CONFIG_DISK_UNVERIFIED'].includes(code)
// Delay only cosmetic dimming of existing controls. Native disabled attributes,
// operation locks and token checks still apply immediately. Scoped to this panel;
// use Blueprint's own theme colors rather than reproducing light/dark palettes.
const busyAppearanceCSS = `
.dam-panel.dam-busy-appearance .bp6-button,
.dam-panel.dam-busy-appearance .bp6-button .bp6-icon,
.dam-panel.dam-busy-appearance .bp6-control,
.dam-panel.dam-busy-appearance .bp6-control-indicator,
.dam-panel.dam-busy-appearance .bp6-control-indicator::before,
.dam-panel.dam-busy-appearance .bp6-input,
.dam-panel.dam-busy-appearance .bp6-input-group {
  transition-property: color, background-color, border-color, box-shadow, opacity, fill;
  transition-duration: 1ms;
  transition-delay: ${BUSY_INDICATOR_DELAY}ms;
}
`
const compactWarning = { padding: '8px 10px', fontSize: '0.9em', marginTop: 6 }

// Display-only copy, never used by account operations or token checks. The
// optional username was already explicitly revealed by the user in this panel.
const displaySnapshot = ({ accounts, selected, showUsernames }) => ({
  accounts: accounts.map(({ id, label, active, maskedUsername, username }) => ({
    id, label, active, maskedUsername, ...(showUsernames ? { username } : {})
  })), selected, showUsernames
})

// No webview access, no guest UI, and no session navigation in this component.
export default class AccountPanel extends React.Component {
  constructor(props) {
    super(props)
    this.mounted = false
    this.operation = null
    this.listToken = undefined
    this.editToken = undefined
    this.refreshPending = false
    this.refreshTimer = null
    this.busyTimer = null
    this.state = { accounts: [], selected: null, editor: null, draft: emptyDraft(),
      showPassword: false, showUsernames: false, manualReady: false, manualCheckAvailable: false, lastFilledId: null, dirty: false, confirm: null, busy: true,
      loaded: false, pendingList: null, busyVisible: false, error: null, notice: null, sessionMode: isSessionMode(), enabled: false }
  }

  componentDidMount() {
    this.mounted = true
    this.syncEnabled()
    window.config.addListener('config.set', this.onConfig)
    this.unsubscribeMode = subscribeStorageMode(this.onModeChanged)
    this.unsubscribeAccounts = subscribeAccountChanges(this.onAccountsChanged)
    this.bindManualReadiness()
    this.reload()
  }

  componentWillUnmount() {
    this.mounted = false
    this.operation = null
    this.clearBusyTimer()
    this.listToken = this.editToken = undefined
    window.config.removeListener('config.set', this.onConfig)
    if (this.unsubscribeMode) this.unsubscribeMode()
    this.unsubscribeMode = null
    if (this.unsubscribeAccounts) this.unsubscribeAccounts()
    this.unsubscribeAccounts = null
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
    this.refreshPending = false
    if (this.unsubscribeLastFilled) this.unsubscribeLastFilled()
    this.unsubscribeLastFilled = null
    if (this.unsubscribeReadiness) this.unsubscribeReadiness()
    this.unsubscribeReadiness = null
    this.state.draft = emptyDraft()
    this.state.accounts = []
    this.state.pendingList = null
    this.state.busyVisible = false
    this.state.showUsernames = false
  }

  onConfig = path => {
    if (path === `${PLUGIN_KEY}.enabled` || path === PLUGIN_KEY) this.syncEnabled()
    if (path === `${PLUGIN_KEY}.credentialVault` || path === PLUGIN_KEY) this.onAccountsChanged()
  }

  // Account mutations and poi config events are coalesced. Do not discard an
  // open draft or confirmation; stale snapshot checks still guard mutations.
  onAccountsChanged = () => {
    if (!this.mounted || !this.props.getService()) return
    this.refreshPending = true
    this.flushAccountRefresh()
  }

  flushAccountRefresh = () => {
    if (!this.mounted || diskIssue(this.state.error) || !this.refreshPending || this.refreshTimer !== null ||
        this.operation || this.state.busy || this.state.editor || this.state.confirm) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      if (!this.mounted || diskIssue(this.state.error) || !this.props.getService() || this.operation || this.state.busy ||
          this.state.editor || this.state.confirm) return
      this.refreshPending = false
      try {
        if (this.state.loaded && this.listToken && isCredentialSnapshotCurrent(this.listToken)) return
      } catch (_) { /* retry through the ordinary error path */ }
      this.reload()
    }, 0)
  }

  bindManualReadiness = () => {
    if (this.unsubscribeReadiness) this.unsubscribeReadiness()
    this.unsubscribeReadiness = null
    if (this.unsubscribeLastFilled) this.unsubscribeLastFilled()
    this.unsubscribeLastFilled = null
    this.setState({ manualReady: false, manualCheckAvailable: false, lastFilledId: null })
    const service = this.props.getService()
    if (service && typeof service.subscribeLastFilled === 'function') {
      this.unsubscribeLastFilled = service.subscribeLastFilled(id => {
        if (this.mounted && this.props.getService() === service) this.setState({ lastFilledId: id })
      })
    }
    if (service && typeof service.subscribeManualReadiness === 'function') {
      this.unsubscribeReadiness = service.subscribeManualReadiness((ready, canCheck) => {
        if (this.mounted && this.props.getService() === service) this.setState({ manualReady: ready, manualCheckAvailable: !!canCheck })
      })
    }
  }

  onModeChanged = () => {
    if (!this.mounted) return
    this.operation = null
    this.clearBusyTimer()
    this.refreshPending = false
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
    this.listToken = this.editToken = undefined
    this.setState({ busy: false, busyVisible: false, pendingList: null, loaded: false, accounts: [], selected: null,
      editor: null, draft: emptyDraft(), dirty: false, showPassword: false,
      confirm: null, error: null, notice: null, fillMessage: null, showUsernames: false, manualReady: false, sessionMode: isSessionMode() }, () => {
      this.bindManualReadiness()
      if (this.props.getService()) this.reload()
    })
  }

  syncEnabled = () => {
    if (!this.mounted) return
    try { this.setState({ enabled: isAutofillEnabled() }) }
    catch (_) { this.setState({ enabled: false }) }
  }

  clearBusyTimer = () => {
    if (this.busyTimer !== null) clearTimeout(this.busyTimer)
    this.busyTimer = null
  }

  run = async work => {
    if (!this.mounted || this.operation) return
    const token = {}
    const lifecycle = this.props.getLifecycle()
    const mode = isSessionMode()
    this.operation = token
    const active = () => this.mounted && this.operation === token &&
      this.props.getLifecycle() === lifecycle && isSessionMode() === mode
    this.setState({ busy: true, busyVisible: false, pendingList: null, error: null, notice: null, fillMessage: null, showPassword: false })
    this.clearBusyTimer()
    this.busyTimer = setTimeout(() => {
      this.busyTimer = null
      if (active()) this.setState({ busyVisible: true })
    }, BUSY_INDICATOR_DELAY)
    try { await work(active) }
    catch (error) {
      if (active()) {
        const code = storageErrorCode(error)
        if (code === 'CONFIG_CHANGED') this.refreshPending = true
        if (diskIssue(code)) {
          // Do not offer a repeatable mutation when a write may have committed.
          // A deliberate reload must establish disk consistency before managing accounts.
          this.listToken = this.editToken = undefined
          this.refreshPending = false
          selectAccount(null)
          this.setState({ error: code, notice: null, pendingList: null, loaded: false,
            accounts: [], selected: null, editor: null, draft: emptyDraft(), dirty: false,
            confirm: null, showPassword: false, showUsernames: false })
        } else this.setState({ error: code, showPassword: false })
      }
    } finally {
      if (this.mounted && this.operation === token) {
        const stillCurrent = active()
        this.operation = null
        this.clearBusyTimer()
        if (stillCurrent) this.setState({ busy: false, busyVisible: false, pendingList: null }, this.flushAccountRefresh)
        else this.setState({ busy: false, busyVisible: false, pendingList: null, loaded: false, accounts: [], selected: null, editor: null,
          draft: emptyDraft(), dirty: false, confirm: null, showPassword: false, showUsernames: false, manualReady: false, sessionMode: isSessionMode() })
      }
    }
  }

  refreshList = async (active, preferred = this.state.selected, chooseDefault = false, reveal = this.state.showUsernames) => {
    const result = await readAccountList(active, reveal)
    if (!active()) return
    this.listToken = result.token
    const accounts = result.accounts
    const selected = accounts.some(a => a.id === preferred) ? preferred :
      chooseDefault ? (accounts.find(a => a.active) || accounts[0])?.id || null : null
    selectAccount(selected)
    const service = this.props.getService()
    this.setState({ accounts, selected, loaded: true, pendingList: null, showUsernames: reveal, sessionMode: isSessionMode(),
      lastFilledId: service && typeof service.getLastFilledAccount === 'function' ? service.getLastFilledAccount() : null })
  }

  reload = () => {
    if (this.state.editor || this.state.confirm) return
    const service = this.props.getService()
    if (service && typeof service.refreshReadiness === 'function') service.refreshReadiness()
    return this.run(async active => {
      try { await this.refreshList(active, this.state.selected, !this.state.loaded) }
      catch (e) {
        if (active()) {
          this.listToken = undefined
          selectAccount(null)
          this.setState({ loaded: false, accounts: [], selected: null, showUsernames: false })
        }
        throw e
      }
    })
  }

  toggleUsernames = () => {
    if (!this.canManage()) return
    if (this.state.showUsernames) {
      // Hiding is synchronous and does not need access to secure storage.
      this.setState(old => ({ showUsernames: false, accounts: old.accounts.map(({ username, ...item }) => item) }))
      return
    }
    return this.run(async active => {
      await this.refreshList(active, this.state.selected, false, true)
    })
  }

  fillSelected = () => {
    if (!this.canManage() || !this.state.manualReady || !this.state.selected || !this.listToken) return
    const service = this.props.getService()
    if (!service || typeof service.fillSelectedAccount !== 'function') return
    const id = this.state.selected
    const token = this.listToken
    return this.run(async active => {
      const result = await service.fillSelectedAccount(id, token, () => active() && this.state.selected === id && this.props.getService() === service)
      if (!active()) return
      if (result === 'filled') this.setState({ notice: 'Login form filled.' })
      else if (result === 'account-changed') {
        await this.refreshList(active, id)
        if (active()) this.setState({ fillMessage: 'Accounts changed. Review the updated list and try again.' })
      } else this.setState({ fillMessage: result === 'busy' ? 'Autofill is busy. Try again.' :
        result === 'credentials-unavailable' ? 'Selected account has incomplete credentials.' :
        result === 'not-ready' ? 'Validated DMM login form unavailable.' :
        result === 'cancelled' ? 'Fill interrupted. Check the current login form.' : 'Unable to fill login form. Check the page and try again.' })
    })
  }

  choose = id => {
    if (this.operation || this.state.editor || this.state.confirm || !this.state.loaded ||
        !this.state.accounts.some(a => a.id === id)) return
    selectAccount(id)
    this.setState({ selected: id, error: null, notice: null, fillMessage: null })
  }

  canManage = () => this.mounted && !this.operation && !this.state.busy && this.state.loaded &&
    !this.state.editor && !this.state.confirm && this.state.sessionMode === isSessionMode()

  startAdd = () => {
    if (!this.canManage()) return
    this.editToken = undefined
    this.setState({ editor: { kind: 'add' }, draft: emptyDraft(), dirty: false, error: null, notice: null })
  }

  startEdit = () => {
    if (!this.canManage() || !this.state.selected) return
    const id = this.state.selected
    return this.run(async active => {
      const account = await getAccount(id, active)
      if (!active()) return
      this.editToken = account.token
      this.setState({ editor: { kind: 'edit', id },
        draft: { label: account.label, username: account.username, password: account.password }, dirty: false })
    })
  }

  changeDraft = field => event => {
    if (this.operation || !this.state.editor || this.state.confirm || this.state.sessionMode !== isSessionMode()) return
    const value = event.target.value
    this.setState(old => ({ draft: { ...old.draft, [field]: value }, dirty: true, error: null, notice: null }))
  }

  resetEditor = () => {
    this.editToken = undefined
    this.setState({ editor: null, draft: emptyDraft(), dirty: false, showPassword: false, confirm: null, error: null }, this.flushAccountRefresh)
  }

  cancelEdit = () => {
    if (this.operation || !this.state.editor) return
    if (this.state.dirty) this.setState({ confirm: { kind: 'discard' }, showPassword: false })
    else this.resetEditor()
  }

  validDraft = () => {
    const { label, username, password } = this.state.draft
    return !!(label.trim() && username.trim() && password)
  }

  save = () => {
    if (!this.state.editor || this.state.confirm || !this.validDraft() || !this.state.dirty ||
        this.state.sessionMode !== isSessionMode()) return
    const editor = this.state.editor
    const draft = { ...this.state.draft, label: this.state.draft.label.trim() }
    return this.run(async active => {
      let id = editor.id
      if (editor.kind === 'add') id = await addAccount(draft, active)
      else await editAccount(id, draft, active, this.editToken)
      if (!active()) return
      // The write has committed. Clear the editor before refreshing so a read
      // failure cannot invite a duplicate add or repeat a completed mutation.
      this.resetEditor()
      this.setState(old => ({ pendingList: displaySnapshot(old), loaded: false, accounts: [], selected: null, notice: 'Account saved.' }))
      this.listToken = undefined
      selectAccount(null)
      await this.refreshList(active, id)
    })
  }

  requestDelete = () => {
    if (!this.canManage() || !this.state.selected || !this.listToken) return
    this.setState({ confirm: { kind: 'delete', id: this.state.selected }, error: null, notice: null })
  }

  activate = () => {
    if (!this.canManage() || !this.state.selected || !this.listToken) return
    const account = this.state.accounts.find(a => a.id === this.state.selected)
    if (!account) return
    return this.run(async active => {
      await setActiveAccount(account.active ? null : account.id, active, this.listToken)
      if (!active()) return
      this.listToken = undefined
      this.setState(old => ({ pendingList: displaySnapshot(old), loaded: false, accounts: [], notice: 'Active account updated.' }))
      await this.refreshList(active, account.id)
    })
  }

  requestMode = () => {
    if (this.operation || this.state.editor || this.state.confirm || !this.props.getService()) return
    this.setState({ confirm: { kind: isSessionMode() ? 'end-session' : 'begin-session' }, error: null })
  }

  confirmAction = () => {
    if (this.operation || !this.state.confirm) return
    const confirm = this.state.confirm
    if (confirm.kind === 'discard') return this.resetEditor()
    if (confirm.kind === 'delete') {
      if (!this.listToken || this.state.sessionMode !== isSessionMode()) return
      this.setState({ confirm: null })
      return this.run(async active => {
        await deleteAccount(confirm.id, active, this.listToken)
        if (!active()) return
        selectAccount(null)
        this.listToken = undefined
        this.setState(old => ({ pendingList: displaySnapshot(old), loaded: false, accounts: [], selected: null, notice: 'Account deleted.' }))
        await this.refreshList(active, null)
      })
    }
    const service = this.props.getService()
    if (!service) return
    if ((confirm.kind === 'end-session') !== isSessionMode()) return
    service.cancelFill()
    if (isSessionMode()) endSessionMode()
    else beginSessionMode()
  }

  toggleEnabled = () => {
    if (this.operation) return
    try {
      const enabled = !isAutofillEnabled()
      window.config.set(`${PLUGIN_KEY}.enabled`, enabled)
      const service = this.props.getService()
      if (service) service.setEnabled(enabled)
      this.setState({ enabled })
    } catch (error) { this.setState({ error: storageErrorCode(error) }) }
  }

  render() {
    // poi normalizes resource keys when loading translation JSON. Apply the
    // identical normalization at lookup; preserve the English text as fallback.
    const t = key => this.props.t(key.replace(/\.\W/g, '').replace(/\.$/, '').replace(/:\s/g, '').replace(/:$/g, ''), { defaultValue: key })
    const { accounts, selected, editor, draft, dirty, showPassword, confirm, busy, loaded,
      error, notice, sessionMode, enabled, showUsernames, manualReady, manualCheckAvailable, fillMessage, lastFilledId, busyVisible, pendingList } = this.state
    const account = accounts.find(a => a.id === selected)
    // A committed mutation still invalidates the working list immediately.
    // Keep its previous presentation only while the verified refresh is pending.
    const display = busy && !loaded && !error && pendingList ? pendingList : { accounts, selected, showUsernames }
    const displayLoaded = loaded || display === pendingList
    const displayAccount = display.accounts.find(a => a.id === display.selected)
    const active = display.accounts.find(a => a.active)
    const locked = busy || !loaded || !!editor || !!confirm
    const deleting = confirm?.kind === 'delete' && accounts.find(a => a.id === confirm.id)
    const status = busy && busyVisible ? t('Accessing secure credential storage...') : !busy && notice ? t(notice) : ''
    const smoothBusy = busy && !error && !fillMessage && (displayLoaded || !!editor)
    return <div className={`dam-panel${smoothBusy ? ' dam-busy-appearance' : ''}`} style={{ padding: 10, minWidth: 0, overflowWrap: 'anywhere', paddingBottom: 40 }}>
      <style>{busyAppearanceCSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28 }}>
        <Switch style={{ margin: 0, flexShrink: 0, whiteSpace: 'nowrap' }} checked={enabled} disabled={busy} onChange={this.toggleEnabled} label={t('Autofill')} />
        <div role="status" aria-live="polite" title={status || undefined} style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 0', minWidth: 0, minHeight: 24, fontSize: '0.9em' }}>
          {status && <>{busy ? <Spinner size={14} /> : <Icon icon="tick" intent="success" />}
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{status}</span></>}
        </div>
      </div>
      {sessionMode && <Callout intent="warning" icon={false} style={compactWarning}>{t('Session-only mode: credentials are held in memory until plugin unload or poi exit. The existing disk vault is not changed.')}</Callout>}
      {error && <Callout intent="danger">{t(error === 'CONFIG_PERSIST_UNCONFIRMED' ? 'Account change could not be confirmed on disk.' : error === 'CONFIG_DISK_UNVERIFIED' ? 'Saved accounts could not be verified on disk.' : 'Account operation failed.')} ({error}) {diskIssue(error) ? t('Resolve the storage issue and reload accounts before making further changes.') : editor ? t('Your edits are retained.') : t('Retry if the problem persists.')} {!editor && !confirm && <Button small disabled={busy} icon="refresh" onClick={this.reload}>{t('Retry')}</Button>}</Callout>}
      {fillMessage && <Callout intent="warning">{t(fillMessage)}</Callout>}
      <Divider />
      <div style={{ ...wrap, justifyContent: 'space-between' }}><strong>{t('Accounts')} ({display.accounts.length})</strong>
        <Button small icon="add" disabled={locked} onClick={this.startAdd}>{t('Add account')}</Button></div>
      {displayLoaded && display.accounts.length === 0 && <p>{t('No saved accounts')}</p>}
      {displayLoaded && display.accounts.length > 0 && <Switch style={{ marginTop: 4, marginBottom: 4 }} checked={display.showUsernames} disabled={locked} onChange={this.toggleUsernames} label={t('Show usernames')} />}
      <div role="group" aria-label={t('Accounts')} aria-busy={busy} style={{ display: 'grid', gap: 6, margin: '8px 0' }}>
        {display.accounts.map(item => <Button key={item.id} fill alignText="left" active={item.id === display.selected} aria-pressed={item.id === display.selected}
          disabled={locked} onClick={() => this.choose(item.id)} style={{ height: 'auto', minWidth: 0, whiteSpace: 'normal', padding: 8,
            border: `1px solid ${item.id === display.selected ? '#4c90d9' : 'rgba(127,127,127,.25)'}`,
            backgroundColor: item.id === display.selected ? 'rgba(45,114,210,.13)' : 'transparent',
            boxShadow: 'none', color: 'inherit' }}>
          <span style={{ display: 'block', textAlign: 'left', minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>{item.label}</strong>{' '}{item.active && <Tag minimal intent="success">{t('Active')}</Tag>}
            {item.id === lastFilledId && <Tag minimal intent="primary" title={t('Last filled marks the most recent successful plugin fill, not a verified DMM login.')}>{t('Last filled')}</Tag>}
            <span style={{ display: 'block', opacity: 0.8 }}>{(display.showUsernames ? item.username : item.maskedUsername) || t('Username not set')}</span>
          </span>
        </Button>)}
      </div>
      {!editor && <div style={wrap}>
        <Button small intent="primary" disabled={locked || !account || !manualReady || !this.props.getService()} onClick={this.fillSelected}>{t('Fill login form')}</Button>
        <Button small disabled={locked || !account} onClick={this.activate}>{t(displayAccount?.active ? 'Clear active' : 'Set active')}</Button>
        <Button small icon="edit" disabled={locked || !account} onClick={this.startEdit}>{t('Edit')}</Button>
        <Button small minimal icon="trash" intent="danger" disabled={locked || !account} onClick={this.requestDelete}>{t('Delete')}</Button>
      </div>}
      {!editor && <p style={{ margin: '6px 0', opacity: 0.8 }}>{t(!this.props.getService() ? 'Open the main poi plugin panel to fill the login form.' : manualReady ? 'Login form available.' : 'Waiting for validated DMM login form.')}</p>}
      {!editor && !manualReady && manualCheckAvailable && <Button small minimal disabled={busy || !!confirm} onClick={() => this.props.getService()?.refreshReadiness()}>{t('Check login form')}</Button>}
      {editor && <div style={{ marginTop: 8 }}>
        <Divider /><h5 style={{ margin: '8px 0' }}>{t(editor.kind === 'add' ? 'Add account' : 'Edit account')}</h5>
        {['label','username','password'].map(field => <FormGroup style={{ marginBottom: 8 }} key={field} label={t(field === 'label' ? 'Account label' : field === 'username' ? 'Username' : 'Password')}>
          <InputGroup value={draft[field]} disabled={busy || !!confirm} autoComplete="off" spellCheck={false}
            aria-label={t(field === 'label' ? 'Account label' : field === 'username' ? 'Username' : 'Password')}
            type={field === 'password' && !showPassword ? 'password' : 'text'} onChange={this.changeDraft(field)}
            rightElement={field === 'password' ? <Button minimal small disabled={busy || !!confirm} onClick={() => this.setState({ showPassword: !showPassword })}>{t(showPassword ? 'Hide' : 'Show')}</Button> : undefined} />
        </FormGroup>)}
        {dirty && <p>{t('Unsaved changes. Autofill uses saved credentials only.')}</p>}
        <div style={wrap}><Button small intent="primary" disabled={busy || !!confirm || !dirty || !this.validDraft()} onClick={this.save}>{t('Save account')}</Button>
          <Button small disabled={busy || !!confirm} onClick={this.cancelEdit}>{t('Cancel')}</Button></div>
      </div>}
      {confirm && <Callout intent="warning" icon={false} style={compactWarning}>
        {confirm.kind === 'delete' ? <><strong>{t('Delete account?')} {deleting?.label}</strong><p style={{ margin: '4px 0' }}>{t('Your current DMM session will not be affected.')}{deleting?.active && ' ' + t('Automatic autofill will have no active account.')}</p></> :
          <p style={{ margin: '0 0 6px' }}>{t(confirm.kind === 'discard' ? 'Discard unsaved changes?' : confirm.kind === 'end-session' ? 'End session mode? All temporary accounts will be discarded.' : 'Enable session-only mode? Account details entered in this mode will not be saved and will be discarded when poi closes or the plugin is disabled.')}</p>}
        <div style={wrap}><Button small intent="warning" disabled={busy} onClick={this.confirmAction}>{t('Confirm')}</Button><Button small disabled={busy} onClick={() => this.setState({ confirm: null }, this.flushAccountRefresh)}>{t('Cancel')}</Button></div>
      </Callout>}
      <Divider />
      <div style={{ ...wrap, justifyContent: 'space-between', margin: '8px 0' }}>
        <span>{t('Active account')}</span><strong>{displayLoaded ? active?.label || t('None') : t('Unknown')}</strong>
      </div>
      <div style={{ ...wrap, margin: '8px 0' }}>
        <Button small disabled={busy || !!editor || !!confirm || !this.props.getService()} onClick={this.requestMode}>{t(sessionMode ? 'End session mode and reload vault' : 'Enable session-only mode')}</Button>
      </div>
      {!this.props.getService() && <p>{t('Open settings in the main poi window to use session mode.')}</p>}
      <div style={{ fontSize: '0.9em', opacity: 0.8, marginTop: 8 }}>
        <div>{t('Manual login button click is required for security')}</div>
      </div>
    </div>
  }
}

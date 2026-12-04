import React from 'react'
import { FormGroup, FormControl, ControlLabel, Button, Alert } from 'react-bootstrap'
import { useTranslation, withTranslation } from 'react-i18next'
import AutoLoginService from './views/auto-login-service'

import { PLUGIN_KEY, readCredentials, readCredentialDraft, saveCredentials, storageErrorCode, isAutofillEnabled, isSessionMode, beginSessionMode, endSessionMode } from './views/credential-storage'

// Simple class-based plugin UI component
class SettingsPanel extends React.Component {
  constructor(props) {
    super(props)
    this.mounted = false
    this.loaded = false
    this.draftToken = undefined
    this.operation = null
    this.state = {
      username: '', password: '',
      storageError: null,
      saveError: null,
      busy: true,
      sessionMode: isSessionMode(),
      dirty: false,
      saved: false,
      enabled: window.config.get(`${PLUGIN_KEY}.enabled`, true) !== false,
      showPassword: false,
    }
  }

  componentDidMount() {
    this.mounted = true
    this.reloadCredentials()
  }

  componentWillUnmount() {
    this.mounted = false
    this.operation = null
  }

  handleChange = (key) => (e) => {
    if (this.operation || this.state.busy || this.state.storageError) return
    this.setState({ [key]: e.target.value, dirty: true, saved: false, saveError: null })
  }

  handleSave = async () => {
    if (!this.mounted || this.operation || this.state.busy || this.state.storageError || !this.state.dirty) return
    const token = {}
    this.operation = token
    const active = () => this.mounted && this.operation === token
    const { username, password } = this.state
    this.setState({ busy: true, showPassword: false })
    try {
      const nextToken = await saveCredentials({ username, password }, active, this.draftToken)
      if (!active()) return
      this.draftToken = nextToken
      this.setState({ dirty: false, saved: true, saveError: null, showPassword: false })
      console.log(this.state.sessionMode ? '[auto-login] Session credentials set' : '[auto-login] Secure credentials saved')
    } catch (error) {
      if (!active()) return
      const code = storageErrorCode(error)
      this.setState({ saveError: code, saved: false, showPassword: false })
      console.warn('[auto-login] Secure credential save failed [' + code + ']')
    } finally {
      if (active()) {
        this.operation = null
        this.setState({ busy: false })
      }
    }
  }

  reloadCredentials = async () => {
    if (!this.mounted || this.operation) return
    const token = {}
    this.operation = token
    const active = () => this.mounted && this.operation === token
    this.setState({ busy: true, showPassword: false })
    try {
      const { token, ...credentials } = await readCredentialDraft(active)
      if (!active()) return
      this.draftToken = token
      this.loaded = true
      this.setState({ ...credentials, sessionMode: isSessionMode(), storageError: null, saveError: null,
        dirty: false, saved: false, showPassword: false })
    } catch (error) {
      if (!active()) return
      const code = storageErrorCode(error)
      // Initial load failure must block editing until the vault can be read.
      if (this.state.storageError || !this.loaded) this.setState({ storageError: code })
      else this.setState({ saveError: code })
      console.warn('[auto-login] Secure credential read failed [' + code + ']')
    } finally {
      if (active()) {
        this.operation = null
        this.setState({ busy: false })
      }
    }
  }

  useSessionMode = () => {
    if (!this.mounted || this.operation || this.state.busy || !service || isSessionMode()) return
    service.cancelFill()
    beginSessionMode()
    this.loaded = true
    this.draftToken = undefined
    this.setState({ sessionMode: true, username: '', password: '', storageError: null, saveError: null,
      dirty: false, saved: false, showPassword: false }, this.reloadCredentials)
  }

  leaveSessionMode = () => {
    if (!this.mounted || this.operation || this.state.busy || !service || !isSessionMode()) return
    service.cancelFill()
    endSessionMode()
    this.loaded = false
    this.draftToken = undefined
    this.setState({ sessionMode: false, username: '', password: '', dirty: false,
      saved: false, showPassword: false, storageError: null, saveError: null }, this.reloadCredentials)
  }

  handleToggle = () => {
    this.setState(
      prevState => ({ enabled: !prevState.enabled }),
      () => {
        const enabled = this.state.enabled
        window.config.set(`${PLUGIN_KEY}.enabled`, enabled)
        // Immediate activation when settings and service share a renderer.
        // The config listener also handles settings in a separate plugin window.
        if (service) service.setEnabled(enabled)
      }
    )
  }

  togglePasswordVisibility = () => {
    this.setState(prevState => ({ showPassword: !prevState.showPassword }))
  }

  render() {
    const { username, password, enabled, showPassword, storageError, saveError, dirty, saved, busy, sessionMode } = this.state
    const { t } = this.props


    return (
      <div className="settings-panel" style={{ padding: '10px' }}>
        <h4>{t('Auto Login')}</h4>
        <FormGroup>
          <ControlLabel>{t("Username")}</ControlLabel>
          <FormControl
            type="text"
            value={username}
            disabled={busy || !!storageError}
            onChange={this.handleChange('username')}
            placeholder={t("Enter DMM account username")}
          />
        </FormGroup>
        <FormGroup>
          <ControlLabel>{t("Password")}</ControlLabel>
          <div style={{ display: 'flex' }}>
            <FormControl
              type={showPassword ? 'text' : 'password'}
              value={password}
              disabled={busy || !!storageError}
              onChange={this.handleChange('password')}
              placeholder={t("Enter DMM account password")}
              style={{ flex: 1 }}
            />
            <Button
              disabled={busy || !!storageError}
              onClick={this.togglePasswordVisibility}
              style={{ marginLeft: '5px' }}
            >
              {showPassword ? t("Hide") : t("Show")}
            </Button>
          </div>
        </FormGroup>
        <FormGroup>
          <Button
            bsStyle={enabled ? 'success' : 'danger'}
            onClick={this.handleToggle}
            style={{ marginRight: '10px' }}
          >
            {enabled ? t("Enabled") : t("Disabled")}
          </Button>
        </FormGroup>
        <FormGroup>
          <Button bsStyle="primary" disabled={busy || !!storageError || !dirty} onClick={this.handleSave}>
            {t(sessionMode ? "Use for this session" : "Save Settings")}
          </Button>{' '}
          <Button disabled={busy} onClick={this.reloadCredentials}>
            {t(sessionMode ? "Reload session credentials" : "Reload saved credentials")}
          </Button>
        </FormGroup>
        {sessionMode ? <Alert bsStyle="warning">
          {t("Session-only mode: credentials are held in memory until plugin unload or poi exit. The existing disk vault is not changed.")}{' '}
          <Button disabled={busy || !service} onClick={this.leaveSessionMode}>{t("End session mode and reload vault")}</Button>
        </Alert> : (storageError || saveError) && <Alert bsStyle="warning">
          {t("Optional session-only mode keeps credentials in memory without writing them to disk. The existing vault is preserved.")}{' '}
          <Button disabled={busy || !service} onClick={this.useSessionMode}>{t("Enable session-only mode")}</Button>
          {!service && <div>{t("Open settings in the main poi window to use session mode.")}</div>}
        </Alert>}
        {busy && <Alert bsStyle="info">{t("Accessing secure credential storage...")}</Alert>}
        {dirty && <Alert bsStyle="info">{t("Unsaved changes. Autofill uses saved credentials only.")}</Alert>}
        {saved && <Alert bsStyle="success">{t(sessionMode ? "Session credentials ready. Refresh the login page to use them." : "Settings saved successfully!")}</Alert>}
        {storageError && <Alert bsStyle="danger">{t("Secure credential storage could not be read. Retry using Reload saved credentials.")} ({storageError})</Alert>}
        {saveError && <Alert bsStyle="danger">{t("Secure credential save failed. Your edits are retained. Retry Save or reload saved credentials.")} ({saveError})</Alert>}
        <Alert bsStyle="warning" style={{ marginTop: '20px' }}>
          <strong>{t("Security Warning")}</strong>
          <ul>
            <li>{t(sessionMode ? "Session credentials are not persisted" : "Credentials are encrypted using OS-backed storage")}</li>
            <li>{t("Only use this plugin on personal devices")}</li>
            <li>{t("Manual login button click is required for security")}</li>
          </ul>
        </Alert>
      </div>
    )
  }
}

// Wrap with translation HOC
const TranslatedSettingsPanel = withTranslation('poi-plugin-auto-login')(SettingsPanel)

// Export the React component for plugin settings
export const reactClass = TranslatedSettingsPanel

// Service singleton. The config subscription lives for the entire plugin lifetime,
// including while the internal autofill switch is off.
let service = null
let configListener = null

export const pluginDidLoad = () => {
  if (service) return
  console.log('[auto-login] Plugin loading')
  const instance = new AutoLoginService()
  service = instance
  // Migrate even if autofill is disabled, without blocking plugin startup.
  readCredentials(() => service === instance).catch(error => {
    if (service === instance) console.warn('[auto-login] Secure credential storage unavailable [' + storageErrorCode(error) + ']')
  })
  try {
    configListener = path => {
      if (service !== instance) return
      if (path === `${PLUGIN_KEY}.enabled` || path === PLUGIN_KEY) {
        // Read a primitive, not a remote object; also ignore stale event payloads.
        try { instance.setEnabled(isAutofillEnabled()) } catch (error) {
          instance.setEnabled(false)
          console.warn('[auto-login] Unable to read service setting [' + storageErrorCode(error) + ']')
        }
      }
    }
    window.config.addListener('config.set', configListener)
    instance.setEnabled(isAutofillEnabled())
  } catch (_) {
    pluginWillUnload()
    console.error('[auto-login] Error initializing service')
  }
}

export const pluginWillUnload = () => {
  console.log('[auto-login] Plugin unloading')
  const instance = service
  service = null
  endSessionMode()
  if (configListener) {
    try {
      window.config.removeListener('config.set', configListener)
    } catch (_) {
      console.warn('[auto-login] Error removing configuration listener')
    }
    configListener = null
  }
  if (instance) instance.destroy()
}

# DMM Account Manager

**English** | [简体中文](README.zh-CN.md)

A plugin for [poi](https://github.com/poooi/poi) that provides secure DMM account management, login form autofill, and integrated region-lock page redirection.

## Features

- **Multiple account management** — Add, edit, delete, and manage DMM accounts with custom labels.
- **Autofill** — Automatically fill the login form using your active account, or manually fill it using any saved account.
- **Encrypted credential storage** — Protect saved account details using OS-backed encryption.
- **Username masking** — Mask usernames by default for additional privacy.
- **Last filled account** — Identify the account most recently used to fill the login form.
- **Session-only mode** — Use accounts temporarily without saving credentials to disk.
- **Integrated Region Redirect** — Attempt to revisit the validated intended destination after DMM regional denial.

Available in English, Simplified Chinese, Traditional Chinese, Japanese, and Korean. Supports both poi's main plugin panel and separate plugin windows.

## Getting started

Install `poi-plugin-dmm-account-manager` through poi's plugin manager, or download the package from [**GitHub Releases**](https://github.com/kevinkwokchuen/poi-plugin-dmm-account-manager/releases).

If you are upgrading from the original Auto Login plugin (`poi-plugin-auto-login`), disable or uninstall it before using DMM Account Manager. Existing credentials and settings are not automatically imported.

## Usage

### Managing accounts

Select **Add account** and enter an account label, username, and password. The first account you add will automatically become the active account.

### Autofill

The **Autofill** switch controls automatic login form filling.

- **Set active** — Designate the account used for automatic autofill.
- **Clear active** — Remove the active account designation.
- **Fill login form** — Manually fill the login form using the selected account, even when Autofill is disabled.

**The plugin does not automatically submit the login form.** You must click the login button manually.

Setting or clearing the active account does not change the current DMM session.

The **Last filled** indicator identifies the account most recently used by the plugin to fill the login form. **It does not verify which account is currently logged in.**

### Session-only mode

Session-only mode allows you to use temporary accounts without saving their credentials to disk.

Account details entered in this mode will not be saved and will be discarded when poi closes or the plugin is disabled.

Existing saved accounts remain unchanged and become available again when you exit session-only mode. Ending session-only mode does not sign you out of DMM.

## Region Redirect

DMM Account Manager incorporates the same recovery libraries as [DMM Region Redirect v1.2.0](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect), based on v1.1.1 with a targeted recovery correction.

The integrated service detects DMM region-lock pages and attempts to revisit the validated intended destination. Recovery is limited to a single retry per eligible navigation flow to prevent redirect loops. Regional restrictions may still apply; access is not guaranteed.

Region Redirect operates independently of the Autofill setting and is restricted to poi's main game webview.

The recovery engine also preserves the validated destination when an abort can be attributed to a superseded login document in a recognized navigation sequence. This does not extend the recovery deadlines or retry allowance.

### Compatibility with standalone DMM Region Redirect

DMM Account Manager can operate independently or coexist with a compatible standalone [DMM Region Redirect](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect). The supported release pair is **DMM Account Manager v1.1.0 and DMM Region Redirect v1.2.0**. Other versions are not assumed to be compatible.

| Installed configuration | Region recovery |
| --- | --- |
| Only DMM Account Manager installed and enabled | Account Manager handles recovery |
| Only DMM Region Redirect installed and enabled | Standalone Region Redirect handles recovery |
| Both compatible plugins installed and enabled | Account Manager handles recovery; standalone recovery is suppressed |
| Both installed, either or both disabled | Recovery is paused for the new plugins |
| Incompatible versions or an uncertain configuration | Recovery is paused for the new plugins |

Both plugins remain independent; neither requires the other to be installed. Account management and Autofill remain available while Account Manager is enabled, even if region recovery is paused. Older or non-cooperating plugin versions are not controlled by the new coordination mechanism and may continue their existing behavior.

### Installing, switching or troubleshooting

Fully quit and restart poi after installing, updating, uninstalling, rolling back or changing which plugin should provide recovery. Closing a plugin tab or reloading a window is not a full restart.

- To use both plugins, install the compatible pair, enable both and fully restart poi.
- To use either plugin on its own, uninstall the other plugin and fully restart poi. Disabling the other plugin while leaving it installed is not sufficient.
- If recovery pauses following a plugin or lifecycle change, check the installed versions and enabled states, then fully restart poi. Recovery does not automatically transfer to the other plugin. A normal disable/re-enable of a standalone plugin can resume recovery if cleanup completed and the installation configuration is unchanged; if uncertain, fully restart poi.

Do not modify installed plugin files while poi is running. Unannounced on-disk changes may not be detected during the session.

### Prefer a lightweight alternative?

If you only use one DMM account and do not need credential storage or autofill, the standalone [DMM Region Redirect](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect) plugin may be more suitable.

## Security and privacy

- Saved account details are encrypted using Electron's OS-backed secure storage, currently supported on Windows and macOS.
- Usernames are masked and passwords are hidden by default.
- Autofill is restricted to validated DMM login forms.
- Session-only credentials are held in memory rather than written to persistent credential storage.

Encryption protects saved credentials at rest but does not protect against malicious software running within poi or under your OS account.

**Never share your configuration files or credential vault.**

## Platform compatibility

Developed and tested with poi 12.0.1 and Electron 44. Account storage behavior is unchanged from v1.0.0. The compatibility column describes verification of the new coexistence functionality, not new credential-storage testing.

| Platform | Encrypted storage | Session-only mode | Coexistence verification |
| --- | --- | --- | --- |
| Windows | Supported when secure storage is available | Supported | Controlled native Electron tests passed before the recovery correction; targeted live poi coexistence checks passed with the corrected development versions |
| macOS | Supported when secure storage is available | Supported | Controlled native Electron tests passed on Apple Silicon; Intel macOS and live poi coexistence unverified |
| Linux | Currently unavailable | Supported | Automated source tests passed; native and live poi coexistence unverified |

The controlled native coexistence tests used development versions before the recovery correction. The targeted Windows live checks used the corrected development versions and did not separately verify region recovery.

If secure persistent storage is unavailable, the plugin does not fall back to plaintext credential storage.

## Feedback and contributions

Bug reports, suggestions, and compatibility feedback are welcome through [GitHub Issues](https://github.com/kevinkwokchuen/poi-plugin-dmm-account-manager/issues).

Please include your poi version, operating system, plugin version, and steps to reproduce the issue.

**Do not include passwords, account details, cookies, or configuration files.**

## Credits

- [Auto Login](https://github.com/zqigolden/poi-plugin-auto-login) — Original plugin by Qi Zhu (zqigolden).
- [DMM Region Redirect](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect) — Integrated regional navigation recovery.

Maintained by JKessvinJ.

## License

[MIT License](LICENSE)

See [Third-party notices](THIRD-PARTY-NOTICES.md) for additional attribution.

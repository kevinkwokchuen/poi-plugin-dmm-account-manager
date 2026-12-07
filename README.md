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
- **Integrated Region Redirect** — Recover from DMM region-lock pages by navigating back to the intended destination.

Available in English, Simplified Chinese, Traditional Chinese, Japanese, and Korean. Supports both poi's main plugin panel and separate plugin windows.

## Screenshots

*Screenshots of the account management interface and account editor to be added.*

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

DMM Account Manager bundles [DMM Region Redirect v1.1.1](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect).

The integrated service detects DMM region-lock pages and attempts to recover the intended destination. Recovery is limited to a single retry per eligible navigation flow to prevent redirect loops.

Region Redirect operates independently of the Autofill setting and is restricted to poi's main game webview.

### Prefer a lightweight alternative?

If you only use one DMM account and do not need credential storage or autofill, the standalone [DMM Region Redirect](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect) plugin may be more suitable.

**Do not install both plugins together.**

If you are switching from the standalone Region Redirect plugin to DMM Account Manager, uninstall the standalone plugin and restart poi.

## Security and privacy

- Saved account details are encrypted using Electron's OS-backed secure storage, currently supported on Windows and macOS.
- Usernames are masked and passwords are hidden by default.
- Autofill is restricted to validated DMM login forms.
- Session-only credentials are held in memory rather than written to persistent credential storage.

Encryption protects saved credentials at rest but does not protect against malicious software running within poi or under your OS account.

**Never share your configuration files or credential vault.**

## Platform compatibility

Developed and tested with poi 12.0.1 and Electron 44.

| Platform | Encrypted storage | Session-only mode | Compatibility |
| --- | --- | --- | --- |
| Windows | Supported | Supported | Tested in poi |
| macOS | Supported when secure storage is available | Supported | Automated tests passed; community testing welcome |
| Linux | Currently unavailable | Supported | Automated tests passed; community testing welcome |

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

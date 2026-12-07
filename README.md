# DMM Account Manager

An unofficial [poi](https://github.com/poooi/poi) plugin for encrypted DMM account management, credential autofill and destination-aware regional navigation recovery.

> Release candidate 1.0.0-rc.1. Documentation and final UI review are pending; do not publish as stable yet.

## Choose the plugin that suits you

**DMM Account Manager bundles [DMM Region Redirect v1.1.1](https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect).** If you only need regional navigation recovery (for example, you use one account and do not need credential storage or autofill), the standalone `poi-plugin-dmm-region-redirect` is a lightweight alternative. Use one recovery implementation, not both. The standalone package must be uninstalled, even if disabled, and poi fully restarted before integrated recovery can operate. Account management remains available if the integrated recovery service is blocked by a standalone installation.

## Features

- Manage multiple labeled accounts with OS-backed encrypted credential storage where supported.
- Automatically fill the designated active account on a validated DMM login form; alternatively, explicitly fill the selected account, even with Autofill off.
- Mask usernames by default; reveal saved usernames temporarily. Passwords are shown only on explicit request in the account editor.
- Persist the Last filled badge for successful automatic or manual fills in encrypted storage. It is not verification of the currently authenticated account.
- Session-only mode keeps temporary credentials in memory and preserves any persistent vault.
- Integrated destination-aware Region Redirect, independent of Autofill, with bounded recovery in the main game webview.
- English and Simplified Chinese interface.

## Installation and upgrade

The intended package name is `poi-plugin-dmm-account-manager`. This candidate is for local testing; follow release instructions once the stable package is published.

If upgrading from Auto Login or a development build, completely exit poi and back up its configuration securely. Disable or uninstall the original Auto Login plugin before using the new package; running both autofill services together is unsupported. This is a distinct package and uses a **new configuration namespace**. Existing `poi-plugin-auto-login` credentials, settings and history are not imported, overwritten or removed by the new plugin. You must add accounts again and review the Autofill setting. Keep your old encrypted configuration backup securely until you have verified the new installation. Old plaintext credentials, if any, are not removed by this plugin. Never upload a real config or vault to GitHub.

The standalone Region Redirect package must be removed and poi restarted for integrated recovery. No automatic uninstall or migration is performed. The built-in regional cookie option and Let Me In remain independent and unchanged.

## Usage

1. Open the DMM Account Manager plugin in poi and add a labeled account. The first saved account becomes active automatically.
2. Use Set active to designate the default account for automatic autofill. Selecting or activating an account does not switch your authenticated DMM session.
3. Turn Autofill on or off as desired. On a validated login form, Fill login form explicitly replaces both fields with the selected saved account, independent of Autofill.
4. Review the form and manually click DMM's login button. The plugin does not submit the form or change remember-me.

## Security and platform compatibility

- Targets poi 12.0.1 / Electron 44. Windows has live acceptance on the frozen functional baseline; this renamed candidate still requires acceptance. macOS persistent storage is enabled but full poi runtime acceptance remains unverified. Linux persistent storage fails closed; explicit session-only mode is available.
- The V2 vault uses Electron asynchronous safeStorage; no plaintext fallback. Encryption at rest does not protect against malicious software running under your OS account or within poi. Encrypted records may not be recoverable on another device or OS account.
- Session-only data is cleared on plugin unload or exit; this is not guaranteed memory zeroization or protection from paging or crash dumps.
- Use on trusted personal devices. Never share passwords, configurations, vault files, cookies or login URLs. Manual submission is required.
- Region Redirect performs bounded navigation recovery only; it does not change cookies or credentials and cannot guarantee regional access. Respect applicable service terms. See [integrated Region Redirect documentation](region-redirect/README.md).

## Known limitations

No automated logout, account switching, inferred authenticated identity, unsaved account observation, or expansion to external browsing windows. These features are not part of the initial release. Disabling the whole plugin stops both autofill and integrated recovery; turning off Autofill does not stop manual fill or Region Redirect.

## Credits and license

Maintained by JKessvinJ with ChatGPT assistance. Forked from [Auto Login](https://github.com/zqigolden/poi-plugin-auto-login) by Qi Zhu; includes Region Redirect v1.1.1. MIT; see [LICENSE](LICENSE) and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Unofficial software; use at your own discretion.

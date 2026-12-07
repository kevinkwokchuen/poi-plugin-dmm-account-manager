# Changelog

## 1.0.0 — Initial public release (draft; unreleased)

- Encrypted multi-account management with labeled accounts and configurable active account.
- Automatic and explicit manual DMM login form filling, without automatic submission or remember-me changes.
- Username masking, optional saved-username reveal, and persistent Last filled account history.
- Optional session-only credential storage and fail-closed behavior where secure persistence is unavailable.
- Bundled DMM Region Redirect v1.1.1, including destination-aware bounded recovery and post-login destination retention.
- Separate package and configuration namespace; existing Auto Login settings and credentials are not imported.

Targets poi 12.0.1 / Electron 44. Windows functional baseline accepted; final renamed release candidate and hosted tests remain to be validated. See README for platform limitations.

This entry is a draft for later release review, not a published release. Internal stage iterations are not public versions.

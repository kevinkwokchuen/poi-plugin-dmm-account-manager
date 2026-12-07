# Integrated Region Redirect

Runtime provenance: `poi-plugin-dmm-region-redirect` v1.1.1, supplied accepted source ZIP; author JKessvinJ; MIT license (included verbatim). Upstream: https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect. All five `lib/*.js` runtime files are unchanged. `integration.cjs` adapts only host lifecycle and standalone-package conflict checks; the standalone entry point and metadata are not imported. The original logging prefix, developer tracing flag and renderer startup marker are retained.

## v1.1.1 — Post-login destination retention

### Fixed
- Fixed destination-aware recovery after DMM login when authentication proceeds through an opaque intermediate navigation.
- Retained the validated destination throughout the login flow, with at most one retry following regional denial.

### Compatibility
- Preserves the v1.1.0 destination scope, retry limit and existing timeouts.
- No additional runtime dependencies or changes to cookies, credentials or poi core.

## v1.1.0 — Destination-aware region recovery

### Added
- Destination-aware recovery for DMM games and services.
- Cold startup recovery of poi's configured homepage.
- Fallback recovery for other DMM service destinations.
- Sanitized diagnostic logging with optional developer tracing.

### Fixed
- Unrelated region-restricted DMM services incorrectly redirecting to KanColle.
- Region-lock recovery failures during cold startup.

### Compatibility
- Standalone v1.1.0 tested with poi 12.0.1 and Electron 44 on Windows.
- No additional runtime dependencies.
- No changes to cookies, credentials or poi core.

Integrated recovery starts with the merged plugin, independently of Autofill. It is restricted to the unique main game webview. To prevent duplicate recovery, it refuses to start while the standalone package exists in either standard poi plugin directory, even if that package is disabled. It will also stop if the standalone package appears during a session (plugin-list change or before a scheduled recovery). Remove the standalone package via poi's plugin manager and fully restart poi. No plugin is automatically removed or disabled by this code. A package conflict or inability to verify the directories logs `INTEGRATION_STANDALONE_PRESENT_OR_UNVERIFIED`; the account manager remains available. Install/uninstall while a recovery is in progress is not recommended.

Debug logging: launch poi with `POI_DMM_REGION_REDIRECT_DEBUG=1` in its environment. Only sanitized event codes are logged. Do not share cookies, credentials, login URLs or vault files. Regional restrictions can still apply; recovery is bounded and does not guarantee access. Users must comply with applicable service terms. No extra-window/FANZA expansion or experimental v1.2 code is included.

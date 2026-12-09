# Integrated Region Redirect

Runtime provenance: based on `poi-plugin-dmm-region-redirect` v1.1.1; author JKessvinJ; MIT license (included verbatim). Upstream: https://github.com/kevinkwokchuen/poi-plugin-dmm-region-redirect. All five `lib/*.js` runtime files match the libraries in standalone v1.2.0; four are unchanged from v1.1.1 and `redirect-service.js` contains the targeted superseded-login-document abort correction. `integration.cjs` adapts host lifecycle and coordinates exclusive recovery ownership with a compatible standalone plugin through the shared `coexistence/` modules; the standalone entry point and metadata are not imported. The original logging prefix, developer tracing flag and renderer startup marker are retained.

## v1.2.0 — Coexistence and recovery correction

- Added exclusive recovery coordination with the compatible standalone plugin.
- Fixed a recovery failure where an abort from a superseded login document could clear the validated destination in a recognized navigation sequence.
- Preserves destination validation, deadlines and the one-retry allowance.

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

## Integration and compatibility

Integrated recovery operates independently of Autofill and is restricted to the unique main game webview. A compatible enabled Account Manager can recover when the standalone plugin is absent, or when both explicitly compatible plugins are installed and enabled and standalone recovery has been positively suppressed. The new coordination mechanism pauses recovery when a peer is installed but disabled, incompatible or uncertain. Older or non-cooperating plugins remain outside its control.

Installation compatibility is established at activation. Runtime authorization uses the current ownership lease, activation and observable lifecycle state; it does not continuously authenticate executable files or rescan the installation directories before recovery. Unannounced on-disk modifications may not be detected during a session. Observable ownership or uncertain lifecycle changes invalidate recovery authority and may require a full restart. A clean, observed standalone disable/re-enable remains supported. No plugin is automatically removed, disabled or installed, and recovery is not automatically transferred between providers.

Fully quit and restart poi after installing, updating, uninstalling, rolling back or changing recovery providers. Closing a plugin tab or reloading a window does not reset process-lifetime restart holds. Account management and Autofill remain available while Account Manager is enabled, even if recovery is paused. See the [main README](../README.md#region-redirect) for the supported release pair and user instructions.

Debug logging: launch poi with `POI_DMM_REGION_REDIRECT_DEBUG=1` in its environment. Only sanitized event codes are logged. Do not share cookies, credentials, login URLs or vault files. Regional restrictions can still apply; recovery is bounded and does not guarantee access. Users must comply with applicable service terms. No extra-window/FANZA expansion or temporary diagnostic instrumentation is included.

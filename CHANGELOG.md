# Changelog

## v1.1.0

- Added coexistence with the compatible standalone DMM Region Redirect v1.2.0. When both plugins are installed and enabled, Account Manager handles region recovery and standalone recovery is suppressed.
- Recovery pauses for new plugins when an installed peer is disabled, incompatible or uncertain. A full poi restart is required after installation, version or recovery-provider changes.
- Fixed a recovery failure where an abort from a superseded login document could clear the validated destination in a recognized navigation sequence.
- Account management, encrypted credential storage, Autofill, destination validation, retry limits and existing timeouts remain unchanged.

See the [README](README.md) for the supported configurations and restart instructions.

## v1.0.0

Initial public release of DMM Account Manager.

See the [README](README.md) for features, usage, and platform compatibility.

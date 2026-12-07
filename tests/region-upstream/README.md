# Upstream Region Redirect v1.1.0 regression suite

The five test files, standalone package metadata, entry point, localization and license are copied verbatim from the supplied v1.1.0 source ZIP. The five test-only `lib/` bridges resolve to the actual integrated runtime in `region-redirect/lib/`, so runtime assertions run against the shipped modules rather than duplicate copies. The two original package tests validate the standalone fixture, not merged plugin metadata; the existing integration suite validates the merged entry lifecycle. No assertions were changed. This entire directory is excluded from the production npm package by the existing `tests/` exclusion.

Run `npm --prefix tests run region:upstream` from the plugin root, or `npm --prefix tests run unit` for the complete regression suite.

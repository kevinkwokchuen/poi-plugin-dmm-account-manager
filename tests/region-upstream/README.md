# Upstream Region Redirect v1.1.1 regression suite

The five test files, standalone package metadata, entry point, localization and license are copied verbatim from the supplied v1.1.1 source ZIP. The five test-only `lib/` bridges resolve to the actual integrated runtime in `region-redirect/lib/`, so runtime assertions run against the shipped modules rather than duplicate copies. The two original package tests validate the standalone fixture, not merged plugin metadata; the existing integration suite validates the merged entry lifecycle. No assertions from the accepted v1.1.1 suite were changed during integration. The upstream release intentionally revised seven v1.1.0 expectations and added 63 cases. This entire directory is excluded from the production npm package by the existing `tests/` exclusion.

Run `npm --prefix tests run region:upstream` from the plugin root, or `npm --prefix tests run unit` for the complete regression suite.

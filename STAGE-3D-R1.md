# Stage 3D R1.1 — Region Redirect v1.1.1 integration candidate

## Current revision (supersedes R1 instructions below)

- Based on Stage 3D R1 tests-complete. The accepted standalone v1.1.1 source ZIP SHA-256 matches the handoff (`fe1b6a6f56e01938ffeae60fc6266d0a50d5801270bffccc6480b63d9eb795f2`). All seven listed runtime/localization hashes were independently verified. All five integrated upstream library files are byte-identical to the supplied v1.1.1 ZIP. Four changed from v1.1.0; startup-options.js is unchanged.
- The standalone handoff reports successful live unauthenticated cold startup with RC4, one recovery start, and the homepage ready. Stable v1.1.1 is reported to have identical runtime. Integrated live acceptance is still pending.
- The upstream fix retains a previously validated eligible destination during opaque DMM login transit, without requiring the public destination to be exposed again. Existing target validation, deadlines, scope and one consumed-before-load retry are preserved. Unrelated navigation must not inherit stale destinations. No cookie or credential changes, authentication inspection, or additional toggle.
- `index.es`, `region-redirect/integration.cjs`, `views/`, merged metadata, translations, license and CI workflow are unchanged. Standalone package installation still blocks integrated recovery even if disabled; remove it and fully restart poi. No Stage 3C or B3 code.
- All five original v1.1.1 upstream test files and standalone fixtures are copied verbatim. Existing test bridges resolve to the integrated library. Upstream intentionally revised seven prior expectations and added 63 cases; integration does not change upstream assertions. The two packaging tests remain standalone fixture checks.
- Local Node v22.16.0 / TypeScript 5.8.3: standalone source 263/263; integrated suite 85 baseline + 263 upstream + 22 integration = 370 passing cases/groups. Three new integration tests cover the observed cold login with opaque start, direct denial after opaque login, and cancellation on unload or standalone installation. No failures/skips reported. Native Electron and hosted CI remain pending. Existing CI runs `npm --prefix tests run unit`, now 370 cases/groups per OS plus native storage checks.
- `npm pack --dry-run --json` verifies tests and development documents excluded; no new runtime dependencies. No publishing or repository operations performed.

## Targeted live acceptance

Use the existing Stage 3D development branch/PR. Extract this archive over R1, review changes and commit/push. Back up the encrypted config outside the repository and fully exit poi before replacing the installed plugin. Remove standalone Region Redirect, not merely disable it. Keep ordinary regional cookie and Let Me In settings unchanged.

1. Retry the previously failing unauthenticated cold startup with `games.dmm.com` as homepage, login normally. If natural denial occurs, check that recovery navigates to the retained homepage once. If denial does not occur, mark the recovery check untested.
2. Confirm recovery with Autofill off, entering credentials manually when necessary. Can combine with test 1.
3. Verify disabling/re-enabling merged plugin stops/restarts Region Redirect (`SERVICE_DISABLED` / `SERVICE_ENABLED`); no new startup opportunity should be granted on re-enable. No need to retest unchanged account management manually.

Optional existing debug flag: `POI_DMM_REGION_REDIRECT_DEBUG=1`. Share only sanitized event codes. No need to manipulate cookies or force denial. Roll back to R1 or accepted R3.1 if needed; no vault migration introduced.

---

## Historical R1 documentation (superseded where applicable)

# Stage 3D R1 — Integration candidate

## Baselines and scope

- Accepted Auto Login Stage 3B R3.1 (85 baseline automated test cases/groups; accepted Windows runtime).
- Stable Region Redirect v1.1.0 (supplied npm tarball and source ZIP). The five upstream runtime library files and license are byte-identical to both supplied archives. No experimental v1.2.0 or Stage 3C code.
- No change to credential storage, writer, autofill, account panel, translation files, cookie behavior, Let Me In or poi core. No additional toggle or runtime dependency. Existing package identity and version are retained until Stage 3E.
- Integrate service lifetime in `index.es`; `region-redirect/integration.cjs` is a small lifecycle and duplicate-installation guard. The integrated service uses the original startup marker and log prefix. The guard checks poi's normal/extra plugin directories before starting and before a scheduled retry, and observes plugin-list changes. On conflict, it stops integrated recovery for that activation, without modifying other plugins. A disabled standalone package also blocks recovery, deliberately; remove it and restart. This policy avoids the startup race in which poi calls plugin lifecycle hooks before publishing the initial plugin list. It does not guarantee protection against arbitrarily renamed or manually loaded duplicate code, or a request already dispatched.

## Tests

Run `npm install --prefix tests --no-audit --no-fund` and `npm --prefix tests run unit`. The existing CI workflow automatically includes `tests/region-integration.cjs` via this command. All 85 Auto Login baseline tests/groups and 19 new integration tests passed locally with Node v22.16.0. The 19 tests exercise the actual vendored runtime and simulated entry lifecycle, including normal/extra package conflicts, cold startup, destination-aware retry, one retry on DLSoft, exact login destination, main view scope, cleanup, and Autofill independence.

The original 200-test source suite has now been imported from the supplied v1.1.0 source ZIP, with all five test files unchanged. Test-only bridges resolve to the actual integrated runtime. The two original packaging tests cover the standalone metadata/entry fixture; the 19 integration tests cover merged lifecycle behavior. Fresh local run on Node v22.16.0 / TypeScript 5.8.3: 85 baseline + 19 integration + 200 upstream = 304 passing cases/groups, no failures or skips reported. The upstream suite also passed independently in the extracted standalone ZIP. Native Electron and GitHub-hosted CI have not been run for this candidate. The test-complete update changes only tests and this development document, not the shipped runtime. See `tests/region-upstream/README.md`.

## Installation and targeted acceptance

1. Confirm `main` contains accepted Stage 3B R3.1. Create a `stage3d-r1` branch from the verified accepted baseline, not experimental Stage 3C. Extract only the candidate plugin folder contents into the development repository. Review diff and commit; do not publish. Existing workflow should run the 304 tests/groups plus native storage tests per OS.
2. Back up the existing Auto Login plugin directory and encrypted configuration outside the repository. Remove the standalone `poi-plugin-dmm-region-redirect` using poi's plugin manager (disabled alone is not sufficient in this candidate). Close poi fully. Replace the Auto Login plugin with the candidate. Keep the usual built-in cookie and Let Me In options unchanged.
3. Start poi and check the console for `[DMM Region Redirect] SERVICE_ENABLED` and `WEBVIEW_BOUND`. No separate toggle. With Autofill off, automatic filling stops, manual fill still works and redirect service remains enabled.
4. During natural region denial, verify destination-aware recovery and normal game load; otherwise mark the live recovery case untested. Do not deliberately modify cookies or force repeated failed login attempts. Verify cold startup during normal restart; disable/re-enable the merged plugin and check `SERVICE_DISABLED` / `SERVICE_ENABLED`. No need to repeat unchanged credential-management tests manually.
5. Optional duplicate check before uninstalling standalone: integrated recovery should refuse to start and Autofill should still operate. Do not enable two independent recovery services intentionally. If there is a conflict message after removing the standalone plugin, restart and check both standard and extra plugin locations; do not share raw paths with personal information.

Rollback: close poi, replace candidate Auto Login directory with accepted R3.1, reinstall standalone v1.1.0 if desired, and restart. The credential schema is unchanged. No migration or config changes by redirect integration; do not restore a stale credential backup unless needed. No automatic npm publishing or GitHub operations have been performed.

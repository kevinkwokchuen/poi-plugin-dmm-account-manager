# Stage 3E R1/R2 — release identity and packaging

Status: release candidate `1.0.0-rc.1`, not yet published. Based on the accepted Stage 3D R1.1 frozen functional implementation, with bundled Region Redirect v1.1.1. No feature additions. All upstream runtime and integration files remain identical.

## Approved decisions

- Display name: DMM Account Manager; npm name: `poi-plugin-dmm-account-manager`.
- Rename the existing GitHub repository, preserving branches, tags, PRs and history; maintainer JKessvinJ.
- New configuration namespace, fresh setup (Option B). No import, deletion or modification of the original `poi-plugin-auto-login` namespace by this plugin.
- MIT with original authorship and upstream notices. Explicit npm file allowlist. Public changelog consolidated into a single v1.0.0 draft.
- Standalone Region Redirect remains a lightweight alternative for users who only need recovery; bundled recovery does not require a separate plugin. Existing duplicate protection remains unchanged.

## Package changes

The configuration reader, main-process writer, translation namespace and guest document markers now use the new name. Tests and native fixture keys follow the new namespace. No changes to the V2 encrypted record or envelope, encryption algorithm, account panel, autofill logic, redirect adapter, upstream runtime or CI workflow. The old `apiVer` mappings for Auto Login releases are removed because they map to historical package versions not published under this new identity. These mappings are rollback mappings, not a minimum-host-version check. Documented target: poi 12.0.1 / Electron 44. Peer ranges reflect the versions supplied by that host (React 18.3.1, react-i18next 17.0.6, Blueprint 6.12.1). Node >=22/npm >=10 for tooling; do not interpret these as proof of support for older Electron/poi. Keep the existing host-supplied dependencies; no new runtime dependencies.

README and changelog are drafts for Stage 4 review. Internal stage notes remain in the source for historical reference and are excluded from the npm allowlist; archive/remove them during final repository cleanup if desired. Original licenses and upstream test fixtures are preserved. No package has been published and no remote repository operation was performed. Confirm name and npm account authorization before publication.

## GitHub workflow

Rename the repository in GitHub Settings > General > Repository name to `poi-plugin-dmm-account-manager`. Confirm the account/owner matches the URLs in package.json (existing upstream maintainer profile: kevinkwokchuen). Locally, check `git remote -v` and update the origin URL to the renamed repository if needed. From clean, updated main, create `stage3e-r1` and apply the contents of this candidate ZIP at the repository root. Do not replace `.git` or overwrite local configuration. Review diff, commit, push and open a PR. Keep the Stage 3D acceptance tag unchanged. Hosted CI should run as before.

## Local acceptance

Run `npm install --prefix tests --no-audit --no-fund`, `npm test`, and `npm pack --dry-run`. CI uses the isolated test dependencies and native Electron fixtures. Original suite: 370 cases/groups; one new namespace-isolation test = 371. The npm dry-run should contain only the production allowlist (23 files in this candidate). No live credential or config data in repository.

On Windows, fully exit poi and back up configuration securely outside the repo. Disable/uninstall old Auto Login before launching the new package; remove standalone Region Redirect for integrated recovery. Do not manually copy legacy config into the new namespace. Verify:

1. New display name/metadata and empty account list on first launch, despite prior Auto Login configuration; old settings remain untouched by new code.
2. Add one account, save, confirm it persists after complete restart and manual or automatic fill works on a normal login page. Restore intended Autofill setting.
3. Integrated Region Redirect initializes without standalone package present; normal existing service behavior remains unchanged. Only test recovery if denial occurs naturally, no need for additional login cycles.

Keep old encrypted config backup privately for rollback. If rolling back, exit poi, disable/remove the new plugin, reinstall the accepted old package as appropriate, and use the old config; do not run both autofill implementations concurrently. Old plaintext settings, if any, are not removed automatically by the new plugin. Plugin manager uninstall behavior is separate from this plugin's own configuration handling.

Native and hosted CI, live renamed-package acceptance and final documentation/security review are pending. Full macOS/Linux poi runtime remains unverified. Linux persistent storage intentionally blocked. No Stage 3C experimental code.

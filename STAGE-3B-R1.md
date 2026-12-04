# Stage 3B R1 — Compact account manager

Development candidate based on the accepted Stage 3A R3 reviewed build. Target: poi 12.0.1, Electron 44, React 18 and poi's bundled Blueprint 6.12.1. Do not publish to npm.

## Scope

- Compact single-column account panel with masked usernames; full credentials are retrieved only when opening the selected account editor or when the existing autofill engine requires the active account.
- Add, edit, delete (with confirmation), select, set active and clear active. Selection never changes the active account. Deleting the active account leaves no active account. Adding the first account to an empty vault makes it active. Current authenticated DMM identity is unknown; no session operations are performed.
- Saved accounts are not changed until explicitly saved. Failed saves retain edits. Outdated edit, active-account and delete operations are rejected using vault snapshot tokens. Cancel a stale draft and reload before trying again.
- Separate session-only account list, entered and exited with confirmation. No persistent vault changes in session mode. Temporary accounts are cleared on plugin unload/poi exit. Mode changes and unload invalidate open drafts in the shared renderer. This is not a guarantee of memory zeroization.
- No changes to guest page UI, automatic autofill engine, encryption format, account record schema or main-process compare-and-commit writer. Manual fill is deferred to R2; switching/navigation to 3C. The expanded detached-window layout is deferred to a later revision. No QuickBar or account overlay in the game webview, now or later.

## GitHub

Keep accepted Stage 3A R3 tagged. From a clean, up-to-date main branch, create `stage3b-r1`, then overlay the contents of the archive's `poi-plugin-auto-login` directory onto the repository root. Review the changed files, commit, push and open a PR targeting main. The existing workflow runs the original simulated and native checks plus nine new panel tests (51 PASS lines per platform). Do not include personal configuration or backups. Wait for all jobs to pass before local deployment; the workflow has not yet run for this build. Tests use dummy data, simulated React/Blueprint components and mocked configuration/encryption interfaces in the unit suite. Native checks do not render the actual account panel.

## Local installation and acceptance

Exit poi completely. Preserve the existing pre-R3 V1 backup, and create a separate current V2 `config.cson` backup outside the repository. Replace the installed plugin folder with this build. No migration is required for an existing valid R3 V2 vault. Avoid concurrent installed copies of the same plugin. Restart poi; open the Auto Login plugin panel. The package identity/version are unchanged for development.

Suggested tests (use a clearly named dummy secondary account, not a real password):

1. Existing account and active badge display; no full username/password in the list. Open the editor to inspect saved credentials and reveal/hide password. Cancel without saving.
2. Add a dummy account. Confirm the new account is selected, but the original remains active. Edit the dummy label and save; reload the account list to verify.
3. Set the dummy active, clear active, and reselect the original active account. Verify these actions never log out or navigate the game. Restore the real account as active before opening a login page.
4. Request dummy deletion, cancel, then confirm deletion. Confirm the original account remains active. Optionally test active deletion with a dummy account only and restore the original active account manually.
5. Test original automatic autofill with the real account active, manual clearing, enabled switch, remember-me untouched and plugin manager lifecycle. No manual fill button in this build.
6. Restart poi and verify the original active account and saved account labels persist. Test narrow panel scrolling and opening as a detached plugin window; compact layout is intentional.
7. Optional: enter session mode, add a dummy account, exit after confirming, verify persistent account list unchanged; repeat and restart to verify temporary data is gone.

## Rollback

The V2 schema is unchanged, so the accepted R3 runtime should be able to read the same vault; that rollback has not been tested in live poi. Exit poi, keep a copy of the current configuration, and reinstall R3. Its single-account interface can edit only the active account, so designate a real active account before rollback if possible. If a configuration restore is needed, use the separate pre-3B V2 backup (same machine and OS user); changes made since that backup will be lost. The pre-R3 V1 backup is only for rollback to R2. Never share either backup.

## Validation limits

51 local PASS lines include 42 existing tests/groups and 9 new account panel tests/groups. Unit tests do not prove real Blueprint rendering, theme inheritance, actual window lifecycle, keyboard behavior or live poi compatibility. Native GitHub tests, live Windows acceptance and detached-window behavior are pending. macOS/Linux full poi runtime compatibility and Linux secure persistent storage remain deferred.

# Stage 3B R3 — functional refinement

## Scope

Based on Stage 3B R2, with the existing V2 vault, encryption envelope, native CI harness, and workflow retained. No account switching, logout, navigation, webview UI, login-traffic interception, or automatic login submission is introduced.

- **Autofill** controls only automatic fills. The enabled plugin still detects a validated login form and allows explicit selected-account filling when the toggle is off. Plugin-manager disable stops both.
- Account lists synchronize after storage mutations and configuration events. Open edits and confirmations are not silently discarded; stale mutations are rejected. Retry is available for storage errors, and Check login form is available contextually if readiness could not be established on the login page. No permanent Reload accounts button or Encrypted storage badge. Session-only and error warnings remain.
- **Last filled** appears on at most one account row. The service records an account ID only after the guest fill reports success and the operation is still current, for both automatic and manual operations. Selection, activation, skipped/rejected fills and ordinary navigation do not change the ID. The badge is historical: even edits to a saved account do not rewrite the fill history. Deleted accounts have no visible badge; IDs are not reused. R3.1 adds an optional `lastFilledAccountId` to the encrypted V2 vault. Persistent fill history is restored at startup even if no login page appears, and survives webview replacement and plugin disable/re-enable. A fresh vault has no history; Active is never used as a substitute. Session-only fills have separate temporary history, which is discarded on exit or unload; returning to persistent mode restores its own previous history. A failed history save logs a sanitized warning and leaves credentials intact; the current runtime badge may then differ from the last durable record. The encrypted vault changes only when the recorded ID changes, so an open draft can become stale and require reopening. A login already authenticated at startup cannot be verified from this record. It is not verified authentication and must never authorize skipping logout confirmation in Stage 3C. No credentials or login traffic are collected to determine identity.

## Deploy

Use a clean working tree. Keep the accepted R1/R2 code and a local V2 configuration backup. If the Stage 3B pull request is still open, update its branch with the files in this ZIP. If merged, branch from the current accepted Stage 3B baseline. Review `git status` and `git diff --stat`, then commit and push. Open a PR targeting main if needed. Existing CI runs on PRs targeting main; 84 named unit cases plus the standalone vault regression group are expected per platform, along with existing native tests. CI has not yet run for this build.

Once CI passes, completely exit poi, back up `%APPDATA%\poi\config.cson` locally (never upload it), replace the plugin, and restart. No new vault version or migration is needed. Back up the V2 configuration before updating. Older V2 builds ignore the optional history field; restore the backup for a clean rollback. To roll back, close poi, restore the previous plugin and, if needed, the local V2 backup; restoring the entire configuration also reverts unrelated changes.

## Targeted live acceptance

Use dummy secondary credentials without submitting them to DMM. Restore the real active account before actual login.

1. With Autofill off, refresh/navigate to the DMM login page: no automatic fill. Select an account and fill manually: both fields populate, without changing Active, submitting or touching remember-me.
2. With Autofill on, refresh a blank login page: active account fills automatically. Manually fill another account: Last filled moves to it. Refresh again: active account fills and the badge moves back. Selection/activation alone, clearing fields and a skipped auto-fill do not move the badge.
3. Login normally: badge remains through ordinary navigation; no inference of authenticated identity. Close/reopen panel: badge remains. Restart poi or unload/re-enable plugin: the previous persistent badge is restored even on an already authenticated game page (a new successful automatic fill may change it).
4. Open embedded and detached panels if poi permits both simultaneously. Add/edit/delete in one; confirm the other refreshes and retains its valid selection. An unsaved draft in the other panel remains intact; stale save rejects. Discard draft, confirm refreshed list. Session-only mode starts without a badge, keeps its own temporary fill history and restores persistent history when exited.
5. Confirm renamed Autofill toggle, no persistent Reload accounts or Encrypted storage badge, preserved session-only warnings. In case of a storage error, Retry appears; contextual Check login form is available when a validated login target lacks a ready form. Do not deliberately break production credentials to test recovery.
6. Verify manual fill unavailable during gameplay or after plugin unload; no QuickBar, navigation, logout, submission, remember-me changes, or credential logging. Existing accounts and active designation persist after restart.

## Validation and limitations

The local Node simulated unit suite and standalone vault regression group passed. Tests use fictional credentials and mocked Electron/poi/React interfaces, including execution of generated guest scripts against a simulated form. Native Electron hosted runs and actual poi validation remain pending, including the new native history-write/read assertions. Already dispatched guest scripts cannot be recalled; a result from a cancelled operation is not accepted as proof of a completed fill. Linux persistent storage remains intentionally blocked. Full macOS/Linux poi runtime testing, live rollback and Option C remain deferred.

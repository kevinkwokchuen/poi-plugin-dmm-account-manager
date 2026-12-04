# Stage 3C R1 — inferred login tracking (development candidate)

Baseline: accepted Stage 3B R3.1. R0 and the isolated-world boolean feasibility checks passed on the user's live Windows poi environment. R1 is not accepted until the production observer and persistent UI are tested. The package identity and supported encryption policy are unchanged. Do not publish yet.

## Behavior

- The observer runs by default independently of Autofill. It only attaches in `webview.kancolle-webview`, after checking the exact DMM HTTPS login URL, username and password element selectors, shared form, POST method and authentication action. The password element is used for validation only; its value is never read by the observer.
- The observer reads the username only at a trusted submit event, using an isolated-world execution promise. There are no console transport messages, requests, cookie reads, webRequest hooks, automatic submissions or page modifications. It does not block submission. A candidate is retained in memory for at most two minutes after submission/departure, and must start navigating within ten seconds of submission. It must reach a recognized main-frame KanColle URL with a completed load. Failed, interrupted, unrelated, region-locked and fully loaded intermediate pages are rejected. This is deliberately conservative, not proof of authenticated identity.
- `Last login (inferred)` is distinct from `Last filled` and `Active`. It is historical, not a live session indicator. The record is restored on restart, including when the login page is skipped. Existing sessions without observed submission cannot be identified retrospectively. Manual logout is not independently detected; previous history remains until a new inference, explicit clear or deletion/change of the associated username. No account switching or automated logout is introduced.
- Exact username matching selects a unique saved account. An unmatched username is represented by one encrypted holder. Duplicate matching usernames produce a masked ambiguous-account indicator rather than an arbitrary badge. No password is captured or stored in the holder. Show usernames never reveals its full value. The normal account-list API returns only masked holder metadata; explicitly opening Add to accounts retrieves the username, and the editor requires a manually supplied label/password. The username is fixed during this conversion. Conversion is atomic with history reassignment and does not activate the account (even when it is the first saved account). Cancelling or failing to save retains the holder. A normal independent add with an exact unique match also associates history. Clear login history does not alter Last filled or saved credentials.
- History is optional `lastLogin` metadata in the encrypted V2 vault: `{accountId: UUID}` for a saved profile, or `{username: string}` for an unmatched/ambiguous identity. Storage mutations use the existing checked writer and snapshot tokens. Session-only mode shadows history in memory and does not change the persistent vault. Storage errors fail closed, with a sanitized warning. No plaintext fallback.

## Deployment

Back up the current config outside the repository after completely closing poi. Use the accepted R3.1 source as your Git baseline; if its PR has been merged, branch from main (`stage3c-r1`). Extract the plugin folder contents into the existing repository, inspect the diff, commit and push. The workflow is unchanged. Install the build after hosted CI passes. Keep a rollback copy of the accepted R3.1 plugin and encrypted config. An older build does not understand the new optional history metadata; restore the pre-upgrade config if rolling back rather than relying on older code to maintain it. Encrypted config is machine/account bound; do not upload it or commit it to Git.

## Tests

Local Node tests: `npm --prefix tests install --no-audit --no-fund` then `npm --prefix tests run unit`. 100 PASS lines (85 existing, 15 new). Tests use fictional credentials and simulated storage/guest/navigation, not DMM. Native CI adds holder storage, restart, conversion and session isolation tests on the existing matrix. Actual Electron hosted CI and live production observation are pending. Linux persistent storage remains blocked; only session-only is tested there.

Targeted manual acceptance (one real account is sufficient):

1. With your account saved, log in normally. `Last login (inferred)` appears on the correct row; `Last filled` remains independent. Try this with Autofill off by manually filling or entering your username.
2. Clear login history, then remove the saved account (only if you know the password or have a recoverable local encrypted backup). Log out manually via the ordinary DMM interface and log in with your real account. A masked unsaved holder appears. Show usernames must not reveal it.
3. With remember-me checked by you, restart poi. If DMM resumes the session, the masked holder persists without any new login form.
4. Click Add to accounts: username prefilled, password blank. Cancel once and confirm holder stays masked, then add it with your own label/password. Badge transfers to saved account, holder disappears and Active remains unchanged. If this was the first account, explicitly set it active to restore automatic autofill if desired.
5. Clear login history; only inferred history is removed. Verify normal login behavior and no usernames/passwords in plugin console output. A later ordinary login should create new history.

If a normal login does not set the badge, do not repeat it unnecessarily or submit false credentials to DMM. Report whether a region-lock or intermediate page was visible, and whether the final game loaded normally. Do not share usernames/passwords, query strings, authentication tokens, cookie values or config contents.

## Limitations

The boolean experiment did not prove production username transfer or identity. The guest VM is not Electron. Some valid DMM flows may be missed, including redirects interrupted by region redirect, challenges, late form replacement or direct programmatic submission without a usable submit event. A failed attempt followed by a game URL may still produce misleading evidence if no failure is observable; the indicator must remain inferred. JS strings are not securely zeroized; an isolated world limits website script interaction but cannot protect against malicious privileged poi code. No DMM approval or zero-ban-risk guarantee is implied. No account switcher, logout endpoint or region redirect change is included.

# Stage 3C R1.1 — broaden inferred login destinations

Development candidate based on Stage 3C R1, with Stage 3B R3.1 remaining the accepted release baseline. R1's saved-account live test passed; the unsaved holder test failed after a login through the DMM homepage. Do not publish yet.

## Changes

- The login form observer, encryption, account manager, credential injection and main game webview restriction are unchanged. No cookie or network inspection, automatic logout, region redirection or interaction with external browsing windows is introduced.
- After a trusted observed submission, eligible HTTPS service destinations include the exact `dmm.com` host and its subdomains. The account authentication host and the exact region-lock page are handled separately. Non-HTTPS, lookalike hosts, non-default ports and userinfo URLs are rejected.
- The exact game hosts `play.games.dmm.com` and `artemis.games.dmm.com` accept the paths `/game/<game-id>` and `/member/pc/init-game-frame/<game-id>` respectively. Game IDs contain letters, digits, underscores or hyphens. A completed main document load and a 750 ms settling interval are required; a subsequent navigation invalidates the old evidence. No game, iframe or canvas inspection is performed.
- Other DMM service destinations use an isolated-world read-only probe. It returns only booleans: signed-in requires a logout label and a HTTPS DMM logout link, with no login label; signed-out requires the converse. Ambiguous/missing evidence remains inconclusive. The probe runs only after a captured submission and a destination load, with at most four checks per navigation (initial delay 750 ms, then 350/700/1200 ms). No perpetual polling, hover, click or link navigation is performed. Loaded pages on accounts.dmm.com are rejected rather than interpreted as service pages.
- The recognized region-lock page neither confirms nor rejects login. The candidate can survive an exact region-lock navigation being aborted (-3) by an external redirect; other main-frame load failures still cancel. A recognized game or signed-in service destination must follow within the original two-minute attempt window. The ten-second departure constraint is unchanged. Returning to a login page, navigating outside DMM, expiry, mode changes and unloading cancel the candidate. A later navigation invalidates delayed DOM results and pending storage writes.
- `console.debug` emits fixed observer transition codes only, for example SUBMISSION_OBSERVED, REGION_LOCK_DETECTED, GAME_DESTINATION, DOM_SIGNED_IN, LOGIN_INFERRED, SIGNED_OUT_DOM, LOGIN_NOT_CONFIRMED and LOGIN_TIMEOUT. No usernames, passwords, URLs, DOM contents, cookies, tokens or raw errors are logged by these diagnostics. DevTools may hide debug messages unless Verbose is enabled.

## Validation

Run `npm --prefix tests install --no-audit --no-fund` and `npm --prefix tests run unit`. The existing native Electron CI harness and workflow are unchanged. The new regression groups cover strict hostname/URL rules, execution of the actual DOM probe against simulated elements, generic game paths, region-lock retention and cancellation, signed-out/inconclusive DOM, navigation settling, stale results, bounded probing and end-to-end holder creation in an empty simulated vault. Tests use fictional credentials. Native hosted CI and live acceptance are still required.

Targeted live acceptance (one actual DMM account):

1. Remove the saved profile only after backing up the encrypted config and confirming you know the password. Log in through the DMM homepage inside the main webview. Confirm a masked unsaved holder appears, including when Show usernames is on.
2. With remember-me enabled, restart poi. Confirm the holder persists if the session resumes.
3. Convert the holder to a saved account; check the prefilled username, empty password, transferred badge and unchanged active selection. Clear login history and confirm credentials and current session remain intact.
4. During a normal login that naturally encounters the region-lock page, confirm the observer does not mark a new login from that page alone; if the existing Region Redirect plugin subsequently reaches a game within the attempt window, confirm the correct badge appears. Skip this test if the flow cannot be reproduced naturally. Do not submit dummy credentials or deliberately modify regional cookies for testing.

A normal login directly to another DMM game can optionally verify the generalized URL recognition. The prior saved-account live test need not be repeated separately. Before installing, back up the encrypted configuration outside the repository. Update the existing R1 development PR with this candidate; do not merge until accepted. No migration is required beyond the existing R1 metadata; restoring an older pre-R1 build may discard the optional history, so retain the previous encrypted config.

## Limitations

The signed-in homepage DOM observation was positive, but the signed-out live comparison is still pending. Other service layouts may lack these indicators, load them too late, or contain misleading labels. Game URL recognition is inference only, not proof of authentication or account identity. A region-lock page left open until expiry cannot establish login history, and a slow redirect or MFA flow may be missed. All observation remains limited to the main webview. No official DMM approval or guarantee against account suspension is implied. Account switching and Region Redirect integration remain separate future work.

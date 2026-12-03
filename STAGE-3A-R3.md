# Stage 3A R3 — reviewed development candidate

## Before first launch

Close poi completely, including its tray process. Copy `%APPDATA%\poi\config.cson` to a new local backup directory outside the Git repository. Keep the pre-R3 backup unchanged. It contains the encrypted V1 vault and may contain unrelated sensitive settings; do not upload it or commit it. The previous JSON-only backup utility has been removed because poi uses CSON.

Example (PowerShell, with poi closed; use a fresh filename):

```powershell
$backup = Join-Path $env:USERPROFILE 'poi-backups'
New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item (Join-Path $env:APPDATA 'poi\config.cson') (Join-Path $backup ('config-stage3a-r2-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.cson'))
```

If you already backed up R2, keep that copy. Do not replace it with a post-migration backup.

## Migration and rollback

Migration runs on the first successful persistent storage access, possibly during plugin startup even if autofill is disabled. A single existing account becomes `Default Account` with a stable random UUID; entirely empty credentials produce an empty vault. Incomplete credentials are retained but never autofilled. The configuration key and `safeStorage:v1:` encryption-envelope prefix remain unchanged. The decrypted JSON schema becomes version 2; an older R2 plugin cannot read that schema. A candidate V2 record is encrypted, decrypted and checked before the synchronous main-process compare-and-commit call. There is no automatic duplicate vault.

To roll back, exit poi, separately preserve the current configuration for recovery, reinstall accepted R2, and restore the original pre-R3 config.cson from the local backup (same OS user). Restoring the whole file also reverts unrelated settings changed since backup. R3 changes made after backup will not be included. Actual restoration in poi remains to be tested.

## Scope

The current single-account settings interface edits the active account. Multi-account management UI and explicit manual fill are deferred to Stage 3B, real session switching to Stage 3C, and Region Redirect to Stage 3D. Session-only mode starts with an empty database, is opt-in, and does not modify the disk vault. Linux persistent storage remains blocked by policy. Settings draft tokens reject writes against a changed vault; autofill checks its snapshot before issuing injection. The main-process synchronous writer serializes compare-and-commit calls from plugin renderers; this is not a general database transaction, disk fsync guarantee, or protection against external configuration edits. Native validation and live poi tests are pending.

## Tests

From the plugin repository root:

```sh
npm install --prefix tests --no-audit --no-fund
npm --prefix tests run unit
```

The unit command includes the standalone R3 regression. The restored cross-platform workflow runs on pull requests targeting main, pushes to main, or manual dispatch on a branch. It includes native Electron write and restart checks with dummy data on Windows/macOS, and session-only policy checks on Ubuntu. Do not publish the candidate to npm.

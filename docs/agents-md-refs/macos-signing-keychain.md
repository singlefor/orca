# macOS code signing, Keychain ACLs and authorization stability

Read this before changing macOS local packaging/signing, `electron-builder.config.cjs` signing
paths, or anything that touches `orca Safe Storage` / Keychain ACL behavior.

## Designated requirement and Keychain ACLs

- A macOS Keychain item ACL trusts applications by their **designated requirement (DR)**, not by
  path. Apple TN3127 notes that a bare ad-hoc signature ("Sign to Run Locally") gets a DR tied to
  that exact build, i.e. `cdhash H"..."`.
- Electron `safeStorage` stores its macOS key in the `orca Safe Storage` Keychain item. If the
  DR changes on every rebuild/update, the Keychain treats each build as a new app and prompts for
  the login password again; TCC grants (desktop/documents/accessibility) are keyed to the same
  identity and also reset.
- Local macOS builds therefore sign every code object as ad-hoc **with an explicit stable DR**:
  `designated => identifier "com.stablyai.orca"` for the app and terminal helper bundle, and
  stable derived identifiers for standalone helpers. This is implemented in
  `config/scripts/desktop-distribution/macos/local-adhoc-requirements.cjs` and
  `sign-mac-app-local.mjs`. No certificate, trust setting, or keychain authorization is needed.
- Distributed builds must keep using the Developer ID Application identity (`sign-mac-app.mjs`):
  its DR binds the identifier, anchor and team `6CX3WHS9HZ`. Local identifier-only DRs are for
  local development on the owned machine; they are not team-bound.
  `verify-macos-identity.mjs --mode local|distribution` enforces both invariants after builds.

## One-time transition prompt

Existing keychains created by older bare ad-hoc builds contain only `cdhash H"..."` ACL entries,
so the first launch of the stable-DR build still prompts once. The user must choose
**Always Allow (始终允许)** and enter the login keychain password — that writes an ACL entry whose
requirement is `identifier "com.stablyai.orca"`. Choosing "Allow" only grants that request and
does not persist. After that entry exists, all later rebuilds/replacements match and do not prompt.

Inspect without touching secrets:

```bash
codesign -d -r- /Applications/rust-orca.app 2>&1 | tail -2
security dump-keychain -a "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null \
  | grep -A35 '"orca Safe Storage"'
```

Do not delete or recreate the `orca Safe Storage` item to clear the prompt: existing encrypted
credentials can then no longer be decrypted.

## Local build commands

- `pnpm build:mac` builds for the host architecture only (when no dual-slice bundled Bun AOT
  runtime is configured), creates dmg+zip with `--publish=never`, and runs
  `verify-macos-identity.mjs --mode local` at the end.
- For a quick app-only replacement: `node config/scripts/desktop-distribution/macos/build-mac-local.mjs --dir --arm64`.
- Stale `ORCA_LOCAL_BUILD_VERSION` / `ORCA_BUILD_COMMIT` inherited from an app-spawned terminal
  are ignored; each local build derives version/commit from the current git HEAD and timestamp.

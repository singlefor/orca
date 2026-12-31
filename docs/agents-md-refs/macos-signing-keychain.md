# macOS code signing, secret storage and authorization stability

# macOS 代码签名、密钥存储与授权稳定性

Read this before changing macOS local packaging/signing, `electron-builder.config.cjs` signing
paths, or anything that touches `orca Safe Storage` / Keychain ACL behavior.
修改 macOS 本地打包/签名、`electron-builder.config.cjs` 签名路径，或任何涉及
`orca Safe Storage` / Keychain ACL 的代码前，先读本文。

## Local fork secret storage (2026-12-31)

## 本地 fork 密钥存储（2026-12-31）

- Official builds are Developer ID signed; macOS matches their Keychain ACL/partition by
  stable team ID, so updates do not prompt.
- 官方构建使用 Developer ID 签名；macOS 按稳定 team ID 匹配钥匙串 ACL/分区，更新不弹窗。
- Local fork builds are ad-hoc (`x.y.z-local.*`). After "Always Allow", macOS still pins the
  Keychain item's **partition list** to the binary `cdhash`; every rebuild changes the cdhash,
  so Keychain reads prompt again even when the designated requirement is stable.
- 本地 fork 构建是 ad-hoc（版本号 `x.y.z-local.*`）。即使点过「始终允许」，macOS 仍会把钥匙串条目的
  **partition list（分区列表）** 绑定到二进制 `cdhash`；每次重建都会改变 cdhash，因此即使 DR 稳定，
  读取钥匙串依然会弹窗。
- Local builds therefore never touch the macOS Keychain for secrets. `safe-storage-availability.ts`
  routes local builds to `local-file-safe-storage.ts`:
  - key file: `<userData>/local-safe-storage.key`, created atomically with mode `0600`, random
    16-byte base64 host key if absent;
  - 密钥文件：`<userData>/local-safe-storage.key`，以 `0600` 原子创建；不存在时生成随机 16 字节
    base64 本机密钥；
  - ciphertext format is byte-compatible with Chromium `OSCrypt` macOS `v10` (PBKDF2-HMAC-SHA1
    `saltysalt` 1003 rounds → AES-128-CBC, 16-space IV), so existing encrypted files stay readable
    with the same key;
  - 密文格式与 Chromium `OSCrypt` macOS `v10` 字节兼容（PBKDF2-HMAC-SHA1 `saltysalt` 1003 轮 →
    AES-128-CBC，16 字节空格 IV），相同密钥下已有加密文件仍可解密；
  - this is a local-build-only `host-key` tradeoff: `0600` file under the user account, not OS
    keychain protection; official builds are unchanged.
  - 这是仅本地构建使用的 `host-key` 权衡：依赖用户账号下 `0600` 文件，而非系统钥匙串保护；
    官方构建行为不变。
- Existing local installs keep the raw key from the keychain item (`orca Safe Storage` / `orca Key`)
  copied to that file once; local builds no longer read or modify the keychain item. Do not delete
  the Keychain item, because official Orca still uses it.
- 现有本地安装把钥匙串条目（`orca Safe Storage` / `orca Key`）的原始密钥复制到该文件一次后，
  本地构建不再读取或修改钥匙串条目。不要删除钥匙串条目，官方 Orca 仍在使用。

## Signing invariants and verification

## 签名不变式与验收

- Local builds still use ad-hoc signatures with explicit stable designated requirements
  (`designated => identifier "com.stablyai.orca"` and stable helper identifiers) via
  `config/scripts/desktop-distribution/macos/local-adhoc-requirements.cjs` and
  `sign-mac-app-local.mjs`; never bare `codesign -s -` (cdhash DR) or self-signed trusted certs.
- 本地构建仍通过 `local-adhoc-requirements.cjs` 和 `sign-mac-app-local.mjs` 使用带显式稳定
  designated requirement 的 ad-hoc 签名（`designated => identifier "com.stablyai.orca"` 及稳定的
  helper identifier）；禁止裸 `codesign -s -`（DR=cdhash）或自签受信任证书方案。
- `build:mac` runs `verify-macos-identity.mjs --mode local` automatically; distribution builds use
  Developer ID + team `6CX3WHS9HZ` and `--mode distribution`.
- `build:mac` 末尾自动运行 `verify-macos-identity.mjs --mode local`；发布构建使用 Developer ID +
  team `6CX3WHS9HZ`，由 `--mode distribution` 校验。

## Diagnostics

## 排查命令

```bash
codesign -d -r- /Applications/rust-orca.app 2>&1 | tail -2
ls -l "$HOME/Library/Application Support/Orca/local-safe-storage.key"
security dump-keychain -a "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null \
  | grep -A35 '"orca Safe Storage"'
```

## Bilingual comments rule

## 中英双语注释规则

Every new or modified comment in this project must be written in both English and Chinese.
本项目新增或修改的注释必须同时写英文和中文（可上下两行或同一 JSDoc 块内）。

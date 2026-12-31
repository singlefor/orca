import { app, safeStorage } from 'electron'
import {
  guardedSafeStorage,
  safeStorageWithheldReason,
  usesLocalFileSafeStorage
} from './safe-storage-availability'
import type {
  AsyncSecretProtectionAdapter,
  SecretSealing,
  SecretStore
} from '../../shared/secure-storage/secret-store'

const ROUND_TRIP_PROBE = 'orca-safe-storage-probe'
let roundTripVerified = false

const darwinAsyncProtection: AsyncSecretProtectionAdapter = {
  async isProtectedAsync(): Promise<boolean> {
    if (safeStorageWithheldReason() !== null) {
      return false
    }
    if (!(await guardedSafeStorage.isStrictAsyncEncryptionAvailable())) {
      return false
    }
    // Electron reports async encryption available even when macOS refused the key (electron#55433).
    // 即使 macOS 拒绝了密钥，Electron 仍会报告异步加密可用（electron#55433）。
    if (!roundTripVerified) {
      try {
        const sealed = await darwinAsyncProtection.sealAsync(ROUND_TRIP_PROBE)
        roundTripVerified = (await darwinAsyncProtection.unsealAsync(sealed)) === ROUND_TRIP_PROBE
      } catch {
        return false
      }
    }
    return roundTripVerified
  },
  async sealAsync(plainText: string): Promise<Buffer> {
    const sealed = await guardedSafeStorage.encryptStringStrictAsync(plainText)
    if (sealed.length === 0) {
      throw new Error('secrets_seal_failed')
    }
    return sealed
  },
  async unsealAsync(cipher: Buffer): Promise<string> {
    if (cipher.length === 0) {
      throw new Error('secrets_unseal_failed')
    }
    const opened = await guardedSafeStorage.decryptStringStrictAsync(cipher)
    return opened.result
  },
  describeRefusal(): string {
    const withheld = safeStorageWithheldReason()
    if (usesLocalFileSafeStorage()) {
      return 'Orca could not read its local secret storage key file. Check permissions on the app data directory, then restart Orca.'
    }
    return withheld === null
      ? // Electron fixes the item's name before app.setName recases it, so app.getName() would be wrong.
        // Electron 在 app.setName 改大小写之前就固定了条目名，因此 app.getName() 会不准确。
        'Orca could not use its "orca Safe Storage" keychain item. In Keychain Access, check that the login keychain is unlocked and that the item\'s Access Control allows Orca, then restart Orca. Do not delete the item: Orca cannot open what it already saved without it.'
      : `The OS keychain is unavailable for this run (${withheld}).`
  }
}

export class ElectronSecretStore implements SecretStore {
  isEncryptionAvailable(): boolean {
    return guardedSafeStorage.isEncryptionAvailable()
  }

  encryptString(plainText: string): Buffer {
    return guardedSafeStorage.encryptString(plainText)
  }

  decryptString(cipher: Buffer): string {
    return guardedSafeStorage.decryptString(cipher)
  }

  describeProtectionGap(): string | null {
    return assessSecretProtection().gap
  }

  mockKeychain(): boolean {
    // Chromium's own switch table: every form it accepts (-, --, =value) is the one its keychain reads.
    // 与 Chromium 自身的开关解析一致：它接受的所有写法（-, --, =value）都会触发钥匙串读取。
    return app.commandLine.hasSwitch('use-mock-keychain')
  }

  describeSealing(): SecretSealing {
    if (usesLocalFileSafeStorage()) {
      return guardedSafeStorage.isEncryptionAvailable()
        ? {
            kind: 'host-key',
            warning:
              'Local builds seal secrets with a key file in this user account instead of the OS keychain. Anyone with access to this account can decrypt them.'
          }
        : { kind: 'none', reason: 'Local secret storage key file is unavailable.' }
    }
    const gap = this.describeProtectionGap()
    // Withheld, unavailable and basic_text all leave secrets readable without the OS keychain.
    // 暂停、不可用和 basic_text 都意味着无需系统钥匙串即可读取密钥。
    return gap === null ? { kind: 'os-keychain' } : { kind: 'none', reason: gap }
  }

  get asyncProtection(): AsyncSecretProtectionAdapter | undefined {
    return process.platform === 'darwin' ? darwinAsyncProtection : undefined
  }
}

/** `os`: sealed by the OS keyring; `obfuscated`: Linux basic_text built-in key; `unavailable`: no sealing. */
export type SecretProtectionLevel = 'os' | 'obfuscated' | 'unavailable'

export type SecretProtectionAssessment = {
  level: SecretProtectionLevel
  /** Null when protected; otherwise a user-facing remediation message. */
  gap: string | null
}

export function assessSecretProtection(): SecretProtectionAssessment {
  if (usesLocalFileSafeStorage()) {
    return guardedSafeStorage.isEncryptionAvailable()
      ? { level: 'os', gap: null }
      : { level: 'unavailable', gap: 'The local secret storage key file is unavailable.' }
  }
  const withheld = safeStorageWithheldReason()
  if (withheld !== null) {
    return {
      level: 'unavailable',
      gap: `The OS keychain is unavailable for this run (${withheld}), so secrets are stored unencrypted. Start orca serve from a logged-in desktop session, or unlock the login keychain, to seal them.`
    }
  }
  // Availability probes the keyring; backend reads below do not.
  // 可用性检查会探测钥匙串；下面的后端读取不会再探测。
  if (!guardedSafeStorage.isEncryptionAvailable()) {
    // Remediation differs by platform.
    // 不同平台的修复建议不同。
    if (process.platform !== 'linux') {
      return {
        level: 'unavailable',
        gap: 'The OS keychain is unavailable, so secrets are stored unencrypted.'
      }
    }
    return {
      level: 'unavailable',
      gap:
        readLinuxBackend() === 'basic_text'
          ? // Chromium may leave an installed secret service unselected on unrecognized tiling desktops.
            // 在未识别的平铺桌面环境中，Chromium 可能不会选中已安装的密钥服务。
            `Orca could not tell which keyring service this desktop uses${describeDesktop()}, so secrets are stored unencrypted — even if a secret service is already running. Start Orca with --password-store=gnome-libsecret (or --password-store=kwallet6 on KDE) to name one.`
          : 'The OS keyring is unavailable, so secrets are stored unencrypted. Install and unlock gnome-keyring or kwallet to seal them.'
    }
  }
  // basic_text uses a built-in password: report the gap without stranding credentials by disabling sealing.
  // basic_text 使用内置密码：只报告保护缺口，不通过禁用加密让已有凭据失效。
  return readLinuxBackend() === 'basic_text'
    ? {
        level: 'obfuscated',
        gap: 'Secrets are obfuscated with a built-in key, not protected by the OS keyring. Install and unlock gnome-keyring or kwallet, then restart Orca, to seal them properly.'
      }
    : { level: 'os', gap: null }
}

function describeDesktop(): string {
  const desktop = process.env.XDG_CURRENT_DESKTOP?.trim()
  return desktop ? ` (XDG_CURRENT_DESKTOP=${desktop})` : ''
}

// Electron omits getSelectedStorageBackend at runtime outside Linux despite its type declaration.
// 尽管类型声明存在，Electron 在非 Linux 运行时并不提供 getSelectedStorageBackend。
function readLinuxBackend(): string | null {
  if (process.platform !== 'linux') {
    return null
  }
  const probe = (safeStorage as Partial<typeof safeStorage>).getSelectedStorageBackend
  if (typeof probe !== 'function') {
    return null
  }
  try {
    return probe.call(safeStorage)
  } catch {
    return null
  }
}

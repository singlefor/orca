import { safeStorage } from 'electron'
import {
  createLocalFileSafeStorage,
  isLocalFileSafeStorageEnabled,
  localFileSafeStoragePath,
  type LocalFileSafeStorage
} from './local-file-safe-storage'

let withheldReason: string | null = null
let localBackend: LocalFileSafeStorage | null = null

function activeLocalBackend(): LocalFileSafeStorage | null {
  if (!isLocalFileSafeStorageEnabled()) {
    return null
  }
  localBackend ??= createLocalFileSafeStorage(localFileSafeStoragePath)
  return localBackend
}

export function usesLocalFileSafeStorage(): boolean {
  return activeLocalBackend() !== null
}

/**
 * Withhold synchronous safeStorage calls after a probe finds an unreachable keychain, avoiding headless prompt hangs.
 * 探测到钥匙串不可达后暂停同步 safeStorage 调用，避免无头场景卡在授权弹窗。
 */
export function withholdSafeStorage(reason: string): void {
  withheldReason ??= reason
}

export function safeStorageWithheldReason(): string | null {
  return withheldReason
}

export class SafeStorageWithheldError extends Error {
  constructor(reason: string) {
    super(`secrets_unavailable: ${reason}`)
    this.name = 'SafeStorageWithheldError'
  }
}

/**
 * `safeStorage` behind the run-wide withhold; use this, never `electron.safeStorage`.
 * 带全局暂停保护的 `safeStorage` 包装；必须使用本对象，禁止直接调用 `electron.safeStorage`。
 * 本地 fork 构建（版本号含 `-local.`）会改走本地密钥文件，不访问钥匙串。
 */
export const guardedSafeStorage = {
  isEncryptionAvailable(): boolean {
    const local = activeLocalBackend()
    if (local) {
      return local.isEncryptionAvailable()
    }
    return withheldReason === null && safeStorage.isEncryptionAvailable()
  },
  async isAsyncEncryptionAvailable(): Promise<boolean> {
    const local = activeLocalBackend()
    if (local) {
      return local.isEncryptionAvailable()
    }
    if (withheldReason !== null) {
      return false
    }
    return typeof safeStorage.isAsyncEncryptionAvailable === 'function'
      ? await safeStorage.isAsyncEncryptionAvailable()
      : safeStorage.isEncryptionAvailable()
  },
  encryptString(plainText: string): Buffer {
    const local = activeLocalBackend()
    if (local) {
      return local.encryptString(plainText)
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.encryptString(plainText)
  },
  async encryptStringAsync(plainText: string): Promise<Buffer> {
    const local = activeLocalBackend()
    if (local) {
      return local.encryptString(plainText)
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return typeof safeStorage.encryptStringAsync === 'function'
      ? await safeStorage.encryptStringAsync(plainText)
      : safeStorage.encryptString(plainText)
  },
  decryptString(cipher: Buffer): string {
    const local = activeLocalBackend()
    if (local) {
      return local.decryptString(cipher)
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.decryptString(cipher)
  },
  async decryptStringAsync(cipher: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> {
    const local = activeLocalBackend()
    if (local) {
      return { result: local.decryptString(cipher), shouldReEncrypt: false }
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    if (typeof safeStorage.decryptStringAsync === 'function') {
      return await safeStorage.decryptStringAsync(cipher)
    }
    return { result: safeStorage.decryptString(cipher), shouldReEncrypt: false }
  },
  async isStrictAsyncEncryptionAvailable(): Promise<boolean> {
    const local = activeLocalBackend()
    if (local) {
      return local.isEncryptionAvailable()
    }
    if (
      withheldReason !== null ||
      typeof safeStorage.isAsyncEncryptionAvailable !== 'function' ||
      typeof safeStorage.encryptStringAsync !== 'function' ||
      typeof safeStorage.decryptStringAsync !== 'function'
    ) {
      return false
    }
    return await safeStorage.isAsyncEncryptionAvailable()
  },
  async encryptStringStrictAsync(plainText: string): Promise<Buffer> {
    const local = activeLocalBackend()
    if (local) {
      return local.encryptString(plainText)
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    if (typeof safeStorage.encryptStringAsync !== 'function') {
      throw new Error('secrets_unavailable: async encryption is unavailable')
    }
    return await safeStorage.encryptStringAsync(plainText)
  },
  async decryptStringStrictAsync(
    cipher: Buffer
  ): Promise<{ result: string; shouldReEncrypt: boolean }> {
    const local = activeLocalBackend()
    if (local) {
      return { result: local.decryptString(cipher), shouldReEncrypt: false }
    }
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    if (typeof safeStorage.decryptStringAsync !== 'function') {
      throw new Error('secrets_unavailable: async decryption is unavailable')
    }
    return await safeStorage.decryptStringAsync(cipher)
  }
}

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electronState = vi.hoisted(() => ({
  version: '1.0.0-local.test',
  userData: '',
  safeStorageCalls: 0
}))

vi.mock('electron', () => ({
  app: {
    getVersion: () => electronState.version,
    getPath: () => electronState.userData
  },
  safeStorage: {
    isEncryptionAvailable: () => {
      electronState.safeStorageCalls++
      throw new Error('keychain must not be probed')
    },
    encryptString: () => {
      electronState.safeStorageCalls++
      throw new Error('keychain must not be encrypted with')
    },
    decryptString: () => {
      electronState.safeStorageCalls++
      throw new Error('keychain must not be decrypted with')
    }
  }
}))

import { createLocalFileSafeStorage } from './local-file-safe-storage'
import { guardedSafeStorage, usesLocalFileSafeStorage } from './safe-storage-availability'

let dir: string | null = null

afterEach(() => {
  vi.restoreAllMocks()
  electronState.version = '1.0.0-local.test'
  electronState.safeStorageCalls = 0
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
    dir = null
  }
})

describe('local file safe storage', () => {
  it('matches Electron macOS v10 OSCrypt ciphertext and survives a new backend instance', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    dir = mkdtempSync(join(tmpdir(), 'orca-local-safe-storage-'))
    const keyPath = join(dir, 'local-safe-storage.key')
    writeFileSync(keyPath, 'mock_password', { mode: 0o600 })

    // Produced by Electron 45 safeStorage under --use-mock-keychain (password mock_password).
    // 由 Electron 45 safeStorage 在 --use-mock-keychain（密码 mock_password）下生成。
    const electronCiphertext = Buffer.from('76313046227694915b48090fa3c03e39fa1ee7', 'hex')
    const first = createLocalFileSafeStorage(keyPath)
    expect(first.decryptString(electronCiphertext)).toBe('hello-probe')
    expect(first.encryptString('hello-probe').equals(electronCiphertext)).toBe(true)

    const second = createLocalFileSafeStorage(keyPath)
    const sealed = second.encryptString('中文 secret')
    expect(first.decryptString(sealed)).toBe('中文 secret')
    expect(() => first.decryptString(Buffer.from('v10short'))).toThrow()
  })

  it('keeps secrets readable across 50 simulated local rebuilds without touching the keychain', () => {
    // 模拟 50 次本地重建：每轮换新后端实例并重新加解密，密钥文件与密文必须保持兼容。
    dir = mkdtempSync(join(tmpdir(), 'orca-local-safe-storage-rebuilds-'))
    const keyPath = join(dir, 'local-safe-storage.key')
    const first = createLocalFileSafeStorage(keyPath)
    expect(first.isEncryptionAvailable()).toBe(true)
    const baselineKey = statSync(keyPath).size
    for (let round = 0; round < 50; round += 1) {
      const rebuilt = createLocalFileSafeStorage(keyPath)
      const plaintext = `round-${round}-中文-secret`
      const sealed = rebuilt.encryptString(plaintext)
      expect(sealed.subarray(0, 3).toString()).toBe('v10')
      expect(first.encryptString(plaintext).equals(sealed)).toBe(true)
      expect(createLocalFileSafeStorage(keyPath).decryptString(sealed)).toBe(plaintext)
      expect(statSync(keyPath).mode & 0o777).toBe(0o600)
      expect(statSync(keyPath).size).toBe(baselineKey)
    }
    expect(electronState.safeStorageCalls).toBe(0)
  })

  it('creates a 0600 host key and routes local builds away from Electron safeStorage', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    dir = mkdtempSync(join(tmpdir(), 'orca-local-safe-storage-route-'))
    electronState.userData = dir
    electronState.version = '1.0.0-local.test'

    expect(usesLocalFileSafeStorage()).toBe(true)
    const sealed = guardedSafeStorage.encryptString('via local file')
    expect(sealed.subarray(0, 3).toString()).toBe('v10')
    expect(guardedSafeStorage.decryptString(sealed)).toBe('via local file')
    expect(await guardedSafeStorage.decryptStringAsync(sealed)).toEqual({
      result: 'via local file',
      shouldReEncrypt: false
    })
    const keyPath = join(dir, 'local-safe-storage.key')
    expect(statSync(keyPath).mode & 0o777).toBe(0o600)
    expect(readFileSync(keyPath, 'utf8').trim().length).toBeGreaterThanOrEqual(16)
    expect(electronState.safeStorageCalls).toBe(0)
  })
})

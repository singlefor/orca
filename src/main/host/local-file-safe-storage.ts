import { app } from 'electron'
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const V10_PREFIX = Buffer.from('v10', 'utf8')
// Chromium's OSCrypt macOS v10 format: AES-128-CBC with a fixed IV of 16 spaces.
// Chromium OSCrypt 的 macOS v10 格式：AES-128-CBC，固定 16 字节空格 IV。
const OSCRYPT_IV = Buffer.alloc(16, 0x20)
const OSCRYPT_SALT = 'saltysalt'
const OSCRYPT_ITERATIONS = 1003
const OSCRYPT_KEY_LENGTH = 16
const KEY_FILE_NAME = 'local-safe-storage.key'

export type LocalFileSafeStorage = {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (cipher: Buffer) => string
}

function safeAppVersion(): string {
  try {
    return typeof app?.getVersion === 'function' ? app.getVersion() : ''
  } catch {
    return ''
  }
}

/**
 * Local fork builds are named `x.y.z-local.*`; official builds keep using the OS keychain.
 * 本地 fork 构建版本带 `x.y.z-local.*` 后缀；官方构建继续使用系统钥匙串。
 */
export function isLocalFileSafeStorageEnabled(): boolean {
  if (process.platform !== 'darwin') {
    return false
  }
  return safeAppVersion().includes('-local.')
}

export function localFileSafeStoragePath(): string {
  return join(app.getPath('userData'), KEY_FILE_NAME)
}

function deriveKey(password: string): Buffer {
  return pbkdf2Sync(
    Buffer.from(password, 'utf8'),
    OSCRYPT_SALT,
    OSCRYPT_ITERATIONS,
    OSCRYPT_KEY_LENGTH,
    'sha1'
  )
}

function readOrCreatePassword(keyPath: string): string {
  try {
    const existing = readFileSync(keyPath, 'utf8').trim()
    if (existing.length > 0) {
      return existing
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }

  const password = randomBytes(16).toString('base64')
  const dir = dirname(keyPath)
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  try {
    writeFileSync(keyPath, password, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return password
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error
    }
    const winner = readFileSync(keyPath, 'utf8').trim()
    if (winner.length === 0) {
      throw new Error('local safe storage key file is empty or unreadable')
    }
    return winner
  }
}

/**
 * Creates a v10-compatible local file backend; same ciphertext format as Electron macOS safeStorage.
 * 创建兼容 v10 的本地文件后端；密文格式与 Electron macOS safeStorage 完全一致。
 */
export function createLocalFileSafeStorage(keyPath: string | (() => string)): LocalFileSafeStorage {
  let cachedKey: Buffer | null = null
  let cachedPath: string | null = null

  function resolvePath(): string {
    return typeof keyPath === 'function' ? keyPath() : keyPath
  }

  function loadKey(): Buffer {
    const path = resolvePath()
    if (cachedKey !== null && cachedPath === path) {
      return cachedKey
    }
    cachedKey = deriveKey(readOrCreatePassword(path))
    cachedPath = path
    return cachedKey
  }

  return {
    isEncryptionAvailable(): boolean {
      try {
        loadKey()
        return true
      } catch {
        return false
      }
    },
    encryptString(plainText: string): Buffer {
      const key = loadKey()
      const cipher = createCipheriv('aes-128-cbc', key, OSCRYPT_IV)
      const body = Buffer.concat([cipher.update(Buffer.from(plainText, 'utf8')), cipher.final()])
      return Buffer.concat([V10_PREFIX, body])
    },
    decryptString(cipher: Buffer): string {
      if (cipher.length < V10_PREFIX.length + 16 || !cipher.subarray(0, 3).equals(V10_PREFIX)) {
        throw new Error(
          'Error while decrypting the ciphertext provided to safeStorage.decryptString.'
        )
      }
      try {
        const key = loadKey()
        const decipher = createDecipheriv('aes-128-cbc', key, OSCRYPT_IV)
        const body = cipher.subarray(V10_PREFIX.length)
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      } catch (error) {
        throw new Error(
          `Error while decrypting the ciphertext provided to safeStorage.decryptString. ${error instanceof Error ? error.message : ''}`
        )
      }
    }
  }
}

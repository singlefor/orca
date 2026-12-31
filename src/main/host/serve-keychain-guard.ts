import {
  describeKeychainUnavailable,
  probeMacosKeychainReachability
} from './macos-keychain-reachability'
import { usesLocalFileSafeStorage, withholdSafeStorage } from './safe-storage-availability'

/**
 * Probe headless macOS keychains in a bounded child before secret access; desktop sessions can answer prompts (#25453).
 * 在访问密钥前通过受限子进程探测无头 macOS 钥匙串；桌面会话可以响应弹窗（#25453）。
 * 本地 fork 文件存储模式不访问钥匙串，直接跳过探测。
 */
export async function withholdUnreachableKeychainForServe(
  deps: {
    platform?: NodeJS.Platform
    /** A mock keychain never prompts, so there is nothing to probe. */
    /** mock 钥匙串不会弹窗，因此无需探测。 */
    usesMockKeychain?: boolean
    probe?: typeof probeMacosKeychainReachability
    warn?: (message: string) => void
  } = {}
): Promise<void> {
  if (
    (deps.platform ?? process.platform) !== 'darwin' ||
    deps.usesMockKeychain === true ||
    usesLocalFileSafeStorage()
  ) {
    return
  }
  const reachability = await (deps.probe ?? probeMacosKeychainReachability)()
  if (reachability.kind !== 'unavailable') {
    return
  }
  const reason = describeKeychainUnavailable(reachability.reason)
  withholdSafeStorage(reason)
  ;(deps.warn ?? console.warn)(
    `[secrets] Secrets are unavailable for this run: ${reason}. Orca will not use the keychain until it restarts, so sealed settings such as a saved proxy URL are not applied. Start orca serve from a logged-in desktop session, or unlock the login keychain, to seal credentials.`
  )
}

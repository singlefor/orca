import { runProcess } from '@orca/process-host'

export type KeychainReachability =
  | { kind: 'reachable' }
  | { kind: 'unavailable'; reason: 'no_default_keychain' | 'interaction_not_allowed' | 'timeout' }
  /** Inconclusive: preserve existing behavior. */
  | { kind: 'unknown' }

const PROBE_TIMEOUT_MS = 5_000
const ERR_SEC_NO_DEFAULT_KEYCHAIN = -25307
const ERR_SEC_INTERACTION_NOT_ALLOWED = -25308

// Read SecKeychainGetStatus without asking securityd to unlock; `security show-keychain-info` can launch SecurityAgent.
const KEYCHAIN_STATUS_JXA = `ObjC.import("Security");function run(){var s=Ref();var e=$.SecKeychainGetStatus(null,s);if(e===${ERR_SEC_NO_DEFAULT_KEYCHAIN})return "no_default_keychain";if(e===${ERR_SEC_INTERACTION_NOT_ALLOWED})return "interaction_not_allowed";if(e!==0)return "unknown";return (s[0]&1)?"reachable":"locked"}`

/** Probe settings out of process so a blocked keychain can time out without accessing secrets or freezing safeStorage (#25453). */
export async function probeMacosKeychainReachability(
  run: typeof runProcess = runProcess
): Promise<KeychainReachability> {
  let result: Awaited<ReturnType<typeof runProcess>>
  try {
    result = await run({
      program: '/usr/bin/osascript',
      args: ['-l', 'JavaScript', '-e', KEYCHAIN_STATUS_JXA],
      timeoutMs: PROBE_TIMEOUT_MS,
      maxOutputBytes: 16 * 1024,
      killOnOutputLimit: true
    })
  } catch {
    return { kind: 'unknown' }
  }
  if (result.timedOut) {
    return { kind: 'unavailable', reason: 'timeout' }
  }
  if (result.code !== 0) {
    return { kind: 'unknown' }
  }
  switch (result.stdout.trim()) {
    case 'reachable':
      return { kind: 'reachable' }
    case 'no_default_keychain':
      return { kind: 'unavailable', reason: 'no_default_keychain' }
    case 'interaction_not_allowed':
    case 'locked':
      return { kind: 'unavailable', reason: 'interaction_not_allowed' }
    default:
      return { kind: 'unknown' }
  }
}

export function describeKeychainUnavailable(
  reason: Extract<KeychainReachability, { kind: 'unavailable' }>['reason']
): string {
  switch (reason) {
    case 'no_default_keychain':
      return 'this login has no default macOS keychain'
    case 'interaction_not_allowed':
      return 'the macOS keychain needs a prompt that this session cannot show'
    case 'timeout':
      return 'the macOS keychain did not answer within 5 seconds'
  }
}

import { existsSync, readFileSync } from 'node:fs'
import { runProcess } from '@orca/process-host'
import { getDaemonPidPath } from '../launch/daemon-spawner'
import { resolveRunningMacAppBundle } from '../executable-host/macos/macos-daemon-bundle'
import { parseDaemonPidFile } from '../endpoint/identity/daemon-pid-file-parse'
import { readVerifiedDaemonPid } from '../endpoint/identity/daemon-pid-identity'
import { PROTOCOL_VERSION } from '../protocol/daemon-protocol-version'
import { checkHelperSignatures } from './tcc-denial-signature-checks'

// Unknown attribution must not trigger daemon replacement.
export type MacDaemonTccAttributionHealth = 'intact' | 'severed' | 'unknown'

let cachedMacDaemonTccAttributionHealth: {
  key: string
  pending: Promise<MacDaemonTccAttributionHealth>
} | null = null

/** 同一 bundle id 的 ad-hoc app 与旧 Developer ID helper 不能共用 TCC 授权。 */
export function classifyMacDaemonTccSignatureChecks(
  checks: { live: 'pass' | 'fail' | 'error'; diskCopy: 'pass' | 'fail' | 'error' } | null
): MacDaemonTccAttributionHealth {
  if (!checks) {
    return 'unknown'
  }
  if (checks.live === 'fail' || checks.diskCopy === 'fail') {
    return 'severed'
  }
  return checks.live === 'pass' && checks.diskCopy === 'pass' ? 'intact' : 'unknown'
}

function getMacDaemonTccAttributionCacheKey(
  runtimeDir: string,
  socketPath: string,
  tokenPath: string,
  protocolVersion: number
): string | null {
  try {
    const pidRecord = readFileSync(getDaemonPidPath(runtimeDir, protocolVersion), 'utf8')
    const parsedPid = parseDaemonPidFile(pidRecord)
    if (!parsedPid) {
      return null
    }
    const spawnerExists = parsedPid.spawnerExecPath ? existsSync(parsedPid.spawnerExecPath) : null
    return JSON.stringify([socketPath, tokenPath, protocolVersion, pidRecord, spawnerExists])
  } catch {
    return null
  }
}

/** Legacy forked daemons use the spawning app as their TCC grant subject (STA-3491). */
export async function getMacDaemonTccAttributionHealth(
  runtimeDir: string,
  socketPath: string,
  tokenPath: string,
  protocolVersion = PROTOCOL_VERSION
): Promise<MacDaemonTccAttributionHealth> {
  if (process.platform !== 'darwin') {
    return 'unknown'
  }
  const cacheKey = getMacDaemonTccAttributionCacheKey(
    runtimeDir,
    socketPath,
    tokenPath,
    protocolVersion
  )
  if (cacheKey && cachedMacDaemonTccAttributionHealth?.key === cacheKey) {
    return await cachedMacDaemonTccAttributionHealth.pending
  }

  const pending = (async (): Promise<MacDaemonTccAttributionHealth> => {
    const parsedPid = await readVerifiedDaemonPid(
      runtimeDir,
      socketPath,
      tokenPath,
      protocolVersion
    )
    if (!parsedPid) {
      return 'unknown'
    }
    if (!parsedPid.spawnerExecPath) {
      return 'unknown'
    }
    if (!existsSync(parsedPid.spawnerExecPath)) {
      return 'severed'
    }
    // 只校验文件存在会误判旧版本 Developer ID helper 为 intact，导致 TCC 反复弹窗。
    let appBundle: string
    try {
      appBundle = await resolveRunningMacAppBundle()
    } catch {
      return 'unknown'
    }
    try {
      const signatures = await checkHelperSignatures(
        parsedPid.pid,
        parsedPid.spawnerExecPath,
        runProcess,
        appBundle
      )
      return classifyMacDaemonTccSignatureChecks(signatures)
    } catch {
      return 'unknown'
    }
  })()
  if (cacheKey) {
    cachedMacDaemonTccAttributionHealth = { key: cacheKey, pending }
  }
  const health = await pending
  if (
    health === 'unknown' &&
    cachedMacDaemonTccAttributionHealth?.key === cacheKey &&
    cachedMacDaemonTccAttributionHealth.pending === pending
  ) {
    cachedMacDaemonTccAttributionHealth = null
  }
  return health
}

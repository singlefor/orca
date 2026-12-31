import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { verifyMacIdentity } from './verify-macos-identity.mjs'

export function createLocalBuildVersion(baseVersion, timestamp, commit) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(baseVersion)) {
    throw new Error(`Package version is not valid semver: ${baseVersion}`)
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new Error('Local build timestamp is invalid.')
  }
  const sanitizedCommit = commit.replace(/[^0-9A-Za-z-]/g, '').slice(0, 12)
  if (!sanitizedCommit) {
    throw new Error('Git commit identity is empty.')
  }
  const suffix = `local.${timestamp}.${sanitizedCommit}`
  return baseVersion.includes('-') ? `${baseVersion}.${suffix}` : `${baseVersion}-${suffix}`
}

export function getLocalBuildIdentity() {
  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  return {
    commit,
    version: createLocalBuildVersion(packageJson.version, Date.now(), commit)
  }
}

export function buildMacLocalElectronBuilderArgs({
  env = process.env,
  hostArch = process.arch,
  extraArgs = []
} = {}) {
  const args = [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--mac'
  ]
  const hasExplicitArch = extraArgs.some(
    (arg) => arg === '--x64' || arg === '--arm64' || arg === '--universal'
  )
  const configuredBunAot = env.ORCA_BUNDLED_BUN_AOT_RUNTIME?.trim()
  // Restrict to host arch unless the configured path explicitly provides both macOS slices.
  // Explicit target names (`dmg zip`) prevent electron-builder from expanding `mac.target` back to both arches.
  const resolvedBunAot =
    configuredBunAot && !configuredBunAot.includes('${arch}') ? resolve(configuredBunAot) : null
  const hasBothMacSlices =
    !!resolvedBunAot &&
    existsSync(resolvedBunAot) &&
    lstatSync(resolvedBunAot).isDirectory() &&
    existsSync(join(resolvedBunAot, 'orca-runtime-darwin-x64')) &&
    existsSync(join(resolvedBunAot, 'orca-runtime-darwin-arm64'))
  if (!hasExplicitArch && !hasBothMacSlices && (hostArch === 'x64' || hostArch === 'arm64')) {
    args.push('dmg', 'zip', `--${hostArch}`)
  }
  args.push(...extraArgs)
  // Must follow positional targets; yargs rejects `dmg zip` as unknown when an option precedes them.
  args.push('--publish=never')
  return args
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.env.ORCA_MAC_DISTRIBUTE === '1') {
    throw new Error(
      'Local builds are not distributable; run pnpm build:mac:release to keep Developer ID grants stable'
    )
  }
  const identity = getLocalBuildIdentity()
  // App-spawned terminals inherit stale ORCA_LOCAL_BUILD_VERSION/ORCA_BUILD_COMMIT from the running build.
  const version = identity.version
  console.log(`[build:mac] local update version ${version}`)
  execFileSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    buildMacLocalElectronBuilderArgs({ extraArgs: process.argv.slice(2) }),
    {
      env: {
        ...process.env,
        ORCA_BUILD_COMMIT: identity.commit,
        ORCA_LOCAL_BUILD_VERSION: version
      },
      stdio: 'inherit'
    }
  )
  if (process.platform === 'darwin') {
    verifyMacIdentity({ mode: 'local' })
  }
}

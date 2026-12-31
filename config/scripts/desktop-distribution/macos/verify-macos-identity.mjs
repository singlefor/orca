#!/usr/bin/env node
// macOS app updates must keep one code identity across builds, or Keychain ACLs and TCC grants reset
// and macOS prompts again on every update. Verifies that identity for local (ad-hoc + stable
// designated requirement) and distributed (Developer ID) builds.
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const TEAM_ID = process.env.ORCA_MAC_TEAM_ID?.trim() || '6CX3WHS9HZ'
const APP_ID = 'com.stablyai.orca'

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
  }
  return `${result.stdout}\n${result.stderr}`
}

function findMacApps(root) {
  if (!existsSync(root)) {
    throw new Error(`Missing macOS build output directory: ${root}`)
  }
  const apps = []
  for (const entry of readdirSync(root)) {
    if (!/^mac(?:-|$)/.test(entry)) {
      continue
    }
    const dir = join(root, entry)
    if (!statSync(dir).isDirectory()) {
      continue
    }
    for (const child of readdirSync(dir)) {
      if (child.endsWith('.app')) {
        apps.push(join(dir, child))
      }
    }
  }
  return apps
}

function nestedApps(app) {
  const found = new Set()
  const walk = (dir, depth) => {
    if (depth > 6) {
      return
    }
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (lstatSync(full).isSymbolicLink()) {
        continue
      }
      if (!statSync(full).isDirectory()) {
        continue
      }
      if (entry.endsWith('.app')) {
        found.add(full)
      }
      walk(full, depth + 1)
    }
  }
  walk(join(app, 'Contents'), 0)
  return [...found]
}

function mainExecutables(app) {
  const dir = join(app, 'Contents', 'MacOS')
  if (!existsSync(dir)) {
    return []
  }
  return readdirSync(dir)
    .map((entry) => join(dir, entry))
    .filter((path) => statSync(path).isFile())
}

function assertStableRequirement(target, { requireMainIdentifier, mode }) {
  const requirement = run('codesign', ['-d', '-r-', target])
  if (/cdhash/i.test(requirement)) {
    const hint =
      mode === 'local'
        ? 'local builds must use sign-mac-app-local.mjs (stable designated requirement)'
        : 'distributed builds must be signed with the Developer ID identity'
    throw new Error(
      `${target} has a cdhash-based designated requirement; updates reset authorization (${hint})`
    )
  }
  if (!requirement.includes('identifier "')) {
    throw new Error(`${target} designated requirement lacks a stable identifier`)
  }
  if (requireMainIdentifier && !requirement.includes(`identifier "${APP_ID}"`)) {
    throw new Error(`${target} designated requirement does not bind ${APP_ID}`)
  }
  if (mode === 'distribution' && !requirement.includes(TEAM_ID)) {
    throw new Error(`${target} designated requirement does not bind the Orca team identity`)
  }
}

function assertDistributionIdentity(target) {
  const details = run('codesign', ['-dv', '--verbose=4', target])
  if (!details.includes(`TeamIdentifier=${TEAM_ID}`)) {
    throw new Error(`${target} is not signed with the Orca Developer ID team ${TEAM_ID}`)
  }
  if (!/Authority=Developer ID Application:/.test(details)) {
    throw new Error(`${target} is not signed with a Developer ID Application certificate`)
  }
}

export function verifyMacIdentity({ mode = 'distribution', root = resolve('dist') } = {}) {
  if (mode !== 'local' && mode !== 'distribution') {
    throw new Error(`Unknown macOS identity verification mode: ${mode}`)
  }
  const apps = findMacApps(root)
  if (apps.length === 0) {
    const command = mode === 'local' ? 'build:mac' : 'build:mac:release'
    throw new Error(`No macOS app found under ${root}; run ${command} first`)
  }
  for (const app of apps) {
    if (mode === 'distribution') {
      assertDistributionIdentity(app)
    }
    assertStableRequirement(app, { requireMainIdentifier: true, mode })
    for (const helper of [...nestedApps(app), ...mainExecutables(app)]) {
      if (mode === 'distribution') {
        assertDistributionIdentity(helper)
      }
      assertStableRequirement(helper, { requireMainIdentifier: false, mode })
    }
    run('codesign', ['--verify', '--deep', '--strict', app])
    console.log(`[mac-identity] ${mode} identity is stable across updates for ${app}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const args = process.argv.slice(2)
  const modeIndex = args.indexOf('--mode')
  const mode = modeIndex !== -1 ? args[modeIndex + 1] : 'distribution'
  const root = resolve(args.find((arg) => !arg.startsWith('--') && arg !== mode) || 'dist')
  verifyMacIdentity({ mode, root })
}

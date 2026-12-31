import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  localCodesignArguments,
  localOsxSignFileOptions,
  localRequirement
} from './local-adhoc-requirements.cjs'
import { verifyMacIdentity } from './verify-macos-identity.mjs'

const roots = []
const APP_ID = 'com.stablyai.orca'

function designatedRequirement(app) {
  const result = spawnSync('codesign', ['-d', '-r-', app], { encoding: 'utf8' })
  expect(result.status).toBe(0)
  return `${result.stdout}${result.stderr}`
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function writeTestAppPlist(app, version) {
  writeFileSync(
    join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${APP_ID}</string>
<key>CFBundleExecutable</key><string>Test</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>`
  )
}

function createTestApp() {
  const root = mkdtempSync(join(tmpdir(), 'orca-mac-identity-'))
  roots.push(root)
  const app = join(root, 'mac-arm64', 'Test.app')
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  writeTestAppPlist(app, '1.0')
  // /usr/bin/true is a Mach-O binary available on every macOS host.
  execFileSync('cp', ['/usr/bin/true', join(app, 'Contents', 'MacOS', 'Test')])
  return { root, app }
}

describe('local ad-hoc macOS signing requirements', () => {
  it('derives stable identifier-based requirements from bundle metadata and paths', () => {
    const { app } = createTestApp()
    expect(localOsxSignFileOptions(app, app)).toEqual({
      requirements: `=${localRequirement(APP_ID)}`,
      additionalArguments: ['--identifier', APP_ID]
    })
    const binary = join(app, 'Contents', 'MacOS', 'Test')
    const first = localOsxSignFileOptions(app, binary)
    const second = localOsxSignFileOptions(app, binary)
    expect(first.requirements).toBe(second.requirements)
    expect(first.requirements).not.toMatch(/cdhash/i)
    expect(localCodesignArguments(binary, 'com.stablyai.orca.helper')).toEqual([
      '--identifier',
      'com.stablyai.orca.helper',
      '-r=designated => identifier "com.stablyai.orca.helper"'
    ])
  })

  it.skipIf(process.platform !== 'darwin')(
    'keeps the designated requirement stable across rebuilds and rejects cdhash-signed apps',
    () => {
      const { root, app } = createTestApp()
      const identifier = APP_ID
      execFileSync('codesign', [
        '--force',
        '--sign',
        '-',
        '--identifier',
        identifier,
        `-r=designated => identifier "${identifier}"`,
        app
      ])
      const first = designatedRequirement(app)
      // Rebuild content while keeping the same stable requirement.
      writeTestAppPlist(app, '1.1')
      execFileSync('codesign', [
        '--force',
        '--sign',
        '-',
        '--identifier',
        identifier,
        `-r=designated => identifier "${identifier}"`,
        app
      ])
      const second = designatedRequirement(app)
      expect(first).toMatch(/designated => identifier "com\.stablyai\.orca"/)
      expect(second).not.toMatch(/cdhash/i)
      expect(second.replace(/^Executable=.*$/m, '')).toBe(first.replace(/^Executable=.*$/m, ''))
      expect(() => verifyMacIdentity({ mode: 'local', root })).not.toThrow()

      // A plain ad-hoc rebuild falls back to the cdhash requirement and must fail verification.
      execFileSync('codesign', ['--force', '--sign', '-', app])
      expect(() => verifyMacIdentity({ mode: 'local', root })).toThrow(/cdhash/)
    }
  )
})

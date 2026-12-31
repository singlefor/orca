// Local macOS builds are ad-hoc signed, so their default designated requirement is the cdhash, which
// changes on every rebuild and makes macOS re-prompt for Keychain and TCC grants. Give every local
// code object a stable identifier-based requirement instead (local dev only; releases use Developer ID).
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { existsSync, readFileSync } = require('node:fs')
const { basename, join, relative, sep } = require('node:path')

const LOCAL_IDENTIFIER_PREFIX = 'com.stablyai.orca.local'
const bundleIdentifierCache = new Map()

function sanitizeIdentifierPart(part) {
  return (
    part
      .replace(/[^A-Za-z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'code'
  )
}

function readBundleIdentifier(appPath) {
  if (bundleIdentifierCache.has(appPath)) {
    return bundleIdentifierCache.get(appPath)
  }
  let identifier = null
  const plist = join(appPath, 'Contents', 'Info.plist')
  if (existsSync(plist)) {
    try {
      const value = execFileSync(
        'plutil',
        ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim()
      if (/^[A-Za-z0-9.-]+$/.test(value)) {
        identifier = value
      }
    } catch {
      // Non-macOS hosts cannot run plutil; XML plists are enough for cross-platform unit tests.
      try {
        const xml = readFileSync(plist, 'utf8')
        const value = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(xml)?.[1]
        if (value && /^[A-Za-z0-9.-]+$/.test(value)) {
          identifier = value
        }
      } catch {}
    }
  }
  bundleIdentifierCache.set(appPath, identifier)
  return identifier
}

function localCodeIdentifier(appRoot, targetPath, explicitIdentifier) {
  if (explicitIdentifier) {
    if (!/^[A-Za-z0-9.-]+$/.test(explicitIdentifier)) {
      throw new Error(`Invalid local signing identifier: ${explicitIdentifier}`)
    }
    return explicitIdentifier
  }
  if (targetPath.endsWith('.app')) {
    const bundleIdentifier = readBundleIdentifier(targetPath)
    if (bundleIdentifier) {
      return bundleIdentifier
    }
  }
  const relativePath = appRoot
    ? relative(appRoot, targetPath).split(sep).join('/')
    : basename(targetPath)
  const digest = createHash('sha1').update(relativePath).digest('hex').slice(0, 10)
  return `${LOCAL_IDENTIFIER_PREFIX}.${sanitizeIdentifierPart(basename(targetPath))}.${digest}`
}

function localRequirement(identifier) {
  return `designated => identifier "${identifier}"`
}

/** `codesign` flags for a direct local signature. */
function localCodesignArguments(targetPath, explicitIdentifier) {
  const identifier = localCodeIdentifier(null, targetPath, explicitIdentifier)
  return ['--identifier', identifier, `-r=${localRequirement(identifier)}`]
}

/** `@electron/osx-sign` per-file options; its `requirements` value starts with `=` for inline `-r=`. */
function localOsxSignFileOptions(appRoot, targetPath) {
  const identifier = localCodeIdentifier(appRoot, targetPath)
  return {
    requirements: `=${localRequirement(identifier)}`,
    additionalArguments: ['--identifier', identifier]
  }
}

module.exports = {
  localCodeIdentifier,
  localCodesignArguments,
  localOsxSignFileOptions,
  localRequirement
}

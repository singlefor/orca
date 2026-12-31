import { localOsxSignFileOptions } from './local-adhoc-requirements.cjs'

// Local builds skip electron-builder's validator lookup (no trusted Developer ID or local certificate
// is needed) and set a stable designated requirement on every code object so rebuilds keep macOS grants.
export default async function sign(options) {
  if (options.identity !== '-') {
    throw new Error(`Local macOS signing must stay ad-hoc; received identity ${options.identity}`)
  }
  const baseOptionsForFile = options.optionsForFile
  const { sign: signApplication } = await import('@electron/osx-sign')
  await signApplication({
    ...options,
    batchCodesignCalls: true,
    optionsForFile: (filePath, context) => {
      const base = baseOptionsForFile?.(filePath, context)
      const local = localOsxSignFileOptions(options.app, filePath)
      return {
        ...base,
        requirements: local.requirements,
        additionalArguments: [...(base?.additionalArguments ?? []), ...local.additionalArguments]
      }
    }
  })
}

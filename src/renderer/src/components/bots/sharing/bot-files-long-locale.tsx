import { useEffect } from 'react'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { pseudoLocalizeString } from '../../../../../shared/i18n/pseudo-localization'

/** Footer and file-flow strings exercised at the narrowest viewports, expanded as long locales do. */
const LONG_KEYS: Record<string, string> = {
  'bots.fileExport.save': 'Save file…',
  'bots.fileExport.saving': 'Saving…',
  'bots.fileExport.saveHint':
    'Saves only to this computer. It does not publish or change an existing link; send the .orca-bot file yourself.',
  'bots.fileExport.onlyOwnSkills':
    'Bot files can include only this bot’s own skills. Untick project skills to save.',
  'bots.fileExport.secret':
    'This Bot contains what looks like a credential or secret. Remove it before saving.',
  'bots.share.removeSecretFile': 'Remove what looks like a credential or secret to share or save',
  'bots.share.description': 'Anyone with the link can make a copy.',
  'bots.share.cancel': 'Cancel',
  'bots.share.done': 'Done',
  'bots.share.publishLink': 'Publish link',
  'bots.share.updateLink': 'Update link',
  'bots.share.publishing': 'Publishing…',
  'bots.share.updating': 'Updating…',
  'bots.share.stopSharing': 'Stop sharing',
  'bots.fileImport.checking': 'Checking Bot file…',
  'bots.fileImport.checkingDetail':
    'Orca is checking the file before showing what it contains. Nothing is created yet.',
  'bots.fileImport.chooseAgain': 'Choose another file…',
  'bots.fileImport.unsupported':
    'This Bot file was made by a newer Orca. Update Orca and try again.',
  'bots.fileImport.unsupportedDetail':
    'Your Orca does not change the file. Nothing was imported or created.',
  'bots.fileImport.secret':
    'This Bot file contains what looks like a credential or secret. Ask the sender to remove it and import the file again. No bot was created.',
  'bots.fileImport.secretDetail': 'Orca blocked the file before showing or creating anything.',
  'bots.fileImport.invalid': 'This is not a valid, intact Orca Bot file.',
  'bots.fileImport.invalidDetail':
    'The file is damaged or not an .orca-bot file. Nothing was imported or created.',
  'bots.fileImport.failed': 'Orca could not read this Bot file.',
  'bots.fileImport.failedDetail': 'Try again or choose another file. No bot was created.',
  'bots.fileImport.created': 'Created {{name}} from the Bot file.',
  'bots.fileImport.expired':
    'This review expired. Your form is kept; close it and choose the Bot file again to create the bot.',
  'bots.share.review.notNow': 'Not now',
  'bots.share.review.createBot': 'Create bot…',
  'bots.share.receive.close': 'Close',
  'bots.share.previewChanged': 'The preview changed. Review it before publishing.'
}

let undoLong: (() => void) | null = null

function restoreKey(key: string, previous: unknown): void {
  if (typeof previous === 'string') {
    i18n.addResource('de', 'translation', key, previous)
    return
  }
  const parts = key.split('.')
  const leaf = parts.pop()
  const parent = i18n.getResource('de', 'translation', parts.join('.'))
  if (leaf && parent && typeof parent === 'object') {
    Reflect.deleteProperty(parent, leaf)
  }
}

/** Switches the fixture to German and overlays expanded pseudo translations until unmount. */
export async function speakLong(): Promise<void> {
  undoLong?.()
  undoLong = null
  const previousLanguage = i18n.language
  const previousUi = useAppStore.getState().settings?.uiLanguage ?? 'en'
  useAppStore.setState((state) =>
    state.settings ? { settings: { ...state.settings, uiLanguage: 'de' } } : {}
  )
  const locale = await loadRendererUiLanguage('de')
  await i18n.changeLanguage(locale)
  const before = Object.entries(LONG_KEYS).map(
    ([key]) => [key, i18n.getResource('de', 'translation', key)] as const
  )
  for (const [key, text] of Object.entries(LONG_KEYS)) {
    i18n.addResource('de', 'translation', key, pseudoLocalizeString(text, { expand: true }))
  }
  undoLong = () => {
    undoLong = null
    for (const [key, value] of before) {
      restoreKey(key, value)
    }
    useAppStore.setState((state) =>
      state.settings ? { settings: { ...state.settings, uiLanguage: previousUi } } : {}
    )
    void i18n.changeLanguage(previousLanguage)
  }
  await new Promise((resolve) => requestAnimationFrame(resolve))
  await new Promise((resolve) => requestAnimationFrame(resolve))
}

export function LongLocaleCleanup(): null {
  useEffect(() => () => undoLong?.(), [])
  return null
}

/** Fails the fixture when any visible control or text crosses the dialog's clipped edges. */
export function assertDialogFits(label: string): void {
  const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')
  if (!dialog) {
    throw new Error(`${label}: no dialog rendered`)
  }
  const box = dialog.getBoundingClientRect()
  if (dialog.scrollWidth > dialog.clientWidth + 1) {
    throw new Error(
      `${label}: dialog overflows horizontally ${dialog.scrollWidth}/${dialog.clientWidth}`
    )
  }
  for (const element of dialog.querySelectorAll<HTMLElement>(
    'button, p, span, h2, h3, [role="status"], [role="alert"]'
  )) {
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden') {
      continue
    }
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) {
      continue
    }
    if (rect.left < box.left - 1 || rect.right > box.right + 1) {
      throw new Error(
        `${label}: ${element.tagName} "${element.textContent?.trim().slice(0, 32)}" crosses dialog horizontally ${Math.round(rect.left)}–${Math.round(rect.right)} vs ${Math.round(box.left)}–${Math.round(box.right)}`
      )
    }
    if (element.tagName === 'BUTTON' && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)) {
      throw new Error(
        `${label}: button "${element.textContent?.trim().slice(0, 32)}" is clipped vertically`
      )
    }
  }
}

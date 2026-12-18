import { BrowserWindow, dialog, ipcMain } from 'electron'
import { basename } from 'node:path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BOT_PACKAGE_NEWER_ERROR } from '../../shared/bots/bot-package'
import {
  BOT_FILE_EXTENSION,
  type BotFileImportResult,
  type BotFileSaveResult
} from '../../shared/bots/bot-file-transfer'
import { BOT_SHARE_ERRORS } from '../../shared/bots/bot-share-errors'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { windowOfSender } from '../window/app-window-registry'
import { normalizeArchiveError } from '../bots/sharing/bot-package-archive'

function trustedWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (
    !window ||
    event.senderFrame !== event.sender.mainFrame ||
    windowOfSender(event.sender)?.trust !== 'full'
  ) {
    throw new Error('Bot files require the full Orca window.')
  }
  return window
}

function fileNameFor(name: string): string {
  let safe = ''
  for (const character of name) {
    const code = character.codePointAt(0) ?? 0
    safe += code < 32 || code === 127 || '<>:"/\\|?*'.includes(character) ? '_' : character
  }
  safe = safe.replace(/[. ]+$/g, '').trim()
  return `${sliceAtCodeUnitLimit(safe, 80) || 'bot'}${BOT_FILE_EXTENSION}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : ''
}

/** Stable import classification: future envelopes are unsupported; damaged/decoding failures are
 *  invalid; only unknown causes remain failed. */
export function classifyImportFailure(error: unknown): BotFileImportResult {
  const normalized = normalizeArchiveError(error)
  const message = messageOf(normalized)
  if (message === BOT_PACKAGE_NEWER_ERROR) {
    return { status: 'unsupported' }
  }
  if (message === 'bot-file-secret') {
    return { status: 'secret' }
  }
  if (
    message === 'bot-file-invalid' ||
    message === 'bot-share-review-budget' ||
    message.startsWith('bot-package-') ||
    message.startsWith('skill-package-') ||
    message.startsWith('skill-bundle-') ||
    message === 'skill-path-escape' ||
    message === 'skill-case-collision'
  ) {
    return { status: 'invalid' }
  }
  return { status: 'failed' }
}

const SAVE_INPUT_KEYS = new Set(['botId', 'candidateId', 'setupNote'])
const DISCARD_INPUT_KEYS = new Set(['reviewId'])

function hasOnlyKeys(
  value: unknown,
  allowed: ReadonlySet<string>
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.has(key))
  )
}

/** Reviews opened by each window, released when the window closes without creating a Bot. */
const ownedReviews = new WeakMap<BrowserWindow, Set<string>>()

function rememberReview(
  runtime: OrcaRuntimeService,
  window: BrowserWindow,
  reviewId: string
): void {
  if (typeof window.isDestroyed === 'function' && window.isDestroyed()) {
    void releaseOwnedReview(runtime, window, reviewId)
    return
  }
  let reviews = ownedReviews.get(window)
  if (!reviews) {
    reviews = new Set<string>()
    ownedReviews.set(window, reviews)
    if (typeof window.once === 'function') {
      window.once('closed', () => {
        const pending = [...(reviews ?? [])]
        ownedReviews.delete(window)
        for (const id of pending) {
          void releaseOwnedReview(runtime, window, id)
        }
      })
    }
  }
  reviews.add(reviewId)
}

async function releaseOwnedReview(
  runtime: OrcaRuntimeService,
  window: BrowserWindow,
  reviewId: string
): Promise<void> {
  ownedReviews.get(window)?.delete(reviewId)
  try {
    ;(await runtime.botShares()).releaseReview(reviewId)
  } catch {
    // Cache release is best effort after the review is gone from this window.
  }
}

export function registerBotFileHandlers(runtime: OrcaRuntimeService): void {
  ipcMain.removeHandler('botFiles:saveExport')
  ipcMain.removeHandler('botFiles:chooseImport')
  ipcMain.removeHandler('botFiles:discardImport')

  ipcMain.handle(
    'botFiles:saveExport',
    async (event, input: unknown): Promise<BotFileSaveResult> => {
      const window = trustedWindow(event)
      if (!hasOnlyKeys(input, SAVE_INPUT_KEYS)) {
        return { status: 'failed' }
      }
      const { botId, candidateId, setupNote } = input
      if (
        typeof botId !== 'string' ||
        typeof candidateId !== 'string' ||
        typeof setupNote !== 'string' ||
        setupNote.length > 2000
      ) {
        return { status: 'failed' }
      }
      try {
        runtime.bots.assertEnabled()
        const bot = runtime.bots.list().find((entry) => entry.id === botId)
        if (!bot) {
          return { status: 'expired' }
        }
        if (bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
          return { status: 'failed' }
        }
        const chosen = await dialog.showSaveDialog(window, {
          title: 'Save Bot file',
          defaultPath: fileNameFor(bot.name),
          filters: [{ name: 'Orca Bot', extensions: ['orca-bot'] }],
          properties: ['showOverwriteConfirmation']
        })
        if (chosen.canceled || !chosen.filePath) {
          return { status: 'cancelled' }
        }
        const saved = await (
          await runtime.botShares()
        ).saveFile(bot, candidateId, setupNote, chosen.filePath)
        return {
          status: 'saved',
          fileName: basename(chosen.filePath),
          fileCount: saved.fileCount,
          skillCount: saved.bot.skills.length,
          compressedBytes: saved.compressedBytes
        }
      } catch (error) {
        const message = messageOf(error)
        if (message === BOT_SHARE_ERRORS.blocked || message === BOT_SHARE_ERRORS.noteSecret) {
          return { status: 'secret' }
        }
        if (message === BOT_SHARE_ERRORS.expired) {
          return { status: 'expired' }
        }
        if (message === BOT_SHARE_ERRORS.prepareAgain) {
          return { status: 'expired' }
        }
        return { status: 'failed' }
      }
    }
  )

  ipcMain.handle('botFiles:chooseImport', async (event): Promise<BotFileImportResult> => {
    const window = trustedWindow(event)
    try {
      runtime.bots.assertEnabled()
      const chosen = await dialog.showOpenDialog(window, {
        title: 'Import Bot file',
        properties: ['openFile'],
        filters: [{ name: 'Orca Bot', extensions: ['orca-bot'] }]
      })
      if (chosen.canceled || chosen.filePaths.length !== 1) {
        return { status: 'cancelled' }
      }
      const review = await (await runtime.botShares()).reviewFile(chosen.filePaths[0])
      rememberReview(runtime, window, review.reviewId)
      return { status: 'ready', review }
    } catch (error) {
      return classifyImportFailure(error)
    }
  })

  ipcMain.handle(
    'botFiles:discardImport',
    async (event, input: unknown): Promise<{ discarded: boolean }> => {
      const window = trustedWindow(event)
      if (!hasOnlyKeys(input, DISCARD_INPUT_KEYS)) {
        return { discarded: false }
      }
      const { reviewId } = input
      if (typeof reviewId !== 'string' || reviewId.length > 128) {
        return { discarded: false }
      }
      const owned = ownedReviews.get(window)?.has(reviewId) === true
      if (!owned) {
        return { discarded: false }
      }
      await releaseOwnedReview(runtime, window, reviewId)
      return { discarded: true }
    }
  )
}

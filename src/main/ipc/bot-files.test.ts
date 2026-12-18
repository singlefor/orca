import type { IpcMainInvokeEvent } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../bots/bot.test-fixture'
import type { BotShareReview } from '../../shared/bots/bot-share-received'
import { BOT_PACKAGE_NEWER_ERROR } from '../../shared/bots/bot-package'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
  fromWebContents: vi.fn(),
  windowOfSender: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
  dialog: { showSaveDialog: mocks.showSaveDialog, showOpenDialog: mocks.showOpenDialog },
  ipcMain: {
    removeHandler: (channel: string) => mocks.handlers.delete(channel),
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler)
  }
}))

vi.mock('../window/app-window-registry', () => ({
  windowOfSender: mocks.windowOfSender
}))

import { classifyImportFailure, registerBotFileHandlers } from './bot-files'
import { readBotPackageArchive } from '../bots/sharing/bot-package-archive'
import { BOT_TRANSPORT_MANIFEST_PATH } from '../bots/sharing/bot-package-transport'
import { writeSkillTarGzip } from '../skills/package-archive/skill-package-tar'

function fakeWindow(id: string) {
  const listeners = new Map<string, () => void>()
  let destroyed = false
  const webContents: Record<string, unknown> = { id: id.charCodeAt(0) }
  webContents.mainFrame = webContents
  return {
    id,
    webContents,
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true
      listeners.get('closed')?.()
    },
    once: (event: string, listener: () => void) => {
      if (event === 'closed') {
        listeners.set(event, listener)
      }
    }
  }
}

function eventFor(window: ReturnType<typeof fakeWindow>, options: { subframe?: boolean } = {}) {
  const sender = window.webContents as unknown as IpcMainInvokeEvent['sender']
  return {
    sender,
    senderFrame: options.subframe ? {} : window.webContents
  } as unknown as IpcMainInvokeEvent
}

const bot = makeTestBot({
  id: '3f2b6c1e-8d4a-4b7e-9c1f-5a6d7e8f9a0b',
  name: 'Release notes',
  hostId: 'local'
})

const review: BotShareReview = {
  reviewId: 'review-1',
  origin: 'file',
  shareId: null,
  versionId: 'v1',
  publisher: null,
  publishedAt: '2026-01-01T00:00:00.000Z',
  bot: {
    schemaVersion: 1,
    name: 'Release notes',
    purpose: '',
    agentHint: 'claude',
    skills: [],
    tools: [],
    connectors: [],
    schedules: [],
    eventSuggestions: [],
    memory: []
  },
  files: [],
  flags: [],
  leftOut: [],
  avatarDataUrl: null
}

function setup() {
  const window = fakeWindow('a')
  mocks.fromWebContents.mockReturnValue(window)
  mocks.windowOfSender.mockReturnValue({ trust: 'full' })
  const shares = {
    saveFile: vi.fn(),
    reviewFile: vi.fn(),
    releaseReview: vi.fn().mockReturnValue(true)
  }
  const runtime = {
    bots: {
      assertEnabled: vi.fn(),
      list: vi.fn().mockReturnValue([bot])
    },
    botShares: vi.fn().mockResolvedValue(shares)
  }
  registerBotFileHandlers(runtime as never)
  const invoke = (channel: string, event: IpcMainInvokeEvent, input?: unknown) =>
    mocks.handlers.get(channel)!(event, input)
  return { window, shares, runtime, invoke }
}

beforeEach(() => {
  mocks.handlers.clear()
  vi.clearAllMocks()
})

describe('bot file IPC trust boundary', () => {
  it('requires a full-trust top-level window for every channel', async () => {
    const { window, invoke } = setup()
    for (const trust of ['companion', null]) {
      mocks.windowOfSender.mockReturnValue(trust === null ? null : { trust })
      await expect(invoke('botFiles:chooseImport', eventFor(window))).rejects.toThrow(
        'Bot files require the full Orca window.'
      )
    }
    mocks.windowOfSender.mockReturnValue({ trust: 'full' })
    mocks.fromWebContents.mockReturnValue(null)
    await expect(invoke('botFiles:saveExport', eventFor(window), {})).rejects.toThrow(
      'Bot files require the full Orca window.'
    )
    mocks.fromWebContents.mockReturnValue(window)
    await expect(
      invoke('botFiles:discardImport', eventFor(window, { subframe: true }), { reviewId: 'x' })
    ).rejects.toThrow('Bot files require the full Orca window.')
  })
})

describe('botFiles:saveExport', () => {
  it('rejects renderer paths, extra fields, non-local bots and cancellation without writing', async () => {
    const { window, shares, invoke, runtime } = setup()
    const event = eventFor(window)
    await expect(
      invoke('botFiles:saveExport', event, {
        botId: bot.id,
        candidateId: 'c1',
        setupNote: '',
        archivePath: '/tmp/evil.orca-bot'
      })
    ).resolves.toEqual({ status: 'failed' })
    expect(mocks.showSaveDialog).not.toHaveBeenCalled()

    await expect(
      invoke('botFiles:saveExport', event, { botId: bot.id, candidateId: 'c1', setupNote: 1 })
    ).resolves.toEqual({ status: 'failed' })
    await expect(
      invoke('botFiles:saveExport', event, {
        botId: bot.id,
        candidateId: 'c1',
        setupNote: 'x'.repeat(2001)
      })
    ).resolves.toEqual({ status: 'failed' })

    runtime.bots.list.mockReturnValue([{ ...bot, hostId: 'ssh:build' }])
    await expect(
      invoke('botFiles:saveExport', event, { botId: bot.id, candidateId: 'c1', setupNote: '' })
    ).resolves.toEqual({ status: 'failed' })
    runtime.bots.list.mockReturnValue([bot])

    mocks.showSaveDialog.mockResolvedValue({ canceled: true })
    await expect(
      invoke('botFiles:saveExport', event, { botId: bot.id, candidateId: 'c1', setupNote: '' })
    ).resolves.toEqual({ status: 'cancelled' })
    expect(shares.saveFile).not.toHaveBeenCalled()
    expect(mocks.showSaveDialog.mock.calls[0]?.[1]).toMatchObject({
      defaultPath: 'Release notes.orca-bot',
      properties: ['showOverwriteConfirmation']
    })
  })

  it('writes the chosen path and maps secret, expired and unknown failures', async () => {
    const { window, shares, invoke } = setup()
    const event = eventFor(window)
    const input = { botId: bot.id, candidateId: 'c1', setupNote: 'Read me' }
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/tmp/out/orca.orca-bot' })
    shares.saveFile.mockResolvedValue({
      fileCount: 3,
      compressedBytes: 123,
      bot: { skills: [{ name: 'changelog' }] }
    })
    await expect(invoke('botFiles:saveExport', event, input)).resolves.toEqual({
      status: 'saved',
      fileName: 'orca.orca-bot',
      fileCount: 3,
      skillCount: 1,
      compressedBytes: 123
    })
    expect(shares.saveFile).toHaveBeenCalledWith(bot, 'c1', 'Read me', '/tmp/out/orca.orca-bot')

    for (const [message, status] of [
      ['bot_share_secret_found', 'secret'],
      ['bot_share_note_secret', 'secret'],
      ['bot_share_preview_expired', 'expired'],
      ['bot_share_prepare_again', 'expired'],
      ['boom', 'failed']
    ] as const) {
      shares.saveFile.mockRejectedValueOnce(new Error(message))
      await expect(invoke('botFiles:saveExport', event, input)).resolves.toEqual({ status })
    }
  })
})

describe('botFiles:chooseImport', () => {
  it('returns cancelled, ready and stable invalid/unsupported/secret/failed classifications', async () => {
    const { window, shares, invoke } = setup()
    const event = eventFor(window)
    mocks.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    await expect(invoke('botFiles:chooseImport', event)).resolves.toEqual({ status: 'cancelled' })

    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/a.orca-bot'] })
    shares.reviewFile.mockResolvedValueOnce(review)
    await expect(invoke('botFiles:chooseImport', event)).resolves.toEqual({
      status: 'ready',
      review
    })
    expect(shares.reviewFile).toHaveBeenCalledWith('/tmp/a.orca-bot')

    const zlib = Object.assign(new Error('unexpected end of file'), { code: 'Z_BUF_ERROR' })
    for (const [error, status] of [
      ['bot-package-invalid', 'invalid'],
      [zlib, 'invalid'],
      ['skill-package-tar-truncated', 'invalid'],
      ['bot-package-newer-schema', 'unsupported'],
      ['bot-file-secret', 'secret'],
      ['something unexpected', 'failed']
    ] as const) {
      shares.reviewFile.mockRejectedValueOnce(error)
      await expect(invoke('botFiles:chooseImport', event)).resolves.toEqual({ status })
    }
  })

  it('classifies raw decode and transport errors at the boundary', () => {
    expect(
      classifyImportFailure(
        Object.assign(new Error('incorrect header check'), { code: 'Z_DATA_ERROR' })
      )
    ).toEqual({ status: 'invalid' })
    expect(classifyImportFailure(new Error('bot-package-newer-schema'))).toEqual({
      status: 'unsupported'
    })
    expect(classifyImportFailure(new Error('bot-share-review-budget'))).toEqual({
      status: 'invalid'
    })
    expect(classifyImportFailure(new Error('unexpected'))).toEqual({ status: 'failed' })
  })

  it('classifies real damaged archives and future transport envelopes at the boundary', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orca-bot-ipc-'))
    try {
      const futureManifest = Buffer.from(
        JSON.stringify({ schemaVersion: 2, kind: 'bot', name: 'future' }),
        'utf8'
      )
      const futurePath = join(directory, 'future.orca-bot')
      await writeSkillTarGzip(futurePath, [
        {
          path: BOT_TRANSPORT_MANIFEST_PATH,
          size: futureManifest.length,
          executable: false,
          bytes: futureManifest
        }
      ])
      const cases: [string, Buffer | null][] = [
        ['empty', Buffer.alloc(0)],
        ['not-gzip', Buffer.from('not a gzip file')],
        ['truncated', Buffer.from([0x1f, 0x8b, 0x08, 0x00])],
        ['future-transport', null]
      ]
      for (const [name, bytes] of cases) {
        const archivePath = join(directory, `${name}.orca-bot`)
        if (bytes) {
          await writeFile(archivePath, bytes)
        }
        const error = await readBotPackageArchive({
          archivePath: bytes ? archivePath : futurePath,
          destinationDirectory: join(directory, `${name}-out`)
        }).then(
          () => null,
          (cause: unknown) => cause
        )
        expect(classifyImportFailure(error), name).toEqual(
          name === 'future-transport' ? { status: 'unsupported' } : { status: 'invalid' }
        )
        if (name === 'future-transport') {
          expect(error instanceof Error ? error.message : '').toBe(BOT_PACKAGE_NEWER_ERROR)
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('botFiles:discardImport ownership', () => {
  it('only releases reviews owned by the calling window and releases on window close', async () => {
    const { window, shares, invoke } = setup()
    const other = fakeWindow('b')
    mocks.fromWebContents.mockImplementation((sender: unknown) =>
      sender === window.webContents ? window : sender === other.webContents ? other : null
    )
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/a.orca-bot'] })
    shares.reviewFile.mockResolvedValue(review)
    await invoke('botFiles:chooseImport', eventFor(window))

    expect(
      await invoke('botFiles:discardImport', eventFor(other), { reviewId: 'review-1' })
    ).toEqual({ discarded: false })
    expect(shares.releaseReview).not.toHaveBeenCalled()

    expect(
      await invoke('botFiles:discardImport', eventFor(window), {
        reviewId: 'review-1',
        path: '/tmp/a.orca-bot'
      })
    ).toEqual({ discarded: false })
    expect(
      await invoke('botFiles:discardImport', eventFor(window), { reviewId: 'review-1' })
    ).toEqual({ discarded: true })
    expect(shares.releaseReview).toHaveBeenCalledWith('review-1')

    shares.releaseReview.mockClear()
    const second: BotShareReview = { ...review, reviewId: 'review-2' }
    shares.reviewFile.mockResolvedValue(second)
    await invoke('botFiles:chooseImport', eventFor(window))
    window.destroy()
    await vi.waitFor(() => expect(shares.releaseReview).toHaveBeenCalledWith('review-2'))
  })

  it('releases a review immediately when its window is already gone', async () => {
    const { window, shares, invoke } = setup()
    let destroyed = false
    window.isDestroyed = () => destroyed
    mocks.showOpenDialog.mockImplementation(async () => {
      destroyed = true
      return { canceled: false, filePaths: ['/tmp/a.orca-bot'] }
    })
    shares.reviewFile.mockResolvedValue(review)
    await invoke('botFiles:chooseImport', eventFor(window))
    await vi.waitFor(() => expect(shares.releaseReview).toHaveBeenCalledWith('review-1'))
  })
})

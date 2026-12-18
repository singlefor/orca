import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotPackageV1Schema } from '../../../../shared/bots/bot-package'
import { BOT_SHARE_RECEIVE_ERRORS } from '../../../../shared/bots/bot-share-received'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import {
  prepareRecipientContent,
  type BotRecipientContent,
  type BotShareSource
} from '../../../bots/sharing/bot-share-recipient'

const hoisted = vi.hoisted(() => ({
  root: '',
  sendToChat: vi.fn(async () => ({ outcome: { kind: 'sent' as const } }))
}))

vi.mock('../../../bots/bot-home', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, botsRootFolder: () => hoisted.root }
})

vi.mock('../../../bots/bot-chat-session', () => ({
  runtimeBotChats: () => ({ sendToChat: hoisted.sendToChat })
}))

import { BOT_CREATE_METHOD } from './bots-create'

const packageValue = BotPackageV1Schema.parse({
  schemaVersion: 1,
  name: 'Release notes',
  purpose: 'Writes release notes.',
  agentHint: 'claude',
  skills: [],
  tools: [],
  connectors: [],
  schedules: [],
  eventSuggestions: [],
  memory: []
})

function recipient(source: BotShareSource): BotRecipientContent {
  return prepareRecipientContent(
    Object.freeze({
      bot: packageValue,
      files: Object.freeze([Object.freeze({ path: 'SOUL.md', text: '# Release notes\n' })]),
      avatarBase64: null,
      notIncluded: Object.freeze([]),
      flags: Object.freeze([])
    }),
    source,
    []
  )
}

const fileRecipient = recipient({
  origin: 'file',
  shareId: null,
  packageId: 'pkg',
  versionId: 'ver',
  archiveSha256: 'archive',
  packageDigest: 'digest',
  publisher: null,
  publishedAt: '2026-01-01T00:00:00.000Z'
})

const linkRecipient = recipient({
  origin: 'link',
  shareId: 'share-1',
  packageId: 'pkg',
  versionId: 'ver',
  archiveSha256: 'archive',
  packageDigest: 'digest',
  publisher: 'Alice',
  publishedAt: '2026-01-01T00:00:00.000Z'
})

function runtimeFor(reviewed: () => Promise<BotRecipientContent>) {
  const create = vi.fn(async (_params: unknown, origin: Record<string, unknown>) => ({
    ...makeTestBot({
      id: 'created-1',
      name: 'Release notes',
      folder: 'release-notes',
      folderWorkspaceId: 'w1',
      hostId: 'local'
    }),
    ...origin
  }))
  const remove = vi.fn(async ({ botId }: { botId: string; deleteFolder?: boolean }) => {
    if (botId === 'created-1') {
      await rm(join(hoisted.root, 'release-notes'), { recursive: true, force: true })
    }
  })
  const releaseReview = vi.fn()
  return {
    runtime: {
      bots: {
        assertEnabled: vi.fn(),
        list: vi.fn(() => []),
        create,
        delete: remove,
        setAvatarImage: vi.fn(async () => makeTestBot({ id: 'created-1' }))
      },
      botShares: vi.fn(async () => ({ reviewed, releaseReview })),
      createAutomation: vi.fn(async () => ({}))
    },
    create,
    remove,
    releaseReview
  }
}

beforeEach(async () => {
  hoisted.root = await mkdtemp(join(tmpdir(), 'orca-bots-create-file-'))
  hoisted.sendToChat.mockClear()
})

afterEach(async () => {
  await rm(hoisted.root, { recursive: true, force: true })
})

describe('bots.create from a reviewed source', () => {
  it('does not auto-start a chat turn for a local file, and still releases the review', async () => {
    const { runtime, create, releaseReview } = runtimeFor(async () => fileRecipient)
    const result = (await BOT_CREATE_METHOD.handler(
      {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: 'r1', toolIds: [] }
      } as never,
      { runtime, caller: { kind: 'desktop' } } as never
    )) as { bot: { fromLocalFile?: boolean } }

    expect(result.bot.fromLocalFile).toBe(true)
    expect(create.mock.calls[0]?.[1]).toEqual({ fromLocalFile: true })
    expect(hoisted.sendToChat).not.toHaveBeenCalled()
    expect(releaseReview).toHaveBeenCalledWith('r1')
  })

  it('keeps the cloud-link kickoff and sharedFrom behavior', async () => {
    const { runtime, create, releaseReview } = runtimeFor(async () => linkRecipient)
    const result = (await BOT_CREATE_METHOD.handler(
      {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: 'r1', toolIds: [] }
      } as never,
      { runtime, caller: { kind: 'desktop' } } as never
    )) as { bot: { sharedFrom?: { shareId: string } } }

    expect(result.bot.sharedFrom?.shareId).toBe('share-1')
    expect(create.mock.calls[0]?.[1]).toEqual({
      sharedFrom: {
        shareId: 'share-1',
        packageId: 'pkg',
        versionId: 'ver',
        sharedBy: 'Alice',
        sharedAt: '2026-01-01T00:00:00.000Z'
      }
    })
    expect(hoisted.sendToChat).toHaveBeenCalledOnce()
    expect(hoisted.sendToChat.mock.calls[0]?.slice(0, 2)).toEqual(['created-1', 'owner'])
    expect(releaseReview).toHaveBeenCalledWith('r1')
  })

  it('creates nothing when the reviewed file is expired or missing', async () => {
    const { runtime, create, releaseReview } = runtimeFor(async () => {
      throw new Error(BOT_SHARE_RECEIVE_ERRORS.expired)
    })
    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'Release notes',
          agent: 'claude',
          fromShare: { reviewId: 'gone', toolIds: [] }
        } as never,
        { runtime, caller: { kind: 'desktop' } } as never
      )
    ).rejects.toThrow(BOT_SHARE_RECEIVE_ERRORS.expired)
    expect(create).not.toHaveBeenCalled()
    expect(hoisted.sendToChat).not.toHaveBeenCalled()
    expect(releaseReview).not.toHaveBeenCalled()
  })
})

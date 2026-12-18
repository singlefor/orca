import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotPackageV1Schema } from '../../../shared/bots/bot-package'
import { BOT_SHARE_RECEIVE_ERRORS } from '../../../shared/bots/bot-share-received'
import { makeTestBot } from '../bot.test-fixture'
import { localBotHomeFilesystem } from '../bot-home'
import { writeBotPackageArchive } from './bot-package-archive'
import { createBotFromShare } from './bot-share-create'
import type { BotShareClient } from './bot-share-client'
import {
  prepareRecipientContent,
  type BotRecipientContent,
  type BotShareSource
} from './bot-share-recipient'
import { reviewedBotRecipient } from './bot-share-reviewed'
import { BotShareReviews } from './bot-share-reviews'
import { reviewBotFile } from './bot-file-transfer'
import { botShareCreateDeps } from '../../runtime/rpc/methods/bots-share-create-deps'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-bot-create-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const packageValue = BotPackageV1Schema.parse({
  schemaVersion: 1,
  name: 'Release notes',
  purpose: 'Writes release notes.',
  agentHint: 'claude',
  skills: [{ name: 'changelog' }],
  tools: [
    {
      id: 't1',
      name: 'Issues',
      url: 'https://issues.example.com/mcp',
      headerNames: ['Authorization']
    }
  ],
  connectors: [],
  schedules: [
    {
      id: 's1',
      name: 'Weekly digest',
      prompt: 'Post the release digest.',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9',
      results: 'chat'
    }
  ],
  eventSuggestions: [],
  memory: [],
  setupNote: 'Connect Issues before the first digest.'
})

async function archiveFile(): Promise<string> {
  const content = join(root, 'package-content')
  await mkdir(join(content, 'dev.orca.bot-sharing'), { recursive: true })
  await mkdir(join(content, 'skills/changelog'), { recursive: true })
  await writeFile(join(content, 'dev.orca.bot-sharing/bot.json'), JSON.stringify(packageValue))
  await writeFile(join(content, 'SOUL.md'), '# Release notes\nOriginal reviewed words.\n')
  await writeFile(
    join(content, 'skills/changelog/SKILL.md'),
    '---\nname: changelog\ndescription: Release note style\n---\nKeep it short.\n'
  )
  const archivePath = join(root, 'release-notes.orca-bot')
  await writeBotPackageArchive({
    contentDirectory: content,
    archivePath,
    packageId: 'pkg-file',
    versionId: 'ver-file',
    name: 'bot-release-notes',
    displayName: 'Release notes',
    description: 'Writes release notes.'
  })
  return archivePath
}

function fileDeps(
  recipient: BotRecipientContent,
  options: {
    release: (reviewId: string) => void | Promise<void>
    createPausedSchedule?: (bot: ReturnType<typeof makeTestBot>, schedule: unknown) => Promise<void>
  }
) {
  const created = makeTestBot({
    id: 'new-bot',
    name: 'Release notes',
    folder: 'release-notes',
    folderWorkspaceId: 'w1',
    hostId: 'local'
  })
  const create = vi.fn(async (_params: unknown, _origin?: unknown) => created)
  const remove = vi.fn(async ({ botId }: { botId: string; deleteFolder?: boolean }) => {
    if (botId === created.id) {
      await rm(join(root, created.folder), { recursive: true, force: true })
    }
    return { deleted: true }
  })
  const deps = {
    bots: { create, delete: remove, setAvatarImage: vi.fn(async (_id: string) => created) },
    filesystem: localBotHomeFilesystem,
    botsRoot: () => root,
    createPausedSchedule: options.createPausedSchedule ?? vi.fn(async () => {}),
    reviewed: async () => recipient,
    release: options.release
  }
  return { deps, create, remove }
}

describe('createBotFromShare from a local file', () => {
  it('creates a new local bot from the reviewed snapshot, paused schedules, and releases only on success', async () => {
    const archivePath = await archiveFile()
    const reviews = new BotShareReviews()
    const review = await reviewBotFile({ archivePath, reviews })
    // Replacing the chosen file later must not change what Create writes.
    await writeFile(archivePath, 'replaced after review')
    const active = reviews.get(review.reviewId)!
    const resolveShare = vi.fn(async () => {
      throw new Error('File origin must not ask the cloud about a source.')
    })
    const client = { resolveShare } as unknown as BotShareClient
    const schedule = vi.fn(async (_bot: unknown, _schedule: unknown) => {})
    const { deps, create } = fileDeps(active, {
      release: (id) => {
        reviews.delete(id)
      },
      createPausedSchedule: schedule
    })
    deps.reviewed = () => reviewedBotRecipient(reviews, client, review.reviewId)

    const made = await createBotFromShare(deps, {
      name: 'Release notes',
      agent: 'claude',
      fromShare: { reviewId: review.reviewId, toolIds: ['t1'] }
    })

    expect(made.id).toBe('new-bot')
    expect(resolveShare).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Release notes', agent: 'claude' }),
      { fromLocalFile: true }
    )
    expect(create.mock.calls[0]?.[1]).not.toHaveProperty('sharedFrom')
    const home = join(root, 'release-notes')
    expect(await readFile(join(home, 'SOUL.md'), 'utf8')).toBe(
      '# Release notes\nOriginal reviewed words.\n'
    )
    expect(await readFile(join(home, 'skills/changelog/SKILL.md'), 'utf8')).toContain(
      'Keep it short.'
    )
    expect(await readFile(join(home, 'import/shared-setup.json'), 'utf8')).toContain(
      'Connect Issues before the first digest.'
    )
    const tools = await readFile(join(home, '.orca/bot-tools.json'), 'utf8')
    expect(tools).toContain('Issues')
    expect(tools).not.toContain('Authorization')
    expect(tools).not.toContain('top-secret')
    expect(schedule).toHaveBeenCalledOnce()
    expect(schedule.mock.calls[0]?.[1]).toMatchObject({
      name: 'Weekly digest',
      prompt: 'Post the release digest.'
    })
    expect(reviews.get(review.reviewId)).toBeNull()
  })

  it('deletes only the partial bot on failure, keeps the review retryable, and preserves other files', async () => {
    const archivePath = await archiveFile()
    const reviews = new BotShareReviews()
    const review = await reviewBotFile({ archivePath, reviews })
    const active = reviews.get(review.reviewId)!
    const existingBot = join(root, 'existing-bot')
    await mkdir(existingBot, { recursive: true })
    await writeFile(join(existingBot, 'SOUL.md'), 'keep me')
    const userFile = join(root, 'my-backup.orca-bot')
    await writeFile(userFile, 'original user file')

    let attempts = 0
    const schedule = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) {
        throw new Error('schedule write failed')
      }
    })
    const { deps, remove } = fileDeps(active, {
      release: (id) => {
        reviews.delete(id)
      },
      createPausedSchedule: schedule
    })

    await expect(
      createBotFromShare(deps, {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: review.reviewId, toolIds: [] }
      })
    ).rejects.toThrow('schedule write failed')
    expect(remove).toHaveBeenCalledWith({ botId: 'new-bot', deleteFolder: true })
    await expect(access(join(root, 'release-notes'))).rejects.toThrow()
    expect(await readFile(join(existingBot, 'SOUL.md'), 'utf8')).toBe('keep me')
    expect(await readFile(userFile, 'utf8')).toBe('original user file')
    expect(reviews.get(review.reviewId)).not.toBeNull()

    await expect(
      createBotFromShare(deps, {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: review.reviewId, toolIds: [] }
      })
    ).resolves.toMatchObject({ id: 'new-bot' })
    expect(reviews.get(review.reviewId)).toBeNull()
  })

  it('creates nothing when the review expired or was discarded', async () => {
    const archivePath = await archiveFile()
    const reviews = new BotShareReviews()
    const review = await reviewBotFile({ archivePath, reviews })
    const active = reviews.get(review.reviewId)!
    const { deps, create, remove } = fileDeps(active, {
      release: (id) => {
        reviews.delete(id)
      }
    })
    deps.reviewed = () => reviewedBotRecipient(reviews, {} as BotShareClient, review.reviewId)
    await expect(
      createBotFromShare(deps, {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: review.reviewId, toolIds: [] }
      })
    ).resolves.toMatchObject({ id: 'new-bot' })
    create.mockClear()
    remove.mockClear()
    await expect(
      createBotFromShare(deps, {
        name: 'Release notes',
        agent: 'claude',
        fromShare: { reviewId: review.reviewId, toolIds: [] }
      })
    ).rejects.toThrow(BOT_SHARE_RECEIVE_ERRORS.expired)
    expect(create).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('reviewedBotRecipient source behavior', () => {
  function recipientFor(source: BotShareSource): BotRecipientContent {
    return prepareRecipientContent(
      Object.freeze({
        bot: packageValue,
        files: Object.freeze([Object.freeze({ path: 'SOUL.md', text: '# Soul\n' })]),
        avatarBase64: null,
        notIncluded: Object.freeze([]),
        flags: Object.freeze([])
      }),
      source,
      []
    )
  }

  const linkSource: BotShareSource = {
    origin: 'link',
    shareId: 'share-1',
    packageId: 'pkg',
    versionId: 'ver',
    archiveSha256: 'archive',
    packageDigest: 'digest',
    publisher: 'Alice',
    publishedAt: '2026-01-01T00:00:00.000Z'
  }

  it('never calls the cloud for a file review', async () => {
    const reviews = new BotShareReviews()
    const file = reviews.put(
      recipientFor({
        ...linkSource,
        origin: 'file',
        shareId: null,
        publisher: null
      })
    )
    const resolveShare = vi.fn()
    const client = { resolveShare } as unknown as BotShareClient
    await expect(reviewedBotRecipient(reviews, client, file)).resolves.toMatchObject({
      source: { origin: 'file' }
    })
    expect(resolveShare).not.toHaveBeenCalled()
  })

  it('rechecks a cloud link and refuses moved, stopped or newer versions', async () => {
    const reviews = new BotShareReviews()
    const link = reviews.put(recipientFor(linkSource))
    const same = {
      packageId: 'pkg',
      versionId: 'ver',
      name: 'bot',
      description: '',
      packageDigest: 'digest',
      archiveSha256: 'archive',
      compressedBytes: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      manifest: { displayName: 'Release notes' },
      publisher: { displayName: 'Alice' },
      publishedAt: '2026-01-01T00:00:00.000Z'
    }
    const resolveShare = vi.fn().mockResolvedValueOnce(same)
    const client = { resolveShare } as unknown as BotShareClient
    await expect(reviewedBotRecipient(reviews, client, link)).resolves.toMatchObject({
      source: { origin: 'link', shareId: 'share-1' }
    })
    expect(resolveShare).toHaveBeenCalledWith('share-1', 'ver')

    resolveShare.mockResolvedValueOnce(null)
    await expect(reviewedBotRecipient(reviews, client, link)).rejects.toThrow(
      BOT_SHARE_RECEIVE_ERRORS.stopped
    )
    resolveShare.mockResolvedValueOnce({ moved: true })
    await expect(reviewedBotRecipient(reviews, client, link)).rejects.toThrow(
      BOT_SHARE_RECEIVE_ERRORS.updated
    )
    resolveShare.mockResolvedValueOnce({ ...same, versionId: 'ver-2' })
    await expect(reviewedBotRecipient(reviews, client, link)).rejects.toThrow(
      BOT_SHARE_RECEIVE_ERRORS.updated
    )
  })

  it('link origin still keeps sharedFrom on the created bot', async () => {
    const linkRecipient = recipientFor(linkSource)
    const { deps, create } = fileDeps(linkRecipient, { release: vi.fn() })
    const resolveShare = vi.fn(async () => ({
      packageId: 'pkg',
      versionId: 'ver',
      name: 'bot',
      description: '',
      packageDigest: 'digest',
      archiveSha256: 'archive',
      compressedBytes: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      manifest: { displayName: 'Release notes' },
      publisher: { displayName: 'Alice' },
      publishedAt: '2026-01-01T00:00:00.000Z'
    }))
    const reviews = new BotShareReviews()
    const id = reviews.put(linkRecipient)
    deps.reviewed = () =>
      reviewedBotRecipient(reviews, { resolveShare } as unknown as BotShareClient, id)
    await createBotFromShare(deps, {
      name: 'Release notes',
      agent: 'claude',
      fromShare: { reviewId: id, toolIds: [] }
    })
    expect(resolveShare).toHaveBeenCalledWith('share-1', 'ver')
    expect(create.mock.calls[0]?.[1]).toEqual({
      sharedFrom: {
        shareId: 'share-1',
        packageId: 'pkg',
        versionId: 'ver',
        sharedBy: 'Alice',
        sharedAt: '2026-01-01T00:00:00.000Z'
      }
    })
  })
})

describe('botShareCreateDeps schedule wiring', () => {
  it('creates every imported schedule with enabled: false', async () => {
    const createAutomation = vi.fn(async (_input: unknown) => ({}))
    const runtime = {
      bots: {},
      botShares: async () => ({ reviewed: vi.fn(), releaseReview: vi.fn() }),
      createAutomation
    }
    const deps = botShareCreateDeps(runtime as never)
    const bot = makeTestBot({ id: 'new-bot', agent: 'claude' })
    await deps.createPausedSchedule(bot, {
      name: 'Weekly digest',
      prompt: 'Post the release digest.',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9'
    })
    expect(createAutomation).toHaveBeenCalledOnce()
    expect(createAutomation.mock.calls[0]?.[0]).toMatchObject({
      name: 'Weekly digest',
      enabled: false,
      bot: { botId: 'new-bot', runsIn: 'new', resultsTo: 'chat' }
    })
  })
})

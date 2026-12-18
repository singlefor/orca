import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_PACKAGE_NEWER_ERROR } from '../../../shared/bots/bot-package'
import type { Bot } from '../../../shared/bot-types'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import { BOT_SHARE_RECEIVE_ERRORS } from '../../../shared/bots/bot-share-received'
import { writeSkillTarGzip } from '../../skills/package-archive/skill-package-tar'
import { makeTestBot } from '../bot.test-fixture'
import { useBotToolCredentialsRoot } from '../bot-tool-credentials'
import { BotFileExportGate, saveReviewedBotFile } from './bot-file-transfer'
import { BotShareCandidates } from './bot-package-export'
import type { BotShareSelection } from './bot-package-manifest'
import { writeBotPackageArchive } from './bot-package-archive'
import { BOT_TRANSPORT_MANIFEST_PATH } from './bot-package-transport'
import { BotShareClient } from './bot-share-client'
import { recipientPlan } from './bot-share-receive'
import { BotShareReviews, BOT_SHARE_REVIEW_TTL_MS } from './bot-share-reviews'
import { BotShareService } from './bot-share-service'
import { readBotShareable } from './bot-share-sources'

let root: string

const syntheticSlackWebhook = () =>
  [
    'https://hooks.slack.com',
    'services',
    'T00000000',
    'B00000000',
    'XXXXXXXXXXXXXXXXXXXXXXXX'
  ].join('/')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orca-bot-file-test-'))
  useBotToolCredentialsRoot(join(root, 'credentials'))
})

afterEach(async () => {
  useBotToolCredentialsRoot(null)
  await rm(root, { recursive: true, force: true })
})

const fileSelection = (overrides: Partial<BotShareSelection> = {}): BotShareSelection => ({
  skills: ['changelog'],
  tools: [],
  schedules: [],
  eventSuggestions: [],
  memory: [],
  ...overrides
})

async function fixture(options: { soul?: string } = {}) {
  const bot = makeTestBot({
    id: '3f2b6c1e-8d4a-4b7e-9c1f-5a6d7e8f9a0b',
    name: 'Release notes',
    agent: 'claude',
    hostId: 'local'
  })
  const home = join(root, 'home')
  await mkdir(join(home, '.claude/skills/changelog'), { recursive: true })
  await mkdir(join(home, '.claude/skills/private-draft'), { recursive: true })
  await mkdir(join(home, '.orca'), { recursive: true })
  await writeFile(
    join(home, 'SOUL.md'),
    options.soul ??
      '# Release notes\nSee /Users/alice/notes and https://example.com/docs for the runbook.\n'
  )
  await writeFile(
    join(home, '.claude/skills/changelog/SKILL.md'),
    '---\nname: changelog\ndescription: Release note style\n---\nKeep it short.\n'
  )
  await writeFile(
    join(home, '.claude/skills/private-draft/SKILL.md'),
    '---\nname: private-draft\ndescription: Not selected\n---\nPrivate draft.\n'
  )
  await writeFile(
    join(home, '.orca/bot-tools.json'),
    JSON.stringify({
      servers: [
        {
          name: 'Issues',
          url: 'https://issues.example.com/mcp',
          headers: { Authorization: 'Bearer top-secret-header-value' }
        },
        { name: 'Unused-tool', url: 'https://unused.example.com/mcp' }
      ]
    })
  )
  const shareable = await readBotShareable({ bot, home, automations: [] })
  shareable.schedules.push(
    {
      automationId: 'auto-1',
      id: 's1',
      name: 'Weekly digest',
      prompt: 'Post the release digest.',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9',
      results: 'chat'
    },
    {
      automationId: 'auto-2',
      id: 's2',
      name: 'Unselected sweep',
      prompt: 'Do not include this.',
      rrule: 'FREQ=DAILY;BYHOUR=10',
      results: 'chat'
    }
  )
  const projectSkill = join(root, 'project-skills/project-secret')
  await mkdir(projectSkill, { recursive: true })
  await writeFile(
    join(projectSkill, 'SKILL.md'),
    '---\nname: project-secret\ndescription: Project only\n---\nProject-only text.\n'
  )
  shareable.skills.push({
    name: 'project-secret',
    description: 'Project only',
    directory: await realpath(projectSkill),
    homePath: null
  })

  let clock = 1_000
  const client = new BotShareClient({
    auth: async () => {
      throw new Error('Local files must not ask for cloud authentication.')
    }
  })
  const findPackageId = vi
    .spyOn(client, 'findPackageId')
    .mockRejectedValue(new Error('Local files must not call findPackageId.'))
  const resolveShare = vi
    .spyOn(client, 'resolveShare')
    .mockRejectedValue(new Error('Local files must not call resolveShare.'))
  const candidates = new BotShareCandidates(join(root, 'candidates'), () => clock)
  const reviews = new BotShareReviews(() => clock)
  const service = new BotShareService({
    client,
    candidates,
    reviews,
    readShareable: async () => shareable
  })
  return {
    bot,
    home,
    shareable,
    service,
    candidates,
    reviews,
    findPackageId,
    resolveShare,
    advanceClock: (ms: number) => {
      clock += ms
    }
  }
}

describe('local Bot files', () => {
  it('round-trips the explicit Bot-owned selection, tool metadata and paused schedules without cloud state', async () => {
    const { bot, home, service, candidates, findPackageId, resolveShare } = await fixture()
    const prepared = await service.prepare(
      bot,
      fileSelection({
        skills: ['changelog'],
        tools: ['Issues'],
        schedules: ['auto-1']
      }),
      {
        fileExport: true,
        localOnly: true,
        setupNote: 'Connect Issues before the first digest.'
      }
    )
    expect(findPackageId).not.toHaveBeenCalled()
    const candidate = prepared.candidate
    expect(prepared.selection).toEqual({
      skills: ['changelog'],
      tools: ['Issues'],
      schedules: ['auto-1'],
      eventSuggestions: [],
      memory: []
    })
    expect(candidate.bot.skills).toEqual([{ name: 'changelog' }])
    expect(candidate.available.skills.map((skill) => skill.name)).not.toContain('project-secret')
    expect(candidate.bot.tools).toEqual([
      {
        id: 't1',
        name: 'Issues',
        url: 'https://issues.example.com/mcp',
        headerNames: ['Authorization']
      }
    ])
    expect(candidate.bot.schedules.map((schedule) => schedule.name)).toEqual(['Weekly digest'])

    const target = join(root, 'release-notes.orca-bot')
    await service.saveFile(bot, candidate.candidateId, candidate.bot.setupNote ?? '', target)
    const review = await service.reviewFile(target)
    const recipient = await service.reviewed(review.reviewId)

    expect(review).toMatchObject({ origin: 'file', shareId: null, publisher: null })
    expect(review.bot).toEqual(candidate.bot)
    expect(review.bot.tools).toEqual(candidate.bot.tools)
    expect(review.bot.schedules).toEqual(candidate.bot.schedules)
    expect(review.bot.memory).toEqual([])
    expect(review.files.map((file) => file.path)).toEqual([
      'MEMORY.md',
      'SOUL.md',
      'skills/changelog/SKILL.md'
    ])
    expect(recipient.bot).toEqual(candidate.bot)
    expect(recipient.bot.setupNote).toBe('Connect Issues before the first digest.')
    const soul = recipient.files.find((file) => file.path === 'SOUL.md')
    expect(soul?.text).toBe(
      '# Release notes\nSee /Users/alice/notes and https://example.com/docs for the runbook.\n'
    )
    expect(JSON.stringify(recipient)).not.toContain(home)
    expect(JSON.stringify(review)).not.toContain('top-secret-header-value')
    expect(JSON.stringify(recipient)).not.toContain('Unused-tool')
    expect(JSON.stringify(recipient)).not.toContain('Unselected sweep')
    const plan = recipientPlan(recipient, { agent: 'claude', toolIds: ['t1'] })
    expect(plan.tools).toEqual(candidate.bot.tools)
    expect(plan.schedules).toEqual([
      {
        ...candidate.bot.schedules[0],
        enabled: false
      }
    ])
    expect(resolveShare).not.toHaveBeenCalled()
    await expect(access(target)).resolves.toBeUndefined()
    expect(candidates.get(candidate.candidateId)?.fileExport).toBe(true)
  })

  it('requires explicit lists, excludes unselected skills and never leaks project skills', async () => {
    const { bot, service } = await fixture()
    await expect(service.prepare(bot, {}, { fileExport: true, localOnly: true })).rejects.toThrow(
      'bot-file-selection-required:skills'
    )

    const empty = await service.prepare(bot, fileSelection({ skills: [] }), {
      fileExport: true,
      localOnly: true
    })
    expect(empty.candidate.bot.skills).toEqual([])
    const emptyTarget = join(root, 'no-skills.orca-bot')
    await service.saveFile(bot, empty.candidate.candidateId, '', emptyTarget)
    const emptyReview = await service.reviewFile(emptyTarget)
    expect(emptyReview.files.map((file) => file.path)).not.toContain('skills/changelog/SKILL.md')
    expect(emptyReview.files.map((file) => file.path)).not.toContain(
      'skills/private-draft/SKILL.md'
    )
    expect(emptyReview.files.map((file) => file.path)).not.toContain(
      'skills/project-secret/SKILL.md'
    )

    // A project-discovered skill can never enter a Bot file; it refuses rather than dropping it, so
    // the saved archive can never differ from the reviewed preview.
    await expect(
      service.prepare(bot, fileSelection({ skills: ['changelog', 'project-secret'] }), {
        fileExport: true,
        localOnly: true
      })
    ).rejects.toThrow(BOT_SHARE_ERRORS.prepareAgain)
    const own = await service.prepare(bot, fileSelection({ skills: ['changelog'] }), {
      fileExport: true,
      localOnly: true
    })
    expect(own.candidate.bot.skills).toEqual([{ name: 'changelog' }])
    const ownTarget = join(root, 'own-only.orca-bot')
    await service.saveFile(bot, own.candidate.candidateId, '', ownTarget)
    const ownReview = await service.reviewFile(ownTarget)
    expect(ownReview.files.map((file) => file.path)).toEqual([
      'MEMORY.md',
      'SOUL.md',
      'skills/changelog/SKILL.md'
    ])

    // A cloud candidate on the same bot still keeps the cloud default (all listed skills, project
    // skills included) and cannot be turned into a local file write.
    const cloud = await service.prepare(bot, {}, { localOnly: true })
    expect(cloud.candidate.bot.skills.map((skill) => skill.name).sort()).toEqual([
      'changelog',
      'private-draft',
      'project-secret'
    ])
    const target = join(root, 'cloud-candidate.orca-bot')
    await expect(service.saveFile(bot, cloud.candidate.candidateId, '', target)).rejects.toThrow(
      BOT_SHARE_ERRORS.prepareAgain
    )
    await expect(access(target)).rejects.toThrow()
  })

  it('refuses non-local bots for local file preparation and writing', async () => {
    const { bot, service } = await fixture()
    const remote = { ...bot, hostId: 'ssh:build' } as unknown as Bot
    await expect(
      service.prepare(remote, fileSelection(), { fileExport: true, localOnly: true })
    ).rejects.toThrow('bot-file-local-only')

    const local = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    const target = join(root, 'remote.orca-bot')
    await expect(service.saveFile(remote, local.candidate.candidateId, '', target)).rejects.toThrow(
      'bot-file-local-only'
    )
    await expect(access(target)).rejects.toThrow()
  })

  it('blocks strict secret lines, webhook paths and note secrets before writing a file', async () => {
    for (const line of [
      'DATABASE_PASSWORD=canary-env',
      syntheticSlackWebhook(),
      'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz012345'
    ]) {
      const { bot, service } = await fixture({ soul: `# Notes\n${line}\n` })
      const prepared = await service.prepare(bot, fileSelection(), {
        fileExport: true,
        localOnly: true
      })
      expect(prepared.candidate.blocked, line).toBe(true)
      const target = join(root, 'blocked.orca-bot')
      await expect(
        service.saveFile(bot, prepared.candidate.candidateId, '', target)
      ).rejects.toThrow(BOT_SHARE_ERRORS.blocked)
      await expect(access(target)).rejects.toThrow()
    }

    const { bot, service } = await fixture()
    const secretNote = 'DATABASE_PASSWORD=canary-env'
    const noted = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true,
      setupNote: secretNote
    })
    expect(noted.candidate.blocked).toBe(true)
    expect(noted.candidate.flags.every((flag) => flag.where === 'bot.json#setupNote')).toBe(true)
    const target = join(root, 'note-secret.orca-bot')
    await expect(
      service.saveFile(bot, noted.candidate.candidateId, secretNote, target)
    ).rejects.toThrow(BOT_SHARE_ERRORS.noteSecret)
    await expect(access(target)).rejects.toThrow()

    const clean = await service.prepare(bot, fileSelection(), { fileExport: true, localOnly: true })
    await expect(
      service.saveFile(bot, clean.candidate.candidateId, secretNote, target)
    ).rejects.toThrow(BOT_SHARE_ERRORS.noteSecret)
    await expect(access(target)).rejects.toThrow()
  })

  it('keeps normal prose, links and user-written local paths as written', async () => {
    const { bot, service } = await fixture({
      soul: '# Notes\nKeep /Users/alice/notes and ~/Documents/plan.md; docs at https://example.com/docs.\n'
    })
    const prepared = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    expect(prepared.candidate.blocked).toBe(false)
    const target = join(root, 'normal-text.orca-bot')
    await service.saveFile(bot, prepared.candidate.candidateId, '', target)
    const review = await service.reviewFile(target)
    expect(review.files.find((file) => file.path === 'SOUL.md')?.text).toBe(
      '# Notes\nKeep /Users/alice/notes and ~/Documents/plan.md; docs at https://example.com/docs.\n'
    )
    expect(review.flags.some((flag) => flag.kind === 'secret')).toBe(false)
  })

  it('keeps the reviewed snapshot when the original file is replaced, and expires after 30 minutes', async () => {
    const { bot, service, advanceClock } = await fixture()
    const prepared = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    const target = join(root, 'snapshot.orca-bot')
    await service.saveFile(bot, prepared.candidate.candidateId, '', target)
    const before = await readFile(target)
    const review = await service.reviewFile(target)
    const reviewed = await service.reviewed(review.reviewId)

    await writeFile(target, Buffer.from('replaced with different bytes'))
    const afterReplace = await service.reviewed(review.reviewId)
    expect(afterReplace).toEqual(reviewed)

    advanceClock(BOT_SHARE_REVIEW_TTL_MS + 1)
    await expect(service.reviewed(review.reviewId)).rejects.toThrow(
      BOT_SHARE_RECEIVE_ERRORS.expired
    )
    const secondTarget = join(root, 'expired-candidate.orca-bot')
    await expect(
      service.saveFile(bot, prepared.candidate.candidateId, '', secondTarget)
    ).rejects.toThrow(BOT_SHARE_ERRORS.expired)
    await expect(access(secondTarget)).rejects.toThrow()
    await writeFile(target, before)
    const fresh = await service.reviewFile(target)
    expect(fresh.reviewId).not.toBe(review.reviewId)
  })

  it('rejects damaged archives as invalid', async () => {
    const { bot, service } = await fixture()
    const prepared = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    const valid = join(root, 'valid.orca-bot')
    await service.saveFile(bot, prepared.candidate.candidateId, '', valid)
    const bytes = await readFile(valid)
    const badChecksum = Buffer.from(bytes)
    badChecksum.writeUInt8((badChecksum.at(-6) ?? 0) ^ 0xff, badChecksum.length - 6)
    const cases: [string, Buffer][] = [
      ['empty', Buffer.alloc(0)],
      ['not-gzip', Buffer.from('not an orca bot file')],
      ['truncated', bytes.subarray(0, -4)],
      ['bad-checksum', badChecksum]
    ]
    for (const [name, content] of cases) {
      const path = join(root, `${name}.orca-bot`)
      await writeFile(path, content)
      await expect(service.reviewFile(path), name).rejects.toThrow('bot-package-invalid')
    }
  })

  it('rejects strict secret text on import without keeping a review', async () => {
    const { service, reviews } = await fixture()
    let sequence = 0
    const writeArchive = async (soul: string, setupNote?: string): Promise<string> => {
      sequence += 1
      const content = join(root, `import-content-${sequence}`)
      await mkdir(join(content, 'dev.orca.bot-sharing'), { recursive: true })
      await writeFile(
        join(content, 'dev.orca.bot-sharing/bot.json'),
        JSON.stringify({
          schemaVersion: 1,
          name: 'Imported notes',
          purpose: '',
          agentHint: 'claude',
          skills: [],
          tools: [],
          connectors: [],
          schedules: [],
          eventSuggestions: [],
          memory: [],
          ...(setupNote ? { setupNote } : {})
        })
      )
      await writeFile(join(content, 'SOUL.md'), soul)
      const archivePath = join(root, `secret-${sequence}.orca-bot`)
      await writeBotPackageArchive({
        contentDirectory: content,
        archivePath,
        packageId: 'pkg-secret',
        versionId: 'ver-secret',
        name: 'bot-secret',
        displayName: 'Imported notes',
        description: ''
      })
      return archivePath
    }

    for (const archivePath of [
      await writeArchive('# Notes\nDATABASE_PASSWORD=canary-env\n'),
      await writeArchive('# Notes\n', 'DATABASE_PASSWORD=canary-env')
    ]) {
      await expect(service.reviewFile(archivePath)).rejects.toThrow('bot-file-secret')
    }
    expect(reviews.size).toBe(0)
  })

  it('maps future transport envelopes to the newer-version error and keeps no review', async () => {
    const { service, reviews } = await fixture()
    const manifest = Buffer.from(
      JSON.stringify({ schemaVersion: 2, kind: 'bot', name: 'future' }),
      'utf8'
    )
    const archivePath = join(root, 'future-transport.orca-bot')
    await writeSkillTarGzip(archivePath, [
      {
        path: BOT_TRANSPORT_MANIFEST_PATH,
        size: manifest.length,
        executable: false,
        bytes: manifest
      }
    ])
    await expect(service.reviewFile(archivePath)).rejects.toThrow(BOT_PACKAGE_NEWER_ERROR)
    expect(reviews.size).toBe(0)
  })

  it.skipIf(process.platform === 'win32')('never reads a symlinked Bot file', async () => {
    const { bot, service } = await fixture()
    const prepared = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    const valid = join(root, 'valid.orca-bot')
    await service.saveFile(bot, prepared.candidate.candidateId, '', valid)
    const link = join(root, 'link.orca-bot')
    await symlink(valid, link)
    await expect(service.reviewFile(link)).rejects.toThrow('bot-file-invalid')
  })

  it('replaces an existing file atomically and keeps the old file with no temp leftovers on failure', async () => {
    const { bot, service, candidates } = await fixture()
    const prepared = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true
    })
    const target = join(root, 'replace.orca-bot')
    await writeFile(target, 'old file bytes')
    await service.saveFile(bot, prepared.candidate.candidateId, '', target)
    const savedBytes = await readFile(target)
    expect(savedBytes.subarray(0, 2).toString('hex')).toBe('1f8b')
    expect((await readdir(root)).some((name) => name.includes('.tmp'))).toBe(false)

    const candidate = candidates.get(prepared.candidate.candidateId)
    expect(candidate).not.toBeNull()
    const { noted: _noted, ...notedCandidate } = candidate!
    const oldBytes = Buffer.from('previous valid contents')
    await writeFile(target, oldBytes)
    await expect(
      saveReviewedBotFile(
        { ...notedCandidate, archivePath: join(root, 'missing-archive.tar.gz') },
        target
      )
    ).rejects.toThrow()
    expect(await readFile(target)).toEqual(oldBytes)
    expect((await readdir(root)).filter((name) => name.includes('.tmp'))).toEqual([])
    expect((await lstat(target)).isFile()).toBe(true)
  })

  it('bounds concurrent file writes through the export gate', async () => {
    const gate = new BotFileExportGate(2)
    const releases: (() => void)[] = []
    const work = (value: string) => () =>
      new Promise<string>((resolve) => {
        releases.push(() => resolve(value))
      })
    const first = gate.run(work('first'))
    const second = gate.run(work('second'))
    const third = gate.run(work('third'))
    await Promise.resolve()
    expect(gate.activeCount).toBe(2)
    expect(gate.waitingCount).toBe(1)
    releases.shift()?.()
    await expect(first).resolves.toBe('first')
    await Promise.resolve()
    expect(gate.activeCount).toBe(2)
    expect(gate.waitingCount).toBe(0)
    releases.shift()?.()
    await expect(second).resolves.toBe('second')
    await Promise.resolve()
    releases.shift()?.()
    await expect(third).resolves.toBe('third')
    expect(gate.activeCount).toBe(0)
  })

  it('keeps a cloud preview candidate alive while saving a local file from the same preview', async () => {
    const { bot, service, candidates } = await fixture()
    const cloud = await service.prepare(bot, fileSelection(), { localOnly: true })
    const file = await service.prepare(bot, fileSelection(), {
      fileExport: true,
      localOnly: true,
      setupNote: 'Note'
    })
    expect(candidates.get(cloud.candidate.candidateId)).not.toBeNull()
    expect((await candidates.withNote(cloud.candidate.candidateId, ''))?.summary.candidateId).toBe(
      cloud.candidate.candidateId
    )
    await service.saveFile(
      bot,
      file.candidate.candidateId,
      'Note',
      join(root, 'same-preview.orca-bot')
    )
    expect(candidates.get(cloud.candidate.candidateId)).not.toBeNull()

    const cloudAgain = await service.prepare(bot, fileSelection(), { localOnly: true })
    expect(candidates.get(cloud.candidate.candidateId)).toBeNull()
    expect(candidates.get(file.candidate.candidateId)).not.toBeNull()
    expect(candidates.get(cloudAgain.candidate.candidateId)).not.toBeNull()
  })
})

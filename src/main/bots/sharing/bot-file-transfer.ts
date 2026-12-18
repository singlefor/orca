import { randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdtemp, open, rm, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { BotShareCandidateSummary } from '../../../shared/bots/bot-package'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import type { BotShareReview } from '../../../shared/bots/bot-share-received'
import { SKILL_PACKAGE_MAX_COMPRESSED_BYTES } from '../../../shared/skills/packages/skill-package-manifest'
import { renameFileWithWindowsRetryAsync } from '../../../shared/file-write/windows-retry-file-operations'
import { readBotPackageArchive } from './bot-package-archive'
import { buildBotPackageContent } from './bot-package-content'
import { archiveRawFiles } from './bot-package-content-files'
import type { NotedCandidate } from './bot-package-export'
import { prepareRecipientContent, reviewOf } from './bot-share-recipient'
import type { BotShareReviews } from './bot-share-reviews'

/** A reviewed package may leave only after the same secret check used by cloud publishing. */
export function requireShareableCandidate(candidate: NotedCandidate): void {
  const secrets = candidate.content.flags.filter((flag) => flag.kind === 'secret')
  if (secrets.length > 0) {
    const inNote = secrets.every((flag) => flag.where === 'bot.json#setupNote')
    throw new Error(inNote ? BOT_SHARE_ERRORS.noteSecret : BOT_SHARE_ERRORS.blocked)
  }
}

/** A `.orca-bot` write must come from the explicit, Bot-owned candidate, never from a cloud default. */
export function requireLocalFileCandidate(candidate: NotedCandidate): void {
  const { selection } = candidate
  if (
    !candidate.fileExport ||
    !Array.isArray(selection.skills) ||
    !Array.isArray(selection.tools) ||
    !Array.isArray(selection.schedules) ||
    !Array.isArray(selection.eventSuggestions) ||
    !Array.isArray(selection.memory)
  ) {
    throw new Error(BOT_SHARE_ERRORS.prepareAgain)
  }
  for (const skill of candidate.content.bot.skills) {
    if (
      !selection.skills.includes(skill.name) ||
      !candidate.shareable.skills.some(
        (entry) => entry.name === skill.name && entry.homePath !== null
      )
    ) {
      throw new Error(BOT_SHARE_ERRORS.prepareAgain)
    }
  }
}

/** Local Bot files inherit the redaction boundary: a line redaction would drop also blocks export. */
export function requireLocalFileSafe(candidate: NotedCandidate): void {
  if (!candidate.fileExport) {
    throw new Error(BOT_SHARE_ERRORS.prepareAgain)
  }
  // The candidate was scanned strictly once when built (and again only when its note changed);
  // reuse those flags instead of rescanning the whole package before writing it.
  const secrets = candidate.content.flags.filter((flag) => flag.kind === 'secret')
  if (secrets.length > 0) {
    const inNote = secrets.every((flag) => flag.where === 'bot.json#setupNote')
    throw new Error(inNote ? BOT_SHARE_ERRORS.noteSecret : BOT_SHARE_ERRORS.blocked)
  }
}

/** Bounds concurrent writer streams so several 40 MiB exports cannot exhaust file descriptors or RAM. */
export class BotFileExportGate {
  private active = 0
  private readonly waiters: (() => void)[] = []

  constructor(private readonly limit = 2) {}

  get activeCount(): number {
    return this.active
  }

  get waitingCount(): number {
    return this.waiters.length
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.active < this.limit) {
      this.active += 1
    } else {
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
    try {
      return await work()
    } finally {
      const next = this.waiters.shift()
      if (next) {
        next()
      } else {
        this.active -= 1
      }
    }
  }
}

const exportGate = new BotFileExportGate(2)

/** Copies the candidate archive with backpressure into a hidden sibling, then replaces the target
 *  atomically (rename retries on Windows). A failed copy leaves the previous target untouched. */
export async function saveReviewedBotFile(
  candidate: NotedCandidate,
  archivePath: string
): Promise<BotShareCandidateSummary> {
  requireShareableCandidate(candidate)
  requireLocalFileCandidate(candidate)
  requireLocalFileSafe(candidate)
  return exportGate.run(async () => {
    const temporary = join(
      dirname(archivePath),
      `.${basename(archivePath)}.${process.pid}.${randomUUID()}.tmp`
    )
    try {
      await pipeline(
        createReadStream(candidate.archivePath),
        createWriteStream(temporary, { flags: 'wx', mode: 0o600 })
      )
      await renameFileWithWindowsRetryAsync(temporary, archivePath)
      return candidate.summary
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  })
}

const NO_FOLLOW = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0

/** Opens the chosen path once without following links, checks the same descriptor with fstat, and
 *  copies a length-bounded private snapshot. Verification and review only ever read that snapshot. */
async function snapshotChosenFile(archivePath: string, directory: string): Promise<string> {
  const before = await lstat(archivePath).catch(() => null)
  if (
    !before ||
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.size > SKILL_PACKAGE_MAX_COMPRESSED_BYTES
  ) {
    throw new Error('bot-file-invalid')
  }
  let handle: FileHandle
  try {
    handle = await open(archivePath, constants.O_RDONLY | NO_FOLLOW)
  } catch {
    throw new Error('bot-file-invalid')
  }
  try {
    const info = await handle.stat()
    // The path may have been swapped between lstat and open on platforms without O_NOFOLLOW.
    if (
      !info.isFile() ||
      info.size > SKILL_PACKAGE_MAX_COMPRESSED_BYTES ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.size !== before.size
    ) {
      throw new Error('bot-file-invalid')
    }
    const snapshot = join(directory, 'chosen.orca-bot')
    let copied = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        copied += chunk.length
        if (copied > SKILL_PACKAGE_MAX_COMPRESSED_BYTES) {
          callback(new Error('bot-file-invalid'))
          return
        }
        callback(null, chunk)
      }
    })
    await pipeline(
      handle.createReadStream({ autoClose: false }),
      limit,
      createWriteStream(snapshot, { flags: 'wx', mode: 0o600 })
    )
    const after = await handle.stat()
    if (
      copied !== info.size ||
      after.dev !== info.dev ||
      after.ino !== info.ino ||
      after.size !== info.size
    ) {
      throw new Error('bot-file-invalid')
    }
    return snapshot
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** Reads a user-chosen Bot file into one private snapshot and the same review model as a link. The
 *  renderer never supplies archive paths or content; create later uses the stored content even if the
 *  chosen file changes or is replaced. */
export async function reviewBotFile(input: {
  archivePath: string
  temporaryRoot?: string
  reviews: BotShareReviews
}): Promise<BotShareReview> {
  const directory = await mkdtemp(join(input.temporaryRoot ?? tmpdir(), 'bot-file-'))
  try {
    const snapshot = await snapshotChosenFile(input.archivePath, directory)
    const unpacked = join(directory, 'content')
    const read = await readBotPackageArchive({
      archivePath: snapshot,
      destinationDirectory: unpacked
    })
    const content = buildBotPackageContent({
      bot: read.bot,
      files: await archiveRawFiles(unpacked, read.transport),
      strictSecrets: true
    })
    const recipient = prepareRecipientContent(
      content,
      {
        origin: 'file',
        shareId: null,
        packageId: read.transport.packageId,
        versionId: read.transport.versionId,
        archiveSha256: read.archiveSha256,
        packageDigest: read.transport.botDigest,
        publisher: null,
        publishedAt: read.transport.createdAt
      },
      read.droppedKeys
    )
    if (recipient.flags.some((flag) => flag.kind === 'secret')) {
      throw new Error('bot-file-secret')
    }
    return reviewOf(recipient, input.reviews.put(recipient))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

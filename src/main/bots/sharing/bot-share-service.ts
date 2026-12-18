// Sharing a bot by link: one link per bot, found by its package name (`bot-<id>`), so nothing on the
// bot records it. Publish creates or moves that link; Update link moves the link the owner sees and
// never makes a second one; Stop sharing revokes it.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import type { BotShareCandidateSummary, BotSharePartFile } from '../../../shared/bots/bot-package'
import {
  botPackageName,
  botShareStatusOf,
  type BotOwnedShare,
  type BotShareStatus
} from '../../../shared/bots/bot-share-status'
import type { SkillCloudOperation } from '../../../shared/skills/sharing/skill-cloud-contract'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import type { BotShareCandidates, NotedCandidate } from './bot-package-export'
import type { BotShareSelection } from './bot-package-manifest'
import { restoredPicks, savedPicks } from './bot-share-outside-picks'
import type { BotCloudVersion, BotShareClient, BotShareMoved } from './bot-share-client'
import type { BotShareReview } from '../../../shared/bots/bot-share-received'
import {
  classifyBotShareReviewFailure,
  fetchSharedBot,
  reviewFailureLogDetail,
  unpackFetchedSharedBot,
  type BotShareDownloadPolicy,
  type BotShareFetchStep,
  type FetchedSharedBot
} from './bot-share-receive'
import { reviewOf, type BotRecipientContent } from './bot-share-recipient'
import { BotShareReviews } from './bot-share-reviews'
import { listedShareOwner } from './bot-share-stop'
import { botSharePartFiles } from './bot-share-part-view'
import { BotShareSkillReads, type BotShareSkillsRead } from './bot-share-skill-reads'
import type { BotShareable } from './bot-share-sources'
import type { BotSharePicksStore } from './bot-share-picks-store'
import { requireShareableCandidate, reviewBotFile, saveReviewedBotFile } from './bot-file-transfer'
import { reviewedBotRecipient } from './bot-share-reviewed'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { explicitFileSelection } from './bot-file-selection'
import { BotSharePinnedVersions } from './bot-share-pinned-versions'
import type { BotSharePrepared, BotSharePublished } from './bot-share-service-types'

export class BotShareService {
  private readonly reviews: BotShareReviews
  private readonly pinnedVersions = new BotSharePinnedVersions()
  /** The skills each open Share dialog listed, so its picks don't walk every skill folder again. */
  private readonly skillReads = new BotShareSkillReads()

  constructor(
    private readonly deps: {
      client: BotShareClient
      candidates: BotShareCandidates
      /** With a dialog's `session` and `reuseSkills`, the skills as that dialog last listed them. */
      readShareable: (bot: Bot, skills?: BotShareSkillsRead) => Promise<BotShareable>
      /** Each bot's last published picks; absent in tests that don't publish. */
      picks?: BotSharePicksStore
      /** Where a received bot downloads; absent where nothing is received (tests of sharing). */
      download?: BotShareDownloadPolicy
      /** Review cache, injectable for budget and lifecycle tests. */
      reviews?: BotShareReviews
    }
  ) {
    this.reviews = deps.reviews ?? new BotShareReviews()
  }

  /** The candidate the owner reviews. A local preview uses a temporary package id until publish. With
   *  `last`, it is built from the picks and note the bot was last published with, when there are any.
   *  With the dialog's `session` and `reuseSkills` (a pick), the skills are listed as it last listed them. */
  async prepare(
    bot: Bot,
    selection: BotShareSelection,
    options: {
      setupNote?: string
      last?: boolean
      localOnly?: boolean
      /** Build the local-file candidate: Bot-owned explicit skills only, strict secret scan. */
      fileExport?: boolean
    } & BotShareSkillsRead = {}
  ): Promise<BotSharePrepared> {
    // Placed before any await, so the dialog's builds replace each other in the order they were asked
    // for, and an older build's candidate never replaces a newer one's.
    return this.skillReads.placed(bot.id, options, async (skills) => {
      const fileExport = options.fileExport === true
      if (fileExport && bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
        throw new Error('bot-file-local-only')
      }
      // A file candidate never reads cloud picks or asks the cloud for a package id; those belong
      // to link sharing, and a local export cannot depend on cloud state.
      const saved =
        !fileExport && options.last
          ? ((await this.deps.picks?.get(bot.id)) ?? undefined)
          : undefined
      const found =
        fileExport || options.localOnly
          ? null
          : await this.deps.client.findPackageId(botPackageName(bot.id))
      const base = await this.deps.readShareable(bot, skills)
      const shareable = fileExport
        ? { ...base, skills: base.skills.filter((skill) => skill.homePath !== null) }
        : base
      const last = saved && restoredPicks(saved, shareable)
      const chosen = last?.selection ?? selection
      const localSelection = fileExport ? explicitFileSelection(chosen, shareable) : chosen
      const candidate = await this.deps.candidates.prepare({
        bot,
        shareable,
        selection: localSelection,
        fileExport,
        setupNote: fileExport ? options.setupNote : (last?.setupNote ?? options.setupNote),
        packageId: (found?.status === 'ok' && found.value) || randomUUID(),
        place: skills.build
      })
      return {
        candidate,
        ...(fileExport ? { selection: localSelection } : last ? { last } : {})
      }
    })
  }

  /** The exact text of one part of the bot, as the candidate was built from it. */
  view(bot: Bot, candidateId: string, part: string): Promise<BotSharePartFile[]> {
    const candidate = this.deps.candidates.get(candidateId)
    if (!candidate || candidate.botId !== bot.id) {
      throw new Error(BOT_SHARE_ERRORS.expired)
    }
    return botSharePartFiles(candidate.shareable, part, candidate)
  }

  /** A link's version, unpacked: the one it serves now, or `versionId` exactly. */
  fetch(
    shareId: string,
    versionId?: string,
    onStep?: (step: BotShareFetchStep) => void
  ): Promise<FetchedSharedBot | BotShareMoved | null> {
    if (!this.deps.download) {
      throw new Error('Receiving a bot needs the Orca desktop app.')
    }
    return fetchSharedBot(this.deps.client, this.deps.download, shareId, versionId, onStep)
  }

  /** What a link shares now, or exactly `versionId` (a copy's original), as Create would write it,
   *  kept here under the review's id. Null when the link was stopped or has moved past `versionId`. */
  async review(shareId: string, versionId?: string): Promise<BotShareReview | null> {
    let step: BotShareFetchStep = 'resolve'
    try {
      const fetched = await this.fetch(shareId, versionId, (next) => {
        step = next
      })
      if (!fetched || 'moved' in fetched) {
        return null
      }
      const recipient = await unpackFetchedSharedBot(shareId, fetched)
      return reviewOf(recipient, this.reviews.put(recipient))
    } catch (error) {
      console.warn(`[bot-share] review failed (${reviewFailureLogDetail(step, error)})`)
      throw classifyBotShareReviewFailure(error)
    }
  }

  /** Reads a user-chosen Bot file once into the same review model as a link. The renderer never supplies
   *  archive paths or content; create later uses the stored copy even if the chosen file changes. */
  async reviewFile(archivePath: string): Promise<BotShareReview> {
    return reviewBotFile({
      archivePath,
      temporaryRoot: this.deps.download?.temporaryRoot,
      reviews: this.reviews
    })
  }

  /** Saves the exact candidate and note the owner confirmed, without a cloud operation. */
  async saveFile(
    bot: Bot,
    reviewedId: string,
    note: string,
    archivePath: string
  ): Promise<BotShareCandidateSummary> {
    if (bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
      throw new Error('bot-file-local-only')
    }
    const candidate = await this.noted(bot, reviewedId, note)
    if (!candidate.fileExport) {
      throw new Error(BOT_SHARE_ERRORS.prepareAgain)
    }
    return saveReviewedBotFile(candidate, archivePath)
  }

  /** Releases a review after Create succeeds, or when the owner closes or abandons the flow. */
  releaseReview(reviewId: string): boolean {
    return this.reviews.delete(reviewId)
  }

  /** A review's content for Create, once the link is checked to still serve its version. */
  reviewed(reviewId: string): Promise<BotRecipientContent> {
    return reviewedBotRecipient(this.reviews, this.deps.client, reviewId)
  }

  /** Every live link the owner has made for bots. A link whose bot isn't among `localBots` carries the bot's name as the link serves it, read
   *  live; its package name stands in when that read fails. With `botId`, that bot's link (on any
   *  computer) also carries when its version was published and its digest. */
  async list(
    localBots: readonly Bot[],
    botId?: string
  ): Promise<SkillCloudOperation<BotOwnedShare[]>> {
    const shares = await this.deps.client.listShares()
    if (shares.status !== 'ok') {
      return shares
    }
    const local = new Set(localBots.map((bot) => botPackageName(bot.id)))
    const value = await Promise.all(
      shares.value.map(async (share) => {
        if (botId && share.name === botPackageName(botId)) {
          const pinned =
            share.canonical && share.pinnedVersionId
              ? await this.pinnedVersions.pinned(this.deps.client, share.id, share.pinnedVersionId)
              : {}
          return local.has(share.name)
            ? { ...share, ...pinned }
            : {
                ...share,
                ...pinned,
                ...(await this.pinnedVersions.named(this.deps.client, share.id))
              }
        }
        if (local.has(share.name)) {
          return share
        }
        return { ...share, ...(await this.pinnedVersions.named(this.deps.client, share.id)) }
      })
    )
    return { status: 'ok', value }
  }

  release(candidateId: string): Promise<void> {
    return this.deps.candidates.release(candidateId)
  }

  /** Publishes the reviewed candidate with the note on screen and points the bot's one link at it,
   *  making the link if the bot has none live. */
  async publish(
    bot: Bot,
    reviewedId: string,
    note: string
  ): Promise<SkillCloudOperation<BotSharePublished>> {
    const candidate = await this.noted(bot, reviewedId, note)
    const { candidateId } = candidate.summary
    const version = await this.publishCandidate(bot, candidate)
    if (version.status !== 'ok') {
      return version
    }
    const share = await this.deps.client.canonicalShare(
      version.value.packageId,
      version.value.versionId,
      `${candidateId}_share`
    )
    if (share.status !== 'ok') {
      return share
    }
    await this.remember(bot, candidate)
    await this.deps.candidates.release(reviewedId)
    return { status: 'ok', value: { share: share.value, version: version.value } }
  }

  /** *Update link*: moves the link the owner sees from the version it showed them. A stopped or
   *  moved link is an error, never a new link. */
  async update(
    bot: Bot,
    reviewedId: string,
    note: string,
    link: { shareId: string; expectedVersionId: string }
  ): Promise<SkillCloudOperation<BotSharePublished>> {
    const candidate = await this.noted(bot, reviewedId, note)
    const { candidateId } = candidate.summary
    const version = await this.publishCandidate(bot, candidate)
    if (version.status !== 'ok') {
      return version
    }
    const share = await this.deps.client.repointShare(
      link.shareId,
      { pinnedVersionId: version.value.versionId, expectedVersionId: link.expectedVersionId },
      `${candidateId}_update`
    )
    if (share.status !== 'ok') {
      return share
    }
    if (share.value === null) {
      throw new Error(BOT_SHARE_ERRORS.stopped)
    }
    if ('moved' in share.value) {
      throw new Error(BOT_SHARE_ERRORS.moved)
    }
    await this.remember(bot, candidate)
    await this.deps.candidates.release(reviewedId)
    return { status: 'ok', value: { share: share.value, version: version.value } }
  }

  /** Stops the link; false when it was already stopped. When the live listing shows the link is
   *  this bot's, its stored picks go too, so sharing it again starts from the defaults. */
  async stop(shareId: string, botId?: string): Promise<SkillCloudOperation<boolean>> {
    const owner = await listedShareOwner(this.deps.client, shareId, botId)
    const stopped = await this.deps.client.revokeShare(shareId)
    if (stopped.status === 'ok' && stopped.value && owner) {
      await this.deps.picks?.forget(owner).catch(() => undefined)
    }
    return stopped
  }

  /** Whether the bot is shared, and where: read live from the cloud each time. */
  async status(bot: Bot): Promise<SkillCloudOperation<BotShareStatus>> {
    const shares = await this.deps.client.listShares()
    return shares.status === 'ok'
      ? { status: 'ok', value: botShareStatusOf(shares.value, bot.id) }
      : shares
  }

  /** What the link now serves was built from these picks and this note: Update link starts there.
   *  A failed write only costs the next dialog its starting picks. */
  private async remember(bot: Bot, candidate: NotedCandidate): Promise<void> {
    await this.deps.picks?.set(bot.id, savedPicks(candidate)).catch(() => undefined)
  }

  /** The reviewed candidate with the note on screen; it stays reviewable until a publish succeeds. */
  private async noted(bot: Bot, reviewedId: string, note: string): Promise<NotedCandidate> {
    const candidate = await this.deps.candidates.withNote(reviewedId, note)
    if (!candidate || candidate.botId !== bot.id) {
      throw new Error(BOT_SHARE_ERRORS.expired)
    }
    return candidate
  }

  private async publishCandidate(
    bot: Bot,
    candidate: NotedCandidate
  ): Promise<SkillCloudOperation<BotCloudVersion>> {
    requireShareableCandidate(candidate)
    const found = await this.deps.client.findPackageId(botPackageName(bot.id))
    if (found.status !== 'ok') {
      return found
    }
    // The package id is in the archive: a package made since this preview means building it again.
    if (found.value !== null && found.value !== candidate.summary.packageId) {
      throw new Error(BOT_SHARE_ERRORS.prepareAgain)
    }
    const version = await this.deps.client.publishVersion({
      packageId: candidate.summary.packageId,
      archivePath: candidate.archivePath,
      archiveSha256: candidate.summary.archiveSha256,
      compressedBytes: candidate.summary.compressedBytes
    })
    if (version.status === 'ok' && version.value.packageDigest !== candidate.summary.botDigest) {
      throw new Error('bot-cloud-published-version-mismatch')
    }
    return version
  }
}

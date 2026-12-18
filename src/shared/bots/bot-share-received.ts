// A received shared bot as its review shows it. The files are what Create writes, byte for byte;
// main builds both from one list (bot-share-received-files.ts).
import type { BotPackageV1, BotShareFlag } from './bot-package'
import type { BotTextFlag } from './bot-text-scan'

/** Codes `bots.create({ fromShare })` throws, which the review maps to its own words. */
export const BOT_SHARE_RECEIVE_ERRORS = {
  /** The link serves a newer version than the one reviewed: review it again. */
  updated: 'bot_share_updated',
  /** The link was stopped, or never existed. */
  stopped: 'bot_share_stopped',
  /** The review is gone (it expired, or Orca restarted): open the link again. */
  expired: 'bot_share_review_expired'
} as const

/** The review's file for the lines Create adds to the new home's MEMORY.md. */
export const BOT_SHARE_MEMORY_INDEX = 'MEMORY.md'

/** A package read from a cloud link or from a file the owner chose locally. */
export type BotShareOrigin = 'link' | 'file'

type BotShareReviewBase = {
  reviewId: string
  /** The version reviewed. */
  versionId: string
  /** The sharer's account name; null when the account has none. */
  publisher: string | null
  publishedAt: string
  bot: BotPackageV1
  /** Every file Create writes, by its package path, exactly as written; flags are read from that
   *  text. `MEMORY.md` is the new home's complete index. */
  files: { path: string; text: string; flags: BotTextFlag[] }[]
  /** The safety check of bot.json's strings and the files as written. */
  flags: BotShareFlag[]
  /** What the package had that Create doesn't write: unused bot.json fields, a skill's frontmatter
   *  keys past name and description ("allowed-tools in changelog-style"), files that aren't plain
   *  documents ("scripts/run.sh in changelog-style"). */
  leftOut: string[]
  /** The archive's picture, as a data URL, when the bot has one. */
  avatarDataUrl: string | null
}

/** A shared bot as its review shows it: the version the link serves now. Main keeps the content under
 *  `reviewId`; Create names only that id. A link always names its share; a local file never does. */
export type BotShareReview =
  | (BotShareReviewBase & { origin: 'link'; shareId: string })
  | (BotShareReviewBase & { origin: 'file'; shareId: null })

const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

/** Normalizes a review read over RPC. Hosts from before local files omit `origin`; that review is a
 *  link. Any other invalid origin/shareId pairing is refused instead of producing a blank flow. */
export function normalizeBotShareReview(value: unknown): BotShareReview {
  if (!value || typeof value !== 'object') {
    throw new Error('bot-share-review-invalid')
  }
  const review = value as Record<string, unknown>
  const shareId = review.shareId
  const origin = review.origin
  if (origin === 'file') {
    if (shareId !== null) {
      throw new Error('bot-share-review-invalid')
    }
    return {
      ...(review as Omit<BotShareReview, 'origin' | 'shareId'>),
      origin: 'file',
      shareId: null
    }
  }
  if (
    (origin === undefined || origin === 'link') &&
    typeof shareId === 'string' &&
    SHARE_ID_PATTERN.test(shareId)
  ) {
    return {
      ...(review as Omit<BotShareReview, 'origin' | 'shareId'>),
      origin: 'link',
      shareId
    }
  }
  throw new Error('bot-share-review-invalid')
}

// The reviews the owner opened: each recipient content kept in main under an id, so Create writes the
// content that was shown and the renderer never sends content of its own.
import { randomUUID } from 'node:crypto'
import type { BotRecipientContent } from './bot-share-recipient'

export const BOT_SHARE_REVIEW_TTL_MS = 30 * 60 * 1000
export const BOT_SHARE_REVIEW_MAX_COUNT = 8
/** Total reviewed body bytes kept in main; the cache cannot grow with the archive size alone. */
export const BOT_SHARE_REVIEW_BYTE_BUDGET = 64 * 1024 * 1024

type KeptReview = { content: BotRecipientContent; expiresAt: number; bytes: number }

function bodyBytes(content: BotRecipientContent): number {
  let bytes = Buffer.byteLength(JSON.stringify(content.bot), 'utf8')
  for (const file of content.files) {
    bytes += Buffer.byteLength(file.text, 'utf8')
  }
  if (content.avatarBase64) {
    bytes += Buffer.byteLength(content.avatarBase64, 'utf8')
  }
  return bytes
}

export class BotShareReviews {
  private readonly reviews = new Map<string, KeptReview>()
  private totalBytes = 0

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limits: { count?: number; bytes?: number; ttlMs?: number } = {}
  ) {}

  get size(): number {
    this.prune()
    return this.reviews.size
  }

  /** Keeps a review within both the count limit and the body-byte budget; the oldest go first. */
  put(content: BotRecipientContent): string {
    this.prune()
    const bytes = bodyBytes(content)
    const budget = this.limits.bytes ?? BOT_SHARE_REVIEW_BYTE_BUDGET
    if (bytes > budget) {
      throw new Error('bot-share-review-budget')
    }
    const maxCount = this.limits.count ?? BOT_SHARE_REVIEW_MAX_COUNT
    while (
      this.reviews.size >= maxCount ||
      (this.reviews.size > 0 && this.totalBytes + bytes > budget)
    ) {
      const [oldest] = this.reviews.keys()
      if (oldest === undefined) {
        break
      }
      this.delete(oldest)
    }
    const reviewId = randomUUID()
    this.reviews.set(reviewId, {
      content,
      expiresAt: this.now() + (this.limits.ttlMs ?? BOT_SHARE_REVIEW_TTL_MS),
      bytes
    })
    this.totalBytes += bytes
    return reviewId
  }

  /** Drops one review after Create, close or abandon. */
  delete(reviewId: string): boolean {
    const kept = this.reviews.get(reviewId)
    if (!kept) {
      return false
    }
    this.reviews.delete(reviewId)
    this.totalBytes = Math.max(0, this.totalBytes - kept.bytes)
    return true
  }

  clear(): void {
    this.reviews.clear()
    this.totalBytes = 0
  }

  /** The reviewed content; null once it expired or was never kept here. */
  get(reviewId: string): BotRecipientContent | null {
    this.prune()
    return this.reviews.get(reviewId)?.content ?? null
  }

  private prune(): void {
    for (const [id, review] of this.reviews) {
      if (review.expiresAt <= this.now()) {
        this.delete(id)
      }
    }
  }
}

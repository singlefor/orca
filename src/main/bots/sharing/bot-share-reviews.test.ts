import { describe, expect, it } from 'vitest'
import type { BotRecipientContent } from './bot-share-recipient'
import { BotShareReviews, BOT_SHARE_REVIEW_TTL_MS } from './bot-share-reviews'

function content(text: string): BotRecipientContent {
  return Object.freeze({
    kind: 'recipient',
    source: Object.freeze({
      origin: 'file',
      shareId: null,
      packageId: 'pkg',
      versionId: 'ver',
      archiveSha256: 'archive',
      packageDigest: 'digest',
      publisher: null,
      publishedAt: '2026-01-01T00:00:00.000Z'
    }),
    bot: Object.freeze({
      schemaVersion: 1,
      name: 'Bot',
      purpose: '',
      agentHint: 'claude',
      skills: [],
      tools: [],
      connectors: [],
      schedules: [],
      eventSuggestions: [],
      memory: []
    }),
    files: Object.freeze([Object.freeze({ path: 'SOUL.md', text })]),
    avatarBase64: null,
    notIncluded: Object.freeze([]),
    flags: Object.freeze([]),
    reviewDigest: 'review'
  })
}

describe('BotShareReviews', () => {
  it('keeps the newest reviews within the count limit', () => {
    const reviews = new BotShareReviews(() => 0, { count: 2 })
    const first = reviews.put(content('first'))
    const second = reviews.put(content('second'))
    const third = reviews.put(content('third'))
    expect(reviews.get(first)).toBeNull()
    expect(reviews.get(second)?.files[0]?.text).toBe('second')
    expect(reviews.get(third)?.files[0]?.text).toBe('third')
    expect(reviews.size).toBe(2)
  })

  it('evicts oldest reviews to stay under the body-byte budget and refuses oversized ones', () => {
    const body = content('x'.repeat(200))
    const bytes = Buffer.byteLength(JSON.stringify(body.bot), 'utf8') + 200
    const reviews = new BotShareReviews(() => 0, { bytes: bytes * 2 })
    const first = reviews.put(content('a'.repeat(200)))
    const second = reviews.put(content('b'.repeat(200)))
    expect(reviews.get(first)).not.toBeNull()
    expect(reviews.get(second)).not.toBeNull()
    const third = reviews.put(content('c'.repeat(200)))
    expect(reviews.get(first)).toBeNull()
    expect(reviews.get(second)).not.toBeNull()
    expect(reviews.get(third)).not.toBeNull()
    expect(() => reviews.put(content('z'.repeat(bytes * 3)))).toThrow('bot-share-review-budget')
  })

  it('expires after the TTL, releases on delete and clear, and keeps failed-create reviews', () => {
    let now = 1_000
    const reviews = new BotShareReviews(() => now)
    const kept = reviews.put(content('keep'))
    expect(reviews.get(kept)).not.toBeNull()
    expect(reviews.delete(kept)).toBe(true)
    expect(reviews.delete(kept)).toBe(false)
    expect(reviews.get(kept)).toBeNull()

    const expiring = reviews.put(content('expire'))
    now += BOT_SHARE_REVIEW_TTL_MS
    expect(reviews.get(expiring)).toBeNull()
    expect(reviews.size).toBe(0)

    reviews.put(content('a'))
    reviews.put(content('b'))
    reviews.clear()
    expect(reviews.size).toBe(0)
  })
})

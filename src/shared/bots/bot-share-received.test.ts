import { describe, expect, it } from 'vitest'
import { normalizeBotShareReview } from './bot-share-received'

const base = {
  reviewId: 'r1',
  versionId: 'v1',
  publisher: null,
  publishedAt: '2026-01-01T00:00:00.000Z',
  bot: {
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
  },
  files: [],
  flags: [],
  leftOut: [],
  avatarDataUrl: null
}

describe('normalizeBotShareReview', () => {
  it('treats a review from an older host without origin as a cloud link', () => {
    expect(normalizeBotShareReview({ ...base, shareId: 'share-1' })).toMatchObject({
      origin: 'link',
      shareId: 'share-1'
    })
  })

  it('accepts a file review with a null shareId and rejects mismatched or invalid pairs', () => {
    expect(normalizeBotShareReview({ ...base, origin: 'file', shareId: null })).toMatchObject({
      origin: 'file',
      shareId: null
    })
    for (const value of [
      { ...base, origin: 'file', shareId: 'share-1' },
      { ...base, origin: 'file' },
      { ...base, origin: 'file', shareId: 7 },
      { ...base, origin: 'link', shareId: null },
      { ...base, origin: 'link' },
      { ...base, origin: 'link', shareId: 'bad share id' },
      { ...base, origin: 'remote', shareId: 'share-1' }
    ]) {
      expect(() => normalizeBotShareReview(value)).toThrow('bot-share-review-invalid')
    }
    expect(normalizeBotShareReview({ ...base, origin: 'link', shareId: 'share-1' })).toMatchObject({
      origin: 'link',
      shareId: 'share-1'
    })
  })
})

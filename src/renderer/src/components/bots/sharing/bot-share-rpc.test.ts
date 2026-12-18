import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callRuntimeRpc } = vi.hoisted(() => ({ callRuntimeRpc: vi.fn() }))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))
vi.mock('@/lib/bot-hosts', () => ({
  botHostTarget: (hostId: string) => ({ kind: 'local', hostId }),
  ownBotHost: () => ({ hostId: 'local', target: { kind: 'local', hostId: 'local' } }),
  callBotRpc: vi.fn()
}))

import { reviewBotShare } from './bot-share-rpc'

const baseReview = {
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

beforeEach(() => {
  callRuntimeRpc.mockReset()
})

describe('reviewBotShare at the RPC boundary', () => {
  it('treats an older host review without origin as a cloud link', async () => {
    callRuntimeRpc.mockResolvedValueOnce({ review: { ...baseReview, shareId: 'share-1' } })
    await expect(reviewBotShare('share-1', undefined, 'local')).resolves.toMatchObject({
      origin: 'link',
      shareId: 'share-1'
    })
  })

  it('rejects a mismatched origin and shareId pair instead of rendering a blank flow', async () => {
    callRuntimeRpc.mockResolvedValueOnce({
      review: { ...baseReview, origin: 'file', shareId: 'share-1' }
    })
    await expect(reviewBotShare('share-1', undefined, 'local')).rejects.toThrow(
      'bot-share-review-invalid'
    )
  })
})

import { expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import { sendOfferKickoff } from './bots-kickoff'

it('does not send an offer kickoff for a bot imported from a local file', async () => {
  const assertEnabled = vi.fn()
  await sendOfferKickoff(
    { bots: { assertEnabled, list: vi.fn() } } as never,
    makeTestBot({ firstRun: true, fromLocalFile: true })
  )
  expect(assertEnabled).not.toHaveBeenCalled()
})

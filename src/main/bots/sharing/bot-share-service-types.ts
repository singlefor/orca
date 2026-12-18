import type { BotShareCandidateSummary } from '../../../shared/bots/bot-package'
import type { BotSharePicks } from '../../../shared/bots/bot-share-picks'
import type { BotCloudShare, BotCloudVersion } from './bot-share-client'
import type { BotShareSelection } from './bot-package-manifest'

export type BotSharePublished = { share: BotCloudShare; version: BotCloudVersion }

/** A built candidate, the picks it was built from, and with `last` asked, the saved picks and note. */
export type BotSharePrepared = {
  candidate: BotShareCandidateSummary
  selection?: BotShareSelection
  last?: BotSharePicks
}

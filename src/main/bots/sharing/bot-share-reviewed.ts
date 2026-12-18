import type { BotShareClient } from './bot-share-client'
import { BOT_SHARE_RECEIVE_ERRORS } from '../../../shared/bots/bot-share-received'
import type { BotRecipientContent } from './bot-share-recipient'
import type { BotShareReviews } from './bot-share-reviews'

/** Gets the exact package the owner reviewed. A link is rechecked against its cloud record; a local
 *  file is already held by main and has no remote version to ask about. */
export async function reviewedBotRecipient(
  reviews: BotShareReviews,
  client: BotShareClient,
  reviewId: string
): Promise<BotRecipientContent> {
  const recipient = reviews.get(reviewId)
  if (!recipient) {
    throw new Error(BOT_SHARE_RECEIVE_ERRORS.expired)
  }
  if (recipient.source.origin === 'file') {
    return recipient
  }
  const now = await client.resolveShare(recipient.source.shareId, recipient.source.versionId)
  if (!now) {
    throw new Error(BOT_SHARE_RECEIVE_ERRORS.stopped)
  }
  if ('moved' in now || now.versionId !== recipient.source.versionId) {
    throw new Error(BOT_SHARE_RECEIVE_ERRORS.updated)
  }
  return recipient
}

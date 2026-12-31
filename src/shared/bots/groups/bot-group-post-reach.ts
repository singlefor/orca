import { stripSentImagePromptMarkers } from '../../native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { BotFailureError } from '../core/bot-failure-copy'
import { botGroupPostCommand, type BotGroupPostCommand as Command } from './bot-group-clear-command'
import { blankIndentedMentions, botGroupAudience, roomMentions } from './bot-group-mentions'

/** Who a sent post reaches, and the command it is. */
export function botGroupPostReach(
  text: string,
  images: number,
  group: Parameters<typeof botGroupAudience>[1],
  bots: Parameters<typeof botGroupAudience>[2]
): {
  audience: string[]
  command?: Command
} {
  // An image needs an agent to look at it, so that post stays a message.
  const mentions = images === 0 ? roomMentions(text, group, bots) : []
  const parsed = images === 0 ? botGroupPostCommand(text, mentions) : null
  const command = parsed?.command
  const audience = botGroupAudience(
    stripSentImagePromptMarkers(blankIndentedMentions(text), images).slice(0, parsed?.at),
    group,
    bots
  )
  if (command && command.name !== 'clearAll' && audience.length === 0) {
    throw new BotFailureError('groupReplierNotMember')
  }
  return { audience, ...(command ? { command } : {}) }
}

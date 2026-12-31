import { botGroupCompactCommand } from './bot-group-compact-command'
import type { BotGroupMention } from './bot-group-mentions'

// What may stand between an address list and its command, full-width punctuation escaped.
const SEPARATORS = /[\s,:!?\uFF0C\u3001\uFF1A\uFF01\uFF1F]*/uy
const INDENTED_CODE = /\n(?: {4}| {0,3}\t)[ \t]*\S/

export type BotGroupClearCommand = { name: 'clear' | 'clearAll' }

export type BotGroupPostCommand = { name: 'compact'; instructions?: string } | BotGroupClearCommand

export type ParsedBotGroupPostCommand = {
  /** Where the command starts after the post's leading `@Name`s. */
  at: number
  command: BotGroupPostCommand
}

/** The `/clear` or `/clearAll` a post is past its leading `@Name`s, or null for ordinary words. */
export function botGroupClearCommand(
  text: string,
  mentions: readonly BotGroupMention[]
): ParsedBotGroupPostCommand | null {
  const skip = (from: number) => {
    SEPARATORS.lastIndex = from
    return from + (SEPARATORS.exec(text)?.[0].length ?? 0)
  }
  let at = skip(0)
  let addressed = false
  for (const { start, end, match } of mentions) {
    if (start === at && match !== 'none') {
      at = skip(end)
      addressed = true
    }
  }
  // Without a name, punctuation is the sentence's own, not a separator.
  if (!addressed && text.slice(0, at).trim()) {
    return null
  }
  const tail = text.slice(at).trimEnd()
  const match = /^\/(clearAll|clear)$/i.exec(tail)
  if (!match || INDENTED_CODE.test(text.slice(0, at + 1))) {
    return null
  }
  return {
    at,
    command: { name: match[1]!.toLowerCase() === 'clearall' ? 'clearAll' : 'clear' }
  }
}

/** The group command a post carries, `/compact`, `/clear` or `/clearAll`. */
export function botGroupPostCommand(
  text: string,
  mentions: readonly BotGroupMention[]
): ParsedBotGroupPostCommand | null {
  const compact = botGroupCompactCommand(text, mentions)
  if (compact) {
    return { at: compact.at, command: { ...compact.command, name: 'compact' } }
  }
  return botGroupClearCommand(text, mentions)
}

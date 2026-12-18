import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import type { BotShareSelection } from './bot-package-manifest'
import type { BotShareable } from './bot-share-sources'

export function explicitFileSelection(
  selection: BotShareSelection,
  shareable: BotShareable
): BotShareSelection {
  const array = (value: readonly string[] | undefined, name: string): string[] => {
    if (!Array.isArray(value)) {
      throw new Error(`bot-file-selection-required:${name}`)
    }
    return [...value]
  }
  // Local file content must equal the preview: a selected name missing from the live allowlist
  // (including a project-discovered skill) refuses the build instead of silently dropping it.
  const all = (value: readonly string[], allowed: ReadonlySet<string>): string[] => {
    for (const name of value) {
      if (!allowed.has(name)) {
        throw new Error(BOT_SHARE_ERRORS.prepareAgain)
      }
    }
    return [...new Set(value)]
  }
  // A Bot file may carry only skills in the bot's own home; project-discovered skills never enter.
  const skillNames = new Set(
    shareable.skills.filter((skill) => skill.homePath !== null).map((skill) => skill.name)
  )
  const toolNames = new Set(shareable.tools.map((tool) => tool.name))
  const scheduleIds = new Set(shareable.schedules.map((entry) => entry.automationId))
  const eventIds = new Set(shareable.eventSuggestions.map((entry) => entry.automationId))
  const topics = new Set(shareable.memory.map((entry) => entry.topic))
  return {
    skills: all(array(selection.skills, 'skills'), skillNames),
    tools: all(array(selection.tools, 'tools'), toolNames),
    schedules: all(array(selection.schedules, 'schedules'), scheduleIds),
    eventSuggestions: all(array(selection.eventSuggestions, 'eventSuggestions'), eventIds),
    memory: all(array(selection.memory, 'memory'), topics),
    ...(selection.purpose === undefined ? {} : { purpose: selection.purpose })
  }
}

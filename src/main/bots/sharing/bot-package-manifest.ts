import type { Bot } from '../../../shared/bot-types'
import {
  BOT_PACKAGE_PURPOSE_MAX,
  BOT_PACKAGE_SCHEMA_VERSION,
  BOT_PACKAGE_SETUP_NOTE_MAX,
  BotPackageV1Schema,
  type BotPackageV1
} from '../../../shared/bots/bot-package'
import {
  pickedSkillNames,
  type BotShareOutsidePick
} from '../../../shared/bots/bot-share-skill-picks'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { withoutHiddenCharacters } from './bot-package-content'
import { landingLine } from './bot-package-transport'
import { picked } from './bot-share-available'
import { deriveConnectors, type BotShareable } from './bot-share-sources'

/** The owner's picks: absent lists share everything but memory, which is off unless named. */
export type BotShareSelection = {
  skills?: readonly string[]
  tools?: readonly string[]
  schedules?: readonly string[]
  eventSuggestions?: readonly string[]
  memory?: readonly string[]
  /** The owner's ticks on skills linked into a project from outside it. */
  outsideSkills?: readonly BotShareOutsidePick[]
  purpose?: string
}

/** The bot.json for the owner's picks. */
export function botPackageFor(
  bot: Bot,
  shareable: BotShareable,
  selection: BotShareSelection
): BotPackageV1 {
  const strip = <T extends { automationId: string }>({ automationId: _id, ...part }: T) => part
  const schedules = picked(shareable.schedules, selection.schedules, (entry) => entry.automationId)
  const eventSuggestions = picked(
    shareable.eventSuggestions,
    selection.eventSuggestions,
    (entry) => entry.automationId
  )
  return BotPackageV1Schema.parse({
    schemaVersion: BOT_PACKAGE_SCHEMA_VERSION,
    name: bot.name,
    ...(shareable.avatar ? { avatar: shareable.avatar } : {}),
    purpose: landingLine(selection.purpose ?? shareable.purpose, BOT_PACKAGE_PURPOSE_MAX),
    agentHint: bot.agent,
    skills: picked(
      shareable.skills,
      pickedSkillNames(selection.skills, shareable.skills, selection.outsideSkills),
      (entry) => entry.name
    ).map(({ name }) => ({ name })),
    tools: picked(shareable.tools, selection.tools, (entry) => entry.name),
    connectors: deriveConnectors(bot, { schedules, eventSuggestions }).map((kind) => ({ kind })),
    schedules: schedules.map(strip),
    eventSuggestions: eventSuggestions.map(strip),
    memory: picked(shareable.memory, selection.memory ?? [], (entry) => entry.topic).map(
      ({ topic }) => ({ topic })
    )
  })
}

/** The note as a link carries it. */
export function cleanNote(note: string): string {
  return sliceAtCodeUnitLimit(withoutHiddenCharacters(note.trim()), BOT_PACKAGE_SETUP_NOTE_MAX)
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BotShareCandidateSummary } from '../../../../../shared/bots/bot-package'
import { type BotRef, useStableBotRef } from '@/lib/bot-hosts'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { prepareBotShare, settleBotShare, type BotShareSelection } from './bot-share-rpc'

export type BotShareCandidateState = {
  candidate: BotShareCandidateSummary | null
  selection: BotShareSelection
  /** The setup note on screen; it starts as the one the bot was last published with. */
  note: string
  setNote: (note: string) => void
  /** The shown candidate was built from the picks on screen; false while a later pick builds, or
   *  after it failed, so Publish never sends a candidate for other picks. */
  committed: boolean
  building: boolean
  error: string | null
  /** Builds the candidate again with these picks; the shown one stays until the new one is ready.
   *  A pick lists the skills this dialog last listed; `fresh` (a publish retry) reads them again,
   *  with its note. Resolves to the new candidate, or null when the build failed or a later pick
   *  replaced it. */
  select: (
    change: Partial<BotShareSelection>,
    fresh?: { setupNote: string }
  ) => Promise<BotShareCandidateSummary | null>
  /** 按当前预览的精确内容生成本地 `.orca-bot` 候选；云分享不走此路径，避免改变其默认值、
   *  已保存选择与项目 Skill 行为。 */
  prepareFile: () => Promise<
    { ok: true; candidate: BotShareCandidateSummary } | { ok: false; error: string }
  >
  /** Builds again from the bot as it is now, after the owner fixed a source file. */
  rebuild: () => void
}

type CandidateSource = 'last' | 'defaults' | 'local'

export function useBotShareCandidate(
  listed: BotRef,
  startFrom: CandidateSource
): BotShareCandidateState {
  const bot = useStableBotRef(listed)
  const [built, setBuilt] = useState<{
    candidate: BotShareCandidateSummary
    selection: BotShareSelection
  } | null>(null)
  // Memory is off unless named; every other absent list shares all of that part.
  const [selection, setSelection] = useState<BotShareSelection>({})
  const [note, setNoteState] = useState('')
  // A rebuild carries the note on screen, so its candidate digests as that publish would.
  const noteRef = useRef('')
  const noteEdited = useRef(false)
  const touched = useRef(false)
  const [building, setBuilding] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)
  // This dialog's skill listing on the bot's host: kept for its picks, never shared with another.
  const [skillsSession] = useState(createNonSecureContextUuid)

  const setNote = useCallback((next: string) => {
    noteRef.current = next
    setNoteState(next)
  }, [])

  const build = useCallback(
    async (
      next: BotShareSelection,
      source: CandidateSource,
      setupNote?: string,
      reuseSkills = false
    ): Promise<BotShareCandidateSummary | null> => {
      const current = ++generation.current
      setBuilding(true)
      setError(null)
      const result = await settleBotShare(
        prepareBotShare(
          bot,
          next,
          source === 'last'
            ? { last: true, skillsSession }
            : {
                setupNote: setupNote ?? noteRef.current,
                skillsSession,
                ...(source === 'local' ? { localOnly: true } : {}),
                ...(reuseSkills ? { reuseSkills: true } : {})
              }
        )
      )
      if (generation.current !== current) {
        return null
      }
      setBuilding(false)
      if (!result.ok) {
        setError(result.error)
        return null
      }
      const picked = result.value.selection ?? result.value.last?.selection ?? next
      if (result.value.last) {
        setSelection(picked)
        if (!noteEdited.current) {
          setNote(result.value.last.setupNote)
        }
      }
      setBuilt({ candidate: result.value.candidate, selection: picked })
      return result.value.candidate
    },
    [bot, setNote, skillsSession]
  )

  const [begin, setBegin] = useState(startFrom)
  const [hasReadLink, setHasReadLink] = useState(startFrom !== 'local')
  if (!hasReadLink && startFrom !== 'local') {
    setHasReadLink(true)
    if (startFrom === 'last' && !touched.current) {
      setBegin('last')
      setBuilt(null)
      setBuilding(true)
      setError(null)
    }
  }
  useEffect(() => {
    void build({}, begin)
    return () => {
      generation.current += 1
    }
  }, [begin, build])

  const source = startFrom === 'local' ? 'local' : 'defaults'
  const select = (
    change: Partial<BotShareSelection>,
    fresh?: { setupNote: string }
  ): Promise<BotShareCandidateSummary | null> => {
    touched.current = true
    const merged = { ...selection, ...change }
    const next = merged
    setSelection(next)
    return fresh ? build(next, source, fresh.setupNote) : build(next, source, undefined, true)
  }

  const prepareFile = useCallback(async (): Promise<
    { ok: true; candidate: BotShareCandidateSummary } | { ok: false; error: string }
  > => {
    const shown = built?.candidate
    if (!shown) {
      return { ok: false, error: 'bot_share_prepare_again' }
    }
    // 按预览中明确列出的内容构建，绝不沿用云分享缺省值；项目 Skill 在此之前已被阻止，主进程还会剔除不属于 Bot 的 Skill。
    const explicit: BotShareSelection = {
      skills: shown.bot.skills.map((skill) => skill.name),
      tools: shown.bot.tools.map((tool) => tool.name),
      schedules: shown.automationIds.schedules,
      eventSuggestions: shown.automationIds.eventSuggestions,
      memory: shown.bot.memory.map((note) => note.topic),
      purpose: shown.bot.purpose
    }
    const result = await settleBotShare(
      prepareBotShare(bot, explicit, {
        // 探针使用已展示的说明，使摘要比较只捕捉源内容变化而非本次说明编辑；写盘时主进程才使用当前说明并严格扫描。
        setupNote: shown.bot.setupNote ?? '',
        skillsSession,
        fileExport: true,
        localOnly: true
      })
    )
    return result.ok
      ? { ok: true, candidate: result.value.candidate }
      : { ok: false, error: result.error }
  }, [bot, built?.candidate, skillsSession])

  return {
    candidate: built?.candidate ?? null,
    selection,
    note,
    setNote: (next) => {
      noteEdited.current = true
      setNote(next)
    },
    committed:
      built !== null &&
      !building &&
      !error &&
      JSON.stringify(built.selection) === JSON.stringify(selection),
    building,
    error,
    select,
    prepareFile,
    rebuild: () => void build(selection, !built && begin === 'last' ? 'last' : source)
  }
}

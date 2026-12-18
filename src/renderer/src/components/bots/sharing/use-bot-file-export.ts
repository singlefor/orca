import { useMemo, useState, type MutableRefObject } from 'react'
import { toast } from 'sonner'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotShareCandidateSummary } from '../../../../../shared/bots/bot-package'
import { useTranslate } from '@/i18n/use-translate'
import type { BotShareCandidateState } from './use-bot-share-candidate'

export type BotShareAction = 'publish' | 'stop' | 'file'

export function useBotFileExport({
  bot,
  candidate,
  state,
  actionLock,
  ready
}: {
  bot: Bot
  candidate: BotShareCandidateSummary | null
  state: BotShareCandidateState
  actionLock: MutableRefObject<BotShareAction | null>
  ready: boolean
}): {
  savingFile: boolean
  projectSkillSelected: boolean
  saveFile: () => Promise<void>
} {
  const t = useTranslate()
  const [savingFile, setSavingFile] = useState(false)
  const projectSkillSelected = useMemo(() => {
    if (!candidate) {
      return false
    }
    const owned = new Set(
      candidate.available.skills
        .filter((skill) => skill.homePath !== null)
        .map((skill) => skill.name)
    )
    return candidate.bot.skills.some((skill) => !owned.has(skill.name))
  }, [candidate])

  const saveFile = async (): Promise<void> => {
    if (!candidate || actionLock.current !== null || savingFile || !ready || projectSkillSelected) {
      return
    }
    if (Date.parse(candidate.expiresAt) <= Date.now()) {
      toast.error(t('bots.fileExport.expired', 'This preview expired. Open Share bot again.'), {
        description: t(
          'bots.fileExport.expiredDetail',
          'Choose the content once more before saving it to a file.'
        )
      })
      return
    }
    actionLock.current = 'file'
    setSavingFile(true)
    try {
      // File export is built from the previewed parts as explicit Bot-owned lists; the cloud
      // candidate (and its defaults, last picks and project skills) stays untouched.
      const prepared = await state.prepareFile()
      if (!prepared.ok) {
        toast.error(t('bots.fileExport.failed', 'Orca could not save this Bot file.'))
        return
      }
      // The saved archive must be the exact version on screen; a source change since the preview
      // asks the owner to reopen Share rather than writing different contents.
      if (prepared.candidate.botDigest !== candidate.botDigest) {
        toast.error(
          t('bots.fileExport.changed', 'The preview changed. Open Share bot again before saving.')
        )
        return
      }
      if (prepared.candidate.blocked) {
        toast.error(
          t(
            'bots.fileExport.secret',
            'This Bot contains what looks like a credential or secret. Remove it before saving.'
          )
        )
        return
      }
      const result = await window.api.botFiles.saveExport({
        botId: bot.id,
        candidateId: prepared.candidate.candidateId,
        setupNote: state.note
      })
      if (result.status === 'saved') {
        toast.success(
          t(
            'bots.fileExport.saved',
            'Saved {{file}} to this computer. Nothing was published or uploaded; send the file yourself.',
            { file: result.fileName }
          )
        )
      } else if (result.status === 'secret') {
        toast.error(
          t(
            'bots.fileExport.secret',
            'This Bot contains what looks like a credential or secret. Remove it before saving.'
          )
        )
      } else if (result.status === 'expired') {
        toast.error(t('bots.fileExport.expired', 'This preview expired. Open Share bot again.'))
      } else if (result.status === 'failed') {
        toast.error(t('bots.fileExport.failed', 'Orca could not save this Bot file.'))
      }
    } catch {
      toast.error(t('bots.fileExport.failed', 'Orca could not save this Bot file.'))
    } finally {
      setSavingFile(false)
      actionLock.current = null
    }
  }

  return { savingFile, projectSkillSelected, saveFile }
}

import React from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { botGroupRoomTabRunMark } from '@/lib/bot-group-room-run-state'
import { useBotGroupRoomRunState } from '@/lib/bot-group-room-workers'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { BotGroupTabIcon } from './BotGroupTabIcon'
import type { Bot } from '../../../../../shared/bot-types'

/** Room tab icon: its own isolated run state, independent from every other tab. */
export function BotGroupRoomTabIcon({
  roomId,
  members
}: {
  roomId: string | null
  members: readonly Bot[]
}): React.JSX.Element {
  const t = useTranslate()
  // Run state is read per room id, so this tab never shows another tab's spinner.
  const state = useBotGroupRoomRunState(roomId, roomId !== null)
  // Appearance setting: show done marks beside failed ones ("split") or only failures.
  const iconMode = useAppStoreKey(
    'settings',
    (settings) => settings?.tabRunStatusIconMode ?? 'split'
  )
  const mark = botGroupRoomTabRunMark(state, iconMode)
  return (
    <span className="relative inline-flex">
      <BotGroupTabIcon members={members} />
      {/* Spinner only while a member is truly mid-turn; it clears when the run ends. */}
      {mark === 'working' ? (
        <span className="absolute -right-1.5 -top-1.5 inline-flex size-3 items-center justify-center rounded-full bg-background">
          <AgentWorkingSpinner size={12} />
        </span>
      ) : mark === 'failed' || mark === 'failed-done' ? (
        <span
          className="absolute -right-1.5 -top-1.5 inline-flex items-center gap-0.5 rounded-full bg-background px-0.5"
          title={t('workspace.activity.failed', 'Failed')}
        >
          {mark === 'failed-done' ? (
            <CheckCircle2 className="size-2.5 text-status-success" aria-hidden />
          ) : null}
          <XCircle className="size-3 text-destructive" aria-hidden />
        </span>
      ) : mark === 'done' ? (
        <span className="absolute -right-1.5 -top-1.5 inline-flex size-3 items-center justify-center rounded-full bg-background text-status-success">
          <CheckCircle2 className="size-2.5" aria-hidden />
        </span>
      ) : null}
    </span>
  )
}

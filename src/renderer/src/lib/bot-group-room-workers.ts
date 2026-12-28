// Room-scoped workers: one read per room tab's member sessions, so tabs never share worker rows.
import { useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useBotGroups } from './bot-group-list'
import { botHostTarget } from './bot-hosts'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  botGroupRoom,
  findBotGroupRoom,
  type BotGroup
} from '../../../shared/bots/groups/bot-group'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { useOrchestrationSessionsWorkers } from './orchestration-session-workers'
import { translate } from '@/i18n/i18n'

const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

/** The room tab active in the group's workspace; the group's own room when none is open. */
export function useBotGroupActiveRoomId(
  group: Pick<BotGroup, 'id' | 'folderWorkspaceId' | 'threads'>
): string {
  return useAppStore((state) => {
    const tab = selectActiveTabForWorktree(state, folderWorkspaceKey(group.folderWorkspaceId))
    if (tab?.contentType === 'room') {
      const found = findBotGroupRoom([group as BotGroup], tab.entityId)
      if (found) {
        return tab.entityId
      }
    }
    return group.id
  })
}

function roomSessionIds(group: BotGroup | null, roomId: string | null): string[] {
  if (!group || !roomId) {
    return []
  }
  try {
    return botGroupRoom(group, findBotGroupRoom([group], roomId)?.threadId).members.map(
      (m) => m.sessionId
    )
  } catch {
    return []
  }
}

/** Workers of one room's member sessions, isolated by room id and host. */
export function useBotGroupRoomWorkersById(
  roomId: string | null,
  visible: boolean
): {
  workers: readonly OrchestrationSessionWorker[]
  runningCount: number
  target: ReturnType<typeof botHostTarget>
  group: BotGroup | null
} {
  const groups = useBotGroups(roomId !== null)
  const group = useMemo(
    () => (roomId ? (findBotGroupRoom(groups, roomId)?.group ?? null) : null),
    [groups, roomId]
  )
  const target = useMemo(
    () => (group ? botHostTarget(group.hostId) : { kind: 'local' as const }),
    [group]
  )
  const sessionIds = useMemo(() => roomSessionIds(group, roomId), [group, roomId])
  const bySession = useOrchestrationSessionsWorkers(target, sessionIds, {
    visible: visible && sessionIds.length > 0
  })
  const workers = useMemo(
    () => sessionIds.flatMap((id) => bySession.get(id) ?? NO_WORKERS),
    [sessionIds, bySession]
  )
  const runningCount = workers.filter(
    (w) => w.state === 'working' || w.state === 'unverifiable'
  ).length
  return { workers, runningCount, target, group }
}

/** The active room of a group panel, with the same isolation used by the tab strip. */
export function useBotGroupRoomWorkers(group: BotGroup, visible: boolean) {
  const roomId = useBotGroupActiveRoomId(group)
  return { ...useBotGroupRoomWorkersById(roomId, visible), roomId }
}

/** Completion toast once every worker of a room has settled; only after work was actually running. */
export function useBotGroupRoomWorkersCompletionNotice(
  roomId: string | null,
  runningCount: number,
  workers: readonly OrchestrationSessionWorker[]
): void {
  const hadRunning = useRef(false)
  const lastRunning = useRef(0)
  useEffect(() => {
    if (runningCount > 0) {
      hadRunning.current = true
      lastRunning.current = runningCount
      return
    }
    if (hadRunning.current && workers.length > 0 && lastRunning.current > 0) {
      hadRunning.current = false
      lastRunning.current = 0
      const failed = workers.filter((w) => w.state === 'failed').length
      toast.success(
        failed > 0
          ? translate(
              'bots.groups.work.allDoneWithFailures',
              'All {{count}} workers finished ({{failed}} failed)',
              {
                count: workers.length,
                failed
              }
            )
          : translate('bots.groups.work.allDone', 'All {{count}} workers finished', {
              count: workers.length
            })
      )
    }
  }, [roomId, runningCount, workers])
}

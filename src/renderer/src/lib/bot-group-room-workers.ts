// Room-scoped workers: one read per room tab's member sessions, so tabs never share worker rows.
import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getAgentStatusEpochNow } from '@/lib/agent-status/evidence/agent-status-epoch-clock'
import { useAppStore } from '@/store'
import { useBotGroups } from './bot-group-list'
import { botHostTarget } from './bot-hosts'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { findBotGroupRoom, type BotGroup } from '../../../shared/bots/groups/bot-group'
import {
  sessionWorkerIsWorking,
  type OrchestrationSessionWorker
} from '../../../shared/orchestration-session-workers'
import { useOrchestrationSessionsWorkers } from './orchestration-session-workers'
import {
  botGroupRoomRunState,
  botGroupRoomSessionIds,
  type BotGroupRoomRunState
} from './bot-group-room-run-state'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  chatSubagentPaneKey,
  workerSubagentPaneKey
} from '../../../shared/agent-status/presentation/agent-subagent-activity'
import { useHasSubagentsInPaneKeys } from './agent-status/subagent-activity'

// Shared empty list: one stable identity for rooms with no workers, so memos never churn.
const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

/** The room tab active in the group's workspace; the group's own room when none is open. */
export function useBotGroupActiveRoomId(
  group: Pick<BotGroup, 'id' | 'folderWorkspaceId' | 'threads'>
): string {
  return useAppStore((state) => {
    // Resolve the active tab of the group's own workspace only.
    const tab = selectActiveTabForWorktree(state, folderWorkspaceKey(group.folderWorkspaceId))
    // A room tab selects that room when it belongs to this group; every other tab keeps the group's own room.
    if (tab?.contentType === 'room') {
      const found = findBotGroupRoom([group as BotGroup], tab.entityId)
      if (found) {
        return tab.entityId
      }
    }
    return group.id
  })
}

/** Workers of one room's member sessions, isolated by room id and host. */
export function useBotGroupRoomWorkersById(
  roomId: string | null,
  visible: boolean
): {
  workers: readonly OrchestrationSessionWorker[]
  workersBySession: ReadonlyMap<string, readonly OrchestrationSessionWorker[]>
  runningCount: number
  target: RuntimeClientTarget
  group: BotGroup | null
  sessionIds: readonly string[]
  /** Parent pane keys for member chats and room workers, used by the Subagents section. */
  // 成员聊天与房间 worker 的父 pane key，供 Subagents 分区使用。
  subagentPaneKeys: readonly string[]
  hasSubagents: boolean
} {
  // Only subscribe to the group catalog while a room id is known.
  const groups = useBotGroups(roomId !== null)
  // Find the owning group for this room id; other groups stay out of this hook's state.
  const group = useMemo(
    () => (roomId ? (findBotGroupRoom(groups, roomId)?.group ?? null) : null),
    [groups, roomId]
  )
  // The room's host decides where its worker reads go.
  const target = useMemo(
    () => (group ? botHostTarget(group.hostId) : { kind: 'local' as const }),
    [group]
  )
  // Member sessions are the only sessions this room may read worker rows for.
  const sessionIds = useMemo(() => botGroupRoomSessionIds(group, roomId), [group, roomId])
  // One shared feed per member session; polled only while this room is visible and has members.
  const bySession = useOrchestrationSessionsWorkers(target, sessionIds, {
    visible: visible && sessionIds.length > 0
  })
  // Flat worker list for row rendering, still grouped by its owning member session.
  const workersBySession = useMemo(
    () => new Map(sessionIds.map((id) => [id, bySession.get(id) ?? NO_WORKERS] as const)),
    [sessionIds, bySession]
  )
  // Flatten in member order for stable row order.
  const workers = useMemo(
    () => sessionIds.flatMap((id) => bySession.get(id) ?? NO_WORKERS),
    [sessionIds, bySession]
  )
  // "Running" here means the agent is mid-turn, never an open Dispatch resting idle or waiting.
  const runningCount = workers.filter((worker) => sessionWorkerIsWorking(worker)).length
  const subagentPaneKeys = useMemo(() => {
    const keys = sessionIds.map((id) => chatSubagentPaneKey({ chatId: id }))
    for (const worker of workers) {
      const key = workerSubagentPaneKey(worker)
      if (key && !keys.includes(key)) {
        keys.push(key)
      }
    }
    return keys
  }, [sessionIds, workers])
  const hasSubagents = useHasSubagentsInPaneKeys(subagentPaneKeys)
  return {
    workers,
    workersBySession,
    runningCount,
    target,
    group,
    sessionIds,
    subagentPaneKeys,
    hasSubagents
  }
}

/** Per-room run state: room workers plus member chats, never another room's or another tab's. */
export function useBotGroupRoomRunState(
  roomId: string | null,
  visible: boolean
): BotGroupRoomRunState {
  // Only this room's member workers, already isolated by room id and host.
  const { workersBySession, sessionIds } = useBotGroupRoomWorkersById(roomId, visible)
  // Read each store field directly so the snapshot stays stable (no fresh object per read).
  const statuses = useAppStoreKey('agentStatusByPaneKey')
  // The freshness epoch retires stale working rows without waiting for another status write.
  const epoch = useAppStoreKey('agentStatusEpoch')
  // Sample now from the shared epoch clock so freshness expiry repaints without another update.
  const now = getAgentStatusEpochNow(epoch)
  return useMemo(
    () => botGroupRoomRunState({ sessionIds, workersBySession, statuses, now }),
    [workersBySession, sessionIds, statuses, now]
  )
}

/** The active room of a group panel, with the same isolation used by the tab strip. */
export function useBotGroupRoomWorkers(group: BotGroup, visible: boolean) {
  // Resolve which room tab is active in this group's workspace.
  const roomId = useBotGroupActiveRoomId(group)
  return { ...useBotGroupRoomWorkersById(roomId, visible), roomId }
}

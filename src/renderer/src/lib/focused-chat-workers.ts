import { useMemo } from 'react'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isStructuredTab } from '../../../shared/agent-session/view/structured-agent-session-tab'
import {
  chatSubagentPaneKey,
  workerSubagentPaneKey
} from '../../../shared/agent-status/presentation/agent-subagent-activity'
import { useHasSubagentsInPaneKeys } from './agent-status/subagent-activity'
import { useOrchestrationSessionsWorkers } from './orchestration-session-workers'

const LOCAL: RuntimeClientTarget = { kind: 'local' }
const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

/** The tab the workspace's focused tab group shows. */
export function selectFocusedTab(state: AppState, worktreeId: string | null): Tab | null {
  if (!worktreeId) {
    return null
  }
  const groups = state.groupsByWorktree[worktreeId]
  const groupId = state.activeGroupIdByWorktree[worktreeId] ?? groups?.[0]?.id
  const tabId = groups?.find((group) => group.id === groupId)?.activeTabId
  return (tabId && state.unifiedTabsByWorktree[worktreeId]?.find((t) => t.id === tabId)) || null
}

/** The native chat in the workspace's focused tab group, if that group shows one. */
export function selectFocusedChatTab(state: AppState, worktreeId: string | null): Tab | null {
  const tab = selectFocusedTab(state, worktreeId)
  return tab && isStructuredTab(tab) ? tab : null
}

export type FocusedChatWorkers = {
  tab: Tab | null
  target: RuntimeClientTarget
  workers: readonly OrchestrationSessionWorker[]
  /** Pane keys whose live child work belongs to this focused chat and its workers. */
  // 属于当前聚焦聊天及其 worker 的实时子任务父 pane key。
  subagentPaneKeys: readonly string[]
  hasSubagents: boolean
}

/** The focused chat's workers, read through the shared per-chat feed. */
export function useFocusedChatWorkers(visible: boolean): FocusedChatWorkers {
  const tab = useAppStore((state) => selectFocusedChatTab(state, state.activeWorktreeId))
  const owner = useAppStore((state) => (tab ? structuredAgentSessionOwnerForTab(state, tab) : null))
  const target = useMemo(() => structuredAgentSessionTargetForHost(owner) ?? LOCAL, [owner])
  const sessionId = tab?.entityId ?? null
  const sessionIds = useMemo(() => (sessionId ? [sessionId] : []), [sessionId])
  const bySession = useOrchestrationSessionsWorkers(target, sessionIds, { visible })
  const workers = (sessionId ? bySession.get(sessionId) : undefined) ?? NO_WORKERS
  const subagentPaneKeys = useMemo(() => {
    const keys: string[] = []
    if (sessionId) {
      keys.push(chatSubagentPaneKey({ chatId: sessionId }))
    }
    for (const worker of workers) {
      const key = workerSubagentPaneKey(worker)
      if (key && !keys.includes(key)) {
        keys.push(key)
      }
    }
    return keys
  }, [sessionId, workers])
  const hasSubagents = useHasSubagentsInPaneKeys(subagentPaneKeys)
  return { tab, target, workers, subagentPaneKeys, hasSubagents }
}

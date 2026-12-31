// Subagent rows are a view over parent status entries, never a second mutable store.
// 子智能体行是父状态条目的视图，绝不维护第二份可变状态。

import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  agentChildRowContextForParent,
  buildAgentChildRowModels,
  buildLegacyAgentChildRowModels,
  flattenAgentChildRowModels,
  type AgentChildRowModel
} from '../../../../shared/agent-status/presentation/agent-child-row-model'
import {
  AGENT_STATUS_STALE_AFTER_MS,
  isAgentStatusFresh
} from '../../../../shared/agent-status/contracts/agent-status-freshness'
import { buildRunningAgentChildRowModels } from '../../../../shared/agent-status/presentation/running-agent-child-rows'
import { entryHasSubagents } from '../../../../shared/agent-status/presentation/agent-subagent-activity'
import { useAgentStatus } from '@/runtime/agent-status/use-agent-status'
import { useNow } from '@/lib/window-activity/use-now'

export type SessionSubagentActivity = {
  rows: readonly AgentChildRowModel[]
  now: number
}

const NO_ROWS: readonly AgentChildRowModel[] = []
const SUBAGENT_AGE_TICK_MS = 30_000
const SUBAGENT_NOTICE_LIMIT = 40

/** Same freshness and row rules as the workspace sidebar, for one parent entry. */
// 与工作区侧边栏相同的鲜度与行规则，作用于单个父条目。
export function subagentActivityForEntry(
  entry: AgentStatusEntry | undefined,
  now: number
): readonly AgentChildRowModel[] {
  if (!entry || !entryHasSubagents(entry)) {
    return NO_ROWS
  }
  const context = agentChildRowContextForParent(
    entry,
    isAgentStatusFresh(entry, now, AGENT_STATUS_STALE_AFTER_MS)
  )
  const built =
    entry.children !== undefined
      ? buildAgentChildRowModels(entry.children, context)
      : buildLegacyAgentChildRowModels(entry.subagents ?? [], context)
  const all = flattenAgentChildRowModels(built).filter((row) => row.kind === 'agent')
  const running = new Set(buildRunningAgentChildRowModels(entry, context).map((row) => row.id))
  // Running children lead; completed ones stay readable like finished workers.
  // 运行中的子任务在前；已完成的也像已结束 worker 一样可读。
  const ordered = [...all].sort(
    (left, right) => Number(running.has(right.id)) - Number(running.has(left.id))
  )
  return ordered.slice(0, SUBAGENT_NOTICE_LIMIT)
}

/** Subscribe to one parent pane's live child rows. */
// 订阅单个父 pane 的实时子行。
export function useSessionSubagentActivity(
  paneKey: string | null | undefined
): SessionSubagentActivity {
  const entry = useAgentStatus(paneKey)
  const has = entryHasSubagents(entry)
  const now = useNow(SUBAGENT_AGE_TICK_MS, has)
  const rows = useMemo(() => subagentActivityForEntry(entry, now), [entry, now])
  return { rows, now }
}

/** Visibility check for tabs: any candidate parent currently carries child evidence. */
// 标签页可见性检查：任一候选父级当前是否携带子任务证据。
export function useHasSubagentsInPaneKeys(paneKeys: readonly string[]): boolean {
  const keys = useMemo(() => paneKeys.filter(Boolean), [paneKeys])
  return useAppStoreKey('agentStatusByPaneKey', (statuses) =>
    keys.some((paneKey) => entryHasSubagents(statuses.get(paneKey)))
  )
}

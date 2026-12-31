// One parent session's live subagents, rendered as a separate group from orchestration workers.
// 单个父会话的实时子智能体，与编排 worker 分开展示。

import { SubagentActivityRows } from '@/components/agent/status/SubagentActivityRows'
import { useSessionSubagentActivity } from '@/lib/agent-status/subagent-activity'

export function ActivitySubagentSource({
  paneKey,
  origin,
  maxRows = 8,
  nested = false
}: {
  paneKey: string
  /** Names the chat or worker the children belong to, when the section mixes parents. */
  // 当同一分区混合多个父级时，标明子智能体所属的聊天或 worker。
  origin?: string
  maxRows?: number
  nested?: boolean
}): React.JSX.Element | null {
  const activity = useSessionSubagentActivity(paneKey)
  if (activity.rows.length === 0) {
    return null
  }
  return (
    <div className="flex min-w-0 flex-col">
      {origin ? (
        <span className="px-2 pt-1 text-2xs text-muted-foreground" title={origin}>
          {origin}
        </span>
      ) : null}
      <SubagentActivityRows activity={activity} maxRows={maxRows} nested={nested} />
    </div>
  )
}

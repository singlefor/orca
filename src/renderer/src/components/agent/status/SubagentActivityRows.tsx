// Presentational subagent rows shared by activity panels and bot chat lists.
// 活动面板与机器人聊天列表共用的子智能体展示行。

import { AgentChildRowContent } from '@/components/agent/status/AgentChildRowContent'
import { cn } from '@/lib/class-names'
import type { SessionSubagentActivity } from '@/lib/agent-status/subagent-activity'
import { agentStateLabel } from '@/lib/agent-status/presentation/agent-state-label'
import { useTranslate } from '@/i18n/use-translate'

/** Render subagent rows; the section owning it decides whether the heading is shown. */
// 渲染子智能体行；是否显示标题由外层区块决定。
export function SubagentActivityRows({
  activity,
  className,
  maxRows,
  nested = false
}: {
  activity: SessionSubagentActivity
  className?: string
  /** Cap visible rows and announce the remainder. */
  // 限制可见行数并提示剩余数量。
  maxRows?: number
  nested?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (activity.rows.length === 0) {
    return null
  }
  const rows = maxRows ? activity.rows.slice(0, maxRows) : activity.rows
  const remaining = activity.rows.length - rows.length
  return (
    <div
      className={cn('flex min-w-0 flex-col', nested && 'ml-4', className)}
      data-subagent-activity-rows=""
    >
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex min-w-0 items-center gap-1.5 rounded-sm px-2 py-1 text-xs hover:bg-accent/50"
        >
          <AgentChildRowContent
            row={row}
            now={activity.now}
            leadClassName="text-foreground"
            trailClassName="text-muted-foreground"
            separator=" · "
            lineTitle
            tooltipSide="left"
            badge={
              <span className="ml-1.5 rounded-sm bg-muted px-1 py-px text-[10px] font-normal text-muted-foreground">
                {agentStateLabel(row.displayState, t)}
              </span>
            }
          />
        </div>
      ))}
      {remaining > 0 ? (
        <span className="px-2 py-0.5 text-2xs text-muted-foreground">
          {t('bots.activity.moreSubagents', '+{{count}} more subagents', { count: remaining })}
        </span>
      ) : null}
    </div>
  )
}

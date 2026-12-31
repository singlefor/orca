// Shared child-work reads and the idle predicate used by sweep and outgrown-child recovery.
// 供空闲扫描与超限子进程恢复共享的子任务读取接口及空闲判定函数。

import type { JournalWorkAnswer } from '../../agent-session-journal/current-work/journal-work-read'

/** Read-only work probes for a structured child; null work means no held conversation. */
// 结构化子任务的只读工作探针；work 为 null 表示没有保留中的会话。
export type StructuredAgentSessionChildWorkReads = {
  /** Ended-generation turns/prompts cannot retain children; null means no held conversation. */
  // 已结束代际的轮次/提示无法保留子进程；null 表示没有保留中的会话。
  currentWork: () => Promise<JournalWorkAnswer<'child-work'> | null>
  /** Provider evidence; bounded stores may have refused a record. */
  // Provider 证据；有界存储可能已拒绝某条记录。
  childWorkOpen: () => boolean
  /** Open non-agent child work (background commands, monitors, workflows) that runs without model calls. */
  // 不调用模型但在运行的非 agent 子工作（后台命令、监控、工作流）。
  nonAgentChildWorkOpen?: () => boolean
  /** Orchestration dispatch custody; omitted when only live child-process work blocks eviction. */
  // 编排调度托管；省略时仅由存活子进程工作阻止回收。
  hasOpenDispatch?: () => boolean
  providerHoldsDispatch: () => boolean
}

/** Check turn, child, dispatch, held-send and prompt work without building a snapshot. */
// 不构建快照即可检查轮次、子进程、调度、保留发送与提示工作。
export function structuredAgentSessionChildHasOpenWork(
  reads: Omit<StructuredAgentSessionChildWorkReads, 'currentWork'>,
  work: JournalWorkAnswer<'child-work'> | null
): boolean {
  return (
    work?.activeTurn === true ||
    reads.childWorkOpen() ||
    reads.hasOpenDispatch?.() === true ||
    reads.providerHoldsDispatch() ||
    work?.actionablePrompt === true
  )
}

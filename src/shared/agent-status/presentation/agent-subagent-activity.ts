// Shared lookup rules for surfaces that list live subagent status beside workers.
// 供并列展示实时子智能体状态与 worker 的界面共享的查找规则。

import type { AgentStatusEntry } from '../contracts/agent-status-types'
import { chatPaneKey } from '../../agent-session/view/structured-agent-session-projection'

/** A chat's live status row follows its /clear successor, else its own session id. */
// 聊天实时状态行跟随 /clear 后的继任会话，否则用其自身会话 id。
export function chatSubagentPaneKey(chat: { chatId: string; liveSessionId?: string }): string {
  return chatPaneKey(chat.liveSessionId ?? chat.chatId)
}

/** A worker's live status row is its terminal pane, else its native chat session. */
// worker 的实时状态行优先取终端 pane，否则取其原生聊天会话。
export function workerSubagentPaneKey(worker: {
  paneKey?: string | null
  chatSessionId?: string | null
}): string | null {
  if (worker.paneKey) {
    return worker.paneKey
  }
  return worker.chatSessionId ? chatPaneKey(worker.chatSessionId) : null
}

/** Whether the parent row carries any agent-child evidence to project into subagent rows. */
// 父行是否携带可投影为子智能体行的智能体子任务证据。
export function entryHasSubagents(
  entry: Pick<AgentStatusEntry, 'children' | 'subagents'> | undefined
): boolean {
  return Boolean(
    entry?.children?.some((child) => child.kind === 'agent') || entry?.subagents?.length
  )
}

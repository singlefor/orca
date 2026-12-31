import type { z } from 'zod'
import { BotFailureError } from '../../../shared/bots/core/bot-failure-copy'
import { agentSessionConversationCommandFields } from '../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { BotGroup, BotGroupMessage, BotGroupSend } from '../../../shared/bots/groups/bot-group'
import type { BotGroupPostCommand } from '../../../shared/bots/groups/bot-group-clear-command'
import { botGroupMessageSummary } from './bot-group-attachments'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { chatAssigneeSessionId } from '../../runtime/orchestration/workers/lifecycle/chat-assignee'
import { sessionIdFromStructuredWorkerIncarnation } from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-incarnation'
import { resolveStructuredWorkerIdentity } from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { requireStructuredHost } from '../chats/bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'

/** Clears each targeted member's session context, and the workers those members started in this
 *  room tab, without touching the same bot's other rooms or chats. */
export async function clearBotGroupContexts(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  targetBotIds: ReadonlySet<string>
): Promise<void> {
  const host = await requireStructuredHost(groups.runtime)
  const sessions = new Set<string>()
  for (const member of group.members) {
    if (targetBotIds.has(member.botId)) {
      sessions.add(member.sessionId)
    }
  }
  for (const { dispatchId, operationId } of groups.store.roomWorkerOperations(group.id, threadId)) {
    const turn = groups.store
      .operationMessage(operationId)
      ?.turns.find((entry) => entry.operationId === operationId)
    if (!turn || !targetBotIds.has(turn.botId)) {
      continue
    }
    const dispatch = groups.db?.dispatches.getDispatchContextById(dispatchId)
    const workerSession =
      dispatch?.assignee_orca_session_id ??
      (dispatch?.assignee_handle && groups.db
        ? (chatAssigneeSessionId(dispatch.assignee_handle) ??
          sessionIdFromStructuredWorkerIncarnation(dispatch.process_incarnation) ??
          resolveStructuredWorkerIdentity(dispatch.assignee_handle, groups.db)?.sessionId)
        : undefined)
    if (workerSession) {
      sessions.add(workerSession)
    }
  }
  const failures: string[] = []
  await Promise.all(
    [...sessions].map(async (sessionId) => {
      if (!host.deps.store.getRecord(sessionId)) {
        return
      }
      const envelope = {
        sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.conversationCommand',
          sessionId,
          fields: agentSessionConversationCommandFields('clear')
        })
      }
      const outcome = await host.conversationCommand(
        { callerKey: `bot-group-clear:${group.id}` },
        { envelope, command: 'clear' }
      )
      if (!outcome.ok) {
        failures.push(outcome.refusal.message)
      }
    })
  )
  if (failures.length > 0) {
    throw new BotFailureError('groupContextClearFailed', { detail: failures[0]! })
  }
}

/** Stores a `/clear` or `/clearAll` post: no member turn runs for it. */
export async function sendBotGroupClearCommand(
  groups: BotGroupRuntime,
  group: BotGroup,
  input: z.infer<typeof BotGroupSend>,
  command: Extract<BotGroupPostCommand, { name: 'clear' | 'clearAll' }>,
  audience: readonly string[]
): Promise<BotGroupMessage> {
  const targetBotIds =
    command.name === 'clearAll'
      ? new Set(group.members.map((member) => member.botId))
      : new Set(audience)
  await clearBotGroupContexts(groups, group, input.threadId, targetBotIds)
  const stored = groups.store.append(
    {
      id: input.messageId,
      groupId: group.id,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      author: { kind: 'owner' },
      text: input.text,
      ...(input.followUps ? { followUps: input.followUps } : {}),
      command,
      createdAt: Date.now(),
      turns: []
    },
    new Map(),
    botGroupMessageSummary
  )
  groups.changed(group.id)
  return stored
}

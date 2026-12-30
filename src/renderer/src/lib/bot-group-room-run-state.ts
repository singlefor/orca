// Pure room-scoped worker rules: which member sessions a room owns and how its run state reads.
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import { isAgentStatusFresh } from '../../../shared/agent-status/contracts/agent-status-freshness'
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import { agentVerdictDisplayMark } from '../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import {
  botGroupRoom,
  findBotGroupRoom,
  type BotGroup
} from '../../../shared/bots/groups/bot-group'
import {
  sessionWorkerIsWorking,
  type OrchestrationSessionWorker
} from '../../../shared/orchestration-session-workers'
import { sessionWorkerLook } from './orchestration-session-worker-status'

const NO_WORKERS: readonly OrchestrationSessionWorker[] = []

/** Session ids of one room's current members, isolated to that room. */
export function botGroupRoomSessionIds(group: BotGroup | null, roomId: string | null): string[] {
  // A missing group or room owns no sessions.
  if (!group || !roomId) {
    return []
  }
  // A room id the group does not own (another group's room, a stale tab) owns no sessions here.
  const place = findBotGroupRoom([group], roomId)
  if (!place) {
    return []
  }
  try {
    // A thread room shows its thread's members; the group's own room shows the group's members.
    return botGroupRoom(group, place.threadId).members.map((m) => m.sessionId)
  } catch {
    // A room the group no longer owns has no live sessions.
    return []
  }
}

/** The newest worker of one member session: older history rows never decide the current run. */
export function latestSessionWorker(
  workers: readonly OrchestrationSessionWorker[]
): OrchestrationSessionWorker | null {
  let latest: OrchestrationSessionWorker | null = null
  for (const worker of workers) {
    // startedAt orders runs; ties keep the later row.
    if (!latest || worker.startedAt >= latest.startedAt) {
      latest = worker
    }
  }
  return latest
}

export type BotGroupRoomRunState = {
  /** At least one member worker is mid-turn right now. */
  running: boolean
  /** Member sessions whose latest run completed cleanly. */
  doneCount: number
  /** Member sessions whose latest run failed or ended interrupted. */
  failedCount: number
  /** Member sessions waiting on a human or out of contact; completion waits for them. */
  unsettledCount: number
}

/** Per-room run state: room workers plus member chats, never another room's or another tab's. */
export function botGroupRoomRunState({
  sessionIds,
  workersBySession,
  statuses,
  now
}: {
  sessionIds: readonly string[]
  workersBySession: ReadonlyMap<string, readonly OrchestrationSessionWorker[]>
  statuses: ReadonlyMap<string, AgentStatusEntry>
  now: number
}): BotGroupRoomRunState {
  let running = false
  let doneCount = 0
  let failedCount = 0
  let unsettledCount = 0
  // Dedupe session ids so a duplicated member never counts twice.
  for (const sessionId of new Set(sessionIds)) {
    // Status of this member's own chat, only while fresh.
    const rawEntry = statuses.get(chatPaneKey(sessionId))
    const entry = rawEntry && isAgentStatusFresh(rawEntry, now) ? rawEntry : undefined
    // Workers this member session started; the newest row speaks for its current run.
    const workers = workersBySession.get(sessionId) ?? NO_WORKERS
    const latest = latestSessionWorker(workers)
    // Mid-turn: its own chat works now, or one of its workers is actually working.
    if (entry?.state === 'working' || workers.some((worker) => sessionWorkerIsWorking(worker))) {
      running = true
      continue
    }
    // Failure outranks a clean finish for the same session; stopped is interrupted.
    const mark = entry ? agentVerdictDisplayMark(entry) : null
    const failed =
      mark === 'failed' ||
      mark === 'interrupted' ||
      latest?.state === 'failed' ||
      latest?.state === 'stopped'
    if (failed) {
      failedCount += 1
      continue
    }
    // Waiting on a human: blocked/waiting chat, or an open worker its agent reported blocked.
    const waiting =
      entry?.state === 'blocked' ||
      entry?.state === 'waiting' ||
      workers.some((worker) => sessionWorkerLook(worker).group === 'needsYou')
    if (waiting) {
      unsettledCount += 1
      continue
    }
    // Clean finish: the chat is proven done, or its newest worker completed.
    const done =
      (entry?.state === 'done' && mark !== 'unconfirmed') || latest?.state === 'completed'
    if (done) {
      doneCount += 1
      continue
    }
    // Open rests, lost contact and missing status are not settled yet.
    unsettledCount += 1
  }
  return { running, doneCount, failedCount, unsettledCount }
}

export type BotGroupRoomWorkerBuckets = {
  running: OrchestrationSessionWorker[]
  needsYou: OrchestrationSessionWorker[]
  failed: OrchestrationSessionWorker[]
  completed: OrchestrationSessionWorker[]
}

/** Partition a room's workers into the right-side list's four sections, each worker exactly once. */
export function botGroupRoomWorkerBuckets(
  workers: readonly OrchestrationSessionWorker[]
): BotGroupRoomWorkerBuckets {
  const buckets: BotGroupRoomWorkerBuckets = {
    running: [],
    needsYou: [],
    failed: [],
    completed: []
  }
  for (const worker of workers) {
    const look = sessionWorkerLook(worker)
    if (look.group === 'working') {
      buckets.running.push(worker)
    } else if (look.group === 'needsYou') {
      buckets.needsYou.push(worker)
    } else if (
      worker.state === 'failed' ||
      worker.state === 'stopped' ||
      worker.state === 'unverifiable'
    ) {
      buckets.failed.push(worker)
    } else {
      buckets.completed.push(worker)
    }
  }
  return buckets
}

export type BotGroupRoomRunMark = 'working' | 'failed' | 'failed-done' | 'done' | null

/** Which tab glyph the run state draws: work first, then failure, then completion once all settled. */
export function botGroupRoomTabRunMark(
  state: BotGroupRoomRunState,
  mode: 'split' | 'failed-only' = 'split'
): BotGroupRoomRunMark {
  if (state.running) {
    return 'working'
  }
  if (state.failedCount > 0) {
    return mode === 'split' && state.doneCount > 0 ? 'failed-done' : 'failed'
  }
  // Completion shows only after every member settled; a waiting or out-of-contact member withholds it.
  if (state.doneCount > 0 && state.unsettledCount === 0) {
    return mode === 'split' ? 'done' : null
  }
  return null
}

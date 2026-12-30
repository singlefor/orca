import { describe, expect, it } from 'vitest'
import type {
  AgentStatusEntry,
  AgentStatusState
} from '../../../shared/agent-status/contracts/agent-status-types'
import { AGENT_STATUS_STALE_AFTER_MS } from '../../../shared/agent-status/contracts/agent-status-freshness'
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import type { BotGroup } from '../../../shared/bots/groups/bot-group'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import {
  botGroupRoomRunState,
  botGroupRoomSessionIds,
  botGroupRoomTabRunMark,
  botGroupRoomWorkerBuckets,
  latestSessionWorker
} from './bot-group-room-run-state'

const NOW = 1_000_000
const FRESH_AT = NOW - 1_000
const ROOM_ID = 'bot-group-room'
const THREAD_ID = 'bot-group-thread-1'

const GROUP: BotGroup = {
  id: ROOM_ID,
  name: 'Trading',
  hostId: 'local',
  revision: 1,
  folder: 'trading',
  folderWorkspaceId: 'ws-room',
  createdAt: 1,
  members: [
    { botId: 'b1', sessionId: 's-room-1' },
    { botId: 'b2', sessionId: 's-room-2' }
  ],
  threads: [{ id: THREAD_ID, createdAt: 2, members: [{ botId: 'b1', sessionId: 's-thread-1' }] }],
  replyMode: { kind: 'all' }
}

function worker(overrides: Partial<OrchestrationSessionWorker> = {}): OrchestrationSessionWorker {
  return {
    dispatchId: 'dispatch',
    taskId: 'task',
    runId: 'run',
    title: 'Work',
    agent: 'codex',
    state: 'completed',
    liveness: 'exited',
    host: 'local',
    worktreeId: null,
    paneKey: null,
    chatSessionId: null,
    startedAt: 10,
    settledAt: 20,
    ...overrides
  }
}

function status(
  sessionId: string,
  state: AgentStatusState,
  overrides: Partial<AgentStatusEntry> = {}
): AgentStatusEntry {
  return {
    paneKey: chatPaneKey(sessionId),
    state,
    prompt: '',
    updatedAt: FRESH_AT,
    stateStartedAt: FRESH_AT,
    stateHistory: [],
    ...overrides
  }
}

function statuses(...entries: AgentStatusEntry[]): ReadonlyMap<string, AgentStatusEntry> {
  return new Map(entries.map((entry) => [entry.paneKey, entry]))
}

function workers(
  entries: Record<string, readonly OrchestrationSessionWorker[]>
): ReadonlyMap<string, readonly OrchestrationSessionWorker[]> {
  return new Map(Object.entries(entries))
}

const NO_STATUSES: ReadonlyMap<string, AgentStatusEntry> = new Map()

describe('botGroupRoomSessionIds', () => {
  it('gives each room only its own member sessions', () => {
    expect(botGroupRoomSessionIds(GROUP, ROOM_ID)).toEqual(['s-room-1', 's-room-2'])
    expect(botGroupRoomSessionIds(GROUP, THREAD_ID)).toEqual(['s-thread-1'])
  })

  it('owns no sessions for a room id the group does not own', () => {
    expect(botGroupRoomSessionIds(GROUP, 'bot-group-thread-other')).toEqual([])
    expect(botGroupRoomSessionIds(GROUP, 'other-group-room')).toEqual([])
    expect(botGroupRoomSessionIds(GROUP, null)).toEqual([])
    expect(botGroupRoomSessionIds(null, ROOM_ID)).toEqual([])
  })
})

describe('latestSessionWorker', () => {
  it('keeps the newest run, ignoring older failed rows', () => {
    const older = worker({ dispatchId: 'old', state: 'failed', startedAt: 5 })
    const newer = worker({ dispatchId: 'new', state: 'completed', startedAt: 9 })
    expect(latestSessionWorker([older, newer])?.dispatchId).toBe('new')
    expect(latestSessionWorker([newer, older])?.dispatchId).toBe('new')
  })
})

describe('botGroupRoomRunState', () => {
  it('is running while any member worker is mid-turn', () => {
    const state = botGroupRoomRunState({
      sessionIds: ['s-room-1', 's-room-2'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'done', state: 'completed' })],
        's-room-2': [worker({ dispatchId: 'work', state: 'working', activity: 'working' })]
      }),
      statuses: NO_STATUSES,
      now: NOW
    })
    expect(state).toEqual({ running: true, doneCount: 1, failedCount: 0, unsettledCount: 0 })
    expect(botGroupRoomTabRunMark(state)).toBe('working')
  })

  it('does not count an open Dispatch resting idle as mid-turn', () => {
    const state = botGroupRoomRunState({
      sessionIds: ['s-room-1'],
      workersBySession: workers({
        's-room-1': [worker({ state: 'working', activity: 'done' })]
      }),
      statuses: NO_STATUSES,
      now: NOW
    })
    expect(state.running).toBe(false)
    expect(state.unsettledCount).toBe(1)
    expect(botGroupRoomTabRunMark(state)).toBeNull()
  })

  it('shows completion only after every member worker settles', () => {
    const midRun = botGroupRoomRunState({
      sessionIds: ['s-room-1', 's-room-2'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'done', state: 'completed' })],
        's-room-2': [worker({ dispatchId: 'work', state: 'working', activity: 'working' })]
      }),
      statuses: NO_STATUSES,
      now: NOW
    })
    expect(botGroupRoomTabRunMark(midRun)).toBe('working')

    const settled = botGroupRoomRunState({
      sessionIds: ['s-room-1', 's-room-2'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'done-1', state: 'completed' })],
        's-room-2': [worker({ dispatchId: 'done-2', state: 'completed' })]
      }),
      statuses: NO_STATUSES,
      now: NOW
    })
    expect(settled).toEqual({ running: false, doneCount: 2, failedCount: 0, unsettledCount: 0 })
    expect(botGroupRoomTabRunMark(settled)).toBe('done')
    expect(botGroupRoomTabRunMark(settled, 'failed-only')).toBeNull()
  })

  it('withholds completion while a member waits for you or has no signal', () => {
    const waiting = botGroupRoomRunState({
      sessionIds: ['s-room-1', 's-room-2'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'done', state: 'completed' })]
      }),
      statuses: statuses(status('s-room-2', 'blocked')),
      now: NOW
    })
    expect(waiting).toEqual({ running: false, doneCount: 1, failedCount: 0, unsettledCount: 1 })
    expect(botGroupRoomTabRunMark(waiting)).toBeNull()
  })

  it('counts failed, stopped and interrupted members as failures', () => {
    const state = botGroupRoomRunState({
      sessionIds: ['s-room-1', 's-room-2', 's-room-3', 's-room-4'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'fail', state: 'failed' })],
        's-room-2': [worker({ dispatchId: 'stop', state: 'stopped' })],
        's-room-4': [worker({ dispatchId: 'done', state: 'completed' })]
      }),
      statuses: statuses(status('s-room-3', 'done', { interrupted: true })),
      now: NOW
    })
    expect(state).toEqual({ running: false, doneCount: 1, failedCount: 3, unsettledCount: 0 })
    expect(botGroupRoomTabRunMark(state)).toBe('failed-done')
    expect(botGroupRoomTabRunMark(state, 'failed-only')).toBe('failed')
  })

  it('ignores working status and workers outside this room', () => {
    const state = botGroupRoomRunState({
      sessionIds: ['s-room-1'],
      workersBySession: workers({
        's-room-1': [worker({ dispatchId: 'mine', state: 'completed' })],
        's-thread-1': [worker({ dispatchId: 'other', state: 'working', activity: 'working' })]
      }),
      statuses: statuses(status('s-thread-1', 'working')),
      now: NOW
    })
    expect(state).toEqual({ running: false, doneCount: 1, failedCount: 0, unsettledCount: 0 })
  })

  it('lets a stale working chat decay instead of holding the room running', () => {
    const stale = status('s-room-1', 'working', {
      updatedAt: FRESH_AT - AGENT_STATUS_STALE_AFTER_MS,
      stateStartedAt: FRESH_AT - AGENT_STATUS_STALE_AFTER_MS
    })
    const state = botGroupRoomRunState({
      sessionIds: ['s-room-1'],
      workersBySession: workers({}),
      statuses: statuses(stale),
      now: NOW
    })
    expect(state.running).toBe(false)
    expect(botGroupRoomTabRunMark(state)).toBeNull()
  })
})

describe('botGroupRoomWorkerBuckets', () => {
  it('splits workers into running, waiting, failed and completed once each', () => {
    const buckets = botGroupRoomWorkerBuckets([
      worker({ dispatchId: 'running', state: 'working', activity: 'working' }),
      worker({ dispatchId: 'blocked', state: 'working', activity: 'blocked' }),
      worker({ dispatchId: 'stopped', state: 'stopped' }),
      worker({ dispatchId: 'failed', state: 'failed' }),
      worker({ dispatchId: 'unverifiable', state: 'unverifiable' }),
      worker({ dispatchId: 'completed', state: 'completed' }),
      worker({ dispatchId: 'resting', state: 'working', activity: 'done' })
    ])
    expect(buckets.running.map((entry) => entry.dispatchId)).toEqual(['running'])
    expect(buckets.needsYou.map((entry) => entry.dispatchId)).toEqual(['blocked'])
    expect(buckets.failed.map((entry) => entry.dispatchId)).toEqual([
      'stopped',
      'failed',
      'unverifiable'
    ])
    expect(buckets.completed.map((entry) => entry.dispatchId)).toEqual(['completed', 'resting'])
  })
})

import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useFocusedChatWorkers } from '@/lib/focused-chat-workers'
import {
  chatSubagentPaneKey,
  workerSubagentPaneKey
} from '../../../../../shared/agent-status/presentation/agent-subagent-activity'
import { ActivitySubagentSource } from './ActivitySubagentSection'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { canStopOrchestrationWorker } from '@/lib/stop-orchestration-worker'
import { sessionWorkerLook } from '@/lib/orchestration-session-worker-status'
import {
  sessionWorkerIsRunning,
  sessionWorkerNeverStarted,
  type OrchestrationSessionWorker
} from '../../../../../shared/orchestration-session-workers'
import { ActivitySection, workersHeading } from './ActivitySection'
import { WorkerActivityRow } from './WorkerActivityRow'

/** The focused chat's workers: open ones (counted only while working), then those that ended; all under "Workers" once none is open. */
export function ChatWorkersActivity(): React.JSX.Element | null {
  const t = useTranslate()
  const { tab, target, workers, subagentPaneKeys, hasSubagents } = useFocusedChatWorkers(true)
  const chatSessionId = tab?.entityId
  const subagentOrigins = useMemo(() => {
    const origins = new Map<string, string>()
    if (!tab || !chatSessionId) {
      return origins
    }
    const chatName = tab.customLabel ?? tab.label
    origins.set(
      chatSubagentPaneKey({ chatId: chatSessionId }),
      t('bots.activity.startedIn', 'Started in {{name}}', { name: chatName })
    )
    for (const worker of workers) {
      const key = workerSubagentPaneKey(worker)
      if (key && !origins.has(key)) {
        origins.set(key, worker.title)
      }
    }
    return origins
  }, [chatSessionId, t, tab, workers])
  if (!tab || (workers.length === 0 && !hasSubagents)) {
    return null
  }
  const chatName = tab.customLabel ?? tab.label
  const origin = t('bots.activity.startedIn', 'Started in {{name}}', { name: chatName })
  const running = workers.filter(sessionWorkerIsRunning)
  const ended = workers.filter((worker) => !sessionWorkerIsRunning(worker))
  const row = (worker: OrchestrationSessionWorker): React.JSX.Element => (
    <WorkerActivityRow
      key={worker.dispatchId}
      dispatchId={worker.dispatchId}
      title={worker.title}
      dot={null}
      running={sessionWorkerIsRunning(worker)}
      origin={origin}
      coordinator={chatName}
      workspaceId={worker.worktreeId}
      worker={worker}
      canStop={canStopOrchestrationWorker(target)}
      target={target}
      onOpen={
        sessionWorkerNeverStarted(worker)
          ? undefined
          : () => openOrchestrationWorker(worker, target)
      }
    />
  )
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      {running.length > 0 ? (
        <>
          <ActivitySection
            title={workersHeading(
              running.filter((worker) => sessionWorkerLook(worker).group === 'working').length
            )}
          >
            {running.map(row)}
          </ActivitySection>
          {ended.length > 0 ? (
            <ActivitySection title={t('bots.activity.completed', 'Completed')}>
              {ended.map(row)}
            </ActivitySection>
          ) : null}
        </>
      ) : (
        <ActivitySection title={workersHeading(0)}>{ended.map(row)}</ActivitySection>
      )}
      {hasSubagents ? (
        <ActivitySection title={t('bots.activity.subagents', 'Subagents')}>
          {subagentPaneKeys.map((paneKey) => (
            <ActivitySubagentSource
              key={paneKey}
              paneKey={paneKey}
              origin={subagentOrigins.get(paneKey)}
            />
          ))}
        </ActivitySection>
      ) : null}
    </div>
  )
}

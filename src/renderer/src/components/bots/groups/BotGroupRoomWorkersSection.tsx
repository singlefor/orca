import { useTranslate } from '@/i18n/use-translate'
import { ActivitySection, workersHeading } from '../work/ActivitySection'
import { WorkerActivityRow } from '../work/WorkerActivityRow'
import { useBotGroupRoomWorkers } from '@/lib/bot-group-room-workers'
import { sessionWorkerLook } from '@/lib/orchestration-session-worker-status'
import {
  sessionWorkerIsRunning,
  type OrchestrationSessionWorker
} from '../../../../../shared/orchestration-session-workers'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { canStopOrchestrationWorker } from '@/lib/stop-orchestration-worker'
import { sessionWorkerNeverStarted } from '../../../../../shared/orchestration-session-workers'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import type { BotGroup } from '../../../../../shared/bots/groups/bot-group'

/** The active room's workers, split into working, needs-you, failed and finished groups. */
export function BotGroupRoomWorkersSection({
  group
}: {
  group: BotGroup
}): React.JSX.Element | null {
  const t = useTranslate()
  const { workers, target, roomId } = useBotGroupRoomWorkers(group, true)
  if (workers.length === 0) {
    return null
  }
  const roomLabel = botGroupRoomLabel(group, roomId === group.id ? undefined : roomId)
  const origin = t('bots.activity.startedIn', 'Started in {{name}}', { name: roomLabel })
  const running = workers.filter(sessionWorkerIsRunning)
  const needsYou = workers.filter(
    (w) => !sessionWorkerIsRunning(w) && sessionWorkerLook(w).group === 'needsYou'
  )
  const failed = workers.filter(
    (w) => w.state === 'failed' || w.state === 'stopped' || sessionWorkerLook(w).group === 'failed'
  )
  const completed = workers.filter((w) => w.state === 'completed')
  const otherDone = workers.filter(
    (w) =>
      !sessionWorkerIsRunning(w) && w.state === 'completed' && sessionWorkerLook(w).group === 'idle'
  )
  const row = (worker: OrchestrationSessionWorker): React.JSX.Element => (
    <WorkerActivityRow
      key={worker.dispatchId}
      dispatchId={worker.dispatchId}
      title={worker.title}
      dot={null}
      running={sessionWorkerIsRunning(worker)}
      origin={origin}
      coordinator={roomLabel}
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
  const section = (title: string, list: readonly OrchestrationSessionWorker[]) =>
    list.length > 0 ? <ActivitySection title={title}>{list.map(row)}</ActivitySection> : null
  void otherDone
  return (
    <div className="flex flex-col gap-2" data-group-room-workers="">
      <div className="px-2 pt-1 text-xs font-medium text-muted-foreground">
        {workersHeading(running.filter((w) => sessionWorkerLook(w).group === 'working').length)}
      </div>
      {section(t('bots.groups.work.working', 'Running'), running)}
      {section(t('bots.groups.work.needsYou', 'Waiting for you'), needsYou)}
      {section(t('bots.groups.work.failed', 'Failed / stopped'), failed)}
      {section(t('bots.groups.work.completed', 'Completed'), completed)}
    </div>
  )
}

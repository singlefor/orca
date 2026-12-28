import StatusIndicator from '@/components/sidebar/workspace-card/surface/StatusIndicator'
import {
  useBotGroupRoomWorkersById,
  useBotGroupRoomWorkersCompletionNotice
} from '@/lib/bot-group-room-workers'
import { BotGroupTabIcon } from './BotGroupTabIcon'

/** Room tab icon: yellow working indicator + completion toast, scoped to this room's workers. */
export function BotGroupRoomTabIcon({
  roomId,
  members
}: {
  roomId: string | null
  members: Parameters<typeof BotGroupTabIcon>[0]['members']
}): React.JSX.Element {
  const { workers, runningCount } = useBotGroupRoomWorkersById(roomId, roomId !== null)
  useBotGroupRoomWorkersCompletionNotice(roomId, runningCount, workers)
  return (
    <span className="relative inline-flex">
      <BotGroupTabIcon members={members} />
      {runningCount > 0 ? (
        <StatusIndicator
          status="working"
          showTooltip={false}
          className="absolute -right-1.5 -top-1.5 size-2.5"
        />
      ) : null}
    </span>
  )
}

import { getWorktreeHostIdentity } from '../../worktree/host-qualified-identity'
import type { Worktree } from '../../worktree/types'

/** Stable Pinned order: manual order when set, else creation order; never the active list sort. */
export function sortPinnedWorktrees<
  T extends Pick<Worktree, 'id' | 'hostId' | 'manualOrder' | 'sortOrder'>
>(worktrees: readonly T[]): T[] {
  return [...worktrees].sort((a, b) => {
    const rankA = a.manualOrder ?? a.sortOrder
    const rankB = b.manualOrder ?? b.sortOrder
    if (rankA !== rankB) {
      return rankB - rankA
    }
    return (
      getWorktreeHostIdentity(a).localeCompare(getWorktreeHostIdentity(b)) ||
      a.id.localeCompare(b.id)
    )
  })
}

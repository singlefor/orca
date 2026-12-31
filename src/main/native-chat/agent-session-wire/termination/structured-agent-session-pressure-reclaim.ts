// Starts and stops pressure-driven early reclaim of non-viewed structured sessions.
// 启动与停止压力驱动的、对未被查看结构化会话的提前回收。

import { onAdaptiveResourceDecision } from '../../../memory/adaptive-resource-governor'
import type { StructuredAgentSessionIdleSweepDeps } from './structured-agent-session-idle-sweep'

const stops = new WeakMap<StructuredAgentSessionIdleSweepDeps, () => void>()

/** Reclaim non-viewed idle sessions whenever the governor asks; replace any prior subscription. */
// 调控器要求时回收未被查看的空闲会话；重复启动会替换旧订阅。
export function startPressureReclaim(
  deps: StructuredAgentSessionIdleSweepDeps,
  release: (sessionId: string) => Promise<void>,
  isBusy: () => boolean
): void {
  stops.get(deps)?.()
  let running = false
  stops.set(
    deps,
    onAdaptiveResourceDecision((decision) => {
      if (
        running ||
        isBusy() ||
        deps.isDisposed() ||
        !decision.actions.includes('reclaim-idle-sessions')
      ) {
        return
      }
      running = true
      const tasks = [...deps.sessions.keys()].map((sessionId) =>
        release(sessionId).catch((error: unknown) =>
          deps.logger.warn('a pressure reclaim step failed', {
            scope: 'idle-pressure',
            sessionId,
            error
          })
        )
      )
      void Promise.allSettled(tasks).finally(() => {
        running = false
      })
    })
  )
}

/** Release the pressure subscription owned by this sweep instance. */
// 释放该 sweep 实例持有的压力订阅。
export function stopPressureReclaim(deps: StructuredAgentSessionIdleSweepDeps): void {
  stops.get(deps)?.()
  stops.delete(deps)
}

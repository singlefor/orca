// Adaptive host resource governor: detects low CPU/memory headroom and emits bounded reclaim actions.
// 自适应主机资源调控器：发现 CPU/内存余量不足时发出有界的回收动作，避免进程被 OOM 拖死。

import { cpus, loadavg } from 'node:os'
import { readSystemMemoryLevel, type SystemMemoryLevel } from './system-memory-pressure'
import { onHostMemorySample } from './host-memory-sample-tick'

/** Pressure level consumed by UI and lifecycle policies; monotonic within a pressure episode. */
// 供界面与生命周期策略使用的压力等级；在一次压力事件内保持单调升级。
export type AdaptiveResourceLevel = 'normal' | 'guarded' | 'critical'

/** Reclaim actions are declarative so each subsystem performs only the work it owns. */
// 回收动作采用声明式，子系统只执行自己负责的部分。
export type AdaptiveResourceAction =
  | 'reclaim-idle-sessions'
  | 'discard-hidden-browser-pages'
  | 'trim-main-caches'

/** One evaluated resource sample; null CPU means the first sample has no delta baseline yet. */
// 一次资源采样；CPU 为 null 表示首次采样尚无增量基线。
export type AdaptiveResourceSample = {
  now: number
  memoryLevel: SystemMemoryLevel
  /** Host busy CPU percent across all cores (0..100). / 全部核心的宿主机忙碌 CPU 百分比（0..100）。 */
  cpuPercent: number | null
  /** Load average per core on platforms that expose it. / 暴露负载均值的平台上每核心 1 分钟负载。 */
  loadPerCore: number | null
}

/** Decision emitted on level changes and periodically while pressure persists. */
// 在等级变化时以及压力持续期间周期性发出的决策。
export type AdaptiveResourceDecision = {
  level: AdaptiveResourceLevel
  previousLevel: AdaptiveResourceLevel
  actions: readonly AdaptiveResourceAction[]
  sample: AdaptiveResourceSample
}

type CpuTimes = { idle: number; total: number }

/** CPU busy thresholds are host-wide; CPU saturation can stall IPC even with memory left. */
// CPU 忙碌阈值按整机口径；即使内存有余，CPU 饱和也会拖住 IPC。
export const RESOURCE_CPU_GUARDED_PERCENT = 75
export const RESOURCE_CPU_CRITICAL_PERCENT = 92
/** Load average gates only platforms with meaningful load averages; Windows reports zeros. */
// 负载均值只对提供有效数值的平台生效；Windows 上报恒为零。
export const RESOURCE_LOAD_GUARDED_PER_CORE = 0.85
export const RESOURCE_LOAD_CRITICAL_PER_CORE = 1.5
/** Consecutive calm samples required before stepping pressure down one level. */
// 连续平静采样达到此次数后才允许压力等级下降一档。
export const RESOURCE_RECOVERY_SAMPLES = 3
/** While pressure persists, re-emit actions at this cadence so new idle work is reclaimed. */
// 压力持续期间按此间隔重复发出动作，确保新产生的空闲工作也被回收。
export const RESOURCE_ACTION_REFRESH_MS = 60_000

const GUARDED_ACTIONS: readonly AdaptiveResourceAction[] = [
  'reclaim-idle-sessions',
  'discard-hidden-browser-pages'
]
const CRITICAL_ACTIONS: readonly AdaptiveResourceAction[] = [...GUARDED_ACTIONS, 'trim-main-caches']

function cpuTimes(): CpuTimes | null {
  const list = cpus()
  if (list.length === 0) {
    return null
  }
  let idle = 0
  let total = 0
  for (const core of list) {
    idle += core.times.idle
    total += core.times.user + core.times.nice + core.times.sys + core.times.idle + core.times.irq
  }
  return total > 0 ? { idle, total } : null
}

/**
 * Cross-platform busy CPU percent sampler based on os.cpus() deltas; null until a baseline exists.
 * 基于 os.cpus() 增量的跨平台忙碌 CPU 采样器；拿到基线前返回 null。
 */
export function createHostCpuSampler(read: () => CpuTimes | null = cpuTimes): () => number | null {
  let previous: CpuTimes | null = null
  return () => {
    const current = read()
    if (!current) {
      return null
    }
    const prior = previous
    previous = current
    if (!prior) {
      return null
    }
    const totalDelta = current.total - prior.total
    const idleDelta = current.idle - prior.idle
    if (totalDelta <= 0 || idleDelta < 0) {
      return null
    }
    const busy = 100 * (1 - idleDelta / totalDelta)
    return Math.min(100, Math.max(0, busy))
  }
}

function memoryLevelOf(level: SystemMemoryLevel): AdaptiveResourceLevel {
  return level === 'critical' ? 'critical' : level === 'moderate' ? 'guarded' : 'normal'
}

function maxLevel(a: AdaptiveResourceLevel, b: AdaptiveResourceLevel): AdaptiveResourceLevel {
  if (a === 'critical' || b === 'critical') {
    return 'critical'
  }
  return a === 'guarded' || b === 'guarded' ? 'guarded' : 'normal'
}

function levelRank(level: AdaptiveResourceLevel): number {
  return level === 'critical' ? 2 : level === 'guarded' ? 1 : 0
}

function cpuLevel(cpuPercent: number | null, loadPerCore: number | null): AdaptiveResourceLevel {
  const cpu = cpuPercent ?? 0
  if (cpu >= RESOURCE_CPU_CRITICAL_PERCENT) {
    return 'critical'
  }
  if (cpu >= RESOURCE_CPU_GUARDED_PERCENT) {
    return 'guarded'
  }
  // Load average is a slower host signal, so it only adds pressure when CPU is not idle.
  // 负载均值变化较慢，只在 CPU 并非空闲时叠加压力判断。
  if (loadPerCore !== null) {
    if (loadPerCore >= RESOURCE_LOAD_CRITICAL_PER_CORE) {
      return 'critical'
    }
    if (loadPerCore >= RESOURCE_LOAD_GUARDED_PER_CORE) {
      return 'guarded'
    }
  }
  return 'normal'
}

function actionsFor(level: AdaptiveResourceLevel): readonly AdaptiveResourceAction[] {
  if (level === 'critical') {
    return CRITICAL_ACTIONS
  }
  return level === 'guarded' ? GUARDED_ACTIONS : []
}

function loadPerCoreOf(): number | null {
  if (process.platform === 'win32') {
    return null
  }
  const cores = cpus().length
  if (cores <= 0) {
    return null
  }
  const oneMinute = loadavg()[0]
  return Number.isFinite(oneMinute) && oneMinute >= 0 ? oneMinute / cores : null
}

export type AdaptiveResourceGovernorOptions = {
  now: () => number
  readMemoryLevel: () => SystemMemoryLevel
  readCpuPercent: () => number | null
  readLoadPerCore: () => number | null
  emit: (decision: AdaptiveResourceDecision) => void
}

/** Governor surface used by the singleton and injected tests. / 单例与注入测试使用的调控器接口。 */
export type AdaptiveResourceGovernor = {
  sample: () => AdaptiveResourceDecision | null
  level: () => AdaptiveResourceLevel
  systemMemoryLevel: () => SystemMemoryLevel
}

/** Pure state machine behind the governor; timer/subscription wiring stays outside for testability. */
// 调控器的纯状态机；定时器与订阅接线留在外部，便于测试注入。
export function createAdaptiveResourceGovernor(
  options: AdaptiveResourceGovernorOptions
): AdaptiveResourceGovernor {
  let level: AdaptiveResourceLevel = 'normal'
  let calmSamples = 0
  let lastEmittedAt = Number.NEGATIVE_INFINITY
  let lastMemoryLevel: SystemMemoryLevel = 'none'

  return {
    sample: () => {
      const now = options.now()
      const memoryLevel = options.readMemoryLevel()
      const cpuPercent = options.readCpuPercent()
      const loadPerCore = options.readLoadPerCore()
      const raw = maxLevel(memoryLevelOf(memoryLevel), cpuLevel(cpuPercent, loadPerCore))
      let next = level
      if (levelRank(raw) > levelRank(level)) {
        // Escalate immediately; recovery waits for calm samples so pressure does not flap.
        // 升级立即生效；降级等待连续平静采样，避免压力等级反复抖动。
        next = raw
        calmSamples = 0
      } else if (levelRank(raw) < levelRank(level)) {
        calmSamples += 1
        if (calmSamples >= RESOURCE_RECOVERY_SAMPLES) {
          next = raw
          calmSamples = 0
        }
      } else {
        calmSamples = 0
      }
      lastMemoryLevel = memoryLevel
      const changed = next !== level
      const refreshDue = next !== 'normal' && now - lastEmittedAt >= RESOURCE_ACTION_REFRESH_MS
      const previousLevel = level
      level = next
      if (!changed && !refreshDue) {
        return null
      }
      lastEmittedAt = now
      const sample: AdaptiveResourceSample = { now, memoryLevel, cpuPercent, loadPerCore }
      const decision: AdaptiveResourceDecision = {
        level,
        previousLevel,
        actions: actionsFor(level),
        sample
      }
      options.emit(decision)
      return decision
    },
    level: () => level,
    systemMemoryLevel: () => lastMemoryLevel
  }
}

const listeners = new Set<(decision: AdaptiveResourceDecision) => void>()
let governor: AdaptiveResourceGovernor | null = null
let unsubscribeTick: (() => void) | null = null
let started = false

/** Subscribe to level decisions; handler failures are isolated from other consumers. */
// 订阅等级决策；单个处理函数异常不会影响其他订阅者。
export function onAdaptiveResourceDecision(
  listener: (decision: AdaptiveResourceDecision) => void
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(decision: AdaptiveResourceDecision): void {
  if (decision.level !== decision.previousLevel) {
    console.warn('[resource-governor] pressure level changed', {
      from: decision.previousLevel,
      to: decision.level,
      memoryLevel: decision.sample.memoryLevel,
      cpuPercent: decision.sample.cpuPercent,
      loadPerCore: decision.sample.loadPerCore,
      actions: decision.actions
    })
  }
  for (const listener of listeners) {
    try {
      listener(decision)
    } catch (error: unknown) {
      console.warn('[resource-governor] handler failed', error)
    }
  }
}

/** Start the singleton governor on the periodic host memory tick; idempotent. */
// 在周期性主机内存采样上启动单例调控器；重复调用安全。
export function startAdaptiveResourceGovernor(): () => void {
  if (started && governor) {
    return stopAdaptiveResourceGovernor
  }
  const sampleCpu = createHostCpuSampler()
  governor = createAdaptiveResourceGovernor({
    now: () => Date.now(),
    readMemoryLevel: () => readSystemMemoryLevel(),
    readCpuPercent: sampleCpu,
    readLoadPerCore: loadPerCoreOf,
    emit
  })
  started = true
  unsubscribeTick = onHostMemorySample(() => {
    governor?.sample()
  })
  // Prime once so a host already under pressure reacts before the first periodic sample.
  // 先立即采样一次，使已处于压力中的主机无需等首个周期采样。
  governor.sample()
  return stopAdaptiveResourceGovernor
}

/** Stop the singleton governor and drop its tick subscription. */
// 停止单例调控器并释放采样订阅。
export function stopAdaptiveResourceGovernor(): void {
  unsubscribeTick?.()
  unsubscribeTick = null
  governor = null
  started = false
}

/** Current governor level; falls back to direct memory pressure when not started (tests/CLI). */
// 当前调控等级；未启动时（测试/CLI）回退为直接读取内存压力。
export function currentAdaptiveResourceLevel(): AdaptiveResourceLevel {
  if (governor) {
    return governor.level()
  }
  return memoryLevelOf(readSystemMemoryLevel())
}

/** System memory level that combines direct readings with governor CPU pressure. */
// 结合直接内存读数与调控器 CPU 压力后的系统内存等级。
export function governedSystemMemoryLevel(): SystemMemoryLevel {
  const level = currentAdaptiveResourceLevel()
  return level === 'critical' ? 'critical' : level === 'guarded' ? 'moderate' : 'none'
}

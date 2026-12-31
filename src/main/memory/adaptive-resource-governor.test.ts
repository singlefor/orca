import { expect, it } from 'vitest'
import type { SystemMemoryLevel } from './system-memory-pressure'
import {
  createAdaptiveResourceGovernor,
  createHostCpuSampler,
  RESOURCE_ACTION_REFRESH_MS,
  RESOURCE_RECOVERY_SAMPLES,
  type AdaptiveResourceDecision,
  type AdaptiveResourceLevel
} from './adaptive-resource-governor'

const ROUNDS = 50
const SAMPLE_INTERVAL_MS = 10_000

function expectedRaw(memory: SystemMemoryLevel, cpu: number): AdaptiveResourceLevel {
  if (memory === 'critical' || cpu >= 92) {
    return 'critical'
  }
  return memory === 'moderate' || cpu >= 75 ? 'guarded' : 'normal'
}

it('derives CPU busy percent from cumulative cpu times and ignores bad baselines', () => {
  const snapshots = [
    { idle: 100, total: 200 },
    { idle: 150, total: 300 }, // 50 busy / 100 delta => 50%
    { idle: 150, total: 400 }, // 0 idle / 100 delta => 100%
    { idle: 50, total: 50 } // total delta 0 => null
  ]
  let index = 0
  const sample = createHostCpuSampler(() => snapshots[Math.min(index++, snapshots.length - 1)])
  expect(sample()).toBeNull()
  expect(sample()).toBe(50)
  expect(sample()).toBe(100)
  expect(sample()).toBeNull()
})

it('governs pressure across 50 simulated rounds with immediate escalation and hysteretic recovery', () => {
  let now = 1_000
  let memory: SystemMemoryLevel = 'none'
  let cpu = 0
  const emitted: AdaptiveResourceDecision[] = []
  const governor = createAdaptiveResourceGovernor({
    now: () => now,
    readMemoryLevel: () => memory,
    readCpuPercent: () => cpu,
    readLoadPerCore: () => null,
    emit: (decision) => emitted.push(decision)
  })

  // Deterministic 50-round pressure profile: normal, memory guard, CPU critical, recovery, mixed.
  // 确定性 50 轮压力序列：正常、内存预警、CPU 临界、恢复、混合场景。
  const profile = (round: number): { memory: SystemMemoryLevel; cpu: number } => {
    const phase = round % 10
    if (phase <= 1) {
      return { memory: 'none', cpu: 20 }
    }
    if (phase === 2 || phase === 3) {
      return { memory: 'moderate', cpu: 30 }
    }
    if (phase === 4) {
      return { memory: 'none', cpu: 95 }
    }
    if (phase === 5) {
      return { memory: 'critical', cpu: 40 }
    }
    if (phase <= 7) {
      return { memory: 'moderate', cpu: 80 }
    }
    return { memory: 'none', cpu: 10 }
  }

  const rank = (level: AdaptiveResourceLevel): number =>
    level === 'critical' ? 2 : level === 'guarded' ? 1 : 0
  let expected: AdaptiveResourceLevel = 'normal'
  let calmStreak = 0
  for (let round = 0; round < ROUNDS; round++) {
    const next = round < ROUNDS - 4 ? profile(round) : { memory: 'none' as const, cpu: 10 }
    memory = next.memory
    cpu = next.cpu
    now += SAMPLE_INTERVAL_MS
    const before = governor.level()
    const raw = expectedRaw(memory, cpu)

    // Escalation is immediate; de-escalation needs consecutive calm samples and drops one tier.
    // 升级立即生效；降级需要连续平静采样并下降一档。
    if (rank(raw) > rank(expected)) {
      expected = raw
      calmStreak = 0
    } else if (rank(raw) < rank(expected)) {
      calmStreak += 1
      if (calmStreak >= RESOURCE_RECOVERY_SAMPLES) {
        expected = raw
        calmStreak = 0
      }
    } else {
      calmStreak = 0
    }

    const decision = governor.sample()
    const after = governor.level()
    expect(after).toBe(expected)
    if (decision) {
      expect(decision.level).toBe(after)
      expect(decision.previousLevel).toBe(before)
      if (decision.level === 'normal') {
        expect(decision.actions).toEqual([])
      } else if (decision.level === 'guarded') {
        expect(decision.actions).toContain('reclaim-idle-sessions')
        expect(decision.actions).not.toContain('trim-main-caches')
      } else {
        expect(decision.actions).toContain('trim-main-caches')
      }
    }
  }

  // The final normal rounds must bring the governor back to normal.
  // 末尾的正常采样轮必须让调控器恢复为 normal。
  expect(governor.level()).toBe('normal')

  // Emissions stay bounded: level changes plus at most one periodic refresh per interval.
  // 发出次数有界：等级变化加上每个间隔最多一次周期刷新。
  expect(emitted.length).toBeLessThanOrEqual(ROUNDS)
  let lastAt = Number.NEGATIVE_INFINITY
  for (const decision of emitted) {
    const gap = decision.sample.now - lastAt
    if (decision.level === decision.previousLevel) {
      expect(gap).toBeGreaterThanOrEqual(RESOURCE_ACTION_REFRESH_MS)
    }
    lastAt = decision.sample.now
  }
})

it('re-emits non-normal actions on the refresh cadence without flapping', () => {
  let now = 0
  const decisions: AdaptiveResourceDecision[] = []
  const governor = createAdaptiveResourceGovernor({
    now: () => now,
    readMemoryLevel: () => 'moderate',
    readCpuPercent: () => 20,
    readLoadPerCore: () => null,
    emit: (decision) => decisions.push(decision)
  })
  governor.sample()
  now += RESOURCE_ACTION_REFRESH_MS - 1
  expect(governor.sample()).toBeNull()
  now += 1
  expect(governor.sample()?.level).toBe('guarded')
  expect(decisions).toHaveLength(2)
  expect(decisions.every((decision) => decision.actions.includes('reclaim-idle-sessions'))).toBe(
    true
  )
})

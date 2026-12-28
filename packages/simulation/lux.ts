import type { Sample } from '../domain/index.js'
import { simulate, type Rule, type Input } from './engine.js'

export interface LuxConfig {
  dark: number
  bright: number
  darkMinutes: number
  brightMinutes: number
  watts: number
  initialOn: boolean
  maxGapMinutes: number
}

export const reference: LuxConfig = {
  dark: 40,
  bright: 100,
  darkMinutes: 5,
  brightMinutes: 15,
  watts: 10,
  initialOn: false,
  maxGapMinutes: 60,
}
export const alternatives = [
  reference,
  { ...reference, bright: 80 },
  { ...reference, dark: 30, bright: 60 },
  { ...reference, dark: 20, bright: 50 },
]

const minute = 60_000
export function validateLux(c: LuxConfig) {
  return (
    [c.dark, c.bright, c.darkMinutes, c.brightMinutes, c.watts, c.maxGapMinutes].every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 10_000_000,
    ) &&
    c.bright > c.dark &&
    c.maxGapMinutes >= 1 &&
    typeof c.initialOn === 'boolean'
  )
}

export function luxRules(c: LuxConfig): Rule[] {
  return [true, false].map((on) => {
    const id = on ? 'dark' : 'bright'
    const cancel = [{ op: 'cancel' as const, timer: id }]
    return {
      id,
      triggers: ['lux'],
      when: {
        op: 'all',
        tests: [
          { op: on ? 'lt' : 'gt', key: 'lux', value: on ? c.dark : c.bright },
          { op: 'eq', key: 'light', value: !on },
        ],
      },
      actions: [
        {
          op: 'set',
          key: 'light',
          value: on,
          timer: id,
          delay: Math.round(minute * (on ? c.darkMinutes : c.brightMinutes)),
        },
      ],
      otherwise: cancel,
      error: cancel,
    }
  })
}

/** Last observation carried forward only to a declared expiry. A stale input
 * cannot complete a pending transition or contribute to energy estimates. */
export function simulateLux(samples: Sample[], config: Partial<LuxConfig>, from: number, until: number) {
  const c = { ...reference, ...config }
  if (!validateLux(c) || from >= until) throw new RangeError('Invalid hysteresis scenario')
  const points = samples.filter((s) => s.at >= from && s.at <= until).sort((a, b) => a.at - b.at)
  const inputs: Input[] = []
  let expiry: number | null = null
  let aggregated = false
  function expire(at: number) {
    if (expiry !== null && expiry < at) {
      inputs.push({ at: expiry, key: 'lux', value: null })
      expiry = null
    }
  }
  for (const point of points) {
    expire(point.at)
    const value =
      typeof point.value === 'number' &&
      Number.isFinite(point.value) &&
      point.value >= 0 &&
      point.quality !== 'unknown'
        ? point.value
        : null
    aggregated ||= point.quality === 'aggregated'
    inputs.push({ at: point.at, key: 'lux', value })
    expiry = value === null ? null : point.at + Math.round(c.maxGapMinutes * minute)
  }
  expire(until + 1)

  const result = simulate({
    from,
    until,
    initial: { light: c.initialOn },
    rules: luxRules(c),
    samples: inputs,
    maxSteps: 1_000_000,
  })
  let lux: number | null = null,
    last = from,
    gap: number | null = from
  let on = c.initialOn,
    onMs = 0,
    darkWhileOffMs = 0,
    activations = 0,
    deactivations = 0,
    shortCycles = 0
  let firstOn: number | null = null,
    lastOff: number | null = null,
    started: number | null = null
  const transitions: { at: number; on: boolean }[] = []
  const gaps: { from: number; until: number }[] = []

  function advance(at: number) {
    if (lux !== null) {
      if (on) onMs += at - last
      else if (lux < c.dark) darkWhileOffMs += at - last
    }
    last = at
  }
  for (const entry of result.trace) {
    if (entry.kind === 'input') {
      advance(entry.at)
      lux = typeof entry.value === 'number' ? entry.value : null
      if (lux === null) {
        gap ??= entry.at
        started = null
      } else if (gap !== null) {
        if (entry.at > gap) gaps.push({ from: gap, until: entry.at })
        gap = null
      }
    } else if (entry.kind === 'write') {
      advance(entry.at)
      on = entry.value === true
      transitions.push({ at: entry.at, on })
      if (on) {
        activations++
        firstOn ??= entry.at
        started = entry.at
      } else {
        deactivations++
        lastOff = entry.at
        if (started !== null && entry.at - started < 5 * minute) shortCycles++
      }
    }
  }
  if (result.limited) gap ??= last
  if (gap !== null && gap < until) gaps.push({ from: gap, until })
  advance(until)
  const known = until - from - gaps.reduce((sum, item) => sum + item.until - item.from, 0)
  return {
    transitions,
    gaps,
    aggregated,
    limited: result.limited,
    trace: result.trace,
    coverage: known / (until - from),
    metrics:
      known > 0 && !result.limited
        ? {
            onMs,
            kWh: ((onMs / 3_600_000) * c.watts) / 1000,
            activations,
            deactivations,
            firstOn,
            lastOff,
            shortCycles,
            darkWhileOffMs,
          }
        : null,
  }
}

/** Fixed-seed xorshift noise is generated from the seed alone, never wall time. */
export function daylight(seed: number, from: number, until: number): Sample[] {
  if (
    !Number.isSafeInteger(seed) ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(until) ||
    until <= from ||
    until - from > 31 * 86400000
  )
    throw new RangeError('Invalid synthetic input')
  const points: Sample[] = []
  let n = seed || 1
  for (let at = from; at <= until; at += minute * 2) {
    n ^= n << 13
    n ^= n >>> 17
    n ^= n << 5
    const noise = ((n >>> 0) / 4294967296 - 0.5) * 22
    const hour = ((at - from) / 3_600_000) % 24
    const day = Math.max(0, Math.sin((Math.PI * (hour - 5)) / 15))
    const cloud = Math.exp(-((hour - 10) ** 2) / 0.16) * 0.9 + Math.exp(-((hour - 14) ** 2) / 0.3) * 0.8
    points.push({
      at,
      value: Math.max(0, Math.round(170 * day * (1 - cloud) + noise + 2)),
      quality: 'synthetic',
    })
  }
  return points
}

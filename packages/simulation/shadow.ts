import type { Sample } from '../domain/index.js'
import { reference, simulateLux, type LuxConfig } from './lux.js'

type Divergence = { from: number; until: number; actual: boolean; on: boolean }
type Update = { at: number; key: 'actual' | 'light' | 'lux'; value: Sample['value'] }

/** Compare the counterfactual and observed state only when both sides
 * have usable input. On/off events persist until superseded or invalidated. */
export function compareShadow(
  lux: Sample[],
  light: Sample[],
  from: number,
  until: number,
  config: Partial<LuxConfig>,
) {
  const simulated = simulateLux(lux, config, from, until)
  const { initialOn, dark, watts } = { ...reference, ...config }
  const divergences: Divergence[] = []
  const updates: Update[] = []
  for (const point of light) {
    if (point.at <= until && Number.isSafeInteger(point.at)) {
      updates.push({ at: point.at, key: 'actual', value: point.quality === 'unknown' ? null : point.value })
    }
  }
  for (const entry of simulated.trace) {
    if (entry.kind === 'input' || entry.kind === 'write') {
      updates.push({
        at: entry.at,
        key: entry.kind === 'input' ? 'lux' : 'light',
        value: entry.value ?? null,
      })
    }
  }
  let last = from,
    actual: boolean | null = null,
    on = initialOn,
    reading: number | null = null
  let actualMs = 0,
    simulatedMs = 0,
    darkWhileOffMs = 0,
    known = 0
  function advance(time: number) {
    if (time <= last) return
    const ms = time - last
    if (actual !== null && reading !== null && !simulated.limited) {
      known += ms
      if (actual) actualMs += ms
      if (on) simulatedMs += ms
      if (!on && reading < dark) darkWhileOffMs += ms
      if (actual !== on) {
        const previous = divergences.at(-1)
        if (previous?.until === last && previous.actual === actual) previous.until = time
        else divergences.push({ from: last, until: time, actual, on })
      }
    }
    last = time
  }
  for (const update of updates.sort((a, b) => a.at - b.at)) {
    advance(update.at)
    if (update.key === 'actual') actual = typeof update.value === 'boolean' ? update.value : null
    if (update.key === 'light') on = update.value === true
    if (update.key === 'lux') reading = typeof update.value === 'number' ? update.value : null
  }
  advance(until)
  const savedMs = actualMs - simulatedMs
  return {
    simulated,
    coverage: known / (until - from),
    divergences,
    metrics: known
      ? { actualMs, simulatedMs, savedMs, savedKWh: (savedMs * watts) / 3_600_000_000, darkWhileOffMs }
      : null,
  }
}

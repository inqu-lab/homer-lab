import { DAY, HOUR, type Device, type LabEvent, type Sample } from '../domain/index.js'

export const mean = (v: number[]) => (v.length ? v.reduce((sum, n) => sum + n, 0) / v.length : null)
export const median = (v: number[]) => {
  const values = [...v].sort((a, b) => a - b)
  return values.length
    ? (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
    : null
}
export function reading(device: Device | undefined, key: string) {
  const n = device?.capabilities[key]?.value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
export function dewPoint(celsius: number | null, relative: number | null) {
  if (
    celsius === null ||
    celsius < -45 ||
    celsius > 60 ||
    relative === null ||
    relative <= 0 ||
    relative > 100
  )
    return null
  const factor = Math.log(relative / 100) + (17.62 * celsius) / (243.12 + celsius)
  return (243.12 * factor) / (17.62 - factor)
}

export function thermalModel(samples: Sample[], target: number) {
  const values: number[] = [],
    heating: number[] = [],
    cooling: number[] = [],
    gaps: number[] = []
  const latest = samples.at(-1)
  let uninterrupted = 0,
    jumps = 0
  for (const [i, s] of samples.entries()) {
    if (s.quality === 'unknown' || typeof s.value !== 'number') {
      uninterrupted = i + 1
      continue
    }
    values.push(s.value)
    const previous = samples[i - 1]
    if (!previous || typeof previous.value !== 'number' || previous.quality === 'unknown') continue
    const elapsed = (s.at - previous.at) / HOUR
    if (elapsed <= 0) continue
    gaps.push(elapsed * 60)
    if (elapsed > 1) {
      uninterrupted = i
      continue
    }
    const change = s.value - previous.value
    if (Math.abs(change) >= 3 && elapsed <= 0.25) jumps++
    if (elapsed < 1 / 60) continue
    if (change > 0) heating.push(change / elapsed)
    if (change < 0) cooling.push(change / elapsed)
  }
  const average = mean(values)
  const variance = average === null ? null : mean(values.map((v) => (v - average) ** 2))
  const recent = latest
    ? samples
        .slice(uninterrupted)
        .filter((s) => latest.at - s.at <= HOUR * 1.5 && typeof s.value === 'number')
    : []
  let slope: number | null = null,
    hours: number | null = null
  if (
    latest &&
    typeof latest.value === 'number' &&
    recent.length >= 4 &&
    latest.at - recent[0].at >= HOUR / 2
  ) {
    const times = recent.map((s) => (s.at - latest.at) / HOUR)
    const center = mean(times)!
    const denominator = times.reduce((sum, time) => sum + (time - center) ** 2, 0)
    slope = recent.reduce((sum, s, i) => sum + (times[i] - center) * Number(s.value), 0) / denominator
    const eta = (target - latest.value) / slope
    if (Math.abs(slope) >= 0.1 && eta >= 0 && eta <= 6) hours = eta
  }
  return {
    average,
    deviation: variance === null ? null : Math.sqrt(variance),
    jumps,
    heating: median(heating),
    cooling: median(cooling),
    frequencyMinutes: median(gaps),
    slope,
    hours,
  }
}

export function binaryStats(samples: Sample[], from: number, until: number, maximumAge = Infinity) {
  let known = 0,
    active = 0,
    switches = 0,
    short = 0
  const starts: number[] = []
  let previous: boolean | null = null,
    last: number | null = null,
    expiry = -Infinity
  for (const [index, point] of samples.entries()) {
    if (point.at > until) break
    if (point.at > expiry || point.quality === 'unknown' || typeof point.value !== 'boolean') {
      previous = null
      last = null
    }
    if (point.quality === 'unknown' || typeof point.value !== 'boolean') continue
    expiry = point.at + maximumAge
    const ms = Math.max(
      0,
      Math.min(expiry, samples[index + 1]?.at ?? until, until) - Math.max(point.at, from),
    )
    known += ms
    if (point.value) active += ms
    if (point.at >= from && previous !== null && point.value !== previous) {
      switches++
      if (point.value) starts.push(point.at)
      if (last !== null && point.at - last < 120000) short++
      last = point.at
    }
    previous = point.value
  }
  return { known, active, switches, short, starts }
}

export type Calibration = { half: number; full: number }
export function contribution(level: number | null, curve: Calibration) {
  if (level === null || level < 0 || level > 1 || curve.half < 0 || curve.full < curve.half) return null
  return level <= 0.5 ? 2 * level * curve.half : curve.half + 2 * (level - 0.5) * (curve.full - curve.half)
}

export function activity(events: LabEvent[], zone: string, from: number, until: number) {
  const points = events.filter(
    (e) => e.zone === zone && e.at >= from && e.at <= until && e.value === true && e.quality !== 'unknown',
  )
  let occupiedMs = 0,
    cursor = from
  const ordered = points.sort((a, b) => a.at - b.at)
  for (const event of ordered) {
    const end = Math.min(until, event.at + 15 * 60000)
    occupiedMs += Math.max(0, end - Math.max(cursor, event.at))
    cursor = end
  }
  return { events: points.length, occupiedMs, latest: ordered.at(-1)?.at ?? null }
}

export function demand(
  events: LabEvent[],
  zone: string,
  begin: number,
  now: number,
  cleaned: number | null,
  guests: boolean,
) {
  const from = Math.max(begin, cleaned ?? begin)
  const stats = activity(events, zone, from, now)
  const ageDays = cleaned === null ? null : Math.max(0, (now - cleaned) / DAY)
  const score = Math.round(
    Math.min(
      100,
      Math.min(40, stats.events * 2) +
        Math.min(20, (stats.occupiedMs / HOUR) * 4) +
        (ageDays === null ? 0 : Math.min(30, ageDays * 6)) +
        (guests ? 10 : 0),
    ),
  )
  return { ...stats, ageDays, score: stats.events || ageDays !== null ? score : null }
}

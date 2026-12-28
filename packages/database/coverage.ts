import type { DatabaseSync } from 'node:sqlite'
import { HOUR, type Mode } from '../domain/index.js'

export interface Interval {
  from: number
  to: number
  kind: 'missing' | 'stale'
}

export function coverage(db: DatabaseSync, from: number, to: number, mode: Mode) {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    from > to ||
    to > 8640000000000000
  )
    throw new RangeError('Invalid coverage window')
  const intervalMs = mode === 'demo' ? HOUR : 300000
  const graceMs = 60000
  const gaps: Interval[] = []
  function add(start: number, end: number, kind: Interval['kind']) {
    if (start > end) return
    const last = gaps.at(-1)
    if (last && last.kind === kind && last.to + 1 === start) last.to = end
    else gaps.push({ from: start, to: end, kind })
  }

  // Include the predecessor, since replay may already have a baseline at from.
  const rows = db
    .prepare(
      `SELECT at,synced_at,valid_until FROM states
       WHERE at BETWEEN coalesce((SELECT max(at) FROM states WHERE at<=?),?) AND ?
       ORDER BY at`,
    )
    .iterate(from, from, to)

  let cursor = from
  let expires = from - 1
  let fresh = from - 1
  function finish(end: number) {
    add(Math.max(cursor, fresh + 1), Math.min(end, expires), 'stale')
    add(Math.max(cursor, expires + 1), end, 'missing')
  }
  for (const row of rows) {
    const at = Number(row.at)
    finish(at - 1)
    cursor = Math.max(from, at)
    expires = row.valid_until == null ? to : Number(row.valid_until)
    // A materialized retention checkpoint does not renew the observation.
    fresh = row.synced_at == null ? at - 1 : Number(row.synced_at) + intervalMs + graceMs
  }
  finish(to)
  return { intervalMs, graceMs, gaps }
}

import { DatabaseSync, type StatementSync } from 'node:sqlite'
import {
  applyChange,
  DAY,
  emptyInventory,
  type Change,
  type Inventory,
  type LabEvent,
  type Preferences,
  type Sample,
  type StateSnapshot,
  type Incident,
  type ConfigurationSnapshot,
} from '../domain/index.js'
import { migrate } from './migrations.js'
export function configuration(inv: Inventory) {
  return {
    ...inv,
    devices: inv.devices.map(({ available, capabilities, raw, ...d }) => {
      const {
        available: _a,
        capabilitiesObj: _c,
        lastSeen: _l,
        energyObj: _e,
        unavailableMessage: _u,
        ...config
      } = raw
      return {
        ...d,
        raw: config,
        capabilities: Object.values(capabilities).map(({ id, unit }) => ({ id, unit })),
      }
    }),
    variables: inv.variables.map(({ value, raw, ...v }) => {
      const { value: _v, ...config } = raw
      return { ...v, raw: config }
    }),
    zones: inv.zones.map(({ raw, ...z }) => {
      const { active, lastUpdated, activeLastUpdated, ...config } = raw
      return { ...z, raw: config }
    }),
  }
}
function event(row: any): LabEvent {
  return {
    ...row,
    previous: row.previous == null ? undefined : JSON.parse(row.previous),
    value: JSON.parse(row.value),
    bookmarked: !!row.bookmarked,
  }
}
const field = ({ kind, id, key }: Pick<Change, 'kind' | 'id' | 'key'>) => JSON.stringify([kind, id, key])

export interface Filter {
  from?: number
  to?: number
  kind?: string
  id?: string
  key?: string
  q?: string
  bookmark?: boolean
  limit?: number
  offset?: number
}
export class Store {
  db: DatabaseSync
  inventory = emptyInventory()
  lastSync = 0
  updated = 0
  version = 0
  settings: Preferences = {
    intelligence: {},
    acknowledged: [],
    scenarios: {},
    notes: '',
    retention: 90,
    order: [],
    hidden: [],
    wide: [],
    experiments: [],
    floors: [],
  }
  private insert: StatementSync
  private watermark = new Map<string, number>()
  private baselineAt = 0
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON',
    )
    migrate(this.db)
    this.insert = this.db.prepare(
      'INSERT INTO events(at,kind,id,key,name,zone,source,quality,value,previous,uid,correlation,flowId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING',
    )
    const saved = this.db.prepare('SELECT data FROM preferences WHERE id=1').get()
    if (saved) Object.assign(this.settings, JSON.parse(String(saved.data)))
    const now = Date.now()
    const state = this.restore(now, (change) => {
      this.watermark.set(field(change), change.at)
      this.updated = Math.max(this.updated, change.at)
    })
    if (state) {
      this.inventory = state.inventory
      this.version = state.version
      this.lastSync = state.at
      this.updated = Math.max(this.lastSync, this.updated)
      this.baselineAt = Number(this.db.prepare('SELECT max(at) AS at FROM states WHERE at<=?').get(now)?.at)
    }
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  save(settings: Partial<Preferences>) {
    const next = { ...this.settings, ...settings }
    this.db.prepare('REPLACE INTO preferences VALUES(1,?)').run(JSON.stringify(next))
    this.settings = next
  }
  sync(inv: Inventory, at = Date.now(), label = '') {
    const previous = this.inventory
    const data = JSON.stringify(configuration(inv))
    const version = this.transaction(() => {
      const old = this.db.prepare('SELECT * FROM versions ORDER BY seq DESC LIMIT 1').get()
      let seq = Number(old?.seq)
      if (!old || old.data !== data || label) {
        seq = Number(
          this.db.prepare('INSERT INTO versions(at,label,data) VALUES(?,?,?)').run(at, label, data)
            .lastInsertRowid,
        )
      }
      this.checkpoint(at, seq, inv, at)
      return seq
    })
    this.inventory = inv
    this.version = version
    this.lastSync = at
    this.updated = at
    this.baselineAt = at
    this.watermark.clear()
    return previous
  }
  private checkpoint(
    at: number,
    version: number,
    inventory: Inventory,
    syncedAt: number,
    validUntil: number | null = null,
  ) {
    // Later events at exactly the same millisecond still belong to replay.
    this.db
      .prepare(
        `INSERT OR REPLACE INTO states(at,version,data,synced_at,valid_until,event_seq)
     VALUES(?,?,?,?,?,(SELECT coalesce(max(seq),0) FROM events))`,
      )
      .run(at, version, JSON.stringify(inventory), syncedAt, validUntil)
  }
  nameSnapshot(label: string, at = Date.now()) {
    if (!this.lastSync || !label.trim())
      throw new RangeError('A named snapshot requires a source inventory and a label')
    // Naming a copy of the last known configuration is not a new observation.
    return Number(
      this.db
        .prepare('INSERT INTO versions(at,label,data) VALUES(?,?,?)')
        .run(at, label, JSON.stringify(configuration(this.inventory))).lastInsertRowid,
    )
  }
  // Commit before applying any in-memory changes. Late arrivals remain searchable
  // and replayable, but cannot overwrite a more recent state for the same field.
  write(changes: Change[]) {
    if (!changes.length) return 0
    const devices = new Map(this.inventory.devices.map((d) => [d.id, d]))
    const variables = new Map(this.inventory.variables.map((v) => [v.id, v]))
    const zones = new Map(this.inventory.zones.map((z) => [z.id, z]))
    const flows = new Map(this.inventory.flows.map((f) => [f.id, f]))
    const pending = new Map<string, Change>()
    const written = this.transaction(() => {
      let count = 0
      for (const c of changes) {
        const d = c.kind === 'device' ? devices.get(c.id) : undefined
        const variable = c.kind === 'variable' ? variables.get(c.id) : undefined
        const z = c.kind === 'zone' ? zones.get(c.id) : undefined
        const resource = d ?? variable ?? z ?? (c.kind === 'flow' ? flows.get(c.id) : undefined)
        const zone = d?.zone ? zones.get(d.zone)?.name : undefined
        const key = field(c)
        const latest = pending.get(key)
        const stale = c.at < Math.max(this.baselineAt, latest?.at ?? this.watermark.get(key) ?? 0)
        const current = d
          ? c.key === 'available'
            ? d.available
            : d.capabilities[c.key]?.value
          : variable
            ? variable.value
            : z?.raw.active
        const previous = c.previous !== undefined ? c.previous : latest ? latest.value : current
        const result = this.insert.run(
          c.at,
          c.kind,
          c.id,
          c.key,
          resource?.name ?? c.id,
          zone ?? null,
          c.source,
          c.quality,
          JSON.stringify(c.value),
          stale || previous === undefined ? null : JSON.stringify(previous),
          c.uid ?? null,
          c.correlation ?? null,
          c.flowId ?? null,
        )
        if (!result.changes) continue
        if (!stale) pending.set(key, c)
        count++
      }
      return count
    })
    for (const [key, c] of pending) {
      applyChange(this.inventory, c)
      this.watermark.set(key, c.at)
      this.updated = Math.max(this.updated, c.at)
    }
    return written
  }
  events(f: Filter = {}): LabEvent[] {
    const where = ['at>=?', 'at<=?'],
      params: (string | number)[] = [f.from ?? 0, f.to ?? Number.MAX_SAFE_INTEGER]
    for (const key of ['kind', 'id', 'key'] as const)
      if (f[key]) {
        where.push(key + '=?')
        params.push(f[key])
      }
    if (f.bookmark) where.push('bookmarked=1')
    if (f.q) {
      // SQLite lower() is ASCII-only. Fold Swedish letters as needed, while
      // keeping the search text itself in a bound parameter.
      const query = f.q.toLowerCase()
      let haystack = "lower(name||' '||key||' '||coalesce(zone,'')||' '||value||' '||source)"
      for (const letter of 'åäö') {
        if (query.includes(letter)) haystack = `replace(${haystack},'${letter.toUpperCase()}','${letter}')`
      }
      where.push(`instr(${haystack},?)>0`)
      params.push(query)
    }
    return this.db
      .prepare(
        'SELECT * FROM events WHERE ' + where.join(' AND ') + ' ORDER BY at DESC,seq DESC LIMIT ? OFFSET ?',
      )
      .all(...params, f.limit ?? 50, f.offset ?? 0)
      .map(event)
  }
  series(id: string, key: string, from: number, to: number, bucket = 0): Sample[] {
    if (bucket > 0) {
      return this.db
        .prepare(
          `SELECT at,value,CASE WHEN value IS NULL THEN 'unknown' ELSE 'aggregated' END quality
           FROM (
             SELECT min(at) at,avg(CASE WHEN json_type(value) IN ('integer','real') THEN json_extract(value,'$') END) value
             FROM events WHERE id=? AND key=? AND at BETWEEN ? AND ?
             GROUP BY CAST(at/? AS INTEGER)
           ) ORDER BY at`,
        )
        .all(id, key, from, to, bucket) as unknown as Sample[]
    }
    const rows = this.db
      .prepare(
        'SELECT at,value,quality FROM events WHERE id=? AND key=? AND at BETWEEN ? AND ? ORDER BY at,seq LIMIT 50001',
      )
      .all(id, key, from, to)
    if (rows.length > 50000) throw new RangeError('Select a shorter interval')
    return rows.map(({ at, value, quality }: any) => ({ at, quality, value: JSON.parse(value) }))
  }
  private restore(time: number, onChange?: (c: Change) => void): StateSnapshot | null {
    const state = this.db.prepare('SELECT * FROM states WHERE at<=? ORDER BY at DESC LIMIT 1').get(time)
    if (!state || (state.valid_until != null && time > Number(state.valid_until))) return null
    const inventory = JSON.parse(String(state.data))
    const rows = this.db
      .prepare(
        `SELECT at,kind,id,key,value FROM events
     WHERE at>=? AND at<=? AND (at>? OR seq>?) ORDER BY at,seq`,
      )
      .iterate(state.at, time, state.at, state.event_seq)
    for (const row of rows) {
      const change = { ...row, value: JSON.parse(String(row.value)) } as Change
      applyChange(inventory, change)
      onChange?.(change)
    }
    return { at: Number(state.synced_at), version: Number(state.version), inventory }
  }
  replay(time: number): StateSnapshot | null {
    return this.restore(time)
  }
  versions() {
    return this.db
      .prepare('SELECT seq,at,label FROM versions ORDER BY seq DESC LIMIT 500')
      .all() as unknown as ConfigurationSnapshot[]
  }
  config(seq: number) {
    const row = this.db.prepare('SELECT data FROM versions WHERE seq=?').get(seq)
    return row ? JSON.parse(String(row.data)) : null
  }
  audit(action: string) {
    this.db.prepare('INSERT INTO audit VALUES(?,?)').run(Date.now(), action)
  }
  incidents() {
    return this.db.prepare('SELECT * FROM incidents ORDER BY at DESC').all() as unknown as Incident[]
  }
  incident(at: number, before: number, after: number, note: string) {
    return Number(
      this.db
        .prepare('INSERT INTO incidents(at,start,end,note) VALUES(?,?,?,?)')
        .run(at, at - before, at + after, note).lastInsertRowid,
    )
  }
  prune(now = Date.now()) {
    const cutoff = now - this.settings.retention * DAY
    this.transaction(() => {
      // Materialise the exact state at each retained window boundary before
      // deleting older deltas. Preserve the true source sync timestamp.
      const starts = this.db
        .prepare(
          `SELECT DISTINCT start FROM incidents WHERE start<?
       AND NOT EXISTS(SELECT 1 FROM states WHERE at=incidents.start) ORDER BY start`,
        )
        .all(cutoff)
      for (const at of [...starts.map((row) => Number(row.start)), cutoff]) {
        if (this.db.prepare('SELECT 1 FROM states WHERE at=?').get(at)) continue
        const state = this.restore(at)
        if (state) {
          const until = this.db
            .prepare('SELECT valid_until FROM states WHERE at<=? ORDER BY at DESC LIMIT 1')
            .get(at)!.valid_until
          this.checkpoint(at, state.version, state.inventory, state.at, until === null ? null : Number(until))
        }
      }
      this.db
        .prepare(
          `DELETE FROM events WHERE at<? AND bookmarked=0
       AND NOT EXISTS(SELECT 1 FROM incidents WHERE events.at BETWEEN start AND end)`,
        )
        .run(cutoff)
      // No replay across a gap between a preserved incident and recent history.
      this.db
        .prepare(
          `UPDATE states SET valid_until=min(coalesce(valid_until,8640000000000000),
       coalesce((SELECT max(end) FROM incidents WHERE states.at BETWEEN start AND end),-1))
       WHERE at<?`,
        )
        .run(cutoff)
      this.db.prepare('DELETE FROM states WHERE at<? AND valid_until<at').run(cutoff)
      this.db.prepare('DELETE FROM audit WHERE at<?').run(cutoff)
    })
    if (this.lastSync) this.baselineAt = Math.max(this.baselineAt, cutoff)
  }
  close() {
    this.db.close()
  }
}

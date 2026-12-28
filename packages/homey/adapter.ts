import { HomeyAPI } from 'homey-api'
import { z } from 'zod'
import {
  applyChange,
  type Change,
  type Device,
  type Flow,
  type Health,
  type Inventory,
  type Provider,
  type Raw,
  type Resource,
  type Sample,
  type Value,
} from '../domain/index.js'

type Credentials = { address: string; token: string }
type Callbacks = Parameters<Provider['start']>[0]
type Reading = { lastChanged?: Date | null; destroy(): void }
type Row = { id: string } & Raw
type HubDevice = Row & {
  connect(): Promise<void>
  makeCapabilityInstance(id: string, listener: (value: unknown, reading: Reading) => void): Reading
}
type Manager = {
  connect(): Promise<void>
  on(event: string, listener: (item: Row) => void): void
}
type Read<T = Row> = (options: typeof fresh) => Promise<Record<string, T>>

// The SDK currently types createLocalAPI as returning any. Only these read
// operations cross the boundary. SDK objects never escape this module.
interface Hub {
  devices: Manager & { getDevices: Read<HubDevice> }
  logic: Manager & { getVariables: Read }
  zones: Manager & { getZones: Read }
  apps: Manager & { getApps: Read }
  insights: { getLogs: Read; getLogEntries(options: typeof fresh & { id: string }): Promise<unknown> }
  flow: Manager & { getFlows: Read; getAdvancedFlows: Read; getFlowFolders: Read }
  on(event: 'disconnect', listener: () => void): void
  destroy(): void
}

// Supported by homey-api's V3 Manager implementation. Force actual reads
// even while subscribed, so missed updates and revoked grants are detected.
const fresh = { $cache: false, $socket: false, $timeout: 15_000 } as const
const configuration = z.object({
  address: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      if (!URL.canParse(value)) return false
      const url = new URL(value)
      return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
    })
    .transform((value) => new URL(value).origin),
  token: z.string().trim().min(1).regex(/^\S+$/),
})
const redacted = '[redacted]'
const secretKey =
  /pass(?:word|wd|phrase)|api[ _-]?key|secret|authorization|access[ _-]?token|bearer|private[ _-]?key|credential|refresh[ _-]?token|^token$|^pin$|^headers?$|^cookie$|^webhook$|^url$/i
const unsafe = new Set(['__proto__', 'prototype', 'constructor'])
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
const time = (value: unknown) => {
  const at = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : value
  return typeof at === 'number' && Number.isFinite(at) ? at : undefined
}
const scalar = (value: unknown): Value =>
  typeof value === 'boolean' ||
  typeof value === 'string' ||
  (typeof value === 'number' && Number.isFinite(value))
    ? value
    : null

/** Copy only designated fields, stripping common credential carriers and the API token. */
function sanitize(input: unknown, token: string, depth = 0): any {
  if (depth > 50) return redacted
  if (typeof input === 'string') {
    const value = input.replaceAll(token, redacted)
    if (
      /\bbearer\s+\S+|\bbasic\s+[A-Za-z0-9/+]{16,}={0,2}|https?:\/\/\S+|\b(?:password|api[-_]?key|access[-_]?token)\s*[:=]/i.test(
        value,
      )
    )
      return redacted
    return value
  }
  if (Array.isArray(input)) return input.map((value) => sanitize(value, token, depth + 1))
  if (input instanceof Date) return input.toJSON()
  if (input && typeof input === 'object') {
    const clean: Raw = {}
    for (const [key, value] of Object.entries(input)) {
      if (unsafe.has(key) || key.includes(token) || value === undefined || typeof value === 'function')
        continue
      clean[key] = secretKey.test(key) ? redacted : sanitize(value, token, depth + 1)
    }
    return clean
  }
  return scalar(input)
}

function inventoryOf(
  token: string,
  devices: HubDevice[],
  zones: Row[],
  variables: Row[],
  flows: Row[],
  advanced: Row[],
  folders: Row[],
  apps: Row[],
): Inventory {
  function pick(row: Row, fields: string[]): Resource {
    if (!text(row.id) || unsafe.has(row.id) || row.id.includes(token)) throw new Error('Invalid resource ID')
    const raw = sanitize(
      Object.fromEntries(['id', 'name', ...fields].map((field) => [field, row[field]])),
      token,
    )
    return { id: row.id, name: text(raw.name) ?? row.id, raw }
  }
  function flow(row: Row, advanced: boolean): Flow {
    const resource = pick(row, [
      'enabled',
      'folder',
      'triggerable',
      'trigger',
      'conditions',
      'actions',
      'cards',
    ])
    if (typeof resource.raw.enabled !== 'boolean') throw new Error('Invalid flow state')
    return { ...resource, advanced, enabled: resource.raw.enabled, folder: text(resource.raw.folder) }
  }
  return {
    devices: devices.map((row): Device => {
      const resource = pick(row, ['zone', 'class', 'virtualClass', 'driverId', 'ownerUri', 'capabilities'])
      const { raw } = resource
      const capabilities: Device['capabilities'] = {}
      const details: Raw = row.capabilitiesObj ?? {}
      const ids = new Set([
        ...(Array.isArray(raw.capabilities) ? raw.capabilities : []),
        ...Object.keys(details),
      ])
      for (const id of ids) {
        if (typeof id !== 'string' || unsafe.has(id) || id.includes(token)) continue
        const cap = details[id]
        const value = secretKey.test(id) ? null : scalar(sanitize(cap?.value, token))
        capabilities[id] = {
          id,
          value,
          unit: text(sanitize(cap?.units, token)),
          updatedAt: time(cap?.lastUpdated),
        }
      }
      const app = (text(raw.driverId)?.match(/^homey:app:([^:]+)/) ??
        text(raw.ownerUri)?.match(/^homey:app:([^:]+)/))?.[1]
      return {
        ...resource,
        app,
        zone: text(raw.zone),
        class: text(raw.class) ?? 'unknown',
        available: typeof row.available === 'boolean' ? row.available : null,
        capabilities,
      }
    }),
    zones: zones.map((row) => {
      const resource = pick(row, ['parent', 'active', 'activeLastUpdated'])
      return { ...resource, parent: text(resource.raw.parent) }
    }),
    variables: variables.map((row) => {
      const resource = pick(row, ['type'])
      const value = secretKey.test(resource.name) ? null : scalar(sanitize(row.value, token))
      return { ...resource, type: text(resource.raw.type) ?? 'unknown', value }
    }),
    flows: [...flows.map((row) => flow(row, false)), ...advanced.map((row) => flow(row, true))],
    folders: folders.map((row) => pick(row, ['parent'])),
    apps: apps.map((row) => pick(row, ['version', 'enabled'])),
  }
}

function failure(error: unknown) {
  const code = (error as { statusCode?: number } | null)?.statusCode
  return code === 401
    ? 'unauthorized'
    : code === 403
      ? 'forbidden'
      : code === 404
        ? 'unavailable'
        : code === 429
          ? 'rate_limited'
          : 'offline'
}

async function discover(hub: Hub, token: string, permissions: Health['permissions']) {
  const read = async <T extends Row>(
    name: string,
    request: () => Promise<Record<string, T>>,
  ): Promise<T[]> => {
    try {
      const result = Object.values(await request())
      permissions[name] = 'read'
      return result
    } catch (error) {
      permissions[name] = failure(error)
      if (name === 'devices' || !['forbidden', 'unavailable'].includes(permissions[name])) throw error
      return []
    }
  }
  const devices = await read('devices', () => hub.devices.getDevices(fresh))
  const optional = await Promise.allSettled([
    read('zones', () => hub.zones.getZones(fresh)),
    read('variables', () => hub.logic.getVariables(fresh)),
    read('flows', () => hub.flow.getFlows(fresh)),
    read('advancedFlows', () => hub.flow.getAdvancedFlows(fresh)),
    read('folders', () => hub.flow.getFlowFolders(fresh)),
    read('apps', () => hub.apps.getApps(fresh)),
  ])
  const [zones, variables, flows, advanced, folders, apps] = optional.map((result) => {
    if (result.status === 'rejected') throw result.reason
    return result.value
  })
  return { devices, inventory: inventoryOf(token, devices, zones, variables, flows, advanced, folders, apps) }
}

type InsightResult = { status: string; samples: Sample[] }

// The published SDK types getLogEntries as "any". Accept only unambiguous,
// timestamped numerical or boolean measurements and keep null gaps explicit.
const entries = z.object({
  values: z
    .array(
      z.object({
        t: z.union([
          z.iso.datetime({ offset: true }).transform((value) => Date.parse(value)),
          z.number().int().min(100_000_000_000).max(8_640_000_000_000_000),
        ]),
        v: z.union([z.number(), z.boolean(), z.null()]),
      }),
    )
    .max(50_000),
})

function* measurements(data: Inventory) {
  for (const device of data.devices) {
    yield { kind: 'device', id: device.id, key: 'available', value: device.available } as const
    for (const c of Object.values(device.capabilities))
      yield { kind: 'device', id: device.id, key: c.id, value: c.value } as const
  }
  for (const v of data.variables) yield { kind: 'variable', id: v.id, key: 'value', value: v.value } as const
  for (const z of data.zones)
    yield { kind: 'zone', id: z.id, key: 'active', value: scalar(z.raw.active) } as const
}

const stateKey = ({ kind, id, key }: Pick<Change, 'kind' | 'id' | 'key'>) => JSON.stringify([kind, id, key])
type Subscription = { device: HubDevice; reading: Reading }

/** Owns one SDK instance. On interruption the entire session is discarded. */
class Monitor {
  #inventory?: Inventory
  #values = new Map<string, Value>()
  #subscriptions = new Map<string, Subscription>()
  #duringRead?: Change[]
  #managers = new Set<Manager>()
  #closed = false
  #refresh?: NodeJS.Timeout
  #queued = false
  #permissions: Health['permissions'] = {}
  #devices = new Map<string, Device>()
  #variables = new Set<string>()
  constructor(
    private hub: Hub,
    private token: string,
    private callbacks: Callbacks,
    private failed: (status: string, permissions: Health['permissions']) => void,
  ) {}

  close() {
    this.#closed = true
    clearTimeout(this.#refresh)
    for (const { reading } of this.#subscriptions.values()) reading.destroy()
    this.#subscriptions.clear()
    this.hub.destroy()
  }

  async insights(id: string, key: string): Promise<InsightResult> {
    const device = this.#devices.get(id)
    const validSegment = /^[a-zA-Z0-9._-]+$/
    if (
      !device ||
      !Object.hasOwn(device.capabilities, key) ||
      secretKey.test(key) ||
      !validSegment.test(id) ||
      !validSegment.test(key)
    )
      return { status: 'unavailable', samples: [] }
    try {
      const logs = await this.hub.insights.getLogs(fresh)
      if (this.#closed) return { status: 'offline', samples: [] }
      const owner = 'homey:device:' + id
      const log = Object.values(logs).find((row) => row.ownerUri === owner && row.id === owner + ':' + key)
      if (!log) return { status: 'unavailable', samples: [] }
      const response = await this.hub.insights.getLogEntries({ ...fresh, id: log.id })
      if (this.#closed) return { status: 'offline', samples: [] }
      const parsed = entries.safeParse(response)
      if (!parsed.success) return { status: 'unsupported', samples: [] }
      const samples = parsed.data.values
        .map<Sample>(({ t, v }) => ({
          at: t,
          value: v,
          quality: v === null ? 'unknown' : 'aggregated',
        }))
        .sort((a, b) => a.at - b.at)
      return { status: 'ok', samples }
    } catch (error) {
      return { status: failure(error), samples: [] }
    }
  }

  #receive(kind: Change['kind'], id: string, key: string, input: unknown, sourceTime?: number) {
    if (this.#closed || !this.#inventory || !text(id) || id.includes(this.token) || unsafe.has(id)) return
    const at = sourceTime ?? Date.now()
    const value = scalar(sanitize(input, this.token))
    const entry = { kind, id, key, value }
    const field = stateKey(entry)
    const previous = kind === 'flow' ? undefined : this.#values.get(field)
    if (value === previous && key === 'available') return
    const event: Change = {
      ...entry,
      previous,
      at,
      source: 'Homey Web API',
      quality: value === null ? 'unknown' : 'observed',
    }
    // DeviceCapability suppresses identical transaction times in-session.
    // Keep an idempotency key across reconnects only when Homey supplies a time.
    if (sourceTime !== undefined) event.uid = JSON.stringify(['homey', id, key, sourceTime, value])
    const capability = kind === 'device' ? this.#devices.get(id)?.capabilities[key] : undefined
    if (kind !== 'flow' && (!capability || (capability.updatedAt ?? 0) <= at)) {
      this.#values.set(field, value)
      applyChange(this.#inventory, event)
      this.#duringRead?.push(event)
    }
    this.callbacks.event(event)
  }

  #schedule(delay: number) {
    if (this.#closed) return
    clearTimeout(this.#refresh)
    this.#refresh = setTimeout(() => void this.sync(), delay)
    this.#refresh.unref()
  }

  #changed() {
    if (this.#queued || this.#closed) return
    this.#queued = true
    if (!this.#duringRead) this.#schedule(2000)
  }

  #watch(manager: Manager, category: string) {
    for (const action of ['create', 'update', 'delete']) {
      manager.on(`${category}.${action}`, (item) => {
        if (this.#closed || typeof item?.id !== 'string') return
        if (category === 'flow' || category === 'advancedflow') {
          if (this.#permissions[category === 'flow' ? 'flows' : 'advancedFlows'] !== 'read') return
          this.#receive('flow', item.id, 'configuration', action)
        }
        if (action === 'update') {
          if (
            category === 'variable' &&
            this.#variables.has(item.id) &&
            'value' in item &&
            !secretKey.test(item.name ?? '')
          ) {
            this.#receive('variable', item.id, 'value', item.value)
            if (
              this.#inventory?.variables.some(
                (v) => v.id === item.id && v.name === item.name && v.type === item.type,
              )
            )
              return
          }
          if (category === 'zone' && typeof item.active === 'boolean') {
            if (this.#values.get(stateKey({ kind: 'zone', id: item.id, key: 'active' })) !== item.active)
              this.#receive('zone', item.id, 'active', item.active)
            if (
              this.#inventory?.zones.some(
                (z) => z.id === item.id && z.name === item.name && z.parent === text(item.parent),
              )
            )
              return
          }
          if (category === 'device') {
            if (typeof item.available === 'boolean')
              this.#receive('device', item.id, 'available', item.available)
            const known = this.#devices.get(item.id)
            if (
              known &&
              known.name === item.name &&
              known.zone === text(item.zone) &&
              known.class === item.class &&
              JSON.stringify(known.raw.capabilities) === JSON.stringify(item.capabilities)
            )
              return
          }
        }
        this.#changed()
      })
    }
  }

  async #listen(devices: HubDevice[]) {
    const { devices: deviceManager, logic, zones, flow, apps } = this.hub
    const groups: [Manager, string[], string[]][] = [
      [deviceManager, ['devices'], ['device']],
      [logic, ['variables'], ['variable']],
      [zones, ['zones'], ['zone']],
      [flow, ['flows', 'advancedFlows', 'folders'], ['flow', 'advancedflow', 'flowfolder']],
      [apps, ['apps'], ['app']],
    ]
    await Promise.all(
      groups.map(async ([manager, grants, kinds]) => {
        if (!grants.some((grant) => this.#permissions[grant] === 'read') || this.#managers.has(manager))
          return
        await manager.connect()
        if (this.#closed) return
        this.#managers.add(manager)
        for (const category of kinds) this.#watch(manager, category)
      }),
    )
    if (this.#closed) return
    const retained = new Set<string>()
    const listenDevice = async (device: HubDevice) => {
      if (this.#closed) return
      const ids = Object.keys(this.#devices.get(device.id)!.capabilities).filter((id) => !secretKey.test(id))
      if (!ids.length) return
      try {
        await device.connect()
      } catch {
        // One unavailable driver must not disable all the other streams.
        this.#permissions.capabilityStreams = 'partial'
        return
      }
      if (this.#closed) return
      for (const id of ids) {
        const key = JSON.stringify([device.id, id])
        retained.add(key)
        const old = this.#subscriptions.get(key)
        if (old?.device === device) continue
        const reading = device.makeCapabilityInstance(id, (value, instance) => {
          this.#receive('device', device.id, id, value, time(instance?.lastChanged))
        })
        this.#subscriptions.set(key, { device, reading })
        old?.reading.destroy()
      }
    }
    // Bound outstanding subscriptions on large installations.
    for (let i = 0; i < devices.length && !this.#closed; i += 16) {
      await Promise.all(devices.slice(i, i + 16).map(listenDevice))
    }
    for (const [key, subscription] of this.#subscriptions) {
      if (retained.has(key)) continue
      subscription.reading.destroy()
      this.#subscriptions.delete(key)
    }
  }

  async sync() {
    if (this.#closed) return
    this.#queued = false
    this.#duringRead = []
    const permissions: Health['permissions'] = {}
    try {
      const { devices, inventory } = await discover(this.hub, this.token, permissions)
      if (this.#closed) return
      // An interrupted or downgraded read is not evidence of mass deletion.
      for (const [name, grant] of Object.entries(this.#permissions)) {
        if (grant === 'read' && permissions[name] !== 'read') {
          this.failed(permissions[name], permissions)
          return
        }
      }
      this.#permissions = permissions
      for (const change of this.#duringRead) applyChange(inventory, change)
      const now = Date.now()
      const current = new Map<string, Value>()
      for (const row of measurements(inventory)) {
        const field = stateKey(row)
        const previous = this.#values.get(field)
        current.set(field, row.value)
        if (previous !== undefined && previous !== row.value) {
          this.callbacks.event({
            ...row,
            previous,
            at: now,
            quality: row.value === null ? 'unknown' : 'observed',
            source: 'Homey snapshot',
          })
        }
      }
      this.#values = current
      this.#devices = new Map(inventory.devices.map((d) => [d.id, d]))
      this.#variables = new Set(inventory.variables.filter((v) => !secretKey.test(v.name)).map((v) => v.id))
      if (!this.#inventory)
        this.hub.on('disconnect', () => {
          if (!this.#closed) this.failed('offline', this.#permissions)
        })
      this.#inventory = inventory
      this.callbacks.inventory(structuredClone(inventory))
      try {
        await this.#listen(devices)
      } catch {
        if (!this.#closed) this.failed('snapshot_only', permissions)
        return
      }
      if (this.#closed) return
      this.#duringRead = undefined
      const complete = Object.values(permissions).every((access) => access === 'read')
      this.callbacks.health({ connected: true, status: complete ? 'monitoring' : 'partial', permissions })
      this.#schedule(this.#queued ? 2000 : 300_000)
    } catch (error) {
      if (!this.#closed) this.failed(failure(error), permissions)
    }
  }
}

export class HomeyProvider implements Provider {
  #credentials: Credentials
  #close?: () => void
  #session?: Monitor
  constructor(config: Credentials) {
    this.#credentials = config
  }

  async insights(id: string, key: string): Promise<InsightResult> {
    return this.#session?.insights(id, key) ?? { status: 'offline', samples: [] }
  }

  async start(callbacks: Callbacks) {
    this.#close?.()
    const result = configuration.safeParse(this.#credentials)
    if (!result.success) {
      callbacks.health({ connected: false, status: 'misconfigured', permissions: {} })
      return
    }
    const { address, token } = result.data
    let retry: NodeJS.Timeout | undefined
    let attempt = 0
    let generation = 0
    this.#close = () => {
      generation++
      clearTimeout(retry)
      this.#session?.close()
      this.#session = undefined
    }
    const connect = async () => {
      const id = ++generation
      const failed = (status: string, permissions: Health['permissions']) => {
        if (generation !== id) return
        generation++
        this.#session?.close()
        this.#session = undefined
        callbacks.health({ connected: false, status, permissions: { ...permissions } })
        const min = status === 'offline' ? 2000 : 60_000
        retry = setTimeout(() => void connect(), Math.min(300_000, min * 2 ** attempt++))
        retry.unref()
      }
      callbacks.health({ connected: false, status: 'connecting', permissions: {} })
      let timeout: NodeJS.Timeout | undefined
      try {
        const open: Promise<Hub | undefined> = HomeyAPI.createLocalAPI({ address, token, debug: null }).then(
          (hub: Hub) => {
            if (id === generation) return hub
            hub.destroy()
          },
        )
        const hub = await Promise.race([
          open,
          new Promise<undefined>((resolve) => {
            timeout = setTimeout(() => resolve(undefined), 15_000).unref()
          }),
        ])
        clearTimeout(timeout)
        if (!hub) return failed('offline', {})
        if (id !== generation) {
          hub.destroy()
          return
        }
        this.#session = new Monitor(
          hub,
          token,
          {
            ...callbacks,
            health: (health) => {
              attempt = 0
              callbacks.health(health)
            },
          },
          failed,
        )
        await this.#session.sync()
      } catch (error) {
        clearTimeout(timeout)
        failed(failure(error), {})
      }
    }
    await connect()
  }

  async stop() {
    this.#close?.()
    this.#close = undefined
  }
}

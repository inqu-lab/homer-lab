export type Mode = 'demo' | 'live'
export type Value = string | number | boolean | null
export type Quality =
  'observed' | 'aggregated' | 'calculated' | 'interpolated' | 'inferred' | 'unknown' | 'synthetic'
export type Raw = Record<string, any>
export interface Resource {
  id: string
  name: string
  raw: Raw
}
export interface Capability {
  id: string
  value: Value
  unit?: string
  updatedAt?: number
}
export interface Device extends Resource {
  zone?: string
  class: string
  available: boolean | null
  capabilities: Record<string, Capability>
  app?: string
}
export interface Zone extends Resource {
  parent?: string
}
export interface Variable extends Resource {
  type: string
  value: Value
}
export interface Flow extends Resource {
  advanced: boolean
  enabled: boolean
  folder?: string
}
export interface Inventory {
  devices: Device[]
  zones: Zone[]
  variables: Variable[]
  flows: Flow[]
  folders: Resource[]
  apps: Resource[]
}
export interface Change {
  at: number
  kind: 'device' | 'variable' | 'zone' | 'flow' | 'system'
  id: string
  key: string
  value: Value
  previous?: Value
  source: string
  quality: Quality
  uid?: string
  correlation?: string
  flowId?: string
}
export interface LabEvent extends Change {
  seq: number
  name: string
  zone?: string
  bookmarked: boolean
}
export interface Sample {
  at: number
  value: Value
  quality: Quality
}
export interface Health {
  connected: boolean
  status: string
  permissions: Record<string, string>
}
export interface Provider {
  start(callbacks: {
    inventory: (data: Inventory) => void
    event: (change: Change) => void
    health: (health: Health) => void
  }): Promise<void>
  stop(): Promise<void>
}
export const emptyInventory = (): Inventory => ({
  devices: [],
  zones: [],
  variables: [],
  flows: [],
  folders: [],
  apps: [],
})
export type Translate = (sv: string, en: string) => string
export const HOUR = 3600000,
  DAY = 24 * HOUR
export interface StateSnapshot {
  at: number
  inventory: Inventory
  version: number
}
export interface ConfigurationSnapshot {
  seq: number
  at: number
  label: string
}
export interface Incident {
  seq: number
  at: number
  start: number
  end: number
  note: string
}
export interface ShadowExperiment {
  id: string
  start: number
  end: number
  input: string
  light: string
  dark: number
  bright: number
  watts: number
}
export interface FloorPlan {
  scale?: number
  coverage?: number
  name: string
  image: string
  positions: Record<string, { x: number; y: number; rotation: number }>
  rooms: { name: string; points: number[][] }[]
}
export interface Preferences {
  intelligence: Record<string, string>
  acknowledged: string[]
  scenarios: Record<string, string>
  notes: string
  retention: number
  hidden: string[]
  order: string[]
  wide: string[]
  experiments: ShadowExperiment[]
  floors: FloorPlan[]
}
export interface Overview {
  inventory: Inventory
  health: Health
  lastSync: number
  updated: number
  settings: Preferences
  size: number
  first: number | null
  latest: LabEvent[]
  eventCount: number
}
export function applyChange(data: Inventory, change: Change) {
  const { kind, id, key, value, at } = change
  if (kind === 'device') {
    const device = data.devices.find((d) => d.id === id)
    if (!device) return
    if (key === 'available') {
      device.available = typeof value === 'boolean' ? value : null
      return
    }
    const capability = device.capabilities[key]
    if (capability && (capability.updatedAt ?? 0) <= at) {
      capability.value = value
      capability.updatedAt = at
    }
  } else if (kind === 'variable') {
    const variable = data.variables.find((v) => v.id === id)
    if (variable) variable.value = value
  } else if (kind === 'zone') {
    const zone = data.zones.find((z) => z.id === id)
    if (zone && key === 'active') zone.raw.active = value
  }
}

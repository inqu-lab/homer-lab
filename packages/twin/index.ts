import type { Device, FloorPlan, Inventory, Translate } from '../domain/index.js'

export const width = 1200
export const height = 720
export type Plan = FloorPlan & { scale?: number; coverage?: number }
export type Position = Plan['positions'][string]
export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function place(plans: Plan[], index: number, id: string, position: Position): Plan[] {
  return plans.map((plan, i) => {
    const positions = { ...plan.positions }
    delete positions[id]
    return { ...plan, positions: i === index ? { ...positions, [id]: position } : positions }
  })
}

/** Initial schematic uses reporting groups. No geometric measurements are inferred. */
export function schematic(inv: Inventory, t: Translate): Plan[] {
  const zones = new Map(inv.zones.map((z) => [z.id, z]))
  const byFloor = new Map<string, Map<string, Device[]>>()
  const unassigned = t('Utan zon', 'Unassigned')
  for (const device of inv.devices) {
    const room = zones.get(device.zone ?? '')
    let level = room
    const seen = new Set<string>()
    while (level?.parent && !seen.has(level.id) && zones.has(level.parent)) {
      seen.add(level.id)
      level = zones.get(level.parent)
    }
    const floor = level?.id ?? ''
    const roomId = room?.id ?? ''
    if (!byFloor.has(floor)) byFloor.set(floor, new Map())
    const rooms = byFloor.get(floor)!
    if (!rooms.has(roomId)) rooms.set(roomId, [])
    rooms.get(roomId)!.push(device)
  }
  if (!byFloor.size) return [{ name: t('Plan 1', 'Floor 1'), image: '', positions: {}, rooms: [] }]
  // A single-level zone inventory is grouped on one plan.
  const entries = [...byFloor]
  const flat = entries.filter(([id, rooms]) => rooms.size === 1 && rooms.has(id))
  const levels = entries.filter(([id, rooms]) => rooms.size > 1 || !rooms.has(id))
  if (flat.length) levels.push(['', new Map(flat.flatMap(([, rooms]) => [...rooms]))])
  const plans: Plan[] = []
  for (const [id, rooms] of levels) {
    const cols = Math.ceil(Math.sqrt(rooms.size * 1.35))
    const rows = Math.ceil(rooms.size / cols)
    const w = (width - 64) / cols
    const h = (height - 64) / rows
    const positions: [string, Position][] = []
    const polygons = [...rooms].map(([key, devices], i) => {
      const x = 32 + w * (i % cols),
        y = 32 + h * Math.floor(i / cols)
      const markersPerRow = Math.ceil(Math.sqrt((devices.length * w) / h))
      const rows = Math.ceil(devices.length / markersPerRow)
      devices.forEach((device, j) =>
        positions.push([
          device.id,
          {
            x: x + (w * ((j % markersPerRow) + 0.5)) / markersPerRow,
            y: y + h * (0.16 + (0.84 * (Math.floor(j / markersPerRow) + 0.5)) / rows),
            rotation: 0,
          },
        ]),
      )
      return {
        name: zones.get(key)?.name ?? unassigned,
        points: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
      }
    })
    plans.push({
      name: zones.get(id)?.name ?? t('Övriga zoner', 'Other zones'),
      image: '',
      rooms: polygons,
      positions: Object.fromEntries(positions),
    })
  }
  if (plans.length > 20) {
    const rest = plans.splice(19)
    const ids = rest.flatMap((plan) => Object.keys(plan.positions))
    const cols = Math.ceil(Math.sqrt((ids.length * width) / height))
    plans.push({
      name: t('Övriga plan', 'Additional floors'),
      image: '',
      rooms: [],
      positions: Object.fromEntries(
        ids.map((id, i) => [
          id,
          {
            x: (((i % cols) + 0.5) * width) / cols,
            y: ((Math.floor(i / cols) + 0.5) * height) / Math.ceil(ids.length / cols),
            rotation: 0,
          },
        ]),
      ),
    })
  }
  return plans
}

export const layers = [
  'overview',
  'lighting',
  'temperature',
  'humidity',
  'presence',
  'energy',
  'doors',
  'diagnostics',
] as const
export type Layer = (typeof layers)[number]
const properties: Record<Layer, string[]> = {
  overview: [
    'alarm_motion',
    'alarm_presence',
    'measure_temperature',
    'measure_power',
    'alarm_contact',
    'locked',
    'onoff',
    'dim',
    'alarm_smoke',
    'vacuumcleaner_state',
  ],
  lighting: ['onoff', 'dim', 'light_temperature', 'measure_luminance'],
  temperature: ['measure_temperature', 'target_temperature'],
  humidity: ['measure_humidity'],
  presence: ['alarm_motion', 'alarm_presence', 'alarm_contact'],
  energy: ['measure_power', 'meter_power'],
  doors: ['locked', 'alarm_contact'],
  diagnostics: ['measure_battery'],
}
export function measurement(device: Device, layer: Layer) {
  const values = properties[layer].map((key) => device.capabilities[key]).filter(Boolean)
  const primary = values.find((c) => c.value != null) ?? values[0]
  if (
    layer === 'lighting' &&
    device.class !== 'light' &&
    !device.capabilities.dim &&
    !device.capabilities.measure_luminance
  )
    return
  if (
    layer === 'lighting' &&
    primary?.id === 'onoff' &&
    primary.value === true &&
    typeof device.capabilities.dim?.value === 'number'
  )
    return device.capabilities.dim
  return primary
}

export function marker(device: Device, layer: Layer, t: Translate) {
  const c = measurement(device, layer)
  const value = c?.value
  if (device.available === false) return { text: t('Offline', 'Offline'), tone: 'red' }
  if (layer === 'diagnostics' && !c && device.available === true)
    return { text: t('Online', 'Online'), tone: 'green' }
  if (!c || value == null) return { text: '—', tone: 'muted' }
  if (typeof value === 'boolean') {
    const [on, off] =
      c.id === 'locked'
        ? [t('Låst', 'Locked'), t('Öppet', 'Unlocked')]
        : c.id === 'alarm_contact'
          ? [t('Öppen', 'Open'), t('Stängd', 'Closed')]
          : c.id === 'alarm_motion' || c.id === 'alarm_presence'
            ? [t('Aktiv', 'Active'), t('Inaktiv', 'Idle')]
            : [t('På', 'On'), t('Av', 'Off')]
    return {
      text: value ? on : off,
      tone: value ? (c.id === 'alarm_smoke' ? 'red' : c.id === 'onoff' ? 'amber' : 'green') : 'muted',
    }
  }
  if (typeof value === 'number') {
    if (c.id === 'dim') return { text: Math.round(value * 100) + '%', tone: 'amber' }
    return {
      text: value.toLocaleString('sv-SE', { maximumFractionDigits: 1 }) + (c.unit ?? ''),
      tone: c.id === 'measure_battery' && value <= 15 ? 'amber' : 'blue',
    }
  }
  return { text: value, tone: 'blue' }
}

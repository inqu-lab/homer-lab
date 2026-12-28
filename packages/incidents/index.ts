import type { LabEvent, StateSnapshot, Value } from '../domain/index.js'

interface Field {
  name: string
  key: string
  value?: Value
  at?: number
  unit?: string
  records: number
  transitions: number
}
function index(state: StateSnapshot | null, events: LabEvent[]) {
  const fields = new Map<string, Field>()
  function put(
    kind: string,
    id: string,
    name: string,
    key: string,
    value?: Value,
    at?: number,
    unit?: string,
  ) {
    const k = JSON.stringify([kind, id, key])
    let entry = fields.get(k)
    if (!entry) {
      entry = { name, key, value, at, unit, records: 0, transitions: 0 }
      fields.set(k, entry)
    }
    return entry
  }
  for (const device of state?.inventory.devices ?? []) {
    put('device', device.id, device.name, 'available', device.available)
    for (const cap of Object.values(device.capabilities))
      put('device', device.id, device.name, cap.id, cap.value, cap.updatedAt, cap.unit)
  }
  for (const variable of state?.inventory.variables ?? [])
    put('variable', variable.id, variable.name, 'value', variable.value)
  for (const event of events) {
    const field = put(event.kind, event.id, event.name, event.key)
    field.records++
    if (
      event.quality !== 'unknown' &&
      event.previous != null &&
      event.value != null &&
      event.previous !== event.value
    )
      field.transitions++
  }
  return fields
}
export function compareIncidents(
  a: StateSnapshot | null,
  eventsA: LabEvent[],
  b: StateSnapshot | null,
  eventsB: LabEvent[],
) {
  const left = index(a, eventsA),
    right = index(b, eventsB)
  return [...new Set([...left.keys(), ...right.keys()])]
    .map((id) => {
      const first = left.get(id),
        second = right.get(id)
      const comparable = first?.value != null && second?.value != null && first.unit === second.unit
      const different = comparable && first?.value !== second?.value
      const activity = (first?.records ?? 0) + (second?.records ?? 0)
      return { id, first, second, comparable, different, activity }
    })
    .filter(
      (r) =>
        r.different ||
        r.activity ||
        !!r.first !== !!r.second ||
        (r.first?.value == null) !== (r.second?.value == null) ||
        r.first?.unit !== r.second?.unit,
    )
    .sort((a, b) => Number(b.different) - Number(a.different) || b.activity - a.activity)
}

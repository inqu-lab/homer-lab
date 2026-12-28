import {
  DAY,
  HOUR,
  type Change,
  type Device,
  type Inventory,
  type Provider,
  type Value,
} from '../domain/index.js'
import type { Store } from '../database/store.js'

const rooms = [
  'Vardagsrum',
  'Kök',
  'Sovrum',
  'Hall',
  'Arbetsrum',
  'Matsal',
  'Tvättstuga',
  'Badrum',
  'Gästrum',
  'Trappa',
  'Garage',
  'Uteplats',
]
const names = [
  'Husläge',
  'NågonHemma',
  'AllaBorta',
  'HusetTomt',
  'LängreBortavaro',
  'Har Gäster',
  'Nattläge',
  'Soffläge',
  'Soffljus aktivt',
  'MörktBV',
  'MörktÖV',
  'MörktHall',
  'ManuellVardagsrum',
  'ManuellHall',
  'ManuellTrappa',
  'ManuellMatsal',
  'ManuellSovrum',
  'Innetemperatur',
  'Nattemperatur',
  'Larm aktivt',
  'Semester',
  'Värme',
  'Hemmabio',
  'Städning',
  'Morgon',
  'Kväll',
  'Fönsterljus',
  'Borta',
  'Laddning',
  'Sovdags',
  'Matlagning',
  'Mysljus',
  'Musik',
  'Dagsljus',
  'Soligt',
  'Tyst läge',
]
const flowNames = [
  'Nattläge',
  'Ljushysteres',
  'Grundbelysning BV',
  'Grundbelysning ÖV',
  'Hallpassage',
  'Tvättstuga',
  'Matbord',
  'Soffläge',
  'Utebelysning',
  'Orienteringsljus',
  'Manuella undantag',
  'Delad närvaro',
  'Husläge',
  'God natt',
  'Initial ljusstyrka',
  'Fönsterljus',
  'Temperatur',
  'Soffljus med TV',
  'Bortabelysning',
  'Morgonljus',
  'Städning',
]
function caps(input: Record<string, Value>, at: number) {
  const units: Record<string, string> = {
    measure_temperature: '°C',
    measure_humidity: '%',
    measure_battery: '%',
    measure_luminance: 'lx',
    measure_power: 'W',
    target_temperature: '°C',
  }
  return Object.fromEntries(
    Object.entries(input).map(([id, value]) => [
      id,
      { id, value, unit: units[id] ?? (id.startsWith('measure_current') ? 'A' : undefined), updatedAt: at },
    ]),
  )
}
export function generate(at: number): Inventory {
  const floors = ['Bottenvåning', 'Övervåning', 'Utomhus'].map((name, i) => ({
    name,
    id: 'floor' + i,
    raw: {},
  }))
  const zones = [
    ...floors,
    ...rooms.map((name, i) => ({
      id: 'room' + i,
      name,
      parent: floors[[2, 4, 7, 8].includes(i) ? 1 : i === 11 ? 2 : 0].id,
      raw: {},
    })),
  ]
  const devices: Device[] = []
  function add(
    zone: number,
    name: string,
    cls: string,
    values: Record<string, Value>,
    app: string,
    available = true,
  ) {
    const id = 'd' + devices.length
    devices.push({
      id,
      name,
      zone: 'room' + zone,
      class: cls,
      available,
      capabilities: caps(values, at),
      app,
      raw: { id, name, class: cls },
    })
    return id
  }
  add(
    10,
    'Tibber Pulse',
    'sensor',
    {
      measure_power: null,
      'measure_current.l1': null,
      'measure_current.l2': null,
      'measure_current.l3': null,
    },
    'Tibber',
  )
  for (const [i, name] of rooms.entries()) {
    add(
      i,
      'Klimat · ' + name,
      'sensor',
      { measure_temperature: null, measure_humidity: null, measure_battery: i === 8 ? 11 : 93 - i },
      'IKEA',
    )
    add(i, 'Närvaro · ' + name, 'sensor', { alarm_motion: false, measure_luminance: null }, 'Aqara')
    add(i, 'Taklampa · ' + name, 'light', { onoff: false, dim: 0.65 }, 'Hue')
    add(i, 'Fönster · ' + name, 'light', { onoff: false, dim: 0.4 }, 'IKEA', i !== 8)
    add(i, 'Uttag · ' + name, 'socket', { onoff: true, measure_power: 32 + i }, 'IKEA', i !== 10)
    add(i, 'Kontakt · ' + name, 'sensor', { alarm_contact: false }, 'Aqara')
  }
  const lamp = add(0, 'TV-lampa', 'light', { onoff: true, dim: 0.35 }, 'Hue')
  add(0, 'LG OLED', 'tv', { onoff: false }, 'LG')
  add(2, 'LILJEBAGGE', 'thermostat', { measure_temperature: 20.8, target_temperature: 21 }, 'IKEA')
  add(2, 'FP300', 'sensor', { measure_temperature: 20.2, alarm_motion: false }, 'Aqara')
  add(3, 'Ytterdörr', 'lock', { locked: true }, 'Yale')
  add(3, 'Boris', 'vacuumcleaner', { vacuumcleaner_state: 'docked', measure_battery: 95 }, 'Roborock')
  add(3, 'Brandvarnare', 'sensor', { alarm_smoke: false }, 'Aqara')
  const variables = names.map((name, i) => {
    const value = i === 0 ? 'Hemma' : i === 17 ? 21 : i === 18 ? 18 : [1, 9, 13].includes(i)
    return { id: 'v' + i, name, type: typeof value, value, raw: { name, type: typeof value } }
  })
  const folders = ['Belysning', 'Närvaro', 'Klimat'].map((name, i) => ({ id: 'folder' + i, name, raw: {} }))
  const flows = Array.from({ length: 52 }, (_, i) => {
    const advanced = i < flowNames.length,
      room = i % rooms.length,
      tv = [2, 14, 17].includes(i)
    const name = advanced
      ? 'AF' + String(i + 1).padStart(2, '0') + ' – ' + flowNames[i]
      : ['Släck', 'Tänd', 'Kvällsljus'][Math.floor((i - 21) / 12)] + ' · ' + rooms[room]
    const sensor = devices[2 + 6 * (tv ? 0 : room)].id
    const trigger = {
      type: 'trigger',
      id:
        'homey:device:' +
        sensor +
        ':' +
        (i === 1
          ? 'measure_luminance_changed'
          : i >= 21 && i < 33
            ? 'alarm_motion_false'
            : 'alarm_motion_true'),
      x: 0,
      y: 0,
      outputSuccess: ['check'],
    }
    const check = {
      type: 'condition',
      id: 'homey:manager:logic:equal',
      droptoken: 'homey:manager:logic|' + variables[tv ? 12 : i % variables.length].id,
      args: { value: false },
      x: 370,
      y: 0,
      outputTrue: ['action'],
    }
    const action = {
      type: 'action',
      id:
        'homey:device:' +
        (tv ? lamp : devices[3 + 6 * room].id) +
        ':' +
        (tv ? 'dim' : i >= 21 && i < 33 ? 'off' : 'on'),
      x: 760,
      y: 0,
      args: tv ? { dim: [0.2, 0.65, 0.35][[2, 14, 17].indexOf(i)] } : {},
    }
    let raw: any = advanced
      ? { cards: { trigger, check, action } }
      : { trigger, conditions: [check], actions: [action] }
    if (i === 1) {
      const branch = (dark: boolean) => ({
        type: 'condition',
        id: 'homey:manager:logic:' + (dark ? 'lt' : 'gt'),
        droptoken: 'homey:device:' + sensor + '|measure_luminance',
        args: { value: dark ? 40 : 100 },
        x: 330,
        y: dark ? 0 : 240,
        outputTrue: [dark ? 'delayDark' : 'delayBright'],
      })
      const delay = (dark: boolean) => ({
        type: 'delay',
        args: { delay: dark ? 300 : 900, unit: 'second' },
        x: 680,
        y: dark ? 0 : 240,
        outputSuccess: [dark ? 'dark' : 'bright'],
      })
      const write = (dark: boolean) => ({
        type: 'action',
        id: 'homey:manager:logic:variable_set_boolean',
        args: { variable: { id: variables[9].id }, value: dark },
        x: 1030,
        y: dark ? 0 : 240,
      })
      raw = {
        cards: {
          trigger: { ...trigger, outputSuccess: ['low', 'high'] },
          low: branch(true),
          high: branch(false),
          delayDark: delay(true),
          delayBright: delay(false),
          dark: write(true),
          bright: write(false),
        },
      }
    }
    return { id: 'f' + i, name, advanced, enabled: i < 49, folder: folders[i % 3].id, raw }
  })
  return {
    devices,
    zones,
    variables,
    folders,
    flows,
    apps: [...new Set(devices.map((d) => d.app!))].map((name) => ({ id: name, name, raw: {} })),
  }
}
const step = 300000
const round = (n: number) => Math.round(n * 10) / 10
function wave(x: number) {
  return (1 + Math.sin(x)) / 2
}
function reading(at: number, id: string, key: string, value: Value, kind: Change['kind'] = 'device'): Change {
  return { at, kind, id, key, value, quality: 'synthetic', source: 'Demo', uid: [at, id, key].join('/') }
}
const localHour = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  hour: '2-digit',
  hourCycle: 'h23',
})
function stockholmHour(at: number) {
  return Number(localHour.format(at)) + (at % HOUR) / HOUR
}
function power(at: number) {
  const t = at / HOUR,
    h = stockholmHour(at)
  const peak = (hour: number, width: number) => Math.exp(-((h - hour) ** 2) / width)
  return Math.round(
    360 +
      175 * wave(4 * t) +
      96 * wave(21 * t) +
      83 * wave(39 * t) +
      430 * wave(t * 3) ** 6 +
      1400 * peak(7.6, 1.3) +
      820 * peak(12, 1.7) +
      1900 * peak(18.3, 1.5) +
      590 * peak(21, 3) +
      340 * wave(1.7 * t) ** 12,
  )
}
function measurements(at: number, inv: Inventory, full: boolean) {
  const changes: Change[] = []
  const put = (index: number, key: string, value: Value) =>
    changes.push(reading(at, inv.devices[index].id, key, value))
  const t = at / HOUR,
    h = stockholmHour(at),
    total = power(at)
  put(0, 'measure_power', total)
  ;[0.36, 0.3, 0.34].forEach((ratio, i) =>
    put(0, 'measure_current.l' + (i + 1), round((total * ratio) / 230)),
  )
  const slot = Math.floor(at / step)
  if (full) {
    rooms.forEach((_, i) => {
      const start = 1 + 6 * i
      const gap = i === 7 && slot % 288 >= 99 && slot % 288 <= 110
      put(
        start,
        'measure_temperature',
        gap
          ? null
          : round(
              [21.8, 21.2, 19.7, 20.6, 21.4, 21.7, 20, 22, 20, 20.3, 15, 3][i] +
                0.85 * Math.sin((h - 10) * 0.26) +
                0.3 * Math.sin(t * 1.6 + i) +
                0.12 * Math.sin(t * 9),
            ),
      )
      put(start, 'measure_humidity', gap ? null : Math.round(38 + i + 4 * Math.sin(t + i)))
      put(
        start + 1,
        'measure_luminance',
        Math.round(
          Math.max(0, Math.sin(((h - 6) * Math.PI) / 13)) * ((i + 2) * 105) * (0.6 + 0.4 * wave(t * 3)) +
            6 * wave(t + i),
        ),
      )
    })
    const room = (slot * 7) % rooms.length
    const active = slot % 24 < 12
    put(2 + room * 6, 'alarm_motion', active)
    put(3 + room * 6, 'onoff', active && (h < 8 || h > 16))
    if (slot % 72 === 0) changes.push(reading(at, inv.variables[6].id, 'value', h < 6 || h >= 22, 'variable'))
  }
  return changes
}
export function seed(store: Store, now = Date.now()) {
  if (store.lastSync) return
  const end = Math.floor(now / step) * step,
    start = end - 7 * DAY
  const inv = generate(start)
  inv.flows[1].raw.cards.low.args.value = 35
  store.sync(inv, start - 1, 'Grundkonfiguration')
  for (let at = start; at <= end; at += HOUR) {
    const batch = []
    for (let offset = 0; offset < HOUR && at + offset <= end; offset += step)
      batch.push(...measurements(at + offset, inv, true))
    if (at === end - DAY) {
      inv.flows[1].raw.cards.low.args.value = 40
      batch.push(reading(at + HOUR - 1, inv.flows[1].id, 'configuration', '35 → 40 lx', 'flow'))
    }
    store.write(batch)
    store.sync(inv, Math.min(end, at + HOUR - 1))
  }
  store.incident(end - 3 * HOUR, 1800000, 600000, 'Oväntad belysning i hallen')
}
export class DemoProvider implements Provider {
  private timer?: NodeJS.Timeout
  constructor(private store: Store) {}
  async start({ health, event, inventory }: Parameters<Provider['start']>[0]) {
    seed(this.store)
    health({ connected: true, status: 'demo', permissions: {} })
    let last = this.store.lastSync,
      count = 0
    this.timer = setInterval(() => {
      const now = Date.now(),
        inv = this.store.inventory
      const slot = count++ % 5
      if (slot === 0) measurements(now, inv, now - last >= step).forEach(event)
      else {
        const device = inv.devices[slot === 1 ? 2 : slot === 2 ? 9 : slot === 3 ? 13 : 20]
        const key = slot === 2 ? 'onoff' : slot === 3 ? 'measure_temperature' : 'alarm_motion'
        event(
          reading(
            now,
            device.id,
            key,
            slot === 3 ? round(20.3 + 0.3 * Math.sin(now / 60000)) : !device.capabilities[key].value,
          ),
        )
      }
      if (slot === 0 && now - last >= step) {
        inventory(inv)
        last = now
      }
    }, 7500)
  }
  async stop() {
    clearInterval(this.timer)
  }
}

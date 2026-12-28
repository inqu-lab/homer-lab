import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY, HOUR, type LabEvent, type Sample } from '../packages/domain/index.js'
import { analyseEnergy, exampleTariff, imbalance, tariffSchema } from '../packages/intelligence/energy.js'
import {
  activity,
  binaryStats,
  contribution,
  demand,
  dewPoint,
  median,
  thermalModel,
} from '../packages/intelligence/models.js'

const point = (at: number, value: Sample['value']): Sample => ({ at, value, quality: 'observed' })
const samples = (from: number, count: number, watts: number) =>
  Array.from({ length: count }, (_, i) => point(from + (i * HOUR) / 4, watts))
const monday = Date.parse('2026-02-02T09:00:00Z')

test('integrate signed net power, apply VAT and taxes only to imports, and substitute UTC quarter prices', () => {
  const readings = samples(monday, 4, 1000)
  readings[2].value = -2000
  const tariff = tariffSchema.parse({
    ...exampleTariff,
    windowMinutes: 15,
    prices: { [new Date(monday).toISOString()]: 2 },
  })
  const result = analyseEnergy(readings, monday, monday + HOUR, tariff)
  assert.equal(result.importKWh, 0.75)
  assert.equal(result.exportKWh, 0.5)
  assert.equal(result.knownMs, HOUR)
  assert.equal(result.cost, 1.375)
  assert.equal(result.demand[0].kw, 1)
  assert.equal(result.days.length, 1)
})

test('monthly demand selects full windows on separate days and honors holidays, seasons and local times', () => {
  const readings = [
    ...samples(monday, 8, 2000),
    ...samples(monday + DAY, 4, 5000),
    ...samples(monday + 2 * DAY, 4, 1000),
  ]
  const tariff = tariffSchema.parse({
    ...exampleTariff,
    peakHours: [10, 12],
    peakCount: 2,
    excludedDates: ['2026-02-03'],
    seasonalRates: { '2': 40 },
    validFrom: '2026-02-02',
    validUntil: '2026-02-04',
  })
  const result = analyseEnergy(readings, monday, monday + 3 * DAY, tariff)
  assert.equal(result.demand.length, 1)
  assert.deepEqual(
    result.demand[0].selected.map((p) => p.day),
    ['2026-02-02', '2026-02-04'],
  )
  assert.equal(result.demand[0].kw, 1.5)
  assert.equal(result.demand[0].charge, 75)
  const weekend = analyseEnergy(samples(monday + 5 * DAY, 4, 1000), monday, monday + 6 * DAY, {
    ...exampleTariff,
    weekdaysOnly: true,
  })
  assert.deepEqual(weekend.demand, [])
})

test('separate repeated autumn hours and omit nonexistent spring hours in Stockholm', () => {
  for (const [iso, expected] of [
    ['2025-03-30T00:00:00Z', 0],
    ['2025-10-26T00:00:00Z', 2],
  ] as const) {
    const start = Date.parse(iso)
    const result = analyseEnergy(samples(start, 8, 1000), start, start + 2 * HOUR, {
      ...exampleTariff,
      separateDays: false,
      peakHours: [2, 3],
    })
    assert.equal(result.demand[0]?.selected.length ?? 0, expected)
    assert.equal(result.importKWh, 2)
  }
})

test('missing samples expire and incomplete windows never become billing peaks', () => {
  const result = analyseEnergy([point(0, 2000), point(HOUR, null)], 0, 2 * HOUR, exampleTariff)
  assert.equal(result.knownMs, HOUR / 4)
  assert.equal(result.importKWh, 0.5)
  assert.equal(result.demand.length, 0)
  assert.equal(result.medianMs, null)
  assert.equal(analyseEnergy([], 0, HOUR, exampleTariff).peak, null)
  assert.equal(
    tariffSchema.safeParse({ ...exampleTariff, prices: { '2025-04-04T20:01:00Z': 1 } }).success,
    false,
  )
})

test('current imbalance requires all three phases and signature detection requires short intervals', () => {
  assert.equal(imbalance([1, 2, null]), null)
  assert.equal(imbalance([8, 10, 12]), 20)
  const samples = [point(0, 0), point(60000, 1000), point(120000, 3000)]
  assert.equal(analyseEnergy(samples, 0, HOUR, exampleTariff).steps.length, 2)
  assert.equal(
    analyseEnergy(
      samples.map((s) => ({ ...s, at: s.at * 5 })),
      0,
      HOUR,
      exampleTariff,
    ).steps.length,
    0,
  )
})

test('dew point and room references retain missingness', () => {
  assert.equal(dewPoint(20, null), null)
  assert.equal(dewPoint(20, 0), null)
  assert.ok(Math.abs(dewPoint(21, 50)! - 10.17) < 0.1)
  assert.equal(median([]), null)
  assert.equal(median([100, 20, 19]), 20)
})

test('recent heating trend projects reachable targets only and resets after missing readings', () => {
  const temps = Array.from({ length: 7 }, (_, i) => point((i * HOUR) / 6, 18 + i * 0.5))
  const model = thermalModel(temps, 24)
  assert.ok(Math.abs(model.slope! - 3) < 0.001)
  assert.ok(Math.abs(model.hours! - 1) < 0.001)
  assert.equal(thermalModel(temps, 19).hours, null)
  assert.equal(thermalModel([...temps, point(2 * HOUR, null)], 24).hours, null)
  assert.equal(thermalModel([], 24).deviation, null)
})

test('lighting statistics count known transitions, preserve gaps and interpolate contributions', () => {
  const samples = [
    point(0, false),
    point(10000, true),
    point(20000, false),
    point(40000, null),
    point(50000, true),
  ]
  const result = binaryStats(samples, 0, 60000)
  assert.equal(result.active, 20000)
  assert.equal(result.known, 50000)
  assert.equal(result.short, 1)
  assert.equal(result.switches, 2)
  assert.equal(contribution(0.25, { half: 30, full: 100 }), 15)
  assert.equal(contribution(0.75, { half: 30, full: 100 }), 65)
  assert.equal(contribution(null, { half: 30, full: 100 }), null)
})

test('activity intervals merge and cleaning priorities depend on explicit confirmation', () => {
  const motion = (at: number): LabEvent => ({
    at,
    zone: 'room',
    value: true,
    quality: 'observed',
    id: 'motion',
    kind: 'device',
    key: 'alarm_motion',
    source: 'fixture',
    seq: at,
    name: 'Motion',
    bookmarked: false,
  })
  const events = [motion(0), motion(60000), motion(2 * 60000)]
  assert.equal(activity(events, 'room', 0, HOUR).occupiedMs, 17 * 60000)
  assert.equal(demand(events, 'room', 0, HOUR, null, false).ageDays, null)
  assert.equal(demand(events, 'room', 0, HOUR, HOUR, false).events, 0)
  assert.equal(demand(events, 'other', 0, HOUR, null, false).score, null)
})

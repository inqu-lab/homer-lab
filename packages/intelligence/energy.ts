import { z } from 'zod'
import { HOUR, type Sample } from '../domain/index.js'

const date = z.iso.date()
const sek = z.number().min(-10000).max(10000)
export const tariffSchema = z
  .object({
    validFrom: date.nullable(),
    validUntil: date.nullable(),
    windowMinutes: z.union([z.literal(15), z.literal(60)]),
    peakCount: z.number().int().min(1).max(100),
    separateDays: z.boolean(),
    peakHours: z.tuple([z.number().int().min(0).max(23), z.number().int().min(1).max(24)]),
    peakMonths: z.array(z.number().int().min(1).max(12)),
    weekdaysOnly: z.boolean(),
    excludedDates: z.array(date),
    energy: sek,
    export: sek,
    tax: sek,
    vatPercent: z.number().min(0).max(100),
    peakRate: sek.nonnegative(),
    seasonalRates: z.record(z.string().regex(/^(?:[1-9]|1[0-2])$/), sek.nonnegative()),
    prices: z.record(z.iso.datetime(), sek),
    fuse: z.number().positive().max(1000),
  })
  .strict()
  .refine(
    (t) =>
      t.peakHours[1] > t.peakHours[0] &&
      (!t.validFrom || !t.validUntil || t.validFrom <= t.validUntil) &&
      Object.keys(t.prices).every((at) => Date.parse(at) % (HOUR / 4) === 0),
  )

export type Tariff = z.infer<typeof tariffSchema>
export const exampleTariff: Tariff = {
  validFrom: null,
  validUntil: null,
  windowMinutes: 60,
  peakCount: 3,
  separateDays: true,
  peakHours: [0, 24],
  peakMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  weekdaysOnly: false,
  excludedDates: [],
  energy: 1,
  export: 0.5,
  tax: 0.4,
  vatPercent: 25,
  peakRate: 0,
  seasonalRates: {},
  prices: {},
  fuse: 16,
}

const format = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  timeZone: 'Europe/Stockholm',
})
type Totals = {
  date: string
  importKWh: number
  exportKWh: number
  cost: number
  knownMs: number
  pricedMs: number
}
type Peak = { at: number; day: string; kw: number }
export function analyseEnergy(samples: Sample[], from: number, until: number, tariff: Tariff) {
  const values = [...samples].sort((a, b) => a.at - b.at)
  const days = new Map<string, Totals>()
  const blocks = new Map<number, { day: string; energy: number; duration: number }>()
  const rates = new Map(Object.entries(tariff.prices).map(([time, price]) => [Date.parse(time), price]))
  const window = tariff.windowMinutes * 60_000
  let importKWh = 0,
    exportKWh = 0,
    cost = 0,
    knownMs = 0,
    pricedMs = 0
  const readings: number[] = []
  const cadence: number[] = []
  const steps: { at: number; watts: number }[] = []
  for (const [i, sample] of values.entries()) {
    if (sample.quality === 'unknown' || typeof sample.value !== 'number' || !Number.isFinite(sample.value))
      continue
    const end = Math.min(until, values[i + 1]?.at ?? until, sample.at + HOUR / 4)
    if (end <= from || end <= sample.at) continue
    readings.push(sample.value)
    const previous = values[i - 1]
    if (
      previous &&
      previous.quality !== 'unknown' &&
      typeof previous.value === 'number' &&
      previous.at < sample.at
    ) {
      cadence.push(sample.at - previous.at)
      if (sample.at - previous.at <= 60_000 && sample.value - previous.value >= 100) {
        steps.push({ at: sample.at, watts: sample.value - previous.value })
      }
    }
    for (let at = Math.max(from, sample.at); at < end;) {
      const quarter = Math.floor(at / (HOUR / 4)) * (HOUR / 4)
      const next = Math.min(end, quarter + HOUR / 4)
      const ms = next - at
      const kWh = (ms * sample.value) / (1000 * HOUR)
      const inbound = Math.max(0, kWh),
        outbound = Math.max(0, -kWh)
      importKWh += inbound
      exportKWh += outbound
      knownMs += ms
      const local = format.format(at)
      const date = local.slice(0, 10),
        hour = Number(local.slice(-2))
      const day = days.get(date) ?? { date, importKWh: 0, exportKWh: 0, cost: 0, knownMs: 0, pricedMs: 0 }
      day.importKWh += inbound
      day.exportKWh += outbound
      day.knownMs += ms
      days.set(date, day)
      if (
        (!tariff.validFrom || date >= tariff.validFrom) &&
        (!tariff.validUntil || date <= tariff.validUntil)
      ) {
        const price = rates.get(quarter) ?? tariff.energy
        const charge =
          inbound * (price + tariff.tax) * (1 + tariff.vatPercent / 100) - outbound * tariff.export
        cost += charge
        pricedMs += ms
        day.cost += charge
        day.pricedMs += ms
        const weekday = new Date(date).getUTCDay()
        if (
          hour >= tariff.peakHours[0] &&
          hour < tariff.peakHours[1] &&
          tariff.peakMonths.includes(Number(date.slice(5, 7))) &&
          !tariff.excludedDates.includes(date) &&
          (!tariff.weekdaysOnly || (weekday !== 0 && weekday !== 6))
        ) {
          const key = Math.floor(at / window) * window
          const block = blocks.get(key) ?? { day: date, energy: 0, duration: 0 }
          block.energy += inbound
          block.duration += ms
          blocks.set(key, block)
        }
      }
      at = next
    }
  }
  const peaks: Peak[] = []
  for (const [at, block] of blocks) {
    if (block.duration === window) peaks.push({ at, day: block.day, kw: (block.energy * HOUR) / window })
  }
  const monthly = new Map<string, Peak[]>()
  for (const peak of peaks.sort((a, b) => b.kw - a.kw || a.at - b.at)) {
    const key = peak.day.slice(0, 7)
    const list = monthly.get(key) ?? []
    if (
      list.length >= tariff.peakCount ||
      (tariff.separateDays && list.some((item) => item.day === peak.day))
    )
      continue
    list.push(peak)
    monthly.set(key, list)
  }
  const demand = [...monthly].map(([month, selected]) => {
    const kw = selected.reduce((sum, p) => sum + p.kw, 0) / selected.length
    const rate = tariff.seasonalRates[String(Number(month.slice(5)))] ?? tariff.peakRate
    return { month, kw, selected, charge: kw * rate * (1 + tariff.vatPercent / 100) }
  })
  readings.sort((a, b) => a - b)
  cadence.sort((a, b) => a - b)
  const medianMs = cadence[Math.floor(cadence.length / 2)] ?? null
  return {
    importKWh,
    exportKWh,
    knownMs,
    pricedMs,
    cost,
    demand,
    days: [...days.values()],
    base: readings[Math.floor(readings.length / 10)] ?? null,
    peak: readings.at(-1) ?? null,
    medianMs,
    steps: medianMs && medianMs <= 60_000 ? steps : [],
  }
}

export function imbalance(amps: (number | null)[]) {
  const values = amps.filter((value): value is number => value !== null && Number.isFinite(value))
  if (values.length !== 3 || Math.min(...values) < 0) return null
  const mean = values.reduce((a, b) => a + b) / 3
  return mean ? (100 * Math.max(...values.map((a) => Math.abs(a - mean)))) / mean : null
}

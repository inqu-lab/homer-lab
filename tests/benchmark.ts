import { mkdirSync, mkdtempSync, statSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { Store } from '../packages/database/store.js'
import { emptyInventory, type Change } from '../packages/domain/index.js'

// Run with node --import tsx tests/benchmark.ts [event count]. Uses an owned,
// short-lived SQLite database on the local filesystem, never the demo or live DB.
const target = Number(process.argv[2] ?? 100_000)
if (!Number.isSafeInteger(target) || target < 1 || target > 10_000_000)
  throw RangeError('Choose between 1 and 10000000 events')
const inventory = emptyInventory()
const initial = Date.now() - target - 1
for (let i = 0; i < 500; i++) {
  const id = 'sensor' + i
  inventory.devices.push({
    id,
    name: 'Synthetic ' + i,
    class: 'sensor',
    available: true,
    raw: {},
    capabilities: {
      measure_power: { id: 'measure_power', value: null, unit: 'W' },
    },
  })
  const cards = Object.fromEntries(
    Array.from({ length: 20 }, (_, j) => [
      'card' + j,
      {
        id: 'homey:device:' + id + ':' + (j === 0 ? 'measure_power_changed' : 'on'),
        type: j === 0 ? 'trigger' : 'action',
        x: j * 200,
        y: i * 100,
        args: {},
        outputSuccess: j === 19 ? [] : ['card' + (j + 1)],
      },
    ]),
  )
  inventory.flows.push({
    id: 'flow' + i,
    name: 'Synthetic flow ' + i,
    advanced: true,
    enabled: true,
    raw: { cards },
  })
}
for (let i = 0; i < 1000; i++)
  inventory.variables.push({
    id: 'var' + i,
    name: 'Synthetic variable ' + i,
    type: 'number',
    value: i,
    raw: {},
  })

mkdirSync('data', { recursive: true })
const directory = mkdtempSync(join('data', 'bench-'))
const path = join(directory, 'benchmark.sqlite')
let store = new Store(path)
try {
  const before = performance.now()
  store.sync(inventory, initial)
  const syncMs = performance.now() - before
  const start = performance.now()
  const batchSize = 5000
  let inserted = 0
  while (inserted < target) {
    const count = Math.min(batchSize, target - inserted)
    const events = Array.from({ length: count }, (_, offset): Change => {
      const n = inserted + offset
      return {
        at: initial + n + 1,
        kind: 'device',
        id: inventory.devices[n % 500].id,
        key: 'measure_power',
        value: n % 1400,
        uid: 'measurement-' + n,
        source: 'benchmark',
        quality: 'synthetic',
      }
    })
    assert.equal(store.write(events), count)
    inserted += count
    if (inserted % 100_000 === 0 && inserted < target) store.sync(inventory, initial + inserted)
  }
  const ingestMs = performance.now() - start
  const lookup = performance.now()
  const recent = store.events({ limit: 100 })
  assert.equal(recent.length, Math.min(target, 100))
  assert.equal(recent[0].at, initial + target)
  const pageMs = performance.now() - lookup
  const query = performance.now()
  const series = store.series('sensor0', 'measure_power', initial, initial + target)
  assert.equal(series.length, Math.ceil(target / 500))
  const seriesMs = performance.now() - query
  const restore = performance.now()
  const snapshot = store.replay(initial + target)!
  assert.equal(snapshot.inventory.devices[0].capabilities.measure_power.value, series.at(-1)?.value)
  const replayMs = performance.now() - restore
  store.close()
  const bytes = statSync(path).size
  const reopen = performance.now()
  store = new Store(path)
  const reopenMs = performance.now() - reopen
  assert.equal(store.inventory.flows.length, 500)
  assert.equal(store.inventory.variables.length, 1000)
  assert.equal(store.inventory.devices[0].capabilities.measure_power.value, series.at(-1)?.value)
  console.log(
    JSON.stringify(
      {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        devices: 500,
        flows: 500,
        cards: 10000,
        variables: 1000,
        inserted,
        batchSize,
        syncMs,
        ingestMs,
        eventsPerSecond: Math.round((inserted * 1000) / ingestMs),
        pageMs,
        seriesMs,
        replayMs,
        reopenMs,
        bytes,
        rssBytes: process.memoryUsage().rss,
      },
      (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v),
      2,
    ),
  )
} finally {
  if (store.db.isOpen) store.close()
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) unlinkSync(path + suffix)
  rmdirSync(directory)
}

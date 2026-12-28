import { test, type TestContext } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { migrations, migrate } from '../packages/database/migrations.js'
import { Store } from '../packages/database/store.js'
import { DAY, emptyInventory, type Change, type Inventory } from '../packages/domain/index.js'

function database(t: TestContext) {
  mkdirSync('data', { recursive: true })
  const directory = mkdtempSync(join('data', 'unit-'))
  const path = join(directory, 'test.sqlite')
  const stores: Store[] = []
  t.after(() => {
    for (const store of stores) if (store.db.isOpen) store.close()
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) unlinkSync(path + suffix)
    rmdirSync(directory)
  })
  return {
    path,
    open: () => {
      const store = new Store(path)
      stores.push(store)
      return store
    },
  }
}
function inventory(name = 'MörktBV'): Inventory {
  const data = emptyInventory()
  data.variables.push({ id: 'daylight', name, type: 'boolean', value: false, raw: {} })
  data.zones.push({ id: 'room', name: 'Kök', raw: { active: false } })
  data.devices.push({
    id: 'power',
    name: 'Energimätare',
    class: 'sensor',
    available: true,
    zone: 'room',
    raw: {},
    capabilities: {
      measure_power: { id: 'measure_power', value: null, unit: 'W' },
    },
  })
  return data
}
function change(at: number, value: boolean, uid?: string): Change {
  return {
    kind: 'variable',
    id: 'daylight',
    key: 'value',
    value,
    uid,
    at,
    source: 'Test',
    quality: 'synthetic',
  }
}

test('migration upgrades a populated v1 store and repeated application preserves the same observations', (t) => {
  const { path, open } = database(t)
  const db = new DatabaseSync(path)
  db.exec(migrations[0] + 'PRAGMA user_version=1')
  db.prepare("INSERT INTO versions VALUES(1,100,'initial',?)").run(JSON.stringify({}))
  db.prepare('INSERT INTO states VALUES(100,1,?)').run(JSON.stringify(inventory()))
  db.exec(`INSERT INTO events(at,kind,id,key,name,source,quality,value) VALUES
    (101,'variable','daylight','value','MörktBV','Test','synthetic','true')`)
  db.close()
  const store = open()
  migrate(store.db)
  assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, migrations.length)
  assert.equal(store.db.prepare('PRAGMA quick_check').get()?.quick_check, 'ok')
  assert.equal(store.lastSync, 100)
  assert.equal(store.inventory.variables[0].value, true)
  assert.equal(store.events({}).length, 1)
  assert.equal(store.versions()[0].label, 'initial')
})

test('newer schema requires a compatible application', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('PRAGMA user_version=' + (migrations.length + 1))
    assert.throws(() => migrate(db), /Upgrade/)
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, migrations.length + 1)
  } finally {
    db.close()
  }
})

test('batch failures roll back SQLite writes and leave the in-memory inventory unchanged', (t) => {
  const store = database(t).open()
  store.sync(inventory(), 100)
  store.db.exec(`CREATE TRIGGER reject_second BEFORE INSERT ON events WHEN NEW.at=102
    BEGIN SELECT RAISE(ABORT,'artificial failure'); END`)
  assert.throws(() => store.write([change(101, true), change(102, false)]), /artificial failure/)
  assert.equal(store.events({}).length, 0)
  assert.equal(store.inventory.variables[0].value, false)
  assert.equal(store.updated, 100)
})

test('late arrivals, duplicate IDs and simultaneous timestamps are deterministic across restart', (t) => {
  const { open } = database(t)
  const store = open()
  store.sync(inventory(), 100)
  assert.equal(store.write([change(100, true, 'first'), change(100, false, 'first')]), 1)
  assert.equal(store.replay(100)?.inventory.variables[0].value, true)
  store.sync(store.inventory, 100)
  store.write([change(100, false, 'second'), change(103, true, 'latest'), change(101, true, 'older')])
  assert.equal(store.replay(100)?.inventory.variables[0].value, false)
  assert.equal(store.replay(101)?.inventory.variables[0].value, true)
  assert.equal(store.inventory.variables[0].value, true)
  store.close()
  const resumed = open()
  assert.equal(resumed.write([change(102, false, 'late'), change(103, false, 'latest')]), 1)
  assert.equal(resumed.inventory.variables[0].value, true)
  assert.equal(resumed.events({ to: 102 })[0].previous, undefined)
  assert.equal(resumed.events({}).length, 5)
  assert.equal(resumed.replay(102)?.inventory.variables[0].value, false)
  assert.equal(resumed.replay(103)?.inventory.variables[0].value, true)
  resumed.write([change(104, false), change(104, true)])
  assert.equal(resumed.events({})[0].previous, false)
  assert.equal(resumed.replay(104)?.inventory.variables[0].value, true)
  assert.equal(resumed.updated, 104)
})

test('partial configuration versions preserve names while excluding readings, and manual copies do not refresh lastSync', (t) => {
  const { open } = database(t)
  const store = open()
  assert.throws(() => store.nameSnapshot('Missing inventory'))
  store.sync(inventory(), 100)
  store.write([change(101, true)])
  store.sync(store.inventory, 102)
  assert.equal(store.versions().length, 1)
  const seq = store.nameSnapshot('Before rename', 103)
  assert.equal(store.lastSync, 102)
  assert.equal(store.config(seq).variables[0].name, 'MörktBV')
  assert.ok(!Object.hasOwn(store.config(seq).variables[0], 'value'))
  store.close()
  const next = open()
  assert.equal(next.lastSync, 102)
  assert.equal(next.inventory.variables[0].value, true)
  next.sync(inventory('New name'), 104)
  assert.equal(next.versions().length, 3)
  assert.equal(next.events({})[0].name, 'MörktBV')
  assert.equal(next.replay(103)?.inventory.variables[0].name, 'MörktBV')
  assert.equal(next.replay(104)?.inventory.variables[0].name, 'New name')
})

test('retention materialises incident and cutoff states, preserves bookmarks and cannot replay across deleted intervals', (t) => {
  const { open } = database(t)
  const store = open()
  store.save({ retention: 1 })
  store.sync(inventory(), 100)
  store.write([
    change(105, false, 'bookmark'),
    change(110, true),
    change(130, false),
    change(200, true),
    change(250, false),
    change(300, true),
  ])
  store.db.exec("UPDATE events SET bookmarked=1 WHERE uid='bookmark'")
  store.incident(130, 10, 10, 'incident')
  store.prune(DAY + 225)
  assert.deepEqual(
    store.events({}).map((e) => e.at),
    [300, 250, 130, 105],
  )
  assert.equal(store.replay(119), null)
  assert.equal(store.replay(120)?.inventory.variables[0].value, true)
  assert.equal(store.replay(140)?.inventory.variables[0].value, false)
  assert.equal(store.replay(141), null)
  assert.equal(store.replay(224), null)
  assert.equal(store.replay(225)?.inventory.variables[0].value, true)
  assert.equal(store.replay(250)?.inventory.variables[0].value, false)
  store.close()
  const next = open()
  assert.equal(next.inventory.variables[0].value, true)
  assert.equal(next.lastSync, 100)
  next.prune(DAY + 275)
  assert.equal(next.replay(129)?.inventory.variables[0].value, true)
  assert.equal(next.replay(270), null)
  assert.equal(next.replay(275)?.inventory.variables[0].value, false)
  assert.equal(next.replay(300)?.inventory.variables[0].value, true)
  assert.equal(next.events({ bookmark: true })[0].uid, 'bookmark')
})

test('raw and bucketed numeric series preserve null samples, zeros and historical attribution', (t) => {
  const store = database(t).open()
  store.sync(inventory(), 100)
  store.write(
    [0, 5, null].map((value, index): Change => ({
      at: 110 + index * 10,
      kind: 'device',
      id: 'power',
      key: 'measure_power',
      value,
      quality: value === null ? 'unknown' : 'observed',
      source: 'fixture',
    })),
  )
  assert.deepEqual(
    store.series('power', 'measure_power', 100, 150).map((s) => s.value),
    [0, 5, null],
  )
  assert.deepEqual(
    store.series('power', 'measure_power', 100, 150, 100).map((s) => s.value),
    [2.5],
  )
  assert.equal(store.series('power', 'measure_power', 130, 150, 10)[0].value, null)
  assert.equal(store.series('power', 'measure_power', 130, 150, 10)[0].quality, 'unknown')
  assert.equal(store.events({ q: 'KÖK', limit: 1, offset: 1 })[0].value, 5)
  store.sync(inventory('Öppen dörr'), 200)
  store.write([change(201, true)])
  assert.equal(store.events({ q: 'öppen' })[0].value, true)
})

test('late arrivals older than a retention checkpoint do not overwrite the retained state on restart', (t) => {
  const { open } = database(t)
  const store = open()
  store.save({ retention: 1 })
  store.sync(inventory(), 100)
  store.write([change(110, true)])
  store.prune(DAY + 225)
  store.close()
  const next = open()
  next.write([change(105, false)])
  assert.equal(next.inventory.variables[0].value, true)
  assert.equal(next.replay(240)?.inventory.variables[0].value, true)
  assert.equal(next.lastSync, 100)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { server } from '../apps/server/service.js'
import { DAY, emptyInventory, type Provider, type Overview } from '../packages/domain/index.js'
import { fromField, fieldTime, csv } from '../apps/web/shared.js'
import { diff } from '../packages/versions/index.js'
import { Store } from '../packages/database/store.js'
import { seed } from '../packages/demo/index.js'

const headers = { 'x-homey-lab': '1' }
const directory = () => {
  mkdirSync('data', { recursive: true })
  return mkdtempSync('data/api-')
}
const provider: Provider = {
  async start({ inventory, health }) {
    inventory({
      ...emptyInventory(),
      variables: [{ id: 'one', name: 'Private variable', type: 'number', value: 42, raw: {} }],
    })
    health({ connected: true, status: 'monitoring', permissions: { variables: 'read' } })
  },
  async stop() {},
}
const blank: Provider = { async start() {}, async stop() {} }
test('live authentication, session revocation, anti-CSRF and isolation when credentials are removed', async (t) => {
  const dir = directory()
  await assert.rejects(server({ directory: dir, live: provider }), /LAB_PASSWORD/)
  const password = 'local-test-only'
  const app = await server({ directory: dir, password, live: provider, demo: blank })
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true })
  })
  for (const route of [
    'overview',
    'events',
    'config',
    'health',
    'stream',
    'versions',
    'incidents',
    'insights',
  ]) {
    assert.equal((await app.inject('/api/live/' + route)).statusCode, 401)
  }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/login', payload: { password } })).statusCode,
    403,
  )
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/login', headers, payload: { password: 'wrong' } }))
      .statusCode,
    401,
  )
  const login = await app.inject({ method: 'POST', url: '/api/login', headers, payload: { password } })
  assert.equal(login.statusCode, 200)
  assert.match(String(login.headers['set-cookie']), /HttpOnly/)
  const cookies = { sid: login.cookies[0].value }
  const live = await app.inject({ url: '/api/live/overview', cookies })
  assert.equal(live.json().inventory.variables[0].value, 42)
  assert.equal(live.body.includes(password), false)
  assert.equal(
    (await app.inject({ url: '/api/demo/overview', cookies })).json().inventory.variables.length,
    0,
  )
  assert.equal((await app.inject({ url: '/api/logout', method: 'POST', headers, cookies })).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/live/overview', cookies })).statusCode, 401)
  await app.close()
  const demo = await server({ directory: dir, demo: blank })
  try {
    const detached = await demo.inject('/api/live/overview')
    assert.equal(detached.json().inventory.variables.length, 0)
    assert.equal(detached.json().health.status, 'unconfigured')
  } finally {
    await demo.close()
  }
})
test('real demo contract, filtering, mutations, event retention settings and restarts', async (t) => {
  const dir = directory()
  const app = await server({ directory: dir })
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true })
  })
  const get = async (path: string) => (await app.inject('/api/demo/' + path)).json()
  const post = async (path: string, payload: object) =>
    (await app.inject({ method: 'POST', url: '/api/demo/' + path, headers, payload })).statusCode
  const info: Overview = await get('overview')
  assert.equal(info.inventory.devices.length, 80)
  assert.equal(info.inventory.flows.length, 52)
  assert.equal(info.inventory.variables.length, 36)
  assert.ok(info.updated - info.first! >= DAY * 7)
  assert.ok(info.size > 80000)
  assert.ok(info.latest.every((e) => e.quality === 'synthetic'))
  assert.equal((await get('versions')).length, 2)
  const first = await get('state?at=' + info.first)
  assert.equal(first.inventory.flows[1].raw.cards.low.args.value, 35)
  assert.equal(await get('state?at=0'), null)
  assert.equal(info.inventory.flows[1].raw.cards.low.args.value, 40)
  assert.equal((await get('events?kind=device&q=Tibber&limit=1'))[0].name, 'Tibber Pulse')
  assert.equal((await app.inject('/api/demo/events?limit=9999999')).statusCode, 400)
  assert.equal(
    await post('assistant', { question: 'Finns konflikter?', language: 'sv', useModel: false }),
    200,
  )
  assert.equal(await post('assistant', { question: '', language: 'sv' }), 400)
  assert.equal(await post('settings', { retention: 0 }), 400)
  assert.equal(await post('settings', { token: 'secret' }), 400)
  assert.equal(await post('settings', { notes: 'A note' }), 200)
  assert.equal(await post('bookmark', { seq: info.latest[0].seq, value: true }), 200)
  assert.equal((await get('events?bookmark=1')).length, 1)
  assert.equal(await post('incidents', { note: 'Window' }), 200)
  assert.equal((await get('incidents'))[0].note, 'Window')
  assert.equal(await post('versions', { label: 'Named' }), 200)
  assert.equal((await get('versions'))[0].label, 'Named')
  assert.ok((await app.inject('/api/openapi.json')).json().paths['/api/demo/events'])
  assert.equal(
    (await app.inject({ method: 'POST', headers, url: '/api/live/control', payload: {} })).statusCode,
    404,
  )
  await app.close()
  const store = new Store(dir + '/demo.sqlite')
  try {
    assert.equal(store.settings.notes, 'A note')
    assert.equal(store.events({ bookmark: true }).length, 1)
    const count = store.versions().length
    seed(store)
    assert.equal(store.versions().length, count)
  } finally {
    store.close()
  }
})
test('time selection distinguishes both Swedish fall-back occurrences and rejects spring gap', () => {
  assert.ok(Number.isNaN(fromField('2025-03-30T02:15')))
  const date = '2025-10-26T02:15:00'
  assert.equal(fromField(date, true) - fromField(date), 3600000)
  assert.equal(fieldTime(fromField(date)), date)
})
test('CSV quotes user-controlled formulas and diff indexes card IDs', () => {
  assert.equal(csv([{ id: '=SUM(A1)', name: '"a"' }]), '"id","name"\r\n"\'=SUM(A1)","""a"""')
  assert.deepEqual(diff([{ id: 'a', args: { level: 35 } }], [{ id: 'a', args: { level: 40 } }]), [
    { path: '/a/args/level', before: 35, after: 40 },
  ])
})

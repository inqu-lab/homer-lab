import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Server } from 'socket.io'
import { HomeyProvider } from '../packages/homey/adapter.js'
import type { Change, Inventory, Health } from '../packages/domain/index.js'

const token = randomUUID()
const hubId = randomUUID()
const zoneId = randomUUID()
const flowId = randomUUID()
const variableId = randomUUID()
const deviceId = randomUUID()
const latest = '2025-08-03T08:13:52.302Z'
const initial = {
  id: deviceId,
  name: 'Sovrum',
  class: 'sensor',
  available: false,
  zone: zoneId,
  driverId: 'homey:app:example.app:sensor',
  capabilities: ['measure_temperature', 'alarm_motion', 'unknown'],
  capabilitiesObj: {
    measure_temperature: { lastUpdated: latest, value: 0, units: '°C' },
    alarm_motion: { value: false },
  },
  settings: { password: token, address: 'private' },
  data: { secret: 'private' },
}
const responses: Record<string, object> = {
  'devices/device': { [deviceId]: initial },
  'logic/variable': {
    [variableId]: { id: variableId, name: 'NågonHemma', type: 'boolean', value: false },
    privateVar: { id: 'privateVar', name: 'API key', type: 'string', value: 'private' },
  },
  'zones/zone': { [zoneId]: { id: zoneId, name: 'Övervåning', parent: null, active: false } },
  'flow/flow': {
    [flowId]: {
      id: flowId,
      name: 'Soffläge',
      enabled: false,
      trigger: { id: 'homey:test:trigger' },
      conditions: [],
      actions: [],
    },
  },
  'flow/advancedflow': {
    adv: {
      id: 'adv',
      name: 'Test',
      enabled: true,
      cards: {
        a: {
          type: 'action',
          id: 'future',
          args: {
            level: 0.4,
            password: 'private',
            nested: [{ apiKey: 'private' }],
            name: token,
            droptoken: 'homey:logic|test',
            url: 'https://example.com/private',
          },
          x: 24,
          y: 88,
        },
      },
    },
  },
  'flow/flowfolder': {},
  'apps/app': {
    'example.app': { id: 'example.app', name: 'Test', version: '1.0', author: { email: 'private' } },
  },
}

function output() {
  const health: Health[] = []
  const inventories: Inventory[] = []
  const events: Change[] = []
  return {
    health,
    inventories,
    events,
    callbacks: {
      health: (h: Health) => health.push(h),
      inventory: (i: Inventory) => inventories.push(i),
      event: (e: Change) => events.push(e),
    },
  }
}

async function fixture(
  t: TestContext,
  denied: Record<string, number> = {},
  extra: Record<string, object> = {},
) {
  const endpoints = { ...responses, ...extra }
  const calls: string[] = []
  const subscriptions = new Set<string>()
  const errors: string[] = []
  const server = createServer((req, res) => {
    const path = req.url?.replace(/^\/api\/manager\//, '') ?? ''
    calls.push(path)
    if (req.method !== 'GET') errors.push('non-read request')
    if (path !== 'system/ping' && req.headers.authorization !== `Bearer ${token}`) errors.push('missing auth')
    if (path === 'system/ping' && req.headers.authorization) errors.push('auth before discovery')
    if (path !== 'system/ping' && !Object.hasOwn(endpoints, path)) errors.push('unexpected API call')
    res.writeHead(denied[path] || 200, {
      'Content-Type': 'application/json',
      'X-Homey-ID': hubId,
      'X-Homey-Version': '12.0.0',
    })
    res.end(JSON.stringify(denied[path] ? { error: token } : (endpoints[path] ?? {})))
  })
  const io = new Server(server, { allowEIO3: true, transports: ['websocket'] })
  const api = io.of('/api')
  io.on('connection', (socket) => {
    socket.on('handshakeClient', ({ token: auth, homeyId }, done) => {
      if (auth !== token || homeyId !== hubId) errors.push('bad socket handshake')
      done(null, { namespace: '/api' })
    })
  })
  api.on('connection', (socket) => {
    socket.on('subscribe', (uri: string, done) => {
      subscriptions.add(uri)
      done(null)
    })
    socket.on('api', () => errors.push('unexpected socket operation'))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const provider = new HomeyProvider({ address: `http://127.0.0.1:${address.port}/`, token })
  t.after(async () => {
    await provider.stop()
    server.closeIdleConnections()
    await io.close()
    assert.deepEqual(errors, [])
  })
  const records = output()
  await provider.start(records.callbacks)
  return { ...records, provider, subscriptions, calls, api }
}

async function eventually(condition: () => boolean, ms = 2000) {
  const end = Date.now() + ms
  while (!condition() && Date.now() < end) await wait(10)
  assert.ok(condition())
}

test('official Homey SDK reads a loopback V3 fixture, subscribes and emits attributed changes', async (t) => {
  const { health, inventories, events, provider, subscriptions, calls, api } = await fixture(t)
  assert.equal(health.at(-1)?.status, 'monitoring')
  assert.deepEqual(calls.sort(), ['system/ping', ...Object.keys(responses)].sort())
  assert.ok(subscriptions.has(`homey:device:${deviceId}`))
  assert.ok(subscriptions.has('homey:manager:logic'))
  assert.ok(subscriptions.has('homey:manager:flow'))
  const data = inventories[0]
  assert.equal(data.devices[0].name, 'Sovrum')
  assert.equal(data.devices[0].app, 'example.app')
  assert.equal(data.devices[0].available, false)
  assert.equal(data.devices[0].capabilities.measure_temperature.value, 0)
  assert.equal(data.devices[0].capabilities.measure_temperature.unit, '°C')
  assert.equal(data.devices[0].capabilities.measure_temperature.updatedAt, Date.parse(latest))
  assert.equal(data.devices[0].capabilities.unknown.value, null)
  assert.equal(data.zones[0].name, 'Övervåning')
  assert.equal(data.variables[0].value, false)
  assert.equal(data.flows[0].enabled, false)
  assert.equal(data.flows[1].raw.cards.a.args.droptoken, 'homey:logic|test')
  assert.equal(data.flows[1].raw.cards.a.x, 24)
  assert.ok(!JSON.stringify(data).includes(token))
  assert.ok(!JSON.stringify(data).includes('"private"'))
  assert.equal(events.length, 0)
  const at = Date.parse(latest) + 1200
  api.emit(`homey:device:${deviceId}`, 'capability', {
    capabilityId: 'measure_temperature',
    value: 22.5,
    transactionId: randomUUID(),
    transactionTime: at,
  })
  api.emit('homey:manager:logic', 'variable.update', {
    id: variableId,
    name: 'NågonHemma',
    type: 'boolean',
    value: true,
  })
  api.emit('homey:manager:logic', 'variable.update', {
    id: 'privateVar',
    name: 'API key',
    type: 'string',
    value: 'private',
  })
  api.emit('homey:manager:devices', 'device.update', { id: deviceId, available: true })
  api.emit('homey:manager:zones', 'zone.update', { id: zoneId, active: true })
  api.emit('homey:manager:flow', 'flow.update', { id: flowId, enabled: true })
  await eventually(() => events.length === 5)
  assert.deepEqual(
    events.map((e) => [e.kind, e.key, e.previous, e.value]),
    [
      ['device', 'measure_temperature', 0, 22.5],
      ['variable', 'value', false, true],
      ['device', 'available', false, true],
      ['zone', 'active', false, true],
      ['flow', 'configuration', undefined, 'update'],
    ],
  )
  assert.equal(events[0].at, at)
  assert.ok(events[0].uid)
  assert.equal(events[1].uid, undefined)
  assert.ok(events.every((e) => e.quality === 'observed' && !e.flowId && !e.correlation))
  assert.equal(data.devices[0].capabilities.measure_temperature.value, 0)
  await provider.stop()
  api.emit('homey:manager:logic', 'variable.update', { id: variableId, value: false })
  await wait(25)
  assert.equal(events.length, 5)
})

test('optional read scope denial degrades coverage and prevents subscription', async (t) => {
  const { health, inventories, subscriptions } = await fixture(t, { 'logic/variable': 403 })
  assert.equal(health.at(-1)?.status, 'partial')
  assert.equal(health.at(-1)?.permissions.variables, 'forbidden')
  assert.equal(inventories[0].variables.length, 0)
  assert.equal(subscriptions.has('homey:manager:logic'), false)
  assert.ok(!JSON.stringify(health).includes(token))
})

test('device scope is mandatory and an API error containing a token stays server-side', async (t) => {
  const { health, inventories, subscriptions, calls } = await fixture(t, { 'devices/device': 401 })
  assert.equal(health.at(-1)?.status, 'unauthorized')
  assert.equal(health.at(-1)?.connected, false)
  assert.equal(inventories.length, 0)
  assert.equal(subscriptions.size, 0)
  assert.deepEqual(calls, ['system/ping', 'devices/device'])
  assert.ok(!JSON.stringify(health).includes(token))
})

test('invalid origins are rejected before contacting a service', async () => {
  for (const address of [
    'no-scheme',
    'file:///etc/hosts',
    'http://example.test/api',
    'http://example.test?auth=yes',
    'https://user:pass@example.test',
  ]) {
    const records = output()
    const provider = new HomeyProvider({ address, token })
    await provider.start(records.callbacks)
    assert.equal(records.health.at(-1)?.status, 'misconfigured')
    await provider.stop()
  }
})

test('a disconnect marks collection offline, creates a fresh session and restores subscriptions', async (t) => {
  const { health, inventories, events, api } = await fixture(t)
  api.disconnectSockets(true)
  await eventually(() => health.at(-1)?.status === 'offline')
  await eventually(() => health.at(-1)?.status === 'monitoring', 5000)
  assert.equal(inventories.length, 2)
  assert.equal(events.length, 0)
  api.emit('homey:manager:logic', 'variable.update', {
    id: variableId,
    name: 'NågonHemma',
    type: 'boolean',
    value: true,
  })
  await eventually(() => events.length === 1)
})

test('reconciliation bypasses SDK caches, marks differences as snapshots and avoids duplicate listeners', async (t) => {
  const { health, inventories, events, api } = await fixture(t)
  api.emit('homey:manager:flow', 'advancedflow.update', { id: 'adv', enabled: false })
  api.emit('homey:manager:logic', 'variable.update', {
    id: variableId,
    name: 'NågonHemma',
    type: 'boolean',
    value: true,
  })
  await eventually(() => inventories.length === 2, 5000)
  assert.equal(health.at(-1)?.status, 'monitoring')
  assert.deepEqual(
    events.map((e) => [e.source, e.value]),
    [
      ['Homey Web API', 'update'],
      ['Homey Web API', true],
      ['Homey snapshot', false],
    ],
  )
  await wait(50)
  api.emit(`homey:device:${deviceId}`, 'capability', {
    capabilityId: 'alarm_motion',
    value: true,
    transactionId: randomUUID(),
    transactionTime: Date.now(),
  })
  await eventually(() => events.length === 4)
  assert.equal(events.at(-1)?.key, 'alarm_motion')
})

test('interrupted optional discovery never records an empty inventory', async (t) => {
  const { health, inventories, subscriptions } = await fixture(t, { 'flow/flow': 503 })
  assert.equal(health.at(-1)?.status, 'offline')
  assert.equal(inventories.length, 0)
  assert.equal(subscriptions.size, 0)
})

test('Insights queries use discovered log ownership, preserve gaps and do not write to the event stream', async (t) => {
  const ownerUri = `homey:device:${deviceId}`
  const key = 'measure_temperature'
  const id = `${ownerUri}:${key}`
  const at = Date.parse(latest)
  const path = `insights/log/${ownerUri}/${id}/entry`
  const { provider, events, calls } = await fixture(
    t,
    {},
    {
      'insights/log': { [id]: { id, ownerUri, title: 'Temperature', type: 'number' } },
      [path]: {
        values: [
          { t: at + 60000, v: null },
          { t: latest, v: 0 },
        ],
        debug: token,
      },
    },
  )
  const before = calls.length
  assert.deepEqual(await provider.insights(deviceId, 'unknown/invalid'), {
    status: 'unavailable',
    samples: [],
  })
  assert.equal(calls.length, before)
  assert.deepEqual(await provider.insights(deviceId, key), {
    status: 'ok',
    samples: [
      { at, value: 0, quality: 'aggregated' },
      { at: at + 60000, value: null, quality: 'unknown' },
    ],
  })
  assert.deepEqual(calls.slice(before), ['insights/log', path])
  assert.equal(events.length, 0)
  assert.deepEqual(await provider.insights(deviceId, 'alarm_motion'), { status: 'unavailable', samples: [] })
  await provider.stop()
  assert.deepEqual(await provider.insights(deviceId, key), { status: 'offline', samples: [] })
})

test('Insights missing permissions do not degrade other streams', async (t) => {
  const { provider, health } = await fixture(t, { 'insights/log': 403 }, { 'insights/log': {} })
  assert.deepEqual(await provider.insights(deviceId, 'measure_temperature'), {
    status: 'forbidden',
    samples: [],
  })
  assert.equal(health.at(-1)?.status, 'monitoring')
})

test('Insights unknown payloads never become invented samples', async (t) => {
  const ownerUri = `homey:device:${deviceId}`
  const key = 'measure_temperature'
  const id = `${ownerUri}:${key}`
  const { provider } = await fixture(
    t,
    {},
    {
      'insights/log': { [id]: { id, ownerUri, title: 'Temperature', type: 'number' } },
      [`insights/log/${ownerUri}/${id}/entry`]: { values: [{ t: 'ambiguous', v: 10 }] },
    },
  )
  assert.deepEqual(await provider.insights(deviceId, key), { status: 'unsupported', samples: [] })
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { simulate, type Rule } from '../packages/simulation/engine.js'
import { daylight, simulateLux } from '../packages/simulation/lux.js'
import type { Sample } from '../packages/domain/index.js'
import { compareShadow } from '../packages/simulation/shadow.js'
import { generate } from '../packages/demo/index.js'
import { parseFlow } from '../packages/flows/parser.js'
import { translate } from '../packages/simulation/translate.js'

const minute = 60_000
const points = (...items: [number, number | null][]): Sample[] =>
  items.map(([m, value]) => ({ at: m * minute, value, quality: 'observed' }))

test('fluctuating lux and samples on strict boundaries cancel and restart timers', () => {
  const run = simulateLux(
    points([0, 40], [1, 39], [3, 40], [4, 38], [6, 32], [10, 100], [11, 104], [12, 93], [13, 110]),
    {},
    0,
    30 * minute,
  )
  assert.deepEqual(run.transitions, [
    { at: 9 * minute, on: true },
    { at: 28 * minute, on: false },
  ])
  assert.equal(run.metrics?.onMs, 19 * minute)
  assert.equal(run.trace.filter((t) => t.kind === 'cancelled').length, 2)
})

test('delayed lighting activation uses the first sample and the configured load', () => {
  const run = simulateLux(points([0, 2], [4, 6]), { watts: 120 }, 0, 35 * minute)
  assert.equal(run.metrics?.firstOn, 5 * minute)
  assert.equal(run.metrics?.kWh, 0.06)
  assert.equal(run.metrics?.darkWhileOffMs, 5 * minute)
})

test('a reversal at the exact deadline wins over a pending state transition', () => {
  const run = simulateLux(points([0, 10], [5, 80]), {}, 0, 12 * minute)
  assert.deepEqual(run.transitions, [])
})

const switchOff: Rule = {
  id: 'timeout',
  triggers: ['occupied'],
  when: { op: 'eq', key: 'occupied', value: false },
  actions: [
    {
      op: 'set',
      key: 'light',
      value: false,
      delay: 10,
      timer: 'off',
      guard: { op: 'eq', key: 'manual', value: false },
    },
  ],
  otherwise: [{ op: 'cancel', timer: 'off' }],
}
const timeout = {
  from: 0,
  until: 20,
  initial: { manual: false, light: true },
  rules: [switchOff],
  samples: [{ at: 0, key: 'occupied', value: false }],
}

test('returning occupancy cancels a timeout', () => {
  const run = simulate({ ...timeout, samples: [...timeout.samples, { at: 5, key: 'occupied', value: true }] })
  assert.equal(run.state.light, true)
  assert.equal(run.trace.at(-1)?.kind, 'cancelled')
})

test('two Flows controlling a light execute in rule order and retain attribution', () => {
  const run = simulate({
    ...timeout,
    rules: [25, 50].map((value) => ({
      id: 'rule-' + value,
      triggers: ['occupied'],
      actions: [{ op: 'set', key: 'brightness', value }],
    })),
  })
  assert.equal(run.state.brightness, 50)
  assert.deepEqual(
    run.trace.filter((e) => e.kind === 'write').map((e) => e.rule),
    ['rule-25', 'rule-50'],
  )
})

test('a manual override protects a device even during a pending wait', () => {
  const run = simulate({ ...timeout, samples: [...timeout.samples, { at: 7, key: 'manual', value: true }] })
  assert.equal(run.state.light, true)
})

test('variable changes trigger another Flow, including nested invocation and boolean groups', () => {
  const run = simulate({
    ...timeout,
    rules: [
      { id: 'set', triggers: ['occupied'], actions: [{ op: 'set', key: 'mode', value: 'away' }] },
      {
        id: 'read',
        triggers: ['mode'],
        when: {
          op: 'all',
          tests: [
            { op: 'eq', key: 'mode', value: 'away' },
            {
              op: 'any',
              tests: [
                { op: 'gt', key: 'unknown', value: 0 },
                { op: 'ne', key: 'manual', value: true },
              ],
            },
          ],
        },
        actions: [{ op: 'invoke', rule: 'run' }],
      },
      { id: 'run', triggers: [], actions: [{ op: 'set', key: 'light', value: false }] },
    ],
  })
  assert.equal(run.state.light, false)
})

test('a circular dependency stops at the step budget without recursion', () => {
  const run = simulate({
    ...timeout,
    maxSteps: 500,
    rules: [
      { id: 'a', triggers: ['occupied'], actions: [{ op: 'invoke', rule: 'b' }] },
      { id: 'b', triggers: [], actions: [{ op: 'invoke', rule: 'a' }] },
    ],
  })
  assert.equal(run.limited, true)
  assert.equal(run.steps, 500)
  assert.equal(run.trace.at(-1)?.kind, 'limit')
})

test('restart clears outstanding timers and preserves the last known state', () => {
  const run = simulate({ ...timeout, samples: [...timeout.samples, { at: 3, restart: true }] })
  assert.equal(run.state.light, true)
  assert.equal(run.trace.at(-1)?.kind, 'restart')
})

test('unavailable input is unknown and uses the explicit error branch, never false or zero', () => {
  const run = simulate({
    ...timeout,
    rules: [
      {
        id: 'sensor',
        triggers: ['occupied'],
        when: { op: 'lt', key: 'temp', value: 12 },
        actions: [{ op: 'set', key: 'status', value: 'cold' }],
        otherwise: [{ op: 'set', key: 'status', value: 'ok' }],
        error: [{ op: 'set', key: 'status', value: 'missing' }],
      },
    ],
  })
  assert.equal(run.state.status, 'missing')
})

test('Stockholm clock conditions skip the spring gap and handle both autumn occurrences', () => {
  const times = ['2025-03-30T00:30Z', '2025-03-30T01:30Z', '2025-10-26T00:30Z', '2025-10-26T01:30Z'].map(
    Date.parse,
  )
  const run = simulate({
    from: times[0],
    until: times[3],
    samples: times.map((at) => ({ at, key: 'tick', value: true })),
    rules: [{ id: 'local', triggers: ['tick'], when: { op: 'clock', from: 120, until: 180 }, actions: [] }],
  })
  assert.deepEqual(
    run.trace.filter((e) => e.kind === 'test').map((e) => e.value),
    [false, false, true, true],
  )
})

test('unsupported cards are reported, terminate the branch, and reduce coverage', () => {
  const run = simulate({
    ...timeout,
    rules: [
      {
        id: 'opaque',
        triggers: ['occupied'],
        actions: [
          { op: 'unsupported', card: 'opaque-card' },
          { op: 'set', key: 'light', value: false },
        ],
      },
    ],
  })
  assert.deepEqual(run.coverage, { supported: 1, total: 2, unknown: ['opaque-card'] })
  assert.equal(run.trace.at(-1)?.kind, 'unsupported')
  assert.equal(run.state.light, true)
})

test('missing history produces gaps, cancels delays and withholds metrics without coverage', () => {
  assert.equal(simulateLux([], {}, 0, minute).metrics, null)
  const run = simulateLux(points([1, 15], [2, null], [8, 8]), { maxGapMinutes: 3 }, 0, 14 * minute)
  assert.deepEqual(run.gaps, [
    { from: 0, until: minute },
    { from: 2 * minute, until: 8 * minute },
    { from: 11 * minute, until: 14 * minute },
  ])
  assert.equal(run.coverage, 4 / 14)
  assert.deepEqual(run.transitions, [])
})

test('out-of-order and simultaneous events use chronological, then insertion order', () => {
  const run = simulate({
    ...timeout,
    rules: [],
    samples: [
      { at: 20, key: 'door', value: true },
      { at: 0, key: 'door', value: true },
      { at: 20, key: 'door', value: false },
    ],
  })
  assert.deepEqual(
    run.trace.map((e) => e.at),
    [0, 20, 20],
  )
  assert.equal(run.state.door, false)
})

test('the isolated package has no runtime imports outside the VM and does not mutate live state', () => {
  const dir = new URL('../packages/simulation/', import.meta.url)
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.ts'))) {
    const source = readFileSync(new URL(file, dir), 'utf-8')
    for (const line of source.match(/^import (?!type ).+/gm) ?? [])
      assert.match(line, /from '\.\/[\w-]+\.js'$/)
    assert.doesNotMatch(
      source,
      /\b(fetch|XMLHttpRequest|WebSocket|require|eval|process|globalThis)\b|import\s*\(/,
    )
  }
  const initial = Object.freeze({ ...timeout.initial })
  assert.equal(simulate({ ...timeout, initial }).state.light, false)
  assert.equal(initial.light, true)
})

test('fixed seeds reproduce traces and invalid scenarios fail closed', () => {
  const end = 86_400_000
  const run = (seed: number) => simulateLux(daylight(seed, 0, end), {}, 0, end)
  assert.deepEqual(run(93), run(93))
  assert.notDeepEqual(run(93).trace, run(94).trace)
  assert.throws(() => simulateLux([], { bright: 40 }, 0, end))
  assert.throws(() => simulate({ ...timeout, maxSteps: NaN }))
  assert.throws(() => simulate({ ...timeout, rules: [switchOff, switchOff] }))
})

test('shadow comparison merges divergence intervals and excludes missing observations', () => {
  const light: Sample[] = [
    { at: minute, value: true, quality: 'observed' },
    { at: minute * 7, value: false, quality: 'observed' },
    { at: minute * 9, value: null, quality: 'unknown' },
  ]
  const lux = points([0, 0], [3, 10], [4, 21], [10, 0])
  const result = compareShadow(lux, light, 0, 10 * minute, { watts: 30 })
  assert.equal(result.coverage, 0.8)
  assert.equal(result.metrics?.savedMs, 2 * minute)
  assert.equal(result.metrics?.savedKWh, 0.001)
  assert.equal(result.metrics?.darkWhileOffMs, 4 * minute)
  assert.deepEqual(result.divergences, [
    { from: minute, until: 5 * minute, actual: true, on: false },
    { from: 7 * minute, until: 9 * minute, actual: false, on: true },
  ])
  assert.equal(compareShadow(lux, [], 0, minute, {}).metrics, null)
})

test('copied Advanced Flow runs delayed variable writes from editable input without changing the source', () => {
  const inventory = generate(0)
  const source = inventory.flows.find((flow) => flow.name.includes('Ljushysteres'))!
  const copy = structuredClone(source)
  copy.raw.cards.low.args.value = 25
  const model = translate(parseFlow(copy), inventory)
  assert.equal(model.total, 7)
  assert.deepEqual(model.unsupported, [])
  const key = model.inputs[0].key
  const run = simulate({
    from: 0,
    until: 60 * minute,
    rules: model.rules,
    initial: model.initial,
    samples: [
      { at: 0, key, value: 30 },
      { at: minute, key, value: 20 },
      { at: 30 * minute, key, value: 120 },
    ],
  })
  assert.deepEqual(
    run.trace.filter((e) => e.kind === 'write').map((e) => [e.at, e.value]),
    [
      [6 * minute, true],
      [45 * minute, false],
    ],
  )
  assert.equal(source.raw.cards.low.args.value, 40)
})

test('copied Standard Flow cannot target a lock, even with an on/off capability', () => {
  const inventory = generate(0)
  const source = inventory.flows.find((flow) => !flow.advanced)!
  const lock = inventory.devices.find((d) => d.class === 'lock')!
  lock.capabilities.onoff = { id: 'onoff', value: true }
  source.raw.actions[0].id = 'homey:device:' + lock.id + ':off'
  const model = translate(parseFlow(source), inventory)
  assert.deepEqual(model.unsupported, ['a0'])
  const run = simulate({
    from: 0,
    until: minute,
    rules: model.rules,
    initial: { [Object.keys(model.initial)[0]]: false },
    samples: [{ at: 0, key: model.inputs[0].key, value: false }],
  })
  assert.equal(run.trace.at(-1)?.kind, 'unsupported')
  assert.equal(lock.capabilities.onoff.value, true)
})

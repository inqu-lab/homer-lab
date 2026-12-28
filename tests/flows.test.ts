import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, impact, parseFlow } from '../packages/flows/index.js'
import { components } from '../packages/flows/paths.js'
import { generate } from '../packages/demo/index.js'
import { emptyInventory, type Flow, type Raw } from '../packages/domain/index.js'

const flow = (id: string, cards: Raw): Flow => ({
  id,
  advanced: true,
  name: id,
  enabled: true,
  raw: { cards },
})
const trigger = { type: 'trigger', id: 'homey:device:radar:motion', outputSuccess: ['guard'] }
const guard = {
  type: 'condition',
  id: 'homey:manager:logic:equal',
  droptoken: 'homey:manager:logic|override',
  args: { value: false },
  outputTrue: ['light'],
}
const light = { type: 'action', id: 'homey:device:lamp:dim', args: { dim: 0.6 } }
const pair = (other: Raw, change: Raw = {}) =>
  analyze({
    ...emptyInventory(),
    flows: [
      flow('one', { trigger, guard, light }),
      flow('two', { trigger, guard: other, light: { ...light, args: { dim: 0.15 } }, ...change }),
    ],
  }).findings

test('Advanced Flow preserves unknown cards, coordinates, local and global tokens and branch polarity', () => {
  const parsed = parseFlow(
    flow('a', {
      trigger,
      guard: { ...guard, outputFalse: ['opaque'], outputError: ['notify'] },
      opaque: {
        type: 'custom',
        x: -10,
        y: 15,
        args: { nested: ['[[homey:device:radar|measure_power]] [[trigger::abc::foo]]'] },
      },
    }),
  )
  assert.equal(parsed.connections.length, 4)
  assert.deepEqual(
    parsed.connections.map((e) => e.branch),
    ['success', 'true', 'false', 'error'],
  )
  assert.deepEqual(parsed.cards[2].position, { x: -10, y: 15 })
  assert.equal(parsed.cards[2].tokens.length, 2)
  assert.equal(parsed.cards[2].references[0].id, 'radar')
  assert.equal(parsed.cards[2].raw, parsed.raw.cards.opaque)
})
test('Standard Flow derives readable edges and handles legacy owner URIs', () => {
  const parsed = parseFlow({
    ...flow('b', {}),
    advanced: false,
    raw: {
      trigger: { id: 'motion', uri: 'homey:device:legacy' },
      conditions: [guard],
      actions: [light, { ...light, group: 'else' }],
    },
  })
  assert.equal(parsed.cards[0].references[0].id, 'legacy')
  assert.deepEqual(
    parsed.connections.map((e) => e.branch),
    ['success', 'true', 'false'],
  )
})
test('Shared resource is informational when manual override guards exclude each other', () => {
  const findings = pair({ ...guard, args: { value: true } })
  assert.ok(findings.some((f) => f.kind === 'shared'))
  assert.ok(!findings.some((f) => f.kind === 'conflict'))
})
test('Unrecognized conditions and distinct triggers block claims of conflict', () => {
  assert.equal(
    pair({ ...guard, id: 'homey:app:custom:equal' }).some((f) => f.kind === 'conflict'),
    false,
  )
  assert.equal(
    pair(guard, { trigger: { ...trigger, id: 'homey:device:other:motion' } }).some(
      (f) => f.kind === 'conflict',
    ),
    false,
  )
})
test('Shared trigger, compatible guards and opposing literal actions identify possible delayed race', () => {
  const findings = pair(
    { ...guard, outputTrue: ['timer'] },
    { timer: { type: 'delay', args: { delay: 30 }, outputSuccess: ['light'] } },
  )
  const conflict = findings.find((f) => f.kind === 'conflict')
  assert.ok(conflict)
  assert.match(conflict.title, /delayed/)
  assert.equal(conflict.routes?.[1].cards[2], 'timer')
})
test('Demo TV conflict paths include three distinct actions, protect original names and persist IDs across languages', () => {
  const fixture = generate(0)
  const { findings } = analyze(fixture)
  const conflict = findings.find((f) => f.kind === 'conflict')!
  assert.ok(conflict)
  assert.equal(conflict.flows.length, 3)
  assert.match(conflict.title, /TV-lampa/)
  assert.equal(conflict.id, analyze(fixture, (sv) => sv).findings.find((f) => f.kind === 'conflict')?.id)
})
test('Missing references, orphan, unreachable component and broken target are independent findings', () => {
  const data = analyze({
    ...emptyInventory(),
    flows: [flow('broken', { trigger, guard, a: light, b: { ...light, outputSuccess: ['c'] }, c: light })],
  })
  for (const kind of ['orphan', 'unreachable', 'brokenLink', 'missingReference'])
    assert.ok(data.findings.some((f) => f.kind === kind))
})
test('Path predicates detect strict boundaries and contradictory conditions without traversing loops indefinitely', () => {
  const numeric = { ...guard, id: 'homey:manager:logic:lt', args: { value: 40 }, outputTrue: ['high'] }
  const high = { ...numeric, id: 'homey:manager:logic:gt', outputTrue: ['light'], outputFalse: ['guard'] }
  const data = analyze({
    ...emptyInventory(),
    flows: [flow('test', { trigger, guard: numeric, high, light })],
  })
  assert.ok(data.findings.some((f) => f.kind === 'impossible'))
  assert.ok(data.findings.some((f) => f.kind === 'cardLoop'))
})
test('Variable writes trigger indirect impact, cycle detection and reset hint', () => {
  const data = analyze({
    ...emptyInventory(),
    variables: [{ id: 'a', name: 'Ändrad', value: false, type: 'boolean', raw: {} }],
    flows: [
      flow('sender', {
        trigger: { ...trigger, outputSuccess: ['set'] },
        set: {
          type: 'action',
          id: 'homey:manager:logic:variable_set_boolean',
          args: { variable: { id: 'a' }, value: true },
        },
      }),
      flow('receiver', {
        trigger: {
          type: 'trigger',
          id: 'homey:manager:logic:changed',
          args: { variable: { id: 'a' } },
          outputSuccess: ['out'],
        },
        out: { ...light, id: 'homey:device:radar:on' },
      }),
    ],
  })
  assert.equal(impact(data.edges, 'device:radar').get('flow:receiver'), 3)
  assert.equal(impact(data.edges, 'device:radar', 'outgoing', 1).has('flow:receiver'), false)
  assert.ok(data.findings.some((f) => f.kind === 'cycle'))
  assert.ok(data.findings.some((f) => f.kind === 'reset'))
})
test('Large strongly connected graph uses bounded stack', () => {
  const edges = Array.from({ length: 10000 }, (_, i) => ({
    source: String(i),
    target: String((i + 1) % 10000),
  }))
  assert.equal(components(edges)[0].length, 10000)
})

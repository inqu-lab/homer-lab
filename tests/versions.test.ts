import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'
import { diff, changedFlows, archive } from '../packages/versions/index.js'

function example() {
  return {
    flows: [
      {
        id: 'one',
        name: 'Ljusstyrka',
        enabled: true,
        advanced: true,
        raw: {
          cards: {
            low: {
              type: 'condition',
              args: { value: 40 },
              droptoken: 'homey:manager:logic|first',
              outputTrue: ['delay'],
              outputFalse: ['ignore'],
            },
            delay: { type: 'delay', args: { delay: 300, unit: 'second' }, outputSuccess: ['ignore'] },
            ignore: { type: 'custom', note: 'Preserve me' },
          },
        },
      },
    ],
  }
}
test('detects changed arguments, tokens, branch rewiring, added and removed cards', () => {
  const a = example(),
    b = example()
  const cards = b.flows[0].raw.cards
  cards.low.args.value = 35
  cards.low.droptoken = 'homey:manager:logic|second'
  cards.low.outputFalse = ['delay']
  cards.delay.args.delay = 600
  Reflect.deleteProperty(cards, 'ignore')
  Object.assign(cards, { end: { type: 'custom' } })
  const changed = changedFlows(a, b)[0].cards
  assert.equal(changed.length, 4)
  assert.deepEqual(changed[0].removed, [{ source: 'low', target: 'ignore', branch: 'false' }])
  assert.equal(changed[0].added[0].target, 'delay')
  assert.equal(changed[0].current?.references[0].id, 'second')
  assert.equal(changed[1].edits[0].after, 600)
  assert.equal(changed[2].current, undefined)
  assert.equal(changed[3].prior, undefined)
  assert.equal(diff(a, b)[0].path, '/flows/one/raw/cards/low/args/value')
  assert.equal(diff(a, b.flows)[0].path, '')
  assert.deepEqual(a, example())
})

test('inventory reordering is silent, nested action reordering remains visible, paths escape IDs', () => {
  const x = { id: 'a/b~c' },
    y = { id: '__proto__' }
  assert.deepEqual(diff([x, y], [y, x]), [])
  assert.equal(diff([x, y], [y])[0].path, '/a~1b~0c')
  assert.equal(diff({ actions: [x, y] }, { actions: [y, x] }).length, 2)
  assert.equal(diff([x, y], [x])[0].path, '/__proto__')
  assert.equal(diff({ a: null }, {}).length, 1)
})

test('archive preserves mode, both configurations, Unicode labels and safe member names', () => {
  const a = example(),
    b = { flows: [] }
  const from = { seq: 10, at: 1, label: '../Övning' },
    to = { seq: 11, at: 2, label: 'Next' }
  const files = unzipSync(archive('demo', from, to, a, b))
  assert.deepEqual(Object.keys(files), ['manifest.json', 'before.json', 'after.json', 'diff.json'])
  const read = (key: string) => JSON.parse(strFromU8(files[key]))
  assert.equal(read('manifest.json').from.label, from.label)
  assert.equal(read('manifest.json').mode, 'demo')
  assert.deepEqual(read('before.json'), a)
  assert.deepEqual(read('after.json'), b)
  assert.equal(read('diff.json')[0].path, '/flows/one')
  assert.equal(changedFlows(a, b)[0].cards.length, 3)
})

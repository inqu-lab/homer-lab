import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareIncidents } from '../packages/incidents/index.js'
import { emptyInventory, type LabEvent, type Value } from '../packages/domain/index.js'
const state = (name: string, value: Value) => ({
  at: 1,
  version: 1,
  inventory: { ...emptyInventory(), variables: [{ id: 'one', name, type: 'boolean', value, raw: {} }] },
})
const event: LabEvent = {
  at: 1,
  seq: 1,
  kind: 'variable',
  id: 'one',
  name: 'name',
  key: 'value',
  value: true,
  previous: false,
  source: 'test',
  quality: 'synthetic',
  bookmarked: false,
}
test('comparison preserves historic names, distinct resource types and known false values', () => {
  const rows = compareIncidents(
    state('old', false),
    [event, { ...event, kind: 'device' }],
    state('new', true),
    [],
  )
  assert.equal(rows.length, 2)
  assert.equal(rows[0].different, true)
  assert.equal(rows[0].first?.name, 'old')
  assert.equal(rows[0].second?.name, 'new')
  assert.equal(rows[0].first?.transitions, 1)
  assert.equal(rows[1].first?.value, undefined)
})
test('unavailable incident state is never inferred from events in a surrounding interval', () => {
  const [row] = compareIncidents(
    null,
    [
      { ...event, previous: null },
      { ...event, quality: 'unknown' },
    ],
    state('source', 0),
    [],
  )
  assert.equal(row.first?.records, 2)
  assert.equal(row.first?.transitions, 0)
  assert.equal(row.second?.value, 0)
  assert.equal(row.comparable, false)
  assert.equal(row.different, false)
})

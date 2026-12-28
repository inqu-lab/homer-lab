import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { coverage } from '../packages/database/coverage.js'

function database() {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE states(at INTEGER PRIMARY KEY, synced_at INTEGER, valid_until INTEGER)')
  return db
}

test('coverage starts with any predecessor and distinguishes possible outages from absent history', () => {
  const db = database()
  try {
    db.exec('INSERT INTO states VALUES(5000,5000,NULL),(600000,600000,NULL)')
    assert.deepEqual(coverage(db, 4000, 620000, 'live').gaps, [
      { from: 4000, to: 4999, kind: 'missing' },
      { from: 365001, to: 599999, kind: 'stale' },
    ])
    assert.deepEqual(coverage(db, 9000, 620000, 'demo').gaps, [])
    assert.deepEqual(coverage(db, 365000, 365000, 'live').gaps, [])
    assert.deepEqual(coverage(db, 365001, 400000, 'live').gaps, [{ from: 365001, to: 400000, kind: 'stale' }])
  } finally {
    db.close()
  }
})

test('retained windows preserve sync age, expire inclusively and do not bridge deleted history', () => {
  const db = database()
  try {
    db.exec('INSERT INTO states VALUES(400000,1000,500000),(480000,1000,500000),(700000,700000,NULL)')
    assert.deepEqual(coverage(db, 430000, 800000, 'live').gaps, [
      { from: 430000, to: 500000, kind: 'stale' },
      { from: 500001, to: 699999, kind: 'missing' },
    ])
    assert.deepEqual(coverage(db, 501000, 502000, 'demo').gaps, [
      { from: 501000, to: 502000, kind: 'missing' },
    ])
  } finally {
    db.close()
  }
})

test('empty coverage is missing and invalid intervals fail closed', () => {
  const db = database()
  try {
    assert.deepEqual(coverage(db, 0, 500, 'live').gaps, [{ from: 0, to: 500, kind: 'missing' }])
    assert.throws(() => coverage(db, 501, 500, 'live'), RangeError)
  } finally {
    db.close()
  }
})

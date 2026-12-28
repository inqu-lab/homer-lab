import test from 'node:test'
import assert from 'node:assert/strict'
import { generate } from '../packages/demo/index.js'
import { emptyInventory, type Translate } from '../packages/domain/index.js'
import { height, marker, measurement, place, schematic, width } from '../packages/twin/index.js'

const t: Translate = (sv) => sv

test('schematic positions each demo device once, within bounds, in its reported zone hierarchy', () => {
  const inventory = generate(0)
  const plans = schematic(inventory, t)
  const keys = plans.flatMap((plan) => Object.keys(plan.positions))
  assert.equal(new Set(keys).size, inventory.devices.length)
  assert.equal(keys.length, inventory.devices.length)
  for (const plan of plans)
    for (const [id, p] of Object.entries(plan.positions)) {
      assert.ok(p.x > 0 && p.x < width && p.y > 0 && p.y < height)
      const device = inventory.devices.find((d) => d.id === id)!
      const zone = inventory.zones.find((z) => z.id === device.zone)!
      assert.ok(plan.rooms.some((r) => r.name === zone.name))
      assert.equal(plan.name, inventory.zones.find((z) => z.id === zone.parent)?.name)
    }
})
test('unassigned devices, empty installations, and malformed zone cycles do not prevent layout', () => {
  assert.equal(schematic(emptyInventory(), t).length, 1)
  const inventory = generate(1)
  inventory.devices[0].zone = undefined
  const room = inventory.zones.find((z) => z.parent)!
  inventory.zones.find((z) => z.id === room.parent)!.parent = room.id
  assert.equal(
    schematic(inventory, t).flatMap((p) => Object.keys(p.positions)).length,
    inventory.devices.length,
  )
})
test('moving an item between floors keeps its rotation and leaves previous plan immutable', () => {
  const plans = schematic(generate(0), t)
  const id = Object.keys(plans[0].positions)[0]
  const position = { x: 75, y: 230, rotation: 90 }
  const moved = place(plans, 1, id, position)
  assert.equal(moved[0].positions[id], undefined)
  assert.deepEqual(moved[1].positions[id], position)
  assert.ok(plans[0].positions[id])
  assert.equal(place(moved, -1, id, position)[1].positions[id], undefined)
})
test('missing readings stay unknown and lights show dim levels only while on', () => {
  const inventory = generate(1)
  const sensor = inventory.devices.find((d) => d.capabilities.measure_temperature)!
  assert.equal(marker(sensor, 'temperature', t).text, '—')
  sensor.capabilities.measure_temperature.value = 0
  assert.equal(marker(sensor, 'temperature', t).text, '0°C')
  const light = inventory.devices.find((d) => d.class === 'light')!
  assert.equal(marker(light, 'lighting', t).text, 'Av')
  light.capabilities.onoff.value = true
  assert.equal(marker(light, 'lighting', t).text, '65%')
  assert.equal(measurement(light, 'energy'), undefined)
  light.available = false
  assert.equal(marker(light, 'lighting', t).text, 'Offline')
})

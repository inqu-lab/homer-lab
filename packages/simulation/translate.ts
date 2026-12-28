import type { Inventory } from '../domain/index.js'
import type { ParsedFlow, Branch } from '../flows/parser.js'
import type { Action, Condition, Registry, Rule, Value } from './engine.js'

type Binding = { key: string; id: string; cap: string; example: Value; name: string }
const units = new Map([
  ['second', 1000],
  ['minute', 60_000],
  ['hour', 3600_000],
])
const tests = new Map<string, 'eq' | 'gt' | 'lt'>([
  ['equal', 'eq'],
  ['equals', 'eq'],
  ['gt', 'gt'],
  ['lt', 'lt'],
] as const)
const literal = (v: unknown): v is Value =>
  typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && !v.includes('[['))
const sensors =
  /^((?:alarm_motion|measure_luminance|measure_temperature|measure_humidity|onoff)(?:\.[\w-]+)?)_(changed|true|false)$/

/** Compile a conservative subset of the *copied* graph. Unknown semantics
 * terminate their own branch. Only lights are eligible virtual outputs. */
export function translate(flow: ParsedFlow, inventory: Inventory) {
  const devices = new Map(inventory.devices.map((d) => [d.id, d]))
  const variables = new Map(inventory.variables.map((v) => [v.id, v]))
  const ids = new Set(flow.cards.map((card) => card.id))
  const inputs = new Map<string, Binding>()
  const unsupported: string[] = []
  const initial: Registry = Object.create(null)
  const rules: Rule[] = []
  const active = flow.cards.filter((card) => card.type !== 'note')
  const groups = new Set(active.filter((c) => c.type === 'condition').map((c) => c.raw.group))
  const ambiguous = !flow.advanced && (groups.size > 1 || active.some((c) => c.raw.group === 'else'))
  const targets = new Map<string, { target: string; branch: Branch }[]>()
  for (const edge of flow.connections) {
    const list = targets.get(edge.source) ?? []
    list.push(edge)
    targets.set(edge.source, list)
  }

  for (const card of active) {
    const { id, raw, operation, type } = card
    const name = operation.split(':').at(-1) || ''
    const args = raw.args ?? {}
    const variable = variables.get(args.variable?.id ?? args.variable)
    const logic = operation.startsWith('homey:manager:logic:')
    const owner = operation.startsWith('homey:device:') ? devices.get(operation.split(':')[2]) : undefined
    const edges = targets.get(id) ?? []
    function next(branch: Branch, delay?: number): Action[] {
      return edges
        .filter((e) => e.branch === branch)
        .map((edge) => ({ op: 'invoke', rule: edge.target, delay }))
    }
    function unknown() {
      unsupported.push(id)
      rules.push({ id, triggers: [], actions: [{ op: 'unsupported', card: operation || type }] })
    }
    if (
      ambiguous ||
      !id ||
      raw.delay ||
      raw.duration ||
      raw.disabled ||
      edges.some(
        (e) =>
          !ids.has(e.target) ||
          e.branch === 'error' ||
          (type === 'condition' ? e.branch === 'success' : e.branch !== 'success'),
      )
    ) {
      unknown()
      continue
    }

    if (type === 'trigger') {
      const sensor = sensors.exec(name)
      let input: Binding | undefined
      let when: Condition | undefined
      if (
        sensor &&
        owner &&
        ['sensor', 'light', 'thermostat'].includes(owner.class) &&
        Object.hasOwn(owner.capabilities, sensor[1]) &&
        Object.keys(args).length === 0
      ) {
        const cap = sensor[1],
          key = 'homey:device:' + owner.id + '|' + cap
        const example =
          sensor[2] !== 'changed'
            ? sensor[2] === 'true'
            : cap.startsWith('alarm_') || cap.startsWith('onoff')
              ? true
              : 20
        input = { id: owner.id, key, cap, example, name: owner.name }
        if (sensor[2] !== 'changed') when = { op: 'eq', key, value: example }
      } else if (logic && name === 'variable_changed' && variable) {
        input = {
          id: variable.id,
          key: 'homey:manager:logic|' + variable.id,
          cap: 'value',
          name: variable.name,
          example: variable.type === 'boolean' ? true : variable.type === 'number' ? 1 : 'A',
        }
      }
      if (!input) {
        unknown()
        continue
      }
      inputs.set(input.key, input)
      rules.push({ id, triggers: [input.key], when, actions: next('success') })
    } else if (type === 'condition' && logic) {
      const key = raw.droptoken
      const op = tests.get(name)
      const value = args.value
      if (
        !op ||
        typeof key !== 'string' ||
        !/^homey:(?:manager:logic|device:[^|]+)\|[^|]+$/.test(key) ||
        !literal(value) ||
        (op !== 'eq' && typeof value !== 'number')
      ) {
        unknown()
        continue
      }
      const check: Condition = { op, key, value }
      initial[key] = null
      rules.push({
        id,
        triggers: [],
        when: raw.inverted ? { op: 'not', test: check } : check,
        actions: next('true'),
        otherwise: next('false'),
      })
    } else if (type === 'delay') {
      const factor = units.get(args.unit)
      const delay = typeof args.delay === 'number' && factor ? args.delay * factor : NaN
      if (!Number.isSafeInteger(delay) || delay < 0 || delay > 31 * 86400000) {
        unknown()
        continue
      }
      rules.push({ id, triggers: [], actions: next('success', delay) })
    } else if (type === 'action') {
      let write: Action | undefined
      if (owner?.class === 'light') {
        if ((name === 'on' || name === 'off') && Object.hasOwn(owner.capabilities, 'onoff')) {
          write = { op: 'set', key: 'homey:device:' + owner.id + '|onoff', value: name === 'on' }
        } else if (
          name === 'dim' &&
          Object.hasOwn(owner.capabilities, 'dim') &&
          Number.isFinite(args.dim) &&
          args.dim >= 0 &&
          args.dim <= 1
        ) {
          write = { op: 'set', key: 'homey:device:' + owner.id + '|dim', value: args.dim }
        }
      } else if (
        logic &&
        variable &&
        name === 'variable_set_' + variable.type &&
        literal(args.value) &&
        typeof args.value === variable.type
      ) {
        write = { op: 'set', key: 'homey:manager:logic|' + variable.id, value: args.value }
      }
      if (!write) unknown()
      else rules.push({ id, triggers: [], actions: [write, ...next('success')] })
    } else unknown()
  }
  for (const key of inputs.keys()) delete initial[key]
  return { rules, inputs: [...inputs.values()], initial, unsupported, total: active.length }
}

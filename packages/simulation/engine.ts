/**
 * Deterministic virtual machine. Boundaries are data in and data out.
 * No clock, randomness, network, provider, or Homey object enters the VM.
 * Time is integer Unix milliseconds. Null is an explicitly unknown state.
 */
export type Value = string | boolean | number | null
export type Registry = Record<string, Value>
export type Input = { at: number; key: string; value: Value } | { at: number; restart: true }

export type Condition =
  | { op: 'eq' | 'ne' | 'gt' | 'lt' | 'gte' | 'lte'; key: string; value: Value }
  | { op: 'missing'; key: string }
  | { op: 'all' | 'any'; tests: Condition[] }
  | { op: 'not'; test: Condition }
  | { op: 'clock'; from: number; until: number } // minutes since local midnight
  | { op: 'unsupported'; card: string }

export type Action =
  | {
      op: 'set'
      key: string
      value: Value
      delay?: number
      timer?: string
      replace?: boolean
      guard?: Condition
    }
  | { op: 'cancel'; timer: string }
  | { op: 'invoke'; rule: string; delay?: number }
  | { op: 'unsupported'; card: string }

export interface Rule {
  id: string
  triggers: string[]
  when?: Condition
  actions: Action[]
  otherwise?: Action[]
  error?: Action[]
}

export interface Scenario {
  from: number
  until: number
  initial?: Registry
  samples: Input[]
  rules: Rule[]
  timeZone?: string
  maxSteps?: number
}

export type Trace = {
  at: number
  kind:
    'input' | 'test' | 'scheduled' | 'cancelled' | 'write' | 'unsupported' | 'unknown' | 'restart' | 'limit'
  rule?: string
  key?: string
  value?: Value
  due?: number
}

type Output = Extract<Action, { op: 'set' }>
type Task =
  | { at: number; order: number; sample: Input }
  | { at: number; order: number; rule: Rule; output: Output }
  | { at: number; order: number; invoke: Rule }

/** Stable min heap. Initial readings sort before queued deadlines at equal times. */
class Queue {
  private tasks: Task[] = []
  private before(a: Task, b: Task) {
    return a.at === b.at ? a.order < b.order : a.at < b.at
  }
  add(task: Task) {
    const list = this.tasks
    let i = list.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!this.before(task, list[parent])) break
      list[i] = list[parent]
      i = parent
    }
    list[i] = task
  }
  pop() {
    const list = this.tasks
    const next = list[0]
    const last = list.pop()
    if (!last || !list.length) return next
    let i = 0
    while (i * 2 + 1 < list.length) {
      let child = i * 2 + 1
      if (child + 1 < list.length && this.before(list[child + 1], list[child])) child++
      if (!this.before(list[child], last)) break
      list[i] = list[child]
      i = child
    }
    list[i] = last
    return next
  }
}

function time(value: number) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > 8640000000000000) throw new RangeError('Invalid time')
  return value
}

function coverage(rules: Rule[]) {
  const unknown: string[] = []
  let total = 0
  function count(card: Condition | Action) {
    total++
    if (card.op === 'unsupported') unknown.push(card.card)
    if (card.op === 'all' || card.op === 'any') card.tests.forEach(count)
    if (card.op === 'not') count(card.test)
    if (card.op === 'set' && card.guard) count(card.guard)
  }
  for (const rule of rules) {
    if (rule.when) count(rule.when)
    for (const actions of [rule.actions, rule.otherwise, rule.error]) actions?.forEach(count)
  }
  return { supported: total - unknown.length, total, unknown }
}

export function simulate(scenario: Scenario) {
  const { from, until, rules, samples } = scenario
  if (time(from) > time(until)) throw new RangeError('Negative interval')
  const maxSteps = scenario.maxSteps ?? 100_000
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 1_000_000)
    throw new RangeError('Invalid step budget')
  const registry = new Map(Object.entries(scenario.initial ?? {}))
  const queue = new Queue()
  const byId = new Map<string, Rule>()
  const byTrigger = new Map<string, Rule[]>()
  const pending = new Map<string, Task>()
  const trace: Trace[] = []
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: scenario.timeZone ?? 'Europe/Stockholm',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  let now = from,
    order = 0,
    steps = 0,
    limited = false,
    generation = 0
  for (const rule of rules) {
    if (!rule.id || byId.has(rule.id)) throw new RangeError('Missing or duplicate rule ID')
    byId.set(rule.id, rule)
    for (const key of new Set(rule.triggers)) {
      const list = byTrigger.get(key) ?? []
      list.push(rule)
      byTrigger.set(key, list)
    }
  }
  for (const sample of samples) {
    const at = time(sample.at)
    if (at >= from && at <= until) queue.add({ at, order: order++, sample })
  }

  type Test = boolean | null
  function evaluate(test: Condition, rule: string): Test {
    switch (test.op) {
      case 'unsupported':
        trace.push({ at: now, rule, kind: 'unsupported', key: test.card })
        return null
      case 'not': {
        const value = evaluate(test.test, rule)
        return value === null ? null : !value
      }
      case 'any':
      case 'all': {
        const match = test.op === 'any'
        let unresolved = false
        for (const item of test.tests) {
          const value = evaluate(item, rule)
          if (value === match) return match
          if (value === null) unresolved = true
        }
        return unresolved ? null : !match
      }
      case 'clock': {
        const [h, m] = clock.format(now).split(':').map(Number)
        const minute = h * 60 + m
        return test.from <= test.until
          ? minute >= test.from && minute < test.until
          : minute >= test.from || minute < test.until
      }
      default: {
        const left = registry.get(test.key) ?? null
        if (test.op === 'missing') return left === null
        const right = test.value
        if (left === null || right === null || typeof left !== typeof right) return null
        if (test.op === 'eq') return left === right
        if (test.op === 'ne') return left !== right
        if (typeof left !== 'number' || typeof right !== 'number') return null
        if (test.op === 'gt') return left > right
        if (test.op === 'lt') return left < right
        if (test.op === 'gte') return left >= right
        return left <= right
      }
    }
  }

  function cancel(timer: string) {
    const task = pending.get(timer)
    if (!task || !('output' in task)) return
    pending.delete(timer)
    trace.push({ at: now, kind: 'cancelled', key: task.output.key, rule: task.rule.id, due: task.at })
  }
  function consume() {
    if (steps < maxSteps) {
      steps++
      return true
    }
    if (!limited) trace.push({ at: now, kind: 'limit' })
    limited = true
    return false
  }
  // An iterative work list prevents stack exhaustion when rules invoke each other.
  let work: Rule[] = []
  function write(key: string, value: Value, rule?: string) {
    const changed = !registry.has(key) || registry.get(key) !== value
    registry.set(key, value)
    if (!rule || changed) {
      trace.push({ at: now, kind: rule ? 'write' : 'input', rule, key, value })
      for (const target of byTrigger.get(key) ?? []) {
        if (work.length >= maxSteps) break
        work.push(target)
      }
    }
  }
  function execute(output: Output, rule: Rule) {
    const allow = output.guard ? evaluate(output.guard, rule.id) : true
    if (allow) write(output.key, output.value, rule.id)
    else
      trace.push({ at: now, kind: allow === null ? 'unknown' : 'cancelled', key: output.key, rule: rule.id })
  }

  for (let task = queue.pop(); task && task.at <= until && !limited; task = queue.pop()) {
    now = task.at
    if (!consume()) break
    work = []
    if ('sample' in task) {
      const sample = task.sample
      if ('restart' in sample) {
        for (const key of pending.keys()) cancel(key)
        generation = order
        trace.push({ at: now, kind: 'restart' })
      } else write(sample.key, sample.value)
    } else if ('invoke' in task) {
      if (task.order >= generation) work.push(task.invoke)
    } else {
      const timer = task.output.timer
      if (task.order < generation || (timer && pending.get(timer) !== task)) continue
      if (timer) pending.delete(timer)
      execute(task.output, task.rule)
    }
    for (let i = 0; i < work.length && consume(); i++) {
      const rule = work[i]
      const result = rule.when ? evaluate(rule.when, rule.id) : true
      trace.push({ at: now, rule: rule.id, kind: result === null ? 'unknown' : 'test', value: result })
      const actions = result === null ? rule.error : result ? rule.actions : rule.otherwise
      for (const action of actions ?? []) {
        if (!consume()) break
        if (action.op === 'unsupported') {
          trace.push({ at: now, rule: rule.id, kind: 'unsupported', key: action.card })
          break
        }
        if (action.op === 'cancel') cancel(action.timer)
        if (action.op === 'invoke') {
          const target = byId.get(action.rule)
          const delay = time(action.delay ?? 0)
          if (delay < 0) throw new RangeError('Negative delay')
          if (!target) trace.push({ at: now, rule: rule.id, kind: 'unknown', key: action.rule })
          else if (delay === 0) work.push(target)
          else {
            const due = time(now + delay)
            queue.add({ at: due, order: order++, invoke: target })
            trace.push({ at: now, rule: rule.id, kind: 'scheduled', key: target.id, due })
          }
        }
        if (action.op === 'set') {
          const { delay = 0, timer } = action
          if (time(delay) < 0) throw new RangeError('Negative delay')
          if (timer && pending.has(timer)) {
            if (!action.replace) continue
            cancel(timer)
          }
          if (delay === 0) execute(action, rule)
          else {
            const queued = { at: time(now + delay), order: order++, rule, output: action }
            queue.add(queued)
            if (timer) pending.set(timer, queued)
            trace.push({
              at: now,
              rule: rule.id,
              kind: 'scheduled',
              key: action.key,
              due: queued.at,
              value: action.value,
            })
          }
        }
      }
    }
  }
  return { state: Object.fromEntries(registry) as Registry, trace, steps, limited, coverage: coverage(rules) }
}

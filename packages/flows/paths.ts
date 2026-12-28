import type { FlowCard, FlowConnection, ParsedFlow } from './parser.js'

type Literal = string | number | boolean
type Comparison = '==' | '!=' | '>' | '<' | '>=' | '<='
interface Guard {
  subject: string
  op: Comparison
  value: Literal
}
interface Path {
  trigger: string
  route: string[]
  guards: Guard[]
  delayed: boolean
  known: boolean
}
export interface Write extends Path {
  flow: string
  device: string
  key: string
  value: Literal
}

const negate: Record<Comparison, Comparison> = {
  '==': '!=',
  '!=': '==',
  '>': '<=',
  '<': '>=',
  '>=': '<',
  '<=': '>',
}
const comparisons = new Map<string, Comparison>([
  ['equal', '=='],
  ['equals', '=='],
  ['is_equal', '=='],
  ['gt', '>'],
  ['greater_than', '>'],
  ['is_greater_than', '>'],
  ['lt', '<'],
  ['less_than', '<'],
  ['is_less_than', '<'],
])
function readGuard(card: FlowCard, branch: FlowConnection['branch']): Guard | undefined {
  if (branch !== 'true' && branch !== 'false') return
  const operation = card.operation.split(':').at(-1) || ''
  const subject = card.raw.droptoken
  const value = card.raw.args?.value
  const op = comparisons.get(operation)
  if (
    !card.operation.startsWith('homey:manager:logic:') ||
    typeof subject !== 'string' ||
    !subject.includes('|') ||
    !op ||
    !literal(value) ||
    (op !== '==' && typeof value !== 'number')
  )
    return
  return { subject, op: (branch === 'false') !== (card.raw.inverted === true) ? negate[op] : op, value }
}
const literal = (value: unknown): value is Literal =>
  typeof value === 'boolean' || Number.isFinite(value) || (typeof value === 'string' && !value.includes('[['))

function effect(card: FlowCard) {
  const operation = card.operation.split(':').at(-1)
  const device = card.references.find((r) => r.relation === 'controls')?.id
  if (!device) return
  if (operation === 'on' || operation === 'off') return { device, key: 'onoff', value: operation === 'on' }
  const value = card.raw.args?.dim
  if (operation === 'dim' && Number.isFinite(value)) return { device, key: 'dim', value: value as number }
}

// Decide satisfiability for a conjunction over a single domain per subject.
// Mixed types are ambiguous, so do not claim compatibility.
function feasible(guards: Guard[]): boolean | undefined {
  for (const subject of new Set(guards.map((g) => g.subject))) {
    let lower = -Infinity,
      upper = Infinity,
      inclusiveLower = false,
      inclusiveUpper = false
    const exclude = new Set<Literal>()
    let equal: Literal | undefined
    const conditions = guards.filter((g) => g.subject === subject)
    if (new Set(conditions.map((g) => typeof g.value)).size > 1) return
    for (const { op, value } of conditions) {
      if (op === '==') {
        if (equal !== undefined && equal !== value) return false
        equal = value
      }
      if (op === '!=') exclude.add(value)
      if (typeof value === 'number') {
        if (op === '>' || op === '>=') {
          if (value > lower) {
            lower = value
            inclusiveLower = op === '>='
          } else if (value === lower && op === '>') inclusiveLower = false
        }
        if (op === '<' || op === '<=') {
          if (value < upper) {
            upper = value
            inclusiveUpper = op === '<='
          } else if (value === upper && op === '<') inclusiveUpper = false
        }
      }
    }
    if (lower > upper || (lower === upper && (!inclusiveLower || !inclusiveUpper || exclude.has(lower))))
      return false
    if (equal !== undefined && exclude.has(equal)) return false
    if (exclude.has(true) && exclude.has(false)) return false
    if (
      typeof equal === 'number' &&
      (equal < lower ||
        equal > upper ||
        (equal === lower && !inclusiveLower) ||
        (equal === upper && !inclusiveUpper))
    )
      return false
  }
  return true
}

export function overlap(left: Write, right: Write) {
  return (
    left.flow !== right.flow &&
    left.known &&
    right.known &&
    left.trigger === right.trigger &&
    left.key === right.key &&
    left.value !== right.value &&
    left.device === right.device &&
    feasible([...left.guards, ...right.guards]) === true
  )
}

export function guardLabels(path: Write) {
  return path.guards.map((g) => [g.subject, g.op, JSON.stringify(g.value)].join(' '))
}

export function tracePaths(flow: ParsedFlow) {
  const byId = new Map(flow.cards.map((card) => [card.id, card]))
  const edges = new Map<string, FlowConnection[]>()
  const invalid: FlowConnection[] = []
  const adjacent = new Set<string>()
  for (const edge of flow.connections) {
    if (!byId.has(edge.target)) {
      invalid.push(edge)
      continue
    }
    adjacent.add(edge.source)
    adjacent.add(edge.target)
    if (!edges.has(edge.source)) edges.set(edge.source, [])
    edges.get(edge.source)!.push(edge)
  }

  const starts = flow.cards.filter((c) => c.type === 'trigger' || c.type === 'start')
  const reachable = new Set(starts.map((c) => c.id))
  for (const id of reachable) for (const edge of edges.get(id) ?? []) reachable.add(edge.target)
  const disconnected = flow.cards.filter((c) => c.type !== 'note' && !reachable.has(c.id))
  const orphaned = disconnected.filter((c) => !adjacent.has(c.id))
  const unreachable = disconnected.filter((c) => adjacent.has(c.id))
  const writes: Write[] = []
  const impossible = new Set<string>()
  const redundant = new Set<string>()
  const loops = new Set<string>()
  const long = new Set<string>()
  const grouped =
    !flow.advanced &&
    new Set(flow.cards.filter((c) => c.type === 'condition').map((c) => c.raw.group)).size > 1
  const pending: Path[] = starts.map((c) => ({
    trigger: JSON.stringify([c.operation, c.raw.droptoken, c.raw.args ?? {}]),
    route: [c.id],
    guards: [],
    delayed: false,
    known: Boolean(c.operation) && c.type === 'trigger' && !grouped,
  }))
  const maxSteps = 4096
  let truncated = false,
    steps = 0
  while (pending.length && steps++ < maxSteps) {
    const path = pending.pop()!
    const card = byId.get(path.route.at(-1)!)!
    if (path.route.length === 24) long.add(card.id)
    if (path.route.length > 64) {
      truncated = true
      continue
    }
    const delayed = path.delayed || card.type === 'delay' || Boolean(card.raw.delay)
    const write = effect(card)
    if (write) writes.push({ ...path, ...write, delayed, flow: flow.id })
    for (const edge of edges.get(card.id) ?? []) {
      if (path.route.includes(edge.target)) {
        loops.add(edge.target)
        continue
      }
      if (pending.length + steps >= maxSteps) {
        truncated = true
        break
      }
      const route = [...path.route, edge.target]
      const guards = [...path.guards]
      let known = path.known && edge.branch !== 'error'
      if (card.type === 'condition') {
        const guard = readGuard(card, edge.branch)
        if (!guard || delayed) known = false
        else {
          const label = route.join(' → ')
          if (known && feasible([...guards, { ...guard, op: negate[guard.op] }]) === false)
            redundant.add(label)
          guards.push(guard)
          if (known && feasible(guards) === false) {
            impossible.add(label)
            continue
          }
        }
      } else if (!['trigger', 'delay', 'any'].includes(card.type)) known = false
      pending.push({ trigger: path.trigger, route, guards, delayed, known })
    }
  }
  return { writes, orphaned, unreachable, invalid, impossible, redundant, loops, long, truncated }
}

// Iterative Kosaraju avoids exhausting JS call stacks on long device chains.
export function components(edges: { source: string; target: string }[]) {
  const next = new Map<string, string[]>(),
    prev = new Map<string, string[]>()
  const self = new Set<string>()
  for (const { source, target } of edges) {
    if (!next.has(source)) next.set(source, [])
    if (!prev.has(target)) prev.set(target, [])
    next.get(source)!.push(target)
    prev.get(target)!.push(source)
    if (source === target) self.add(source)
  }
  const seen = new Set<string>(),
    order: string[] = []
  for (const start of next.keys()) {
    const pending: [string, boolean][] = [[start, false]]
    while (pending.length) {
      const [node, finish] = pending.pop()!
      if (finish) {
        order.push(node)
        continue
      }
      if (seen.has(node)) continue
      seen.add(node)
      pending.push([node, true])
      for (const target of next.get(node) ?? []) pending.push([target, false])
    }
  }
  const result: string[][] = []
  seen.clear()
  for (const start of order.reverse()) {
    if (seen.has(start)) continue
    const group = new Set([start])
    for (const node of group) {
      seen.add(node)
      for (const source of prev.get(node) ?? []) if (!seen.has(source)) group.add(source)
    }
    if (group.size > 1 || self.has(start)) result.push([...group])
  }
  return result
}

import type { Flow, Inventory, Raw } from '../domain/index.js'

export type Branch = 'success' | 'true' | 'false' | 'error'
export type EntityType = 'flow' | 'device' | 'variable' | 'zone' | 'app' | 'schedule'
export type Relation =
  'triggers' | 'reads' | 'controls' | 'writes' | 'references' | 'depends' | 'enables' | 'disables'
export interface Reference {
  type: EntityType
  id: string
  relation: Relation
}
export interface FlowCard {
  id: string
  type: string
  operation: string
  position?: { x: number; y: number }
  tokens: string[]
  references: Reference[]
  raw: Raw
}
export interface FlowConnection {
  source: string
  target: string
  branch: Branch
}
export interface ParsedFlow extends Flow {
  cards: FlowCard[]
  connections: FlowConnection[]
}
export interface Entity {
  id: string
  key: string
  type: EntityType
  name: string
  missing?: boolean
}
export interface Dependency {
  source: string
  target: string
  type: Relation
  card?: string
}

const string = (input: unknown) => (typeof input === 'string' ? input : '')
const object = (input: unknown): Raw =>
  input && typeof input === 'object' && !Array.isArray(input) ? input : {}
const array = (input: unknown): unknown[] => (Array.isArray(input) ? input : [])
const getId = (input: unknown) => string(input) || string(object(input).id)
const outputs: Record<string, Branch> = {
  outputSuccess: 'success',
  outputTrue: 'true',
  outputFalse: 'false',
  outputError: 'error',
}

function parseCard(id: string, input: unknown, standardType?: string): FlowCard {
  const raw = object(input)
  const type = standardType || string(raw.type) || 'unknown'
  const operation = string(raw.id)
  const owner = operation.startsWith('homey:') ? operation : string(raw.ownerUri) || string(raw.uri)
  const name = operation.split(':').at(-1) || ''
  const args = object(raw.args)
  const tokens = new Set<string>()
  const references: Reference[] = []
  function add(type: EntityType, id: string, relation: Relation) {
    if (id && !references.some((r) => r.type === type && r.id === id && r.relation === relation))
      references.push({ type, id, relation })
  }
  const access = type === 'trigger' ? 'triggers' : type === 'condition' ? 'reads' : 'references'
  const ownerParts = owner.split(':')
  if (owner.startsWith('homey:device:')) add('device', ownerParts[2], type === 'action' ? 'controls' : access)
  if (owner.startsWith('homey:app:')) add('app', ownerParts[2], 'depends')
  if (owner.startsWith('homey:zone:')) add('zone', ownerParts[2], access)
  if (owner.startsWith('homey:manager:logic')) {
    const target = getId(args.variable) || getId(args.variableId)
    const writes =
      type === 'action' && /(?:^|_)(set|update|toggle|increment|decrement|calculate)(?:_|$)/.test(name)
    add('variable', target, writes ? 'writes' : access)
  } else add('variable', getId(args.variable), access)
  add('zone', getId(args.zone), access)
  add('device', getId(args.device), access)
  const relation =
    type !== 'action'
      ? 'references'
      : name.includes('disable')
        ? 'disables'
        : name.includes('enable')
          ? 'enables'
          : /start|trigger/.test(name)
            ? 'triggers'
            : 'references'
  add('flow', getId(args.flow) || getId(args.advancedflow) || getId(args.advancedFlow), relation)
  add('schedule', getId(args.schedule), access)

  // Homey global tokens use an owner URI followed by a pipe and token ID.
  if (string(raw.droptoken)) tokens.add(raw.droptoken)
  const queue: unknown[] = [args, raw.delay, raw.duration]
  while (queue.length) {
    const arg = queue.pop()
    if (typeof arg === 'string') {
      for (const match of arg.matchAll(/\[\[(.*?)\]\]/g)) tokens.add(match[1])
    } else if (arg && typeof arg === 'object') {
      for (const value of Object.values(arg)) queue.push(value)
    }
  }
  for (const token of tokens) {
    const [uri, key] = token.split('|')
    const purpose = type === 'trigger' && raw.droptoken === token ? 'triggers' : 'reads'
    if (uri === 'homey:manager:logic' && key) add('variable', key, purpose)
    if (uri.startsWith('homey:device:')) add('device', uri.split(':')[2], purpose)
    if (uri.startsWith('homey:app:')) add('app', uri.split(':')[2], 'depends')
  }

  return {
    id,
    type,
    operation,
    references,
    tokens: [...tokens],
    raw,
    position: Number.isFinite(raw.x) && Number.isFinite(raw.y) ? { x: raw.x, y: raw.y } : undefined,
  }
}

export function parseFlow(flow: Flow): ParsedFlow {
  const cards: FlowCard[] = []
  const connections: FlowConnection[] = []
  function link(source: string, target: string, branch: Branch) {
    if (source && target) connections.push({ source, target, branch })
  }
  if (flow.advanced) {
    for (const [id, input] of Object.entries(object(flow.raw.cards))) {
      const card = parseCard(id, input)
      cards.push(card)
      for (const [field, branch] of Object.entries(outputs)) {
        const value = card.raw[field]
        for (const target of Array.isArray(value) ? value : [value]) link(id, getId(target), branch)
      }
    }
  } else {
    // Standard Flows store lists, not user-defined wiring. Derive a reading order.
    if (flow.raw.trigger) cards.push(parseCard('trigger', flow.raw.trigger, 'trigger'))
    const conditions = array(flow.raw.conditions).map((input, i) => parseCard('c' + i, input, 'condition'))
    const actions = array(flow.raw.actions).map((input, i) => parseCard('a' + i, input, 'action'))
    const groups = new Map<string, FlowCard[]>()
    for (const condition of conditions) {
      const group = String(condition.raw.group ?? 'group1')
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group)!.push(condition)
    }
    const ends: string[] = []
    const starts = cards.length ? ['trigger'] : []
    for (const group of groups.values()) {
      for (const start of starts) link(start, group[0].id, 'success')
      for (let i = 1; i < group.length; i++) link(group[i - 1].id, group[i].id, 'true')
      ends.push(group[group.length - 1].id)
    }
    for (const action of actions) {
      if (action.raw.group === 'else') {
        for (const condition of conditions) link(condition.id, action.id, 'false')
      } else {
        for (const end of groups.size ? ends : starts) link(end, action.id, groups.size ? 'true' : 'success')
      }
    }
    cards.push(...conditions, ...actions)
  }
  return { ...flow, cards, connections }
}

export function dependencies(inventory: Inventory, flows: ParsedFlow[]) {
  const nodes = new Map<string, Entity>()
  const edges: Dependency[] = []
  for (const [type, resources] of [
    ['device', inventory.devices],
    ['variable', inventory.variables],
    ['flow', inventory.flows],
    ['zone', inventory.zones],
    ['app', inventory.apps],
  ] as const) {
    for (const { id, name } of resources) {
      const key = type + ':' + id
      nodes.set(key, { key, id, name, type })
    }
  }

  // Orient edges in the direction an impact might propagate.
  function connect(source: string, target: string, type: Relation, card?: string) {
    for (const key of [source, target]) {
      if (!nodes.has(key)) {
        const sep = key.indexOf(':')
        const id = key.slice(sep + 1)
        nodes.set(key, { key, id, name: id, type: key.slice(0, sep) as EntityType, missing: true })
      }
    }
    edges.push({ source, target, type, card })
  }
  for (const d of inventory.devices) {
    if (d.zone) connect('zone:' + d.zone, 'device:' + d.id, 'depends')
    if (d.app) connect('app:' + d.app, 'device:' + d.id, 'depends')
  }
  for (const zone of inventory.zones) {
    if (zone.parent) connect('zone:' + zone.parent, 'zone:' + zone.id, 'depends')
  }
  for (const flow of flows) {
    const flowKey = 'flow:' + flow.id
    for (const card of flow.cards) {
      for (const ref of card.references) {
        const key = ref.type + ':' + ref.id
        const outgoing = ref.type === 'flow' || ref.relation === 'writes' || ref.relation === 'controls'
        connect(outgoing ? flowKey : key, outgoing ? key : flowKey, ref.relation, card.id)
      }
    }
  }
  return { nodes: [...nodes.values()], edges }
}

export type Direction = 'incoming' | 'outgoing' | 'both'
export function impact(
  edges: Dependency[],
  key: string,
  direction: Direction = 'outgoing',
  depth = Infinity,
) {
  const adj = new Map<string, Set<string>>()
  function link(source: string, target: string) {
    if (!adj.has(source)) adj.set(source, new Set())
    adj.get(source)!.add(target)
  }
  for (const { source, target } of edges) {
    if (direction !== 'incoming') link(source, target)
    if (direction !== 'outgoing') link(target, source)
  }
  const distance = new Map([[key, 0]])
  for (const [current, step] of distance) {
    if (step < depth)
      for (const next of adj.get(current) ?? []) {
        if (!distance.has(next)) distance.set(next, step + 1)
      }
  }
  return distance
}

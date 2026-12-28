import { strToU8, zipSync } from 'fflate'
import type { ConfigurationSnapshot, Flow, Mode } from '../domain/index.js'
import { parseFlow, type FlowConnection } from '../flows/parser.js'

export interface Config {
  flows: Flow[]
}
export interface Edit {
  path: string
  before: unknown
  after: unknown
}
const collectionPaths = new Set(['', '/devices', '/variables', '/zones', '/apps', '/folders', '/flows'])
const escapeSegment = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1')

function identifiable(v: unknown[]): v is { id: string }[] {
  return (
    v.every((item) => item && typeof item === 'object' && 'id' in item && typeof item.id === 'string') &&
    new Set(v.map((item) => (item as { id: string }).id)).size === v.length
  )
}

// Only the inventory collections are unordered. Card arguments, conditions and
// action lists can change meaning if two entries trade places.
export function diff(before: unknown, after: unknown): Edit[] {
  const edits: Edit[] = []
  function walk(a: unknown, b: unknown, path: string, depth: number) {
    if (a === b) return
    if (
      a !== null &&
      b !== null &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      Array.isArray(a) === Array.isArray(b) &&
      depth < 100
    ) {
      let left = a as Record<string, unknown>,
        right = b as Record<string, unknown>
      if (
        Array.isArray(a) &&
        Array.isArray(b) &&
        collectionPaths.has(path) &&
        identifiable(a) &&
        identifiable(b)
      ) {
        left = Object.fromEntries(a.map((item) => [item.id, item]))
        right = Object.fromEntries(b.map((item) => [item.id, item]))
      }
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        walk(
          Object.hasOwn(left, key) ? left[key] : undefined,
          Object.hasOwn(right, key) ? right[key] : undefined,
          path + '/' + escapeSegment(key),
          depth + 1,
        )
      }
    } else edits.push({ path, before: a, after: b })
  }
  walk(before, after, '', 0)
  return edits
}

const byId = <T extends { id: string }>(items: T[]) => new Map(items.map((item) => [item.id, item]))
const keys = <T>(a: Map<string, T>, b: Map<string, T>) => new Set([...a.keys(), ...b.keys()])
const outgoing = (links: FlowConnection[]) => {
  const groups = new Map<string, FlowConnection[]>()
  for (const edge of links) {
    const list = groups.get(edge.source) ?? []
    list.push(edge)
    groups.set(edge.source, list)
  }
  return groups
}
function unpaired(a: FlowConnection[], b: FlowConnection[]) {
  const counts = new Map<string, number>()
  const key = (e: FlowConnection) => JSON.stringify([e.branch, e.target])
  for (const edge of b) counts.set(key(edge), (counts.get(key(edge)) ?? 0) + 1)
  return a.filter((edge) => {
    const k = key(edge),
      n = counts.get(k) ?? 0
    if (n === 0) return true
    counts.set(k, n - 1)
    return false
  })
}

export function changedFlows(a: Config, b: Config) {
  const previous = byId(a.flows.filter((f) => f.advanced)),
    next = byId(b.flows.filter((f) => f.advanced))
  return Array.from(keys(previous, next)).flatMap((id) => {
    const from = previous.get(id),
      to = next.get(id)
    const left = from && parseFlow(from),
      right = to && parseFlow(to)
    const before = byId(left?.cards ?? []),
      after = byId(right?.cards ?? [])
    const oldLinks = outgoing(left?.connections ?? []),
      newLinks = outgoing(right?.connections ?? [])
    const cards = Array.from(keys(before, after)).flatMap((key) => {
      const prior = before.get(key),
        current = after.get(key)
      const edits = diff(prior?.raw, current?.raw)
      if (!edits.length) return []
      const old = oldLinks.get(key) ?? [],
        links = newLinks.get(key) ?? []
      return [{ id: key, prior, current, edits, removed: unpaired(old, links), added: unpaired(links, old) }]
    })
    return cards.length ? [{ id, name: to?.name ?? from!.name, cards }] : []
  })
}

export function archive(
  mode: Mode,
  from: ConfigurationSnapshot,
  to: ConfigurationSnapshot,
  a: Config,
  b: Config,
) {
  const encode = (data: unknown) => strToU8(JSON.stringify(data, null, 2))
  return zipSync(
    {
      'manifest.json': encode({ format: 1, mode, contents: 'Partial configuration comparison', from, to }),
      'before.json': encode(a),
      'after.json': encode(b),
      'diff.json': encode(diff(a, b)),
    },
    { level: 3 },
  )
}

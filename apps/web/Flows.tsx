import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow } from '@xyflow/react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  GitBranch,
  Layers,
  Maximize,
  Minimize,
  Search,
  Workflow,
} from 'lucide-react'
import type { Inventory, Translate } from '../../packages/domain/index.js'
import {
  analyze,
  impact,
  severities,
  type Analysis,
  type Direction,
  type Entity,
  type FlowCard,
  type ParsedFlow,
} from '../../packages/flows/index.js'
import '@xyflow/react/dist/style.css'
import './flows.css'

interface Props {
  page: 'explorer' | 'analyzer' | 'dependencies' | 'diagnostics'
  inventory: Inventory
  t: Translate
  acknowledged: string[]
  acknowledge: (id: string) => void
  focus?: string
}
interface Context extends Props {
  data: Analysis
  names: Map<string, string>
}
const tone: Record<string, string> = {
  trigger: 'blue',
  condition: 'amber',
  action: 'green',
  delay: 'purple',
  device: 'blue',
  flow: 'purple',
  app: 'muted',
  zone: 'green',
  variable: 'amber',
  schedule: 'red',
  true: 'green',
  false: 'amber',
  error: 'red',
  success: 'blue',
  critical: 'red',
  high: 'red',
  medium: 'amber',
  low: 'blue',
  info: 'muted',
}
const color = (key: string) => 'var(--' + (Object.hasOwn(tone, key) ? tone[key] : 'muted') + ')'
function label(key: string, t: Translate): string {
  const values: Record<string, string> = {
    trigger: t('Utlösare', 'Trigger'),
    condition: t('Villkor', 'Condition'),
    action: t('Åtgärd', 'Action'),
    delay: t('Fördröjning', 'Delay'),
    any: t('Någon', 'ANY'),
    all: t('Alla', 'ALL'),
    note: t('Anteckning', 'Note'),
    start: 'Start',
    device: t('Enhet', 'Device'),
    zone: t('Zon', 'Zone'),
    app: 'App',
    flow: t('Flöde', 'Flow'),
    variable: t('Variabel', 'Variable'),
    schedule: t('Schema', 'Schedule'),
    critical: t('Kritisk', 'Critical'),
    high: t('Hög', 'High'),
    medium: t('Medel', 'Medium'),
    low: t('Låg', 'Low'),
    info: 'Info',
    true: t('Sant', 'True'),
    false: t('Falskt', 'False'),
    success: t('Lyckades', 'Success'),
    error: t('Fel', 'Error'),
    reads: t('Läser', 'Reads'),
    writes: t('Skriver', 'Writes'),
    controls: t('Styr', 'Controls'),
    triggers: t('Utlöser', 'Triggers'),
    enables: t('Aktiverar', 'Enables'),
    disables: t('Inaktiverar', 'Disables'),
    references: t('Referens', 'Reference'),
    depends: t('Beroende', 'Dependency'),
  }
  return Object.hasOwn(values, key) ? values[key] : key
}
const match = (query: string, ...values: string[]) =>
  values.join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())
function Filter({ value, change, title }: { value: string; change: (v: string) => void; title: string }) {
  return (
    <label className="fl-search">
      <Search size={15} />
      <input
        type="search"
        value={value}
        placeholder={title}
        aria-label={title}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  )
}
function Empty({ t, children }: { t: Translate; children?: ReactNode }) {
  return <div className="fl-empty">{children || t('Inga träffar', 'No results')}</div>
}
function Expand({ open, t, toggle }: { open: boolean; t: Translate; toggle: () => void }) {
  const Icon = open ? Minimize : Maximize
  return (
    <button
      className="btn"
      aria-label={t('Växla helskärm', 'Toggle full screen')}
      aria-pressed={open}
      onClick={toggle}
    >
      <Icon size={15} />
    </button>
  )
}
function useExpand() {
  const [open, set] = useState(false)
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === 'Escape') set(false)
    }
    if (open) document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open])
  return [open, () => set((v) => !v)] as const
}

interface Tile {
  id: string
  type: string
  title: string
  subtitle: string
  category: string
  selected?: boolean
  faded?: boolean
  x: number
  y: number
}
interface Link {
  source: string
  target: string
  caption: string
  color: string
}
function GraphTile({ data }: { data: { tile: Tile; select: (id: string) => void } }) {
  const tile = data.tile
  return (
    <div
      className={'fl-tile' + (tile.selected ? ' active' : '')}
      style={{ '--fl-tone': color(tile.type), opacity: tile.faded ? 0.34 : 1 } as CSSProperties}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button
        className="nodrag"
        onClick={() => data.select(tile.id)}
        title={[tile.title, tile.subtitle].join(' · ')}
      >
        <span>{tile.category}</span>
        <b>{tile.title}</b>
        <small>{tile.subtitle}</small>
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  )
}
const nodeTypes = { tile: GraphTile }
function Graph({
  tiles,
  links,
  select,
  t,
}: {
  tiles: Tile[]
  links: Link[]
  select: (id: string) => void
  t: Translate
}) {
  const nodes = tiles.map((tile) => ({
    id: tile.id,
    position: { x: tile.x, y: tile.y },
    type: 'tile',
    data: { tile, select },
  }))
  const ids = new Set(nodes.map((n) => n.id))
  const edges = links
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((edge, i) => ({
      id: 'link-' + i,
      source: edge.source,
      target: edge.target,
      label: edge.caption,
      markerEnd: { type: MarkerType.ArrowClosed, color: edge.color, width: 15, height: 15 },
      style: { stroke: edge.color, strokeWidth: 1.55 },
      labelStyle: { fill: edge.color, fontSize: 11, fontWeight: 550 },
      labelBgStyle: { fill: 'var(--surface)' },
    }))
  if (!nodes.length)
    return (
      <Empty t={t}>
        {t('Inga kända kort eller resurser i denna vy.', 'No recognized cards or resources in this view.')}
      </Empty>
    )
  return (
    <div className="fl-canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        fitViewOptions={{ padding: '4%', maxZoom: 1.16 }}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        onlyRenderVisibleElements={tiles.length > 100}
        deleteKeyCode={null}
        nodesConnectable={false}
        nodesDraggable={false}
        minZoom={0.025}
        maxZoom={2}
        nodeTypes={nodeTypes}
        attributionPosition="top-right"
      >
        <Background color="var(--line)" gap={20} size={1.4} />
        <Controls showInteractive={false} />
        <MiniMap
          ariaLabel={t('Översiktskarta', 'Minimap')}
          pannable
          zoomable
          nodeColor="var(--blue)"
          maskColor="color-mix(in srgb,var(--surface) 72%,transparent)"
          bgColor="var(--bg)"
          style={{ width: 122, height: 78 }}
        />
      </ReactFlow>
    </div>
  )
}

function cardText(card: FlowCard, names: Map<string, string>, t: Translate) {
  const refs = card.references.map((r) => names.get(r.type + ':' + r.id) ?? r.id)
  const args = card.raw.args ?? {}
  const op = card.operation.split(':').at(-1) || ''
  const operations: Record<string, string> = {
    alarm_motion_true: t('Rörelse registreras', 'Motion detected'),
    alarm_motion_false: t('Rörelse upphör', 'Motion stops'),
    measure_luminance_changed: t('Ljusstyrkan ändras', 'Illuminance changes'),
    on: t('Slå på', 'Turn on'),
    off: t('Stäng av', 'Turn off'),
    equal: '=',
    gt: '>',
    lt: '<',
    dim: t('Dimra', 'Dim'),
    variable_set_boolean: t('Sätt värde', 'Set value'),
  }
  const value =
    typeof args.dim === 'number'
      ? Math.round(args.dim * 100) + '%'
      : args.value != null && typeof args.value !== 'object'
        ? String(args.value)
        : ''
  const name = Object.hasOwn(operations, op) ? operations[op] : op || label(card.type, t)
  const text =
    card.type === 'delay'
      ? [args.delay ?? card.raw.delay, args.unit ?? card.raw.unit].join(' ')
      : card.type === 'note'
        ? String(card.raw.text ?? args.text ?? '')
        : [card.raw.inverted ? t('Inte', 'Not') : '', name, value].filter(Boolean).join(' ')
  return { title: refs[0] || label(card.type, t), subtitle: text || card.id }
}

function layout(flow: ParsedFlow) {
  const levels = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const edge of flow.connections) {
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, [])
    outgoing.get(edge.source)!.push(edge.target)
  }
  for (const card of flow.cards) if (['start', 'trigger'].includes(card.type)) levels.set(card.id, 0)
  for (const [id, level] of levels)
    for (const target of outgoing.get(id) ?? []) if (!levels.has(target)) levels.set(target, level + 1)
  const rows = new Map<number, number>()
  return flow.cards.map((c) => {
    const level = levels.get(c.id) ?? 0
    const row = rows.get(level) ?? 0
    rows.set(level, row + 1)
    return { x: level * 330, y: row * 140 }
  })
}

function explain(flow: ParsedFlow, names: Map<string, string>, t: Translate) {
  const summarize = (type: string) => {
    const cards = flow.cards.filter((c) => c.type === type)
    const result = cards
      .slice(0, 3)
      .map((c) => Object.values(cardText(c, names, t)).join(' · '))
      .join(', ')
    return result + (cards.length > 3 ? ' +' + (cards.length - 3) : '')
  }
  const parts = [
    [t('När', 'When'), summarize('trigger')],
    [t('Villkor', 'Conditions'), summarize('condition')],
    [t('Möjliga åtgärder', 'Possible actions'), summarize('action')],
  ]
  return parts
    .filter(([, description]) => description)
    .map(([name, value]) => (
      <p key={name}>
        <b>{name}</b> {value}
      </p>
    ))
}

function Detail({
  flow,
  names,
  t,
  inventory,
}: {
  flow: ParsedFlow
  names: Map<string, string>
  t: Translate
  inventory: Inventory
}) {
  const [auto, setAuto] = useState(!flow.advanced)
  const [query, search] = useState('')
  const [selected, select] = useState(flow.cards[0]?.id)
  const [open, toggle] = useExpand()
  const positions = useMemo(() => layout(flow), [flow])
  const tiles = flow.cards.map((card, i) => {
    const text = cardText(card, names, t)
    return {
      id: card.id,
      type: card.type,
      ...text,
      category: label(card.type, t),
      selected: card.id === selected,
      faded: !match(query, card.id, card.operation, text.title, text.subtitle, ...card.tokens),
      ...(auto || !card.position ? positions[i] : card.position),
    }
  })
  const links = flow.connections.map((edge) => ({
    ...edge,
    caption: label(edge.branch, t),
    color: color(edge.branch),
  }))
  const card = flow.cards.find((c) => c.id === selected)
  const folder = inventory.folders.find((f) => f.id === flow.folder)?.name ?? flow.folder
  return (
    <div className={'fl-detail' + (open ? ' fl-full' : '')}>
      <div className="fl-head">
        <h2>{flow.name}</h2>
        <span style={{ color: flow.enabled ? 'var(--green)' : 'var(--muted)' }}>
          {flow.enabled ? t('Aktiv', 'Enabled') : t('Inaktiv', 'Disabled')}
        </span>
      </div>
      <div className="fl-sub">
        {[flow.advanced ? 'Advanced Flow' : 'Flow', folder, flow.id].filter(Boolean).join('  /  ')}
      </div>
      <div className="fl-tools">
        <Filter title={t('Sök kort eller token', 'Search cards or tokens')} value={query} change={search} />
        {query && (
          <select
            aria-label={t('Kortträffar', 'Matching cards')}
            value=""
            onChange={(e) => select(e.target.value)}
          >
            <option disabled value="">
              {tiles.filter((n) => !n.faded).length} {t('träffar', 'results')}
            </option>
            {tiles
              .filter((n) => !n.faded)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title} · {n.id}
                </option>
              ))}
          </select>
        )}
        {flow.advanced && (
          <select
            value={auto ? 'auto' : 'original'}
            aria-label="Layout"
            onChange={(e) => setAuto(e.target.value === 'auto')}
          >
            <option value="original">{t('Originalpositioner', 'Original positions')}</option>
            <option value="auto">{t('Automatisk layout', 'Automatic layout')}</option>
          </select>
        )}
        <Expand open={open} toggle={toggle} t={t} />
      </div>
      <Graph key={String(auto) + open} tiles={tiles} links={links} select={select} t={t} />
      <div className="fl-description">
        <div>
          <h3>{t('Tolkad struktur', 'Inferred structure')}</h3>
          {explain(flow, names, t)}
          <small>
            {t(
              'Okända kort visas utan antaganden om körning.',
              'Unknown cards are shown without assumed behavior.',
            )}
          </small>
          <details>
            <summary>{t('Flödeskonfiguration', 'Flow configuration')}</summary>
            <pre>{JSON.stringify(flow.raw, null, 2)}</pre>
          </details>
        </div>
        {card && (
          <div>
            <h3>
              {t('Valt kort', 'Selected card')} · {card.id}
            </h3>
            <p className="fl-id">{card.operation || card.type}</p>
            {card.references.map((r, i) => (
              <p key={i}>
                <b>{label(r.relation, t)}</b> {names.get(r.type + ':' + r.id) ?? r.id}
              </p>
            ))}
            {card.tokens.map((token) => (
              <p className="fl-id" key={token}>
                {token}
              </p>
            ))}
            <details open>
              <summary>{t('Argument och anslutningar', 'Arguments and connections')}</summary>
              <pre>{JSON.stringify(card.raw, null, 2)}</pre>
            </details>
          </div>
        )}
      </div>
    </div>
  )
}

function Explorer({ data, t, focus, ...rest }: Context) {
  const [query, search] = useState('')
  const [selected, select] = useState(focus)
  const [kind, filter] = useState('all')
  const rows = data.flows.filter(
    (f) =>
      (kind === 'all' || f.advanced === (kind === 'advanced')) &&
      match(query, f.id, f.name, rest.inventory.folders.find((folder) => folder.id === f.folder)?.name ?? ''),
  )
  const active = rows.find((f) => f.id === selected) ?? rows[0]
  return (
    <div className="panel fl-layout">
      <div className="fl-index">
        <div className="fl-tools">
          <Filter
            value={query}
            change={search}
            title={t('Sök flöde eller mapp', 'Search Flows or folders')}
          />
          <select
            value={kind}
            aria-label={t('Flödestyp', 'Flow type')}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="all">
              {t('Alla flöden', 'All Flows')} · {data.flows.length}
            </option>
            <option value="advanced">Advanced Flow</option>
            <option value="standard">Flow</option>
          </select>
        </div>
        <div className="fl-list">
          {rows.map((f) => {
            const Icon = f.advanced ? Workflow : GitBranch
            return (
              <button key={f.id} className={f === active ? 'active' : ''} onClick={() => select(f.id)}>
                <Icon size={16} />
                <span>{f.name}</span>
                <i style={{ background: f.enabled ? 'var(--green)' : 'var(--muted)' }} />
              </button>
            )
          })}
        </div>
      </div>
      {active ? <Detail key={active.id} flow={active} {...rest} t={t} /> : <Empty t={t} />}
    </div>
  )
}

function save(content: string, format: 'svg' | 'json') {
  const blob = new Blob([content], { type: format === 'svg' ? 'image/svg+xml' : 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'homey-lab-dependencies.' + format
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function asSvg(tiles: Tile[], links: Link[]) {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const byId = new Map(tiles.map((tile) => [tile.id, tile]))
  const width = Math.max(0, ...tiles.map((tile) => tile.x)) + 280
  const height = Math.max(0, ...tiles.map((tile) => tile.y)) + 112
  root.setAttribute('viewBox', [-20, -20, width + 20, height + 20].join(' '))
  function shape(name: string, attrs: Record<string, string | number>, content?: string) {
    const node = document.createElementNS(root.namespaceURI, name)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
    if (content) node.textContent = content
    root.appendChild(node)
  }
  shape('rect', { x: -20, y: -20, width: width + 20, height: height + 20, fill: '#0d1117' })
  for (const link of links) {
    const a = byId.get(link.source),
      b = byId.get(link.target)
    if (!a || !b) continue
    const x = a.x + 228,
      y = a.y + 39,
      x2 = b.x,
      y2 = b.y + 39
    shape('path', {
      d: ['M', x, y, 'C', x + 70, y, x2 - 70, y2, x2, y2].join(' '),
      fill: 'none',
      stroke: '#60748b',
      'stroke-width': 1.5,
    })
    shape('path', { d: ['M', x2 - 8, y2 - 4, 'L', x2, y2, x2 - 8, y2 + 4, 'Z'].join(' '), fill: '#4da3ff' })
    shape(
      'text',
      { x: (x + x2) / 2, y: (y + y2) / 2 - 5, 'font-size': 11, fill: '#b1c9e6', 'text-anchor': 'middle' },
      link.caption,
    )
  }
  for (const tile of tiles) {
    const { x, y } = tile
    shape('rect', {
      x,
      y,
      width: 228,
      height: 78,
      rx: 9,
      stroke: tile.selected ? '#4da3ff' : '#405167',
      fill: '#161d27',
    })
    for (const [i, text] of [tile.category, tile.title, tile.subtitle].entries())
      shape(
        'text',
        {
          x: x + 10,
          y: y + 19 + 20 * i,
          'font-family': 'sans-serif',
          'font-size': i === 1 ? 14 : 11,
          fill: i === 1 ? '#e6edf3' : '#9db3cb',
        },
        text.slice(0, 29),
      )
  }
  return new XMLSerializer().serializeToString(root)
}

function Dependencies({ data, names, t, inventory, focus }: Context) {
  const { nodes, edges } = data
  const [query, search] = useState('')
  const [selected, select] = useState(nodes.find((n) => n.id === focus)?.key)
  const [direction, choose] = useState<Direction>('both')
  const [scope, setScope] = useState('direct')
  const [group, groupBy] = useState('type')
  const [removed, remove] = useState(false)
  const [open, toggle] = useExpand()
  const devices = new Map(inventory.devices.map((d) => [d.id, d]))
  const zones = new Map(inventory.zones.map((z) => [z.id, z]))
  const flowType = new Map(data.flows.map((f) => [f.id, f.advanced ? 'Advanced Flow' : t('Flöde', 'Flow')]))
  const typeName = (n: Entity) =>
    n.type === 'flow' ? (flowType.get(n.id) ?? label(n.type, t)) : label(n.type, t)
  const degree = new Map<string, number>()
  for (const e of edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1)
  function grouping(n: Entity) {
    if (n.type !== 'device' || group === 'type') return typeName(n)
    const device = devices.get(n.id)
    if (group === 'app') return device?.app ? (names.get('app:' + device.app) ?? device.app) : '—'
    let zone = zones.get(device?.zone ?? '')
    const seen = new Set<string>()
    while (group === 'floor' && zone?.parent && !seen.has(zone.id)) {
      seen.add(zone.id)
      zone = zones.get(zone.parent)
    }
    return zone?.name ?? '—'
  }
  const matches = nodes
    .filter((n) => match(query, n.id, n.name, typeName(n), grouping(n)))
    .sort(
      (a, b) => grouping(a).localeCompare(grouping(b)) || (degree.get(b.key) ?? 0) - (degree.get(a.key) ?? 0),
    )
  const active =
    matches.find((n) => n.key === selected) ??
    (!query
      ? matches.find(
          (n) => n.type === 'device' && edges.some((e) => e.source === n.key && e.type === 'triggers'),
        )
      : undefined) ??
    matches[0]
  const current = active?.key ?? ''
  const all = scope === 'all' && !removed
  const steps = impact(
    edges,
    current,
    removed ? 'outgoing' : direction,
    removed || scope !== 'direct' ? Infinity : 1,
  )
  const predecessors = impact(edges, current, 'incoming')
  const shown = nodes
    .filter((n) => active && (all || steps.has(n.key)))
    .sort((a, b) => grouping(a).localeCompare(grouping(b)))
  const shownKeys = new Set(shown.map((n) => n.key))
  const links = edges.filter((e) => shownKeys.has(e.source) && shownKeys.has(e.target))
  const columns = new Map<string, number>()
  const rows = new Map<number, number>()
  const numbered = shown.map((node, i) => {
    const step = steps.get(node.key) ?? 0
    const groupName = grouping(node)
    if (!columns.has(groupName)) columns.set(groupName, columns.size)
    const level = all
      ? group === 'type'
        ? columns.get(groupName)!
        : i % 6
      : step * (!removed && direction !== 'outgoing' && predecessors.get(node.key) === step ? -1 : 1)
    const row = rows.get(level) ?? 0
    rows.set(level, row + 1)
    return { node, level, row, groupName }
  })
  const minLevel = Math.min(...rows.keys(), 0),
    height = Math.max(...rows.values(), 1)
  const tiles = numbered.map(({ node, level, row, groupName }) => ({
    id: node.key,
    type: node.type,
    title: node.name,
    category: groupName,
    selected: current === node.key,
    subtitle: node.missing
      ? t('Ej inventerad', 'Not inventoried')
      : node.type === 'device'
        ? [devices.get(node.id)?.class, node.id].filter(Boolean).join(' · ')
        : node.id,
    x: (level - minLevel) * 346,
    y: (row + (height - rows.get(level)!) / 2) * 114,
  }))
  const diagram = links.map((e) => ({
    ...e,
    caption: all || links.length > 60 ? '' : label(e.type, t),
    color: color(e.type === 'controls' || e.type === 'writes' ? 'action' : 'trigger'),
  }))
  function chooseNode(key: string) {
    select(key)
    remove(false)
    search('')
  }
  const keys = [current, scope, direction, group, removed, open].join('/')
  return (
    <div className={'panel fl-layout' + (open ? ' fl-full' : '')}>
      <div className="fl-index">
        <div className="fl-tools">
          <Filter
            value={query}
            change={(q) => {
              search(q)
              remove(false)
            }}
            title={t('Sök resurs', 'Search resources')}
          />
          <select
            value={group}
            aria-label={t('Gruppering', 'Grouping')}
            onChange={(e) => groupBy(e.target.value)}
          >
            <option value="type">{t('Resurstyp', 'Resource type')}</option>
            <option value="room">{t('Rum', 'Room')}</option>
            <option value="floor">{t('Våning', 'Floor')}</option>
            <option value="app">App</option>
          </select>
        </div>
        <div className="fl-list">
          {matches.map((n, i) => (
            <div key={n.key}>
              {(!i || grouping(matches[i - 1]) !== grouping(n)) && <h3>{grouping(n)}</h3>}
              <button className={n === active ? 'active' : ''} onClick={() => chooseNode(n.key)}>
                <i style={{ background: color(n.type) }} />
                <span>{n.name}</span>
                <small>{degree.get(n.key) ?? 0}</small>
              </button>
            </div>
          ))}
        </div>
      </div>
      {!active ? (
        <Empty t={t} />
      ) : (
        <div className="fl-detail">
          <div className="fl-head">
            <h2>{active.name}</h2>
            <span>
              {shown.length} {t('noder', 'nodes')} · {links.length} {t('länkar', 'links')}
            </span>
          </div>
          <div className="fl-sub">
            {typeName(active)} / {active.id}
          </div>
          <div className="fl-tools">
            {!removed && (
              <>
                <select
                  aria-label={t('Omfattning', 'Scope')}
                  value={scope}
                  onChange={(e) => setScope(e.target.value)}
                >
                  <option value="direct">{t('Direkta beroenden', 'Direct dependencies')}</option>
                  <option value="indirect">{t('Även indirekta', 'Include indirect')}</option>
                  <option value="all">{t('Hela installationen', 'Whole installation')}</option>
                </select>
                {!all && (
                  <select
                    aria-label={t('Riktning', 'Direction')}
                    value={direction}
                    onChange={(e) => choose(e.target.value as Direction)}
                  >
                    <option value="both">{t('Båda riktningarna', 'Both directions')}</option>
                    <option value="outgoing">{t('Utgående', 'Outgoing')}</option>
                    <option value="incoming">{t('Inkommande', 'Incoming')}</option>
                  </select>
                )}
              </>
            )}
            {active.type === 'device' && (
              <button className="btn" aria-pressed={removed} onClick={() => remove(!removed)}>
                <Layers size={15} />
                {removed
                  ? t('Avsluta simulering', 'Exit simulation')
                  : t('Virtuell borttagning', 'Virtual removal')}
              </button>
            )}
            <button
              className="btn"
              onClick={() => save(JSON.stringify({ nodes: shown, edges: links }, null, 2), 'json')}
            >
              JSON
            </button>
            <button
              className="btn"
              onClick={() =>
                save(
                  asSvg(
                    tiles,
                    diagram.map((e, i) => ({ ...e, caption: label(links[i].type, t) })),
                  ),
                  'svg',
                )
              }
            >
              SVG
            </button>
            <Expand open={open} toggle={toggle} t={t} />
          </div>
          {removed && (
            <div className="fl-notice">
              {t(
                'SIMULERING · Inga ändringar görs. Möjligt påverkade resurser',
                'SIMULATION · No changes made. Potentially affected resources',
              )}{' '}
              · {shown.length - 1}
            </div>
          )}
          <Graph key={keys} tiles={tiles} links={diagram} select={chooseNode} t={t} />
          <div className="fl-info">
            <h3>{t('Möjlig påverkan', 'Potential impact')}</h3>
            <p>
              {t(
                'Pilarna följer möjlig påverkan, från läst resurs till flöde och vidare till styrd resurs. Även inaktiva flöden ingår.',
                'Arrows follow potential impact from a resource to a Flow and on to a controlled resource. Disabled Flows are included.',
              )}
            </p>
            <div className="fl-path">
              {shown
                .filter((n) => n !== active)
                .map((n) => (
                  <button key={n.key} className="btn" onClick={() => chooseNode(n.key)}>
                    {n.name}
                    {!all && ' · ' + steps.get(n.key)}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Findings({ data, names, t, acknowledged, acknowledge, focus, page, inventory }: Context) {
  const [query, search] = useState('')
  const [severity, filter] = useState('all')
  const [showDone, changeDone] = useState(false)
  const [id, select] = useState(focus)
  const [detail, inspect] = useState<string>()
  const diagnostics = page === 'diagnostics'
  const matches = data.findings.filter(
    (f) =>
      showDone === acknowledged.includes(f.id) &&
      (severity === 'all' ? !diagnostics || f.severity !== 'info' : f.severity === severity) &&
      match(
        query,
        f.title,
        f.description,
        f.id,
        f.evidence,
        ...f.flows.map((x) => names.get('flow:' + x) ?? x),
      ),
  )
  const active = matches.find((f) => f.id === id) ?? matches[0]
  const flow = data.flows.find((f) => f.id === detail && active?.flows.includes(f.id))
  const offline = inventory.devices.filter((d) => d.available === false)
  const lowBattery = inventory.devices.filter(
    (d) =>
      typeof d.capabilities.measure_battery?.value === 'number' && d.capabilities.measure_battery.value <= 15,
  )
  return (
    <>
      {diagnostics && (
        <div className="panel fl-info fl-diagnostics">
          <h2>{t('Enhetskontroll', 'Device checks')}</h2>
          <p>
            <b>
              {t('Otillgängliga', 'Unavailable')} · {offline.length}
            </b>{' '}
            {offline.map((d) => d.name).join(', ')}
          </p>
          <p>
            <b>
              {t('Låg batterinivå', 'Low battery')} ≤ 15% · {lowBattery.length}
            </b>{' '}
            {lowBattery.map((d) => d.name).join(', ')}
          </p>
          <small>
            {t(
              'Från aktuell inventering. Okända värden utesluts.',
              'From current inventory. Unknown values omitted.',
            )}
          </small>
        </div>
      )}
      <div className="panel fl-layout fl-findings">
        <div className="fl-index">
          <div className="fl-tools">
            <Filter title={t('Sök i analysen', 'Search findings')} value={query} change={search} />
            <select
              aria-label={t('Allvarlighetsgrad', 'Severity')}
              value={severity}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="all">
                {diagnostics ? t('Avvikelser', 'Issues') : t('Alla nivåer', 'All levels')}
              </option>
              {severities.map((s) => (
                <option key={s} value={s}>
                  {label(s, t)}
                </option>
              ))}
            </select>
            <select
              aria-label={t('Kvittens', 'Acknowledgment')}
              value={showDone ? 'done' : 'open'}
              onChange={(e) => changeDone(e.target.value === 'done')}
            >
              <option value="open">{t('Öppna', 'Open')}</option>
              <option value="done">{t('Kvitterade', 'Acknowledged')}</option>
            </select>
          </div>
          <div className="fl-list">
            {matches.map((f) => (
              <button
                key={f.id}
                className={f === active ? 'active' : ''}
                onClick={() => {
                  select(f.id)
                  inspect(undefined)
                }}
              >
                <CircleAlert size={16} color={color(f.severity)} />
                <span>{f.title}</span>
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        </div>
        {!active ? (
          <Empty t={t}>
            {t(
              'Inga matchande fynd. Analysen täcker bara kända kort och referenser.',
              'No matching findings. Analysis covers known cards and references only.',
            )}
          </Empty>
        ) : (
          <div className="fl-detail">
            <div className="fl-head">
              <h2>{active.title}</h2>
              <button className="btn" onClick={() => acknowledge(active.id)}>
                <Check size={15} />
                {showDone ? t('Öppna igen', 'Reopen') : t('Kvittera', 'Acknowledge')}
              </button>
            </div>
            <div className="fl-sub">
              <span style={{ color: color(active.severity) }}>{label(active.severity, t)}</span>
              {'  /  ' +
                t('Säkerhet', 'Confidence') +
                ' · ' +
                label(active.confidence, t) +
                '  /  ' +
                active.id}
            </div>
            <div className="fl-info">
              <p>{active.description}</p>
              <h3>{t('Underlag', 'Evidence')}</h3>
              <p className="fl-id">{active.evidence}</p>
              {active.conditions.length > 0 && (
                <p>
                  {active.conditions
                    .map((c) =>
                      c.replace(
                        /homey:manager:logic\|([^ ]+)/g,
                        (_, id) => names.get('variable:' + id) ?? id,
                      ),
                    )
                    .join(', ')}
                </p>
              )}
              <h3>{t('Möjlig konsekvens', 'Possible consequence')}</h3>
              <p>{active.consequence}</p>
              <h3>{t('Rekommendation', 'Recommendation')}</h3>
              <p>{active.suggestion}</p>
              {active.flows.length > 0 && <h3>{t('Berörda flöden', 'Affected Flows')}</h3>}
              {active.flows.map((id) => {
                const parsed = data.flows.find((f) => f.id === id)
                const route = active.routes?.find((r) => r.flow === id)
                return (
                  <div className="fl-route" key={id}>
                    <button
                      className="btn"
                      aria-pressed={flow?.id === id}
                      onClick={() => inspect(flow?.id === id ? undefined : id)}
                    >
                      <Workflow size={15} />
                      {names.get('flow:' + id) ?? id}
                    </button>
                    <div className="fl-path">
                      {route?.cards.map((key) => {
                        const card = parsed?.cards.find((c) => c.id === key)
                        if (!card) return null
                        const text = cardText(card, names, t)
                        return (
                          <span key={key} style={{ color: color(card.type) }}>
                            <ArrowRight size={13} />
                            {text.title} · {text.subtitle}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
            {flow && <Detail key={flow.id} flow={flow} names={names} t={t} inventory={inventory} />}
          </div>
        )}
      </div>
    </>
  )
}

export default function Flows(props: Props) {
  const { inventory, t, page } = props
  const data = useMemo(() => analyze(inventory, t), [inventory, t])
  const names = useMemo(() => new Map(data.nodes.map((n) => [n.key, n.name])), [data])
  const View = page === 'explorer' ? Explorer : page === 'dependencies' ? Dependencies : Findings
  return (
    <div className="fl-root">
      <View key={page + props.focus} {...props} data={data} names={names} />
    </div>
  )
}

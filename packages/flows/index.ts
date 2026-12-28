import type { Inventory, Translate } from '../domain/index.js'
import { dependencies, parseFlow } from './parser.js'
import { components, guardLabels, overlap, tracePaths, type Write } from './paths.js'
export * from './parser.js'

export const severities = ['critical', 'high', 'medium', 'low', 'info'] as const
export interface Finding {
  id: string
  kind: string
  title: string
  severity: (typeof severities)[number]
  confidence: 'low' | 'medium' | 'high'
  flows: string[]
  devices: string[]
  variables: string[]
  description: string
  conditions: string[]
  evidence: string
  consequence: string
  suggestion: string
  routes?: { flow: string; cards: string[] }[]
}

function fingerprint(input: string) {
  let a = 0x811c9dc5,
    b = 0
  for (let i = 0; i < input.length; i++) {
    a = Math.imul(a ^ input.charCodeAt(i), 0x01000193)
    b = (Math.imul(b, 31) + input.charCodeAt(i)) | 0
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36)
}

export function analyze(inventory: Inventory, t: Translate = (_, en) => en) {
  const flows = inventory.flows.map(parseFlow)
  const { nodes, edges } = dependencies(inventory, flows)
  const names = new Map(nodes.map((n) => [n.key, n.name]))
  const missing = new Set(nodes.filter((n) => n.missing).map((n) => n.key))
  const versions = new Map(flows.map((flow) => [flow.id, fingerprint(JSON.stringify(flow.raw))]))
  const enabled = new Set(flows.filter((f) => f.enabled).map((f) => 'flow:' + f.id))
  const findings: Finding[] = []
  function add(
    kind: string,
    severity: Finding['severity'],
    confidence: Finding['confidence'],
    title: string,
    description: string,
    evidence: string,
    consequence: string,
    suggestion: string,
    affected: Partial<Pick<Finding, 'flows' | 'devices' | 'variables' | 'conditions' | 'routes'>>,
  ) {
    const key = [kind, affected, affected.flows?.map((id) => versions.get(id)), evidence]
    const id = 'F-' + fingerprint(JSON.stringify(key))
    findings.push({
      id,
      kind,
      severity,
      confidence,
      title,
      description,
      evidence,
      consequence,
      suggestion,
      flows: [],
      devices: [],
      variables: [],
      conditions: [],
      ...affected,
    })
  }
  const writers = new Map<string, Set<string>>()
  const byDevice = new Map<string, Write[]>()
  const usages = new Map<string, { reads: Set<string>; writes: Set<string>; values: Set<unknown> }>()
  const signatures = new Map<string, string[]>()
  const inspect = t('Kontrollera korten i Flödesutforskaren.', 'Inspect the cards in Flow Explorer.')
  const risk = t('En avsedd åtgärd kan utebli.', 'An intended action may not run.')
  const loopRisk = t(
    'Upprepade händelser är möjliga. Ingen körning har verifierats.',
    'Repeated events are possible. No execution has been verified.',
  )
  const loopHint = t(
    'Kontrollera utlösande egenskaper och lägg till stoppvillkor vid behov.',
    'Check triggering capabilities and consider a stop condition.',
  )

  for (const flow of flows) {
    const affected = { flows: [flow.id] }
    const paths = tracePaths(flow)
    for (const card of flow.cards) {
      for (const ref of card.references) {
        const key = ref.type + ':' + ref.id
        if (missing.has(key) && ['device', 'variable', 'flow'].includes(ref.type)) {
          add(
            'missingReference',
            'medium',
            'medium',
            t('Okänd referens', 'Unresolved reference'),
            t(
              'Resursen saknas i aktuell inventering. En behörighet kan saknas.',
              'The resource is absent from this inventory. Permissions may be incomplete.',
            ),
            card.id + ' → ' + key,
            risk,
            t('Verifiera åtkomst och kontrollera resursens ID.', 'Verify access and check the resource ID.'),
            {
              ...affected,
              devices: ref.type === 'device' ? [ref.id] : [],
              variables: ref.type === 'variable' ? [ref.id] : [],
            },
          )
        }
        if (ref.type === 'device' && ref.relation === 'controls' && flow.enabled) {
          if (!writers.has(ref.id)) writers.set(ref.id, new Set())
          writers.get(ref.id)!.add(flow.id)
        }
        if (ref.type === 'variable') {
          if (!usages.has(ref.id))
            usages.set(ref.id, { reads: new Set(), writes: new Set(), values: new Set() })
          const usage = usages.get(ref.id)!
          if (ref.relation === 'writes') {
            usage.writes.add(flow.id)
            usage.values.add(card.raw.args?.value)
          } else usage.reads.add(flow.id)
        }
      }
    }
    for (const write of paths.writes) {
      if (!flow.enabled) continue
      if (!byDevice.has(write.device)) byDevice.set(write.device, [])
      byDevice.get(write.device)!.push(write)
    }
    if (paths.invalid.length)
      add(
        'brokenLink',
        'high',
        'high',
        t('Bruten anslutning', 'Broken connection'),
        t('En anslutning pekar på ett kort som saknas.', 'A connection points to a missing card.'),
        paths.invalid.map((link) => link.source + ' → ' + link.target).join(', '),
        risk,
        inspect,
        affected,
      )
    if (paths.orphaned.length)
      add(
        'orphan',
        'low',
        'high',
        t('Fristående kort', 'Orphaned cards'),
        t('Korten saknar identifierbara anslutningar.', 'These cards have no recognized connections.'),
        paths.orphaned.map((c) => c.id).join(', '),
        risk,
        inspect,
        affected,
      )
    if (paths.unreachable.length)
      add(
        'unreachable',
        'low',
        'medium',
        t('Onåbar gren', 'Unreachable branch'),
        t(
          'Ingen känd väg från en startpunkt når dessa kort.',
          'No recognized path from a start node reaches these cards.',
        ),
        paths.unreachable.map((c) => c.id).join(', '),
        risk,
        inspect,
        affected,
      )
    if (paths.impossible.size)
      add(
        'impossible',
        'medium',
        'high',
        t('Motstridiga villkor', 'Contradictory guards'),
        t(
          'Villkoren på samma väg kan inte uppfyllas vid samma värde.',
          'The guards on this path cannot hold for a single value.',
        ),
        [...paths.impossible].slice(0, 5).join(' / '),
        risk,
        inspect,
        affected,
      )
    if (paths.redundant.size)
      add(
        'redundant',
        'info',
        'medium',
        t('Överflödigt villkor', 'Redundant guard'),
        t(
          'Tidigare villkor medför redan utfallet om värdet är stabilt.',
          'Earlier guards imply this outcome if the value stays constant.',
        ),
        [...paths.redundant].slice(0, 5).join(' / '),
        t('Logiken kan vara svårare att underhålla.', 'Maintenance may be harder.'),
        inspect,
        affected,
      )
    if (paths.loops.size)
      add(
        'cardLoop',
        'medium',
        'medium',
        t('Slinga mellan kort', 'Card loop'),
        t('En väg passerar samma kort två gånger.', 'A path visits a card twice.'),
        [...paths.loops].join(', '),
        loopRisk,
        loopHint,
        affected,
      )
    if (paths.long.size || paths.truncated)
      add(
        'longChain',
        'low',
        'high',
        t('Komplex körväg', 'Complex execution path'),
        t(
          'Minst 24 kort i följd eller fler grenar än analysgränsen.',
          'At least 24 sequential cards or the branch limit was reached.',
        ),
        [...paths.long].slice(0, 5).join(', ') || flow.id,
        t('Analysen kan vara ofullständig.', 'Analysis may be incomplete.'),
        inspect,
        affected,
      )
    if (flow.enabled && flow.cards.length) {
      const signature = JSON.stringify([
        flow.cards.map((c) => [
          c.type,
          c.operation,
          c.raw.args,
          c.raw.inverted,
          c.raw.droptoken,
          c.raw.delay,
          c.raw.duration,
          c.raw.group,
        ]),
        flow.connections,
      ])
      if (!signatures.has(signature)) signatures.set(signature, [])
      signatures.get(signature)!.push(flow.id)
    }
  }

  for (const [device, owners] of writers) {
    if (owners.size < 2) continue
    const name = names.get('device:' + device) ?? device
    const writes = byDevice.get(device) ?? []
    let pair: [Write, Write] | undefined
    let comparisons = 0
    outer: for (let i = 0; i < writes.length; i++)
      for (let j = i + 1; j < writes.length; j++) {
        if (++comparisons > 10000) break outer
        if (overlap(writes[i], writes[j])) {
          pair = [writes[i], writes[j]]
          break outer
        }
      }
    if (pair) {
      const compatible: Write[] = [...pair]
      const included = new Set(compatible.map((w) => w.flow))
      for (const candidate of writes) {
        if (included.has(candidate.flow) || comparisons >= 10000) continue
        if (compatible.every((w) => ++comparisons <= 10000 && overlap(w, candidate))) {
          included.add(candidate.flow)
          compatible.push(candidate)
        }
      }
      const delayed = compatible.some((w) => w.delayed)
      add(
        'conflict',
        'medium',
        'medium',
        t(
          delayed ? 'Möjlig fördröjd konflikt' : 'Möjlig styrkonflikt',
          delayed ? 'Possible delayed conflict' : 'Possible control conflict',
        ) +
          ' · ' +
          name,
        t(
          'Samma utlösare och förenliga villkor kan leda till olika värden för samma egenskap.',
          'A shared trigger and compatible guards can lead to different values for one capability.',
        ),
        compatible.map((w) => w.route.join(' → ') + ' · ' + w.key + ' = ' + w.value).join(' / '),
        t(
          'Utfallet kan bero på timer eller körordning.',
          'The outcome may depend on timers or execution order.',
        ),
        t(
          'Kontrollera manuella undantag och prioritera en enda styrväg.',
          'Check manual overrides and prioritize one control path.',
        ),
        {
          flows: compatible.map((w) => w.flow),
          devices: [device],
          conditions: [...new Set(compatible.flatMap(guardLabels))],
          routes: compatible.map((w) => ({ flow: w.flow, cards: w.route })),
        },
      )
    }
    if (!pair || owners.size > 2 || comparisons > 10000)
      add(
        'shared',
        'info',
        'high',
        t('Delad styrning', 'Shared control') + ' · ' + name,
        t(
          'Flera aktiva flöden refererar till samma enhet i åtgärder. Det visar i sig ingen konflikt.',
          'Several enabled Flows reference this device in actions. This alone does not establish a conflict.',
        ),
        [device, ...owners].join(' · '),
        comparisons > 10000
          ? t('Jämförelsegränsen nåddes.', 'Comparison limit reached.')
          : t('En ändring kan påverka flera flöden.', 'One change can affect several Flows.'),
        inspect,
        { flows: [...owners], devices: [device] },
      )
  }
  for (const variable of inventory.variables) {
    const usage = usages.get(variable.id)
    const reads = [...(usage?.reads ?? [])],
      writes = [...(usage?.writes ?? [])]
    const affected = { flows: [...new Set([...reads, ...writes])], variables: [variable.id] }
    const note = t(
      'Externa användare och okända kort kan saknas i analysen.',
      'External consumers and unrecognized cards may be missing.',
    )
    const hint = t(
      'Kontrollera övriga integrationer och startvärde.',
      'Check other integrations and the initial value.',
    )
    const evidence = variable.name + ' · ' + variable.id
    if (!reads.length || !writes.length) {
      const [kind, title, description] = !usage
        ? [
            'unused',
            t('Orefererad variabel', 'Unreferenced variable'),
            t('Ingen känd referens.', 'No recognized reference.'),
          ]
        : !reads.length
          ? [
              'writeOnly',
              t('Endast skrivning', 'Write only'),
              t('Ingen känd läsare.', 'No recognized reader.'),
            ]
          : [
              'readOnly',
              t('Endast läsning', 'Read only'),
              t(
                'Ingen känd tilldelning i flöden. Kontrollera initiering.',
                'No recognized Flow assignment. Check initialization.',
              ),
            ]
      add(kind, 'info', 'medium', title + ' · ' + variable.name, description, evidence, note, hint, affected)
    }
    if (usage?.values.size === 1 && usage.values.has(true))
      add(
        'reset',
        'low',
        'low',
        t('Möjlig utebliven återställning', 'Possible missing reset') + ' · ' + variable.name,
        t('Alla kända tilldelningar sätter sant.', 'All known assignments set true.'),
        evidence,
        t('Värdet kan ligga kvar efter en omstart.', 'The value may persist across a restart.'),
        hint,
        affected,
      )
  }
  for (const ids of signatures.values())
    if (ids.length > 1)
      add(
        'duplicate',
        'low',
        'medium',
        t('Liknande logik', 'Similar logic'),
        t('Kort, kända argument och anslutningar matchar.', 'Cards, known arguments and connections match.'),
        ids.join(' · '),
        t('Dubbla åtgärder är möjliga.', 'Actions may run twice.'),
        inspect,
        { flows: ids },
      )

  const cycles = components(
    edges.filter(
      (e) =>
        ['controls', 'triggers', 'writes'].includes(e.type) &&
        [e.source, e.target].every((key) => !key.startsWith('flow:') || enabled.has(key)),
    ),
  )
  for (const group of cycles) {
    const ids = (prefix: string) =>
      group.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
    const flows = ids('flow:')
    add(
      'cycle',
      'medium',
      'low',
      flows.length === 1
        ? t('Möjlig självutlösning', 'Possible self-trigger')
        : t('Cirkulärt beroende', 'Circular dependency'),
      t(
        'Styrning och utlösare bildar en slinga på resursnivå. Egenskaper och villkor kan bryta slingan.',
        'Actions and triggers form a resource cycle. Different capabilities or conditions can break it.',
      ),
      group.join(' · '),
      loopRisk,
      loopHint,
      { flows, devices: ids('device:'), variables: ids('variable:') },
    )
  }
  findings.sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity))
  return { findings, edges, nodes, flows }
}

export type Analysis = ReturnType<typeof analyze>

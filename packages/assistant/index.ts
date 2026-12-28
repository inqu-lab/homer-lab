import { z } from 'zod'
import type { Inventory, LabEvent, Translate } from '../domain/index.js'
import { analyze, impact, type Entity } from '../flows/index.js'

type Intent = 'unused' | 'conflict' | 'health' | 'history' | 'impact' | 'links' | 'scenario'
export interface Evidence {
  title: string
  detail: string
  page: 'analyzer' | 'dependencies' | 'devices' | 'explorer' | 'machine' | 'variables' | 'simulation'
  focus?: string
  at?: number
}
export interface AssistantResult {
  summary: string
  caveat: string
  evidence: Evidence[]
  total: number
  interpretation?: string
  modelStatus: 'disabled' | 'unavailable' | 'generated'
}

const words = (s: string) =>
  s
    .toLocaleLowerCase('sv-SE')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
function intentOf(q: string): Intent {
  if (
    /unused|unreferenced|not referenced|no longer referenced|oanv.nd|inte anv.nd|utan referens|saknar referens/u.test(
      q,
    )
  )
    return 'unused'
  if (/conflict|konflikt|krock/u.test(q)) return 'conflict'
  if (/what if|what happens|vad h.nder|p.verkas|impact/u.test(q)) return 'impact'
  if (/why|varf.r|n.r h.nde|when did|h.ndelser|events/u.test(q)) return 'history'
  if (/problem|batter|otillg.nglig|avvike|avvikande|anomal|unavailable|abnormal|offline/u.test(q))
    return 'health'
  if (/f.rb.ttra|improve|scenario|simuler|simulat|optim|hysteres/u.test(q)) return 'scenario'
  return 'links'
}
function select(nodes: Entity[], question: string) {
  const query = ' ' + words(question) + ' '
  const matches = nodes.filter((n) => {
    if (n.missing || !['device', 'variable', 'flow', 'zone'].includes(n.type)) return false
    const name = words(n.name)
    const code = n.type === 'flow' ? name.match(/^([\p{L}]+\d+)\b/u)?.[1] : undefined
    return !!name && (query.includes(' ' + name + ' ') || (!!code && query.includes(' ' + code + ' ')))
  })
  // Prefer “TV lamp” over “TV” when the short name appears only within the long one.
  return matches.filter(
    (n) =>
      !matches.some(
        (m) =>
          words(m.name).length > words(n.name).length &&
          (' ' + words(m.name) + ' ').includes(' ' + words(n.name) + ' ') &&
          !query.replace(' ' + words(m.name) + ' ', ' ').includes(' ' + words(n.name) + ' '),
      ),
  )
}
function reference(n: Entity, detail: string): Evidence {
  return {
    title: n.name,
    detail,
    focus: n.id,
    page:
      n.type === 'flow'
        ? 'explorer'
        : n.type === 'device'
          ? 'devices'
          : n.type === 'variable'
            ? 'variables'
            : 'dependencies',
  }
}
const hhmm = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  hour: '2-digit',
  minute: '2-digit',
})

interface Digest {
  intent: Intent
  matches: number
  language: 'sv' | 'en'
}
interface LanguageProvider {
  suggest(data: Digest): Promise<string>
}
// Only this aggregate shape can reach a language model. No free text crosses the boundary.
class Ollama implements LanguageProvider {
  constructor(private readonly model: string) {}
  async suggest(data: Digest) {
    if (!/^[a-zA-Z0-9._/-]+(?::[a-zA-Z0-9._-]+)?$/.test(this.model) || /cloud/i.test(this.model))
      throw Error('Local model required')
    const response = await fetch('http://127.0.0.1:11434/api/generate', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        options: { temperature: 0, num_predict: 130 },
        system:
          'Suggest one short, read-only diagnostic next step in Homey Lab in the requested language. Only the category and number of matching evidence rows are known. Refer to no particular devices, people or causes. Never recommend live action, commands or links.',
        prompt: JSON.stringify(data),
      }),
    })
    if (!response.ok) throw Error('Model unavailable')
    return z.object({ response: z.string().trim().min(1).max(2000) }).parse(await response.json()).response
  }
}

export async function answer(
  inventory: Inventory,
  events: LabEvent[],
  question: string,
  language: 'sv' | 'en',
  model?: string,
): Promise<AssistantResult> {
  const t: Translate = (sv, en) => (language === 'sv' ? sv : en)
  const questionText = question.slice(0, 500)
  const intent = intentOf(words(questionText))
  const { nodes, edges, flows, findings } = analyze(inventory, t)
  const lookup = new Map(nodes.map((n) => [n.key, n]))
  const selected = select(nodes, questionText)
  const chosen = new Set(selected.map((n) => n.key))
  const names = selected.map((n) => n.name).join(' · ')
  const scope = names ? ' · ' + names : ''
  const selectedFlows = flows.filter((f) => chosen.has('flow:' + f.id))
  let evidence: Evidence[] = []
  let summary = ''
  let caveat = t(
    'Aktuell konfiguration. Saknade läsrättigheter och okända kort kan dölja kopplingar.',
    'Current configuration. Missing read permissions and unknown cards may hide links.',
  )
  if (intent === 'unused') {
    const referenced = new Set(
      edges
        .filter((e) => e.source.startsWith('flow:') || e.target.startsWith('flow:'))
        .flatMap((e) => [e.source, e.target]),
    )
    const type = /variabl/u.test(words(questionText)) ? 'variable' : 'device'
    evidence = nodes
      .filter((n) => !n.missing && n.type === type && !referenced.has(n.key))
      .map((n) => reference(n, t('Ingen direkt Flow-referens hittades.', 'No direct Flow reference found.')))
    summary =
      type === 'device'
        ? t('Enheter utan kända Flow-kopplingar', 'Devices without known Flow links')
        : t('Variabler utan kända Flow-kopplingar', 'Variables without known Flow links')
    caveat +=
      ' ' +
      t(
        'Appar och externa system kan fortfarande använda dem.',
        'Apps and external systems may still use these resources.',
      )
  } else if (intent === 'conflict') {
    const conflicts = findings.filter(
      (f) =>
        f.kind === 'conflict' &&
        (!chosen.size ||
          [...chosen].some(
            (key) =>
              f.flows.some((id) => key === 'flow:' + id) || f.devices.some((id) => key === 'device:' + id),
          )),
    )
    summary = t('Möjliga styrkonflikter', 'Potential control conflicts') + scope
    caveat = t(
      'Statisk analys. Villkor kan överlappa men samtidig körning är inte bekräftad.',
      'Static analysis. Conditions may overlap. Simultaneous execution is unverified.',
    )
    evidence = conflicts.map((f) => ({
      title: f.title,
      detail: [f.id, ...f.flows.map((id) => lookup.get('flow:' + id)?.name), f.suggestion].join(' · '),
      page: 'analyzer',
      focus: f.id,
    }))
  } else if (intent === 'health') {
    summary =
      t('Rapporterad frånkoppling eller låg batterinivå', 'Reported unavailability or low battery') + scope
    for (const d of inventory.devices) {
      if (chosen.size && !chosen.has('device:' + d.id)) continue
      const c = d.capabilities.measure_battery
      const ref = { title: d.name, page: 'devices' as const, focus: d.id }
      if (d.available === false) evidence.push({ ...ref, detail: t('Otillgänglig', 'Unavailable') })
      if (typeof c?.value === 'number' && c.value < 20)
        evidence.push({ ...ref, detail: t('Batteri', 'Battery') + ' · ' + c.value + '%', at: c.updatedAt })
    }
    caveat = t(
      'Gränsen 20 % är en tumregel. Saknade mätningar och sensordrift utvärderas inte.',
      '20% is a heuristic threshold. Missing readings and sensor drift are not evaluated.',
    )
  } else if (intent === 'history') {
    const time = questionText.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/)?.[0]
    const zoneIds = new Set(selected.filter((n) => n.type === 'zone').map((n) => n.id))
    const ids = new Set(inventory.devices.filter((d) => zoneIds.has(d.zone ?? '')).map((d) => d.id))
    const recent = events.slice(0, 500)
    const matching = recent.filter(
      (e) =>
        (!time || hhmm.format(e.at) === time) &&
        (!chosen.size || chosen.has(e.kind + ':' + e.id) || (e.kind === 'device' && ids.has(e.id))),
    )
    summary = t('Matchande händelser', 'Matching events') + scope + (time ? ' · ' + time : '')
    caveat =
      t(
        'Orsak okänd. Flows nedan är möjliga styrenheter enligt aktuell konfiguration. Manuell styrning är också möjlig.',
        'Cause unknown. Flows below are possible controllers in the current configuration. Manual control is also possible.',
      ) +
      ' ' +
      t('Granskade senaste', 'Reviewed latest') +
      ' ' +
      recent.length +
      ' ' +
      t('händelser.', 'events.')
    for (const e of matching.slice(0, 12)) {
      const value =
        ['onoff', 'dim', 'measure_temperature', 'measure_power', 'measure_luminance'].includes(e.key) &&
        ['number', 'boolean'].includes(typeof e.value)
          ? ' · ' + String(e.value)
          : ''
      evidence.push({
        title: '#' + e.seq + ' · ' + e.name,
        detail: e.key + value + ' · ' + e.source + ' · ' + e.quality,
        at: e.at,
        page: 'machine',
        focus: String(e.at),
      })
    }
    const keys = new Set([...chosen, ...matching.map((e) => e.kind + ':' + e.id)])
    const controls = new Set(
      edges.filter((e) => e.type === 'controls' && keys.has(e.target)).map((e) => e.source),
    )
    for (const f of flows)
      if (f.enabled && controls.has('flow:' + f.id))
        evidence.push(reference(lookup.get('flow:' + f.id)!, t('Möjlig styrning', 'Possible controller')))
    summary += ' (' + matching.length + ')'
    if (!matching.length)
      caveat =
        t('Ingen matchande observation i urvalet. ', 'No matching observation in the sample. ') + caveat
  } else if (intent === 'impact' && chosen.size) {
    summary = t('Möjlig följdpåverkan', 'Potential downstream impact') + scope
    const downstream = new Map<string, number>()
    for (const source of chosen)
      for (const [key, distance] of impact(edges, source)) {
        if (distance && !chosen.has(key))
          downstream.set(key, Math.min(distance, downstream.get(key) ?? Infinity))
      }
    for (const [key, steps] of downstream) {
      const node = lookup.get(key)
      if (node && !node.missing)
        evidence.push(reference(node, steps + ' ' + t('steg i beroendegrafen', 'dependency steps')))
    }
    caveat = t(
      'Strukturella samband. Villkor och reservrutiner kan bryta kedjan. Inga enheter ändrades.',
      'Structural links. Conditions and fallback logic can break the chain. No devices changed.',
    )
  } else if (intent === 'scenario') {
    summary = t('Förslag till isolerat test', 'Suggested isolated test') + scope
    const lux = selectedFlows.some((f) => f.cards.some((c) => c.operation.includes('luminance')))
    if (lux || (!selectedFlows.length && /(lux|hysteres)/.test(words(questionText)))) {
      evidence.push({
        title: t('Jämför ljuströsklar', 'Compare illuminance thresholds'),
        page: 'simulation',
        detail: t(
          'Antagande för testet. Jämför 40/100 och 40/80 lux med 5 respektive 15 minuters väntan. Kontrollera antal växlingar och mörker med släckt ljus.',
          'Test assumption. Compare 40/100 and 40/80 lux with 5 and 15 minute delays. Check switching counts and dark time with lights off.',
        ),
      })
    } else if (selectedFlows.length) {
      evidence.push({
        title: t('Pröva en virtuell kopia', 'Try a virtual copy'),
        page: 'simulation',
        detail: t(
          'Kör samma indata två gånger. Ändra ett villkor i kopian och jämför exekveringsspåren.',
          'Replay identical input twice. Change one condition on the copy and compare the traces.',
        ),
      })
    }
    for (const f of selectedFlows)
      evidence.push(
        reference(
          lookup.get('flow:' + f.id)!,
          f.cards.length + ' ' + t('kort i aktuell konfiguration', 'cards in current configuration'),
        ),
      )
    caveat = t(
      'Förslaget är oprövat. Kontrollera kortstöd och mätluckor i simuleringslabbet.',
      'Untested proposal. Check card support and measurement gaps in Simulation Lab.',
    )
  } else if (chosen.size) {
    summary = t('Direkta kopplingar', 'Direct links') + scope
    const verbs = {
      triggers: t('utlöser', 'triggers'),
      controls: t('styr', 'controls'),
      reads: t('läses av', 'read by'),
      writes: t('skriver', 'writes'),
      references: t('koppling', 'link'),
      depends: t('beroende', 'dependency'),
      enables: t('aktiverar', 'enables'),
      disables: t('inaktiverar', 'disables'),
    }
    for (const e of edges) {
      if (!chosen.has(e.source) && !chosen.has(e.target)) continue
      const from = lookup.get(e.source)!,
        to = lookup.get(e.target)!
      const node = chosen.has(e.source) ? to : from
      if (node.missing) continue
      evidence.push(
        reference(node, [from.name, verbs[e.type], to.name, e.card ? '· ' + e.card : ''].join(' ')),
      )
    }
  }
  if (!summary) {
    summary = t(
      'Ange ett fullständigt resursnamn eller en Flow-kod.',
      'Include a full resource name or Flow code.',
    )
    caveat = t(
      'Du kan också söka efter konflikter, enheter utan referenser eller batteriproblem.',
      'You can also look for conflicts, unreferenced devices or battery issues.',
    )
  }
  const result: AssistantResult = {
    summary,
    caveat,
    total: evidence.length,
    evidence: evidence.slice(0, 40),
    modelStatus: 'disabled',
  }
  if (model) {
    try {
      result.interpretation = await new Ollama(model).suggest({ intent, matches: evidence.length, language })
      result.modelStatus = 'generated'
    } catch {
      result.modelStatus = 'unavailable'
    }
  }
  return result
}

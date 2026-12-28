import { useEffect, useState } from 'react'
import {
  Bookmark,
  Pause,
  Play,
  ArrowLeft,
  ArrowRight,
  Lightbulb,
  Activity,
  Thermometer,
  Zap,
  Users,
  ChevronRight,
  Map as MapIcon,
  AlertTriangle,
  Radio,
  Braces,
  Workflow,
  Droplet,
  Download,
} from 'lucide-react'
import type {
  Device,
  Variable,
  LabEvent,
  Sample,
  Incident,
  StateSnapshot,
  Inventory,
  Value,
  Translate,
} from '../../packages/domain/index.js'
import { HOUR } from '../../packages/domain/index.js'
import {
  useData,
  useLab,
  stamp,
  clock,
  fieldTime,
  fromField,
  State,
  Dialog,
  Empty,
  download,
  csv,
  display,
} from './shared.js'
import { analyze } from '../../packages/flows/index.js'
import Coverage from './Coverage.js'
import IncidentComparison from './IncidentComparison.js'
import { Chart } from './Chart.js'
function val(v: Value | undefined, t: Translate, key: string) {
  if (typeof v === 'boolean')
    return key === 'alarm_motion'
      ? v
        ? t('Rörelse', 'Motion')
        : t('Stillhet', 'Still')
      : v
        ? t('På', 'On')
        : t('Av', 'Off')
  const units: Record<string, string> = {
    measure_temperature: '°C',
    measure_power: 'W',
    measure_humidity: '%',
    measure_luminance: 'lx',
    measure_battery: '%',
  }
  return display(v, units[key] ?? (key.startsWith('measure_current') ? 'A' : ''))
}
export function EventRows({ rows, compact = false }: { rows: LabEvent[]; compact?: boolean }) {
  const { t, go, post } = useLab()
  const [selected, set] = useState<LabEvent>()
  const current = rows.find((e) => e.seq === selected?.seq) ?? selected
  if (!rows.length) return <Empty />
  const detail = (e: LabEvent) => (
    <Dialog title={e.name} close={() => set(undefined)}>
      <div className="details">
        {Object.entries({
          ID: e.seq,
          [t('Tid', 'Time')]: stamp(e.at),
          [t('Källa', 'Source')]: e.source,
          [t('Kvalitet', 'Quality')]: e.quality,
          [t('Zon', 'Zone')]: e.zone,
          [t('Fält', 'Field')]: e.key,
          [t('Tidigare', 'Previous')]: display(e.previous),
          [t('Nytt', 'New')]: display(e.value),
          Flow: e.flowId ?? t('Orsak okänd', 'Cause unknown'),
          [t('Korrelation', 'Correlation')]: e.correlation,
        }).map(([k, v]) => (
          <div key={k}>
            {k}
            <b>{v ?? '—'}</b>
          </div>
        ))}
      </div>
      <div className="row">
        <button className="btn" onClick={() => void post('bookmark', { seq: e.seq, value: !e.bookmarked })}>
          <Bookmark fill={e.bookmarked ? 'currentColor' : 'none'} />
          {t('Bokmärke', 'Bookmark')}
        </button>
        <button
          className="btn"
          onClick={() => {
            set(undefined)
            go('timeline', e.id)
          }}
        >
          {t('Samma källa', 'Same source')}
        </button>
        <button
          className="btn"
          onClick={() => {
            set(undefined)
            go('machine', String(e.at))
          }}
        >
          {t('Visa tidpunkt', 'Inspect time')}
        </button>
      </div>
    </Dialog>
  )
  return (
    <>
      {rows.map((e) => {
        const [Icon, color] =
          e.kind === 'variable'
            ? ([Braces, 'purple'] as const)
            : e.kind === 'flow'
              ? ([Workflow, 'purple'] as const)
              : e.key === 'onoff'
                ? ([Lightbulb, 'amber'] as const)
                : e.key === 'alarm_motion'
                  ? ([Users, 'green'] as const)
                  : e.key === 'measure_temperature'
                    ? ([Thermometer, 'red'] as const)
                    : e.key === 'measure_humidity'
                      ? ([Droplet, 'blue'] as const)
                      : e.key === 'measure_power'
                        ? ([Zap, 'blue'] as const)
                        : ([Activity, 'blue'] as const)
        return (
          <button
            className="event"
            key={e.seq}
            onClick={() => set(e)}
            title={stamp(e.at) + ' · ' + e.source + ' · ' + e.quality}
          >
            <span className={'badge ' + color}>
              <Icon />
            </span>
            <span>
              {e.name}
              {!compact && (
                <small>
                  {' '}
                  · {e.key} · {e.source}
                </small>
              )}
            </span>
            {e.bookmarked && <Bookmark className="amber" />}
            <small>{!compact && display(e.previous) + ' → '}</small>
            <b
              style={{ maxWidth: '30%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {val(e.value, t, e.key)}
            </b>
            <time>{compact ? clock(e.at) : stamp(e.at)}</time>
          </button>
        )
      })}
      {current && detail(current)}
    </>
  )
}
export function Events({ live }: { live: boolean }) {
  const { t, focus, go } = useLab()
  const [paused, pause] = useState(0),
    [q, set] = useState(''),
    [group, groupBy] = useState(false),
    [kind, filter] = useState(''),
    [book, mark] = useState(false),
    [offset, page] = useState(0)
  const [from, start] = useState(''),
    [to, end] = useState('')
  useEffect(() => page(0), [q, kind, focus, book, from, to])
  const params = new URLSearchParams({
    q,
    kind,
    id: focus ?? '',
    bookmark: book ? '1' : '0',
    limit: '51',
    offset: String(offset),
  })
  if (paused || to) params.set('to', String(paused || fromField(to)))
  if (from) params.set('from', String(fromField(from)))
  const result = useData<LabEvent[]>('events?' + params)
  const rows = result.data?.slice(0, 50) ?? []
  const groups = group ? Object.entries(Object.groupBy(rows, (e) => e.name)) : []
  return (
    <div className="stack">
      <div className="row">
        <input
          type="search"
          value={q}
          placeholder={t('Sök händelser', 'Search events')}
          onChange={(e) => set(e.target.value)}
        />
        <select aria-label={t('Typ', 'Type')} value={kind} onChange={(e) => filter(e.target.value)}>
          <option value="">{t('Alla typer', 'All types')}</option>
          {['device', 'variable', 'flow', 'zone', 'system'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button className="btn" onClick={() => pause(paused ? 0 : Date.now())}>
          {paused ? <Play /> : <Pause />}
          {paused ? t('Fortsätt', 'Resume') : t('Pausa', 'Pause')}
        </button>
        <label>
          <input type="checkbox" checked={book} onChange={() => mark(!book)} />
          {t('Bokmärken', 'Bookmarks')}
        </label>
        <label>
          <input type="checkbox" checked={group} onChange={() => groupBy(!group)} />
          {t('Gruppera', 'Group')}
        </label>
        {focus && (
          <button className="btn" onClick={() => go(live ? 'monitor' : 'timeline')}>
            {focus} ×
          </button>
        )}
        <button className="btn end" disabled={!rows.length} onClick={() => download('events.csv', csv(rows))}>
          <Download />
          CSV
        </button>
        <button className="btn" disabled={!rows.length} onClick={() => download('events.json', rows)}>
          JSON
        </button>
      </div>
      {!live && (
        <div className="row">
          {t('Från', 'From')}
          <input type="datetime-local" value={from} onChange={(e) => start(e.target.value)} />
          {t('Till', 'Until')}
          <input type="datetime-local" value={to} onChange={(e) => end(e.target.value)} /> Europe/Stockholm
        </div>
      )}
      <small>
        {t(
          'Export gäller aktuell sida. Tidsmässiga samband bevisar inte orsak.',
          'Exports cover the current page. Timing does not prove causation.',
        )}
      </small>
      <section className="panel">
        <State query={result} empty={!rows.length}>
          {group ? (
            groups.map(([name, items]) => (
              <details key={name}>
                <summary className="pad">
                  {name} · {items?.length}
                </summary>
                <EventRows rows={items ?? []} />
              </details>
            ))
          ) : (
            <EventRows rows={rows} />
          )}
        </State>
      </section>
      <div className="row">
        <button className="btn" disabled={!offset} onClick={() => page(offset - 50)}>
          <ArrowLeft />
        </button>
        {offset + 1}–{offset + rows.length}
        <button
          className="btn"
          disabled={(result.data?.length ?? 0) < 51}
          onClick={() => {
            if (!paused && !to) pause(Date.now())
            page(offset + 50)
          }}
        >
          <ArrowRight />
        </button>
      </div>
    </div>
  )
}
function Inspection({ device }: { device: Device }) {
  const { mode, t } = useLab()
  const [key, set] = useState('')
  const query = useData<{ status: string; samples: Sample[] }>(
    'insights?' + new URLSearchParams({ id: device.id, key }),
    !!key,
  )
  return (
    <>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{t('Egenskap', 'Capability')}</th>
              <th>{t('Värde', 'Value')}</th>
              <th>{t('Uppdaterad', 'Updated')}</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(device.capabilities).map((c) => (
              <tr key={c.id}>
                <td>
                  {c.id}
                  {mode === 'live' && (
                    <button className="link" onClick={() => set(c.id)}>
                      {' '}
                      Insights
                    </button>
                  )}
                </td>
                <td>{display(c.value, c.unit)}</td>
                <td>{stamp(c.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {key && (
        <State query={query}>
          <h3>
            Homey Insights · {key} · {query.data?.status}
          </h3>
          <p>
            {t(
              'Aggregerade mätvärden, separata från lokal historik.',
              'Aggregated measurements, separate from local history.',
            )}
          </p>
          <Chart samples={query.data?.samples ?? []} unit={device.capabilities[key]?.unit ?? ''} />
        </State>
      )}
    </>
  )
}
export function Registry({ devices }: { devices: boolean }) {
  const { inventory, t, focus, go, lastSync, mode } = useLab()
  const [search, find] = useState(''),
    [zone, set] = useState(''),
    [offline, only] = useState(false)
  const all: (Device | Variable)[] = devices ? inventory.devices : inventory.variables
  const zoneName = (d: Device) => inventory.zones.find((z) => z.id === d.zone)?.name
  const filtered = all.filter(
    (r) =>
      (r.name + r.id).toLowerCase().includes(search.toLowerCase()) &&
      (!('class' in r) || ((!zone || r.zone === zone) && (!offline || r.available === false))),
  )
  const selected = all.find((r) => r.id === focus)
  const open = (id?: string) => go(devices ? 'devices' : 'variables', id)
  return (
    <div className="stack">
      <div className="row">
        <input
          type="search"
          placeholder={t('Sök namn eller ID', 'Search name or ID')}
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {devices && (
          <>
            <select value={zone} onChange={(e) => set(e.target.value)}>
              <option value="">{t('Alla zoner', 'All zones')}</option>
              {inventory.zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={offline} onChange={() => only(!offline)} />
              {t('Otillgängliga', 'Unavailable')}
            </label>
          </>
        )}
        <small className="end">
          {filtered.length} / {all.length} · {mode} · {stamp(lastSync)}
        </small>
      </div>
      <div className="panel scroll">
        {!filtered.length ? (
          <Empty />
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('Namn', 'Name')}</th>
                <th>{t('Typ', 'Type')}</th>
                <th>{devices ? t('Zon', 'Zone') : t('Värde', 'Value')}</th>
                <th>{devices ? 'Status' : 'ID'}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id} className="selectable" onClick={() => open(r.id)}>
                  <td>
                    <button>{r.name}</button>
                  </td>
                  {'class' in r ? (
                    <>
                      <td>{r.class}</td>
                      <td>{zoneName(r) ?? '—'}</td>
                      <td>
                        {r.available == null ? (
                          '—'
                        ) : r.available ? (
                          <span className="green">{t('Tillgänglig', 'Available')}</span>
                        ) : (
                          <span className="amber">{t('Otillgänglig', 'Unavailable')}</span>
                        )}
                      </td>
                    </>
                  ) : (
                    <>
                      <td>{r.type}</td>
                      <td>{display(r.value)}</td>
                      <td className="mono">{r.id}</td>
                    </>
                  )}
                  <td>
                    <ChevronRight />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {selected && (
        <Dialog title={selected.name} close={() => open()}>
          <code>
            {selected.id} · {mode}
          </code>
          {'class' in selected ? <Inspection device={selected} /> : <h2>{display(selected.value)}</h2>}
          <div className="row">
            <button className="btn" onClick={() => go('dependencies', selected.id)}>
              {t('Beroenden', 'Dependencies')}
            </button>
            <button className="btn" onClick={() => go('timeline', selected.id)}>
              {t('Händelser', 'Events')}
            </button>
          </div>
          <details>
            <summary>JSON</summary>
            <pre>{JSON.stringify(selected.raw, null, 2)}</pre>
          </details>
        </Dialog>
      )}
    </div>
  )
}
function flatten(inv?: Inventory) {
  const rows = new Map<string, { name: string; key: string; value: Value; at?: number }>()
  if (!inv) return rows
  for (const d of inv.devices) {
    for (const c of Object.values(d.capabilities))
      rows.set('device:' + d.id + ':' + c.id, { ...c, name: d.name, key: c.id, at: c.updatedAt })
    rows.set('available:' + d.id, { name: d.name, key: 'available', value: d.available })
  }
  for (const v of inv.variables) rows.set('variable:' + v.id, { name: v.name, key: 'value', value: v.value })
  return rows
}
export function Replay() {
  const { t, go, first, updated, mode, focus } = useLab()
  const [at, seek] = useState(Number(focus) || updated),
    [other, compare] = useState(0),
    [speed, rate] = useState(60),
    [playing, play] = useState(false),
    [q, filter] = useState('')
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (focus && Number.isFinite(Number(focus))) seek(Number(focus))
  }, [focus])
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => seek((v) => Math.min(updated, v + speed * 1000)), 1000)
    return () => clearInterval(timer)
  }, [playing, speed, updated])
  useEffect(() => {
    if (at >= updated) play(false)
  }, [at, updated])
  const state = useData<StateSnapshot | null>('state?at=' + at),
    prior = useData<StateSnapshot | null>('state?at=' + other, !!other)
  const sequence = useData<LabEvent[]>('events?limit=8&to=' + at)
  const before = flatten(prior.data?.inventory)
  const rows = [...flatten(state.data?.inventory)].filter(
    ([k, d]) =>
      (d.name + d.key).toLowerCase().includes(q.toLowerCase()) &&
      (!other || before.get(k)?.value !== d.value),
  )
  if (!first) return <Empty />
  const field = (value: number, set: (n: number) => void) => (
    <input
      type="datetime-local"
      step="1"
      value={value ? fieldTime(value) : ''}
      onChange={(e) => {
        const n = fromField(e.target.value, late)
        if (isFinite(n)) set(n)
      }}
    />
  )
  return (
    <div className="stack">
      <section className="panel pad stack">
        <div className="row">
          {field(at, seek)}
          <small>Europe/Stockholm</small>
          <label>
            <input type="checkbox" checked={late} onChange={() => setLate(!late)} />
            {t('Senare timme vid vintertid', 'Later hour at DST fallback')}
          </label>
          <button className="btn end" onClick={() => go('twin', String(at))}>
            <MapIcon />
            {t('Planritning', 'Floor plan')}
          </button>
        </div>
        <Coverage first={first} updated={updated} seek={seek} />
        <input
          aria-label="Timeline"
          type="range"
          min={first}
          max={updated}
          step={1000}
          value={at}
          onChange={(e) => seek(+e.target.value)}
        />
        <div className="row">
          <button className="btn" aria-label="Previous" onClick={() => seek(Math.max(first, at - 60000))}>
            <ArrowLeft />1 min
          </button>
          <button
            className="btn primary"
            aria-label="Play"
            onClick={() => {
              if (at >= updated) seek(first)
              play(!playing)
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button className="btn" onClick={() => seek(Math.min(updated, at + 60000))}>
            1 min
            <ArrowRight />
          </button>
          <select value={speed} onChange={(e) => rate(+e.target.value)}>
            {[1, 10, 60, 600, 3600].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          <label className="end">
            <input type="checkbox" checked={!!other} onChange={() => compare(other ? 0 : at - 24 * HOUR)} />
            {t('Jämför', 'Compare')}
          </label>
          {!!other && field(other, compare)}
        </div>
        <small>
          {t(
            'Senaste kända värden. Luckor mellan observationer är okända.',
            'Last known values. Intervals between readings are unknown.',
          )}{' '}
          {stamp(first)} → {stamp(updated)}
        </small>
      </section>
      <State query={state} empty={!state.data || at > updated || at < first}>
        <div className="split">
          <div className="stack">
            <h2>{t('Tidigare händelser', 'Preceding events')}</h2>
            <section className="panel">
              <EventRows rows={sequence.data ?? []} compact />
            </section>
          </div>
          <div className="panel pad stack">
            <h2>
              {t('Historisk konfiguration', 'Historical configuration')} #{state.data?.version}
            </h2>
            <small>{stamp(state.data?.at)}</small>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value)
                  download(
                    'flow.json',
                    state.data?.inventory.flows.find((f) => f.id === e.target.value),
                  )
                e.target.value = ''
              }}
            >
              <option value="">{t('Hämta historisk Flow', 'Download historical Flow')}</option>
              {state.data?.inventory.flows.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <button className="btn" onClick={() => go('versions', String(state.data?.version))}>
              {t('Jämför versioner', 'Compare versions')}
            </button>
            {at - (state.data?.at ?? 0) > (mode === 'demo' ? HOUR + 60000 : 360000) && (
              <span className="amber">{t('Möjlig insamlingslucka', 'Possible collection gap')}</span>
            )}
          </div>
        </div>
        <input
          placeholder={t('Filtrera tillstånd', 'Filter state')}
          value={q}
          onChange={(e) => filter(e.target.value)}
        />
        {other && (!prior.data || other > updated || other < first) ? (
          <Empty>{t('Jämförelsedata saknas', 'No comparison data')}</Empty>
        ) : (
          <div className="panel scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('Källa', 'Source')}</th>
                  <th>{t('Fält', 'Field')}</th>
                  <th>{stamp(at)}</th>
                  {!!other && <th>{stamp(other)}</th>}
                  <th>{t('Kvalitet · senast känd', 'Quality · last known')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([k, d]) => (
                  <tr key={k}>
                    <td>{d.name}</td>
                    <td>{d.key}</td>
                    <td>{display(d.value)}</td>
                    {!!other && <td>{display(before.get(k)?.value)}</td>}
                    <td>
                      {d.value == null ? 'unknown' : mode === 'demo' ? 'synthetic' : 'observed'} ·{' '}
                      {stamp(d.at ?? state.data?.at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <Empty />}
          </div>
        )}
      </State>
    </div>
  )
}
export function Incidents() {
  const { post, t } = useLab()
  const all = useData<Incident[]>('incidents')
  const [seq, select] = useState(0),
    [before, setBefore] = useState(30),
    [after, setAfter] = useState(10)
  const current = all.data?.find((i) => i.seq === seq) ?? all.data?.[0]
  return (
    <div className="stack">
      <section className="panel row pad">
        <label>
          {t('Minuter före', 'Minutes before')}{' '}
          <input
            style={{ width: 80 }}
            type="number"
            min={0}
            max={1440}
            value={before}
            onChange={(e) => setBefore(+e.target.value)}
          />
        </label>
        <label>
          {t('Minuter efter', 'Minutes after')}{' '}
          <input
            style={{ width: 80 }}
            type="number"
            min={0}
            max={1440}
            value={after}
            onChange={(e) => setAfter(+e.target.value)}
          />
        </label>
        <button
          className="btn red end"
          onClick={async () => {
            if (await post('incidents', { before, after })) select(0)
          }}
        >
          <AlertTriangle />
          {t('Något gick fel', 'Something went wrong')}
        </button>
      </section>
      <State query={all} empty={!current}>
        {current && (
          <>
            <select value={current.seq} onChange={(e) => select(+e.target.value)}>
              {all.data?.map((i) => (
                <option key={i.seq} value={i.seq}>
                  #{i.seq} · {stamp(i.at)} · {i.note.slice(0, 60)}
                </option>
              ))}
            </select>
            <IncidentComparison current={current} all={all.data ?? []} />
            <Report key={current.seq} incident={current} />
          </>
        )}
      </State>
    </div>
  )
}
function Report({ incident: i }: { incident: Incident }) {
  const { t, post, go } = useLab()
  const events = useData<LabEvent[]>('events?from=' + i.start + '&to=' + i.end + '&limit=5000')
  const state = useData<StateSnapshot | null>('state?at=' + i.at)
  const [note, set] = useState(i.note)
  const rows = (events.data ?? []).slice().reverse()
  const edges = state.data ? analyze(state.data.inventory).edges : []
  const ids = new Set(rows.filter((e) => e.value !== e.previous).map((e) => e.kind + ':' + e.id))
  const candidates = state.data?.inventory.flows
    .filter((f) => f.enabled)
    .map((f) => ({
      name: f.name,
      matches: edges.filter((e) => e.type === 'controls' && e.source === 'flow:' + f.id && ids.has(e.target))
        .length,
    }))
    .filter((f) => f.matches)
    .sort((a, b) => b.matches - a.matches)
  return (
    <>
      <div className="panel stack pad">
        <div className="row">
          <h2>
            {stamp(i.start)} → {stamp(i.end)}
            {Date.now() < i.end && (
              <small className="blue"> · {t('Insamling pågår', 'Window still open')}</small>
            )}
          </h2>
          <button className="btn end" onClick={() => go('machine', String(i.at))}>
            {t('Rekonstruera', 'Replay')}
          </button>
          <button
            className="btn"
            disabled={!events.data || state.isPending}
            onClick={() =>
              download('incident.json', {
                incident: { ...i, note },
                state: state.data,
                events: rows,
                possibleControllers: candidates,
                truncated: rows.length === 5000,
              })
            }
          >
            JSON
          </button>
        </div>
        <textarea value={note} onChange={(e) => set(e.target.value)} />
        <button className="btn" onClick={() => post('incidents', { seq: i.seq, note })}>
          {t('Spara anteckning', 'Save note')}
        </button>
        <p>
          {t(
            'Möjliga Flows efter antal styrkopplingar. Manuell styrning eller externa system är också möjliga. Orsak okänd.',
            'Possible Flows by matching control links. Manual actions or external systems are also possible. Cause unknown.',
          )}
        </p>
        <div>
          {candidates
            ?.slice(0, 8)
            .map((f) => f.name + ' (' + f.matches + ')')
            .join(' · ') || '—'}
        </div>
      </div>
      {rows.length === 5000 && (
        <small>{t('Visar de senaste 5 000 händelserna', 'Showing latest 5,000 events')}</small>
      )}
      <section className="panel">
        <State query={events}>
          <EventRows rows={rows} />
        </State>
      </section>
    </>
  )
}

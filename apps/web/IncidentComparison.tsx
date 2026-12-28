import { useState } from 'react'
import type { Incident, LabEvent, StateSnapshot } from '../../packages/domain/index.js'
import { compareIncidents } from '../../packages/incidents/index.js'
import { useData, useLab, State, display, stamp, download } from './shared.js'

export default function IncidentComparison({ current, all }: { current: Incident; all: Incident[] }) {
  const { t } = useLab()
  const [selected, set] = useState(0)
  const choices = all.filter((i) => i.seq !== current.seq)
  const other = choices.find((i) => i.seq === selected)
  if (!choices.length)
    return (
      <small>
        {t('Spara ytterligare en incident för att jämföra.', 'Save another incident to compare.')}
      </small>
    )
  return (
    <section className="panel pad stack">
      <label className="row">
        {t('Jämför med', 'Compare with')}
        <select value={other?.seq ?? 0} onChange={(e) => set(+e.target.value)}>
          <option value="0">{t('Välj incident', 'Choose incident')}</option>
          {choices.map((i) => (
            <option key={i.seq} value={i.seq}>
              #{i.seq} · {stamp(i.at)} · {i.note.slice(0, 40)}
            </option>
          ))}
        </select>
      </label>
      {other && <Comparison a={current} b={other} key={current.seq + '-' + other.seq} />}
    </section>
  )
}

function useWindow(i: Incident) {
  const events = useData<LabEvent[]>('events?from=' + i.start + '&to=' + i.end + '&limit=5000')
  const state = useData<StateSnapshot | null>('state?at=' + i.at)
  return { events, state }
}

function Comparison({ a, b }: { a: Incident; b: Incident }) {
  const { t, mode } = useLab()
  const x = useWindow(a),
    y = useWindow(b)
  const [q, set] = useState('')
  const [changes, only] = useState(false)
  const pending = [x.events, y.events, x.state, y.state].find((r) => r.isError || r.isPending)
  if (pending) return <State query={pending} />
  const rows = compareIncidents(
    x.state.data ?? null,
    x.events.data ?? [],
    y.state.data ?? null,
    y.events.data ?? [],
  )
  const filtered = rows.filter(
    (r) =>
      (!changes || r.different) &&
      [r.first?.name, r.second?.name, r.first?.key ?? r.second?.key]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase()),
  )
  const limited = x.events.data?.length === 5000 || y.events.data?.length === 5000
  return (
    <>
      <div className="split">
        {[a, b].map((i, n) => {
          const { events, state } = n === 0 ? x : y
          return (
            <div key={i.seq}>
              <h3>
                #{i.seq} · {stamp(i.at)} · {mode}
              </h3>
              <p>
                {stamp(i.start)} → {stamp(i.end)}
              </p>
              <small>
                {events.data?.length} {t('poster', 'records')} ·{' '}
                {state.data
                  ? 'v' + state.data.version + ' · ' + t('Basbild', 'Checkpoint') + ' ' + stamp(state.data.at)
                  : t('Tillstånd saknas', 'No state')}
              </small>
            </div>
          )
        })}
      </div>
      <p>
        {t(
          'Senast kända värden vid respektive incident. Under värdet visas antal poster och antal kända värdebyten i hela tidsfönstret. Streck betyder okänt. Olika långa fönster och mätluckor påverkar antalen. Samband visar inte orsak.',
          'Last known values at each incident. Counts below each value show records and known changes over the entire window. A dash means unknown. Window length and gaps affect counts. Associations cannot prove causality.',
        )}
      </p>
      {limited && (
        <small className="amber">
          {t(
            'Högst 5 000 senaste poster per tidsfönster.',
            'Limited to the latest 5,000 records per window.',
          )}
        </small>
      )}
      {Math.max(a.end, b.end) > Date.now() && (
        <small className="amber">{t('Insamling pågår fortfarande.', 'Collection still in progress.')}</small>
      )}
      <div className="row">
        <input
          type="search"
          value={q}
          placeholder={t('Sök namn eller fält', 'Search name or field')}
          onChange={(e) => set(e.target.value)}
        />
        <label>
          <input type="checkbox" checked={changes} onChange={(e) => only(e.target.checked)} />
          {t('Endast olika värden', 'Different values only')}
        </label>
        <button
          className="btn end"
          onClick={() => download('comparison.json', { mode, a, b, limited, rows })}
        >
          {t('Jämförelse', 'Comparison')} · JSON
        </button>
      </div>
      <div className="scroll" style={{ maxHeight: 340 }}>
        <table>
          <thead>
            <tr>
              <th>{t('Resurs', 'Resource')}</th>
              <th>#{a.seq}</th>
              <th>#{b.seq}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => (
              <tr key={row.id}>
                <td>
                  {[...new Set([row.first?.name, row.second?.name].filter(Boolean))].join(' / ')}
                  <br />
                  <small>{row.first?.key ?? row.second?.key}</small>
                </td>
                {[row.first, row.second].map((field, n) => (
                  <td key={n} className={row.different ? 'amber' : ''} title={stamp(field?.at)}>
                    {display(field?.value, field?.unit)}
                    <br />
                    <small>
                      {field?.records ?? 0} · {field?.transitions ?? 0}
                    </small>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && (
          <p>{t('Inga matchande skillnader eller händelser.', 'No matching differences or events.')}</p>
        )}
      </div>
    </>
  )
}

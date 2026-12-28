import { useMemo, useState } from 'react'
import { ArrowRight, ArrowRightLeft, Archive, Save } from 'lucide-react'
import { download, useLab, useData, stamp, State, Empty } from './shared.js'
import { archive, diff, changedFlows, type Config } from '../../packages/versions/index.js'
import type { ConfigurationSnapshot } from '../../packages/domain/index.js'
import type { FlowCard, FlowConnection } from '../../packages/flows/parser.js'
import './versions.css'

function Card({
  card,
  links,
  seq,
  added,
}: {
  card?: FlowCard
  links: FlowConnection[]
  seq: number
  added: boolean
}) {
  const { t } = useLab()
  return (
    <div className={'ver-side ' + (added ? 'ver-after' : 'ver-before')}>
      <div className="row">
        <small>#{seq}</small>
        <b>{card?.operation || card?.type || t('Saknas', 'Absent')}</b>
      </div>
      {card && (
        <>
          <code>{JSON.stringify(card.raw.args ?? {}, null, 2)}</code>
          {card.references.map((r, i) => (
            <div key={i}>
              <small>
                {r.type} · {r.relation}
              </small>{' '}
              <code>{r.id}</code>
            </div>
          ))}
          {card.tokens.map((token, i) => (
            <div key={i}>
              <small>Token</small> <code>{token}</code>
            </div>
          ))}
          {links.map((edge, i) => (
            <div key={i} className={added ? 'green' : 'red'}>
              {added ? '+' : '−'} {edge.branch} → {edge.target}
            </div>
          ))}
          <details>
            <summary>{t('Rådata', 'Raw card')}</summary>
            <code>{JSON.stringify(card.raw, null, 2)}</code>
          </details>
        </>
      )}
    </div>
  )
}

function Comparison({ a, b, from, to }: { a: Config; b: Config; from: number; to: number }) {
  const { t, mode } = useLab()
  const edits = useMemo(() => diff(a, b), [a, b])
  const flows = useMemo(() => changedFlows(a, b), [a, b])
  const [selected, choose] = useState('')
  const [limit, more] = useState(100)
  const flow = flows.find((f) => f.id === selected) ?? flows[0]
  const [error, setError] = useState(false)
  const versions = useData<ConfigurationSnapshot[]>('versions')
  const before = versions.data?.find((v) => v.seq === from)
  const after = versions.data?.find((v) => v.seq === to)
  function exportZip() {
    if (!before || !after) return
    setError(false)
    try {
      const bytes = archive(mode, before, after, a, b)
      const anchor = document.createElement('a')
      anchor.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
      anchor.download = 'homey-lab-' + mode + '-' + from + '-' + to + '.zip'
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000)
    } catch {
      setError(true)
    }
  }
  return (
    <>
      <div className="row">
        <h2>
          {t('Jämförelse', 'Comparison')} · {edits.length}
        </h2>
        <button className="btn end" onClick={() => download('config-' + to + '.json', b)}>
          JSON #{to}
        </button>
        <button className="btn" onClick={() => download('diff.json', edits)}>
          Diff
        </button>
        <button className="btn" disabled={!before || !after} onClick={exportZip}>
          <Archive /> ZIP
        </button>
      </div>
      {error && (
        <div className="red" role="alert">
          {t('Kunde inte skapa arkiv', 'Could not create archive')}
        </div>
      )}
      {flow && (
        <section className="panel pad stack">
          <div className="row">
            <h2>Advanced Flows · {flows.length}</h2>
            <select
              className="end"
              aria-label="Advanced Flow"
              value={flow.id}
              onChange={(e) => choose(e.target.value)}
            >
              {flows.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.cards.length}
                </option>
              ))}
            </select>
          </div>
          {flow.cards.map((c, i) => (
            <details className="ver-card" key={flow.id + '-' + c.id} open={i === 0}>
              <summary>
                <b className={!c.prior ? 'green' : !c.current ? 'red' : 'amber'}>
                  {!c.prior
                    ? t('Tillagd', 'Added')
                    : !c.current
                      ? t('Borttagen', 'Removed')
                      : t('Ändrad', 'Changed')}
                </b>{' '}
                · {c.current?.type ?? c.prior?.type} · <code>{c.id}</code>
              </summary>
              <div className="split">
                <Card card={c.prior} links={c.removed} added={false} seq={from} />
                <Card card={c.current} links={c.added} added={true} seq={to} />
              </div>
              {c.prior &&
                c.current &&
                c.edits.map((e, j) => (
                  <div className="ver-edit" key={j}>
                    <code>{e.path}</code>
                    <code className="red">{JSON.stringify(e.before) ?? '—'}</code>
                    <ArrowRight />
                    <code className="green">{JSON.stringify(e.after) ?? '—'}</code>
                  </div>
                ))}
            </details>
          ))}
        </section>
      )}
      <section className="panel scroll">
        {edits.length ? (
          <table>
            <thead>
              <tr>
                <th>{t('Sökväg', 'Path')}</th>
                <th>#{from}</th>
                <th>#{to}</th>
              </tr>
            </thead>
            <tbody>
              {edits.slice(0, limit).map((e, i) => (
                <tr key={i}>
                  <td>
                    <code>{e.path}</code>
                  </td>
                  <td className="red">
                    <code>{JSON.stringify(e.before) ?? '—'}</code>
                  </td>
                  <td className="green">
                    <code>{JSON.stringify(e.after) ?? '—'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>{t('Inga ändringar', 'No changes')}</Empty>
        )}
      </section>
      {edits.length > limit && (
        <button className="btn" onClick={() => more(limit + 100)}>
          {t('Visa fler', 'Show more')}
        </button>
      )}
    </>
  )
}

export default function Versions() {
  const { t, focus, post, lastSync } = useLab()
  const versions = useData<ConfigurationSnapshot[]>('versions')
  const [from, left] = useState(0),
    [to, right] = useState(Number(focus) || 0),
    [label, type] = useState('')
  const [saving, setSaving] = useState(false)
  const source = from || versions.data?.[1]?.seq || versions.data?.[0]?.seq || 0
  const target = to || versions.data?.[0]?.seq || 0
  const a = useData<Config | null>('config?seq=' + source, !!source),
    b = useData<Config | null>('config?seq=' + target, !!target)
  const select = (title: string, value: number, set: (x: number) => void) => (
    <select aria-label={title} value={value} onChange={(e) => set(+e.target.value)}>
      {!!value && !versions.data?.some((v) => v.seq === value) && <option value={value}>#{value}</option>}
      {versions.data?.map((v) => (
        <option key={v.seq} value={v.seq}>
          #{v.seq} · {stamp(v.at)} · {v.label}
        </option>
      ))}
    </select>
  )
  return (
    <div className="stack ver-root">
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault()
          setSaving(true)
          try {
            if (await post('versions', { label: label.trim() })) {
              type('')
              right(0)
            }
          } finally {
            setSaving(false)
          }
        }}
      >
        <input
          required
          maxLength={512}
          value={label}
          onChange={(e) => type(e.target.value)}
          placeholder={t('Namn eller kommentar', 'Name or comment')}
        />
        <button className="btn primary" disabled={!lastSync || saving || !label.trim()}>
          <Save />
          {t('Spara version', 'Save snapshot')}
        </button>
      </form>
      <p>
        {t(
          'Partiella konfigurationsbilder. Byt riktning för att granska en återgång. Återställning till Homey är inte tillgänglig.',
          'Partial configuration records. Swap directions to review a potential rollback. Restoring to Homey is unavailable.',
        )}
      </p>
      <State query={versions} empty={!versions.data?.length}>
        <div className="row ver-select">
          {select(t('Från', 'From'), source, left)}
          <button
            className="btn"
            title={t('Byt riktning', 'Swap direction')}
            onClick={() => {
              left(target)
              right(source)
            }}
          >
            <ArrowRightLeft />
          </button>
          {select(t('Till', 'To'), target, right)}
        </div>
        <State query={a} empty={!a.data}>
          <State query={b} empty={!b.data}>
            {a.data && b.data && (
              <Comparison key={source + '-' + target} a={a.data} b={b.data} from={source} to={target} />
            )}
          </State>
        </State>
        <h2>{t('Versionshistorik', 'Version history')}</h2>
        <div className="panel details">
          {versions.data?.map((v) => (
            <button key={v.seq} aria-pressed={v.seq === target} onClick={() => right(v.seq)}>
              #{v.seq} · {stamp(v.at)}
              <b>{v.label || t('Automatisk', 'Automatic')}</b>
            </button>
          ))}
        </div>
      </State>
    </div>
  )
}

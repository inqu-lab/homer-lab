import Assistant from './Assistant.js'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LogOut, Download, Printer, RefreshCw, ShieldCheck } from 'lucide-react'
import { api, download, csv, useLab, useData, stamp, State, Empty, number } from './shared.js'
import { analyze } from '../../packages/flows/index.js'
import type { ConfigurationSnapshot, Health, Translate } from '../../packages/domain/index.js'

import Versions from './Versions.js'
function Documentation() {
  const { inventory, settings, save, t, lastSync, mode, first, size } = useLab()
  const [notes, set] = useState(settings.notes)
  const versions = useData<ConfigurationSnapshot[]>('versions')
  const { flows, findings, edges } = analyze(inventory, t)
  const zone = (id?: string) => inventory.zones.find((z) => z.id === id)?.name ?? '—'
  const { devices, zones, variables, apps } = inventory
  const sections: [string, string[]][] = [
    [
      t('System', 'System'),
      [
        mode + ' · ' + stamp(lastSync),
        t(
          'Lokal insamling → SQLite → Fastify → Homey Lab',
          'Local collection → SQLite → Fastify → Homey Lab',
        ),
        stamp(first) + ' · ' + number(size) + ' ' + t('händelser', 'events'),
        t(
          'Ofullständig täckning är möjlig. Samband är statiska hypoteser.',
          'Coverage may be incomplete. Relationships are static hypotheses.',
        ),
      ],
    ],
    [t('Anteckningar', 'Notes'), [notes]],
    [t('Zoner', 'Zones'), zones.map((z) => zone(z.parent) + ' / ' + z.name)],
    [
      t('Enheter', 'Devices'),
      devices.map(
        (d) =>
          zone(d.zone) + ' · ' + d.name + ' · ' + d.class + ' · ' + Object.keys(d.capabilities).join(', '),
      ),
    ],
    [t('Appar', 'Applications'), apps.map((a) => a.name)],
    [t('Variabler', 'Variables'), variables.map((v) => v.name + ' · ' + v.type + ' · ' + v.id)],
    [
      'Flows',
      flows.map(
        (f) =>
          f.name +
          ' · ' +
          (f.enabled ? 'ON' : 'OFF') +
          ' · ' +
          f.cards.map((c) => c.operation + ' ' + JSON.stringify(c.raw.args ?? {})).join(' → '),
      ),
    ],
    [t('Beroenden', 'Dependencies'), edges.map((e) => e.source + ' ' + e.type + ' ' + e.target)],
    [t('Analys', 'Analysis'), findings.map((f) => f.title + ' · ' + f.evidence + ' · ' + f.suggestion)],
    [
      t('Versioner', 'Versions'),
      (versions.data ?? []).map((v) => '#' + v.seq + ' · ' + stamp(v.at) + ' ' + v.label),
    ],
  ]
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const markdown = sections
    .map(
      ([title, rows]) =>
        '## ' + title + '\n\n' + rows.map((s) => '- ' + escape(s).replace(/[\[\]!*_`]/g, '\\$&')).join('\n'),
    )
    .join('\n\n')
  return (
    <div className="stack">
      <div className="row">
        <button className="btn" onClick={() => download('homey-lab.md', markdown)}>
          <Download />
          Markdown
        </button>
        <button
          className="btn"
          onClick={() =>
            download(
              'homey-lab.html',
              '<!doctype html><meta charset="utf-8"><title>Homey Lab</title><pre style="white-space:pre-wrap">' +
                escape(markdown) +
                '</pre>',
            )
          }
        >
          HTML
        </button>
        <button
          className="btn"
          onClick={() =>
            download('homey-lab.json', {
              inventory,
              edges,
              findings,
              versions: versions.data,
              notes,
              mode,
              lastSync,
            })
          }
        >
          JSON
        </button>
        <button
          className="btn"
          onClick={() =>
            download(
              'homey-lab.csv',
              csv(sections.flatMap(([section, rows]) => rows.map((entry) => ({ section, entry })))),
            )
          }
        >
          CSV
        </button>
        <button
          className="btn"
          onClick={() => {
            const details = [...document.querySelectorAll('main details:not([open])')]
            details.forEach((d) => d.setAttribute('open', ''))
            window.addEventListener('afterprint', () => details.forEach((d) => d.removeAttribute('open')), {
              once: true,
            })
            window.print()
          }}
        >
          <Printer />
          PDF
        </button>
      </div>
      <textarea
        placeholder={t('Egna anteckningar', 'Your notes')}
        value={notes}
        onChange={(e) => set(e.target.value)}
      />
      <button className="btn" onClick={() => save({ notes })}>
        {t('Spara anteckningar', 'Save notes')}
      </button>
      {sections.map(([title, rows]) => (
        <details key={title} className="panel pad" open={title === 'System'}>
          <summary>
            {title} · {rows.length}
          </summary>
          <ul style={{ overflowWrap: 'anywhere' }}>
            {rows.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  )
}
function HealthView({ integrations }: { integrations: boolean }) {
  const { t, mode, lastSync, size, health } = useLab()
  const check = useData<{
    integrity: string
    memory: number
    uptime: number
    audit: { at: number; action: string }[]
  }>('health')
  const [testing, set] = useState(false)
  const client = useQueryClient()
  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-title">
          <ShieldCheck className="blue" />
          <h2>{mode === 'demo' ? t('Demo · simulerad källa', 'Demo · simulated source') : 'Homey Pro'}</h2>
          <button
            className="btn end"
            disabled={testing}
            onClick={async () => {
              set(true)
              try {
                await client.invalidateQueries({ queryKey: [mode] })
              } finally {
                set(false)
              }
            }}
          >
            <RefreshCw />
            {t('Uppdatera status', 'Refresh status')}
          </button>
        </div>
        <div className="details">
          <div>
            Status <b>{health.status}</b>
          </div>
          <div>
            {t('Senaste synkning', 'Last sync')}
            <b>{stamp(lastSync)}</b>
          </div>
          {Object.entries(health.permissions).map(([k, v]) => (
            <div key={k}>
              {k}
              <b>{v}</b>
            </div>
          ))}
        </div>
      </section>
      {integrations ? (
        <div className="panel stack pad">
          <h2>{t('Lokal anslutning', 'Local connection')}</h2>
          <p>
            {t(
              'Ange HOMEY_ADDRESS, HOMEY_TOKEN och LAB_PASSWORD i serverns .env-fil. Starta om och välj Homey Pro i miljömenyn. Behörigheter kontrolleras automatiskt. Ange aldrig nycklar här.',
              'Set HOMEY_ADDRESS, HOMEY_TOKEN and LAB_PASSWORD in the server .env file. Restart and select Homey Pro in the environment menu. Permissions are checked automatically. Never enter keys here.',
            )}
          </p>
          <small>
            {t(
              'FP2-koordinater, MQTT och externa AI-tjänster är inte tillgängliga.',
              'FP2 coordinates, MQTT and external AI services are unavailable.',
            )}
          </small>
        </div>
      ) : (
        <State query={check}>
          <section className="panel details">
            <div>
              SQLite<b>{check.data?.integrity}</b>
            </div>
            <div>
              {t('Minne', 'Memory')}
              <b>{number((check.data?.memory ?? 0) / 1048576)} MiB</b>
            </div>
            <div>
              {t('Händelser', 'Events')}
              <b>{number(size)}</b>
            </div>
            <div>
              {t('Drifttid', 'Uptime')}
              <b>{number(check.data?.uptime ?? 0)} s</b>
            </div>
          </section>
          <h2>{t('Administrationslogg', 'Audit log')}</h2>
          <section className="panel details">
            {!check.data?.audit.length && <Empty />}
            {check.data?.audit.map((entry, i) => (
              <div key={i}>
                {stamp(entry.at)}
                <b>{entry.action}</b>
              </div>
            ))}
          </section>
        </State>
      )}
    </div>
  )
}
export function Tools({
  page,
  language,
  locked,
}: {
  page: string
  language: (v: string) => void
  locked: boolean
}) {
  const { settings, save, t } = useLab()
  const [days, set] = useState(settings.retention)
  if (page === 'docs') return <Documentation />
  if (page === 'versions') return <Versions />
  if (page === 'health' || page === 'integrations')
    return <HealthView integrations={page === 'integrations'} />
  if (page === 'assistant') return <Assistant />
  return (
    <div className="panel stack pad">
      <h2>{t('Språk', 'Language')}</h2>
      <select value={t('sv', 'en')} onChange={(e) => language(e.target.value)}>
        <option value="sv">Svenska</option>
        <option value="en">English</option>
      </select>
      <p>Europe/Stockholm · 24 h · SEK · °C</p>
      <h2>{t('Lagring', 'Retention')}</h2>
      <p>
        {t(
          'Äldre händelser och tillstånd tas bort varje timme. Bokmärken och incidentfönster skyddas. Konfigurationsversioner sparas separat.',
          'Older events and state are pruned hourly. Bookmarks and incident windows are protected. Configuration versions are kept separately.',
        )}
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (
            days >= settings.retention ||
            confirm(
              t(
                'Förkorta lagringstiden? Äldre data tas bort permanent.',
                'Shorten retention? Older data will be permanently deleted.',
              ),
            )
          )
            save({ retention: days })
        }}
      >
        <input type="number" value={days} min={1} max={3650} onChange={(e) => set(+e.target.value)} />
        {t('dagar', 'days')}
        <button className="btn primary" disabled={days === settings.retention}>
          {t('Spara', 'Save')}
        </button>
      </form>
      {locked ? (
        <button
          className="btn"
          onClick={async () => {
            await api('/api/logout', {})
            location.reload()
          }}
        >
          <LogOut />
          {t('Logga ut', 'Sign out')}
        </button>
      ) : (
        <p>
          {t('Inloggning avstängd. Endast lokalt demoläge.', 'Authentication disabled. Local demo only.')}
        </p>
      )}
    </div>
  )
}

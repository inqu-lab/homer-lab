import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Cpu,
  Workflow,
  Braces,
  TriangleAlert,
  Zap,
  Thermometer,
  ArrowUpRight,
  ArrowRight,
  Sofa,
  CookingPot,
  BedDouble,
  DoorOpen,
  Laptop,
  Activity,
  ShieldCheck,
  Lightbulb,
  Radio,
  MoveUp,
  MoveDown,
  Expand,
  Minimize2,
  Droplet,
  House,
  BatteryWarning,
  Users,
  History,
} from 'lucide-react'
import { analyze } from '../../packages/flows/index.js'
import { HOUR, type Device, type Sample, type Translate } from '../../packages/domain/index.js'
import { useLab, number, display, stamp, clock, series, State, Dialog, Empty } from './shared.js'
import { Chart } from './Chart.js'
import { EventRows } from './History.js'

function widgets(t: Translate) {
  return {
    stats: t('Nyckeltal', 'Key metrics'),
    energy: t('Elförbrukning', 'Power consumption'),
    climate: t('Inomhusklimat', 'Indoor climate'),
    events: t('Senaste händelser', 'Recent events'),
    status: t('Hemstatus', 'Home status'),
    issues: t('Att granska', 'Review'),
    coverage: t('Datainsamling', 'Data collection'),
  }
}
const defaultOrder = Object.keys(widgets((x) => x))
export function Customize({ close }: { close: () => void }) {
  const { settings, t, save } = useLab()
  const labels: Record<string, string> = widgets(t)
  const [order, reorder] = useState(settings.order.length ? settings.order : defaultOrder)
  const [hidden, hide] = useState(settings.hidden)
  const [wide, resize] = useState(settings.wide)
  function move(i: number, j: number) {
    const copy = [...order]
    copy.splice(j, 0, ...copy.splice(i, 1))
    reorder(copy)
  }
  return (
    <Dialog title={t('Anpassa dashboard', 'Customize dashboard')} close={close}>
      {order.map((key, i) => (
        <div className="row" key={key}>
          <label className="row">
            <input type="checkbox" checked={!hidden.includes(key)} onChange={() => hide(flip(hidden, key))} />
            {labels[key]}
          </label>
          <div className="row end">
            {key !== 'stats' && (
              <button
                className="icon"
                title={t('Ändra bredd', 'Resize')}
                onClick={() => resize(flip(wide, key))}
              >
                {wide.includes(key) ? <Minimize2 /> : <Expand />}
              </button>
            )}
            <button className="icon" disabled={!i} aria-label="Up" onClick={() => move(i, i - 1)}>
              <MoveUp />
            </button>
            <button
              className="icon"
              disabled={i === order.length - 1}
              aria-label="Down"
              onClick={() => move(i, i + 1)}
            >
              <MoveDown />
            </button>
          </div>
        </div>
      ))}
      <button
        className="btn primary"
        disabled={hidden.length === order.length}
        onClick={() => {
          save({ order, hidden, wide })
          close()
        }}
      >
        {t('Spara', 'Save')}
      </button>
    </Dialog>
  )
}
function flip(a: string[], k: string) {
  return a.includes(k) ? a.filter((x) => x !== k) : [...a, k]
}
function Energy() {
  const { mode, t, inventory, go, updated, health } = useLab()
  const [hours, set] = useState(24)
  const devices = inventory.devices.filter((d) => d.capabilities.measure_power)
  const [id, select] = useState('')
  const d =
    devices.find((d) => d.id === id) ??
    devices.find((d) => Object.keys(d.capabilities).some((k) => k.startsWith('measure_current'))) ??
    devices[0]
  const sample = d?.capabilities.measure_power
  const to = updated || Date.now()
  const query = useQuery({
    queryKey: [mode, 'power', d?.id, hours],
    queryFn: () =>
      series(
        mode,
        d.id,
        'measure_power',
        to - hours * HOUR,
        to,
        hours >= 168 ? 1800000 : hours === 24 ? 300000 : 0,
      ),
    enabled: !!d,
  })
  const phases = Object.values(d?.capabilities ?? {})
    .filter((c) => c.id.startsWith('measure_current'))
    .slice(0, 3)
  return (
    <>
      <div className="panel-title">
        <Zap className="blue" />
        <h2>{widgets(t).energy}</h2>
        <div className="segments end">
          {[1, 6, 24, 168].map((h) => (
            <button key={h} aria-pressed={hours === h} onClick={() => set(h)}>
              {h === 168 ? '7 d' : h + ' h'}
            </button>
          ))}
        </div>
      </div>
      {!d ? (
        <Empty />
      ) : (
        <>
          <div className="power row">
            <strong>
              {typeof sample.value === 'number' ? number(sample.value) : '—'} <small>W</small>
            </strong>
            <span className="source">
              <i className="dot blue" />
              {health.connected && sample.updatedAt && Date.now() - sample.updatedAt < 900000
                ? t('Just nu', 'Current')
                : t('Senast känd', 'Last known')}
            </span>
            <select
              aria-label={t('Mätare', 'Meter')}
              value={d.id}
              className="end"
              onChange={(e) => select(e.target.value)}
            >
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </div>
          <State query={query}>
            <Chart samples={query.data ?? []} unit="W" height={206} gap={hours >= 168 ? HOUR : 900000} />
          </State>
          <div className="panel-foot">
            {phases.map((c, i) => (
              <span title={d.name + ' · ' + stamp(c.updatedAt)} key={c.id}>
                <i className={'dot ' + ['blue', 'purple', 'green'][i]} />
                {c.id.split('.')[1]?.toUpperCase() ?? 'I'} <b>{display(c.value, 'A')}</b>
              </span>
            ))}
            <button className="link end" onClick={() => go('energy')}>
              {sample.updatedAt ? clock(sample.updatedAt) : '—'} <ArrowUpRight />
            </button>
          </div>
        </>
      )}
    </>
  )
}
function Spark({ device }: { device: Device }) {
  const { mode, updated } = useLab()
  const { data } = useQuery({
    queryKey: [mode, 'spark', device.id],
    queryFn: () => series(mode, device.id, 'measure_temperature', updated - HOUR * 12, updated, 1200000),
  })
  if (!data) return null
  const points = data.map((d) => d.value).filter((v): v is number => typeof v === 'number')
  if (points.length < 2) return null
  const low = Math.min(...points),
    range = Math.max(0.5, Math.max(...points) - low)
  return (
    <svg
      viewBox="0 0 84 26"
      className="spark"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path
        d={data
          .map((s, i) =>
            typeof s.value !== 'number'
              ? ''
              : (i && data[i - 1].value !== null && s.at - data[i - 1].at < 2400000 ? 'L' : 'M') +
                (1 + (i * 82) / (data.length - 1)) +
                ',' +
                (22 - ((s.value - low) / range) * 18),
          )
          .join(' ')}
      />
    </svg>
  )
}
function Rooms() {
  const { inventory, t, go } = useLab()
  const devices = inventory.devices.filter((d) => d.capabilities.measure_temperature)
  return (
    <>
      <div className="panel-title">
        <Thermometer className="blue" />
        <h2>{widgets(t).climate}</h2>
        <button className="link end" onClick={() => go('climate')}>
          {t('Visa alla', 'View all')}
          <ArrowRight />
        </button>
      </div>
      <div className="rooms">
        {!devices.length && <Empty />}
        {devices.slice(0, 5).map((d, i) => {
          const temp = d.capabilities.measure_temperature,
            h = d.capabilities.measure_humidity,
            room = inventory.zones.find((z) => z.id === d.zone)?.name ?? d.name
          const Icon = /kök|kitchen/i.test(room)
            ? CookingPot
            : /sov|bed/i.test(room)
              ? BedDouble
              : /hall/i.test(room)
                ? DoorOpen
                : /vardags|living/i.test(room)
                  ? Sofa
                  : /arbets|office/i.test(room)
                    ? Laptop
                    : House
          return (
            <button
              key={d.id}
              className="room"
              title={d.name + ' · ' + stamp(temp.updatedAt) + ' · ' + stamp(h?.updatedAt)}
              onClick={() => go('devices', d.id)}
            >
              <Icon />
              <span>{room}</span>
              <Spark device={d} />
              <b>{typeof temp.value === 'number' ? number(temp.value, 1) + '°' : '—'}</b>
              <small>
                <Droplet />
                {h?.value == null ? '—' : display(h.value) + '%'}
              </small>
            </button>
          )
        })}
      </div>
      <div className="panel-foot">
        <span>{t('Temperatur', 'Temperature')} °C</span>
        <span className="end">{t('Trend · 12 h', 'Trend · 12 h')}</span>
      </div>
    </>
  )
}
export function Dashboard() {
  const { t, inventory, settings, go, latest, first, size, eventCount, lastSync, health, mode, updated } =
    useLab()
  const { devices, flows, variables } = inventory
  const available = devices.filter((d) => d.available).length
  const unavailable = devices.filter((d) => d.available === false)
  const battery = devices.filter(
    (d) =>
      typeof d.capabilities.measure_battery?.value === 'number' &&
      Number(d.capabilities.measure_battery.value) < 20,
  )
  const findings = useMemo(
    () =>
      analyze(inventory, t).findings.filter(
        (f) => f.severity !== 'info' && !settings.acknowledged.includes(f.id),
      ),
    [inventory, settings, t],
  )
  const issues = unavailable.length + findings.length + battery.length
  const active = flows.filter((f) => f.enabled).length
  const count = (label: string, n: number) => n + ' ' + label
  const stats = [
    {
      title: t('Enheter', 'Devices'),
      n: devices.length,
      meta: count(t('tillgängliga', 'available'), available),
      color: 'blue',
      Icon: Cpu,
      page: 'devices',
    },
    {
      title: 'Flows',
      n: flows.length,
      meta: count(t('aktiva', 'active'), active),
      color: 'purple',
      Icon: Workflow,
      page: 'explorer',
    },
    {
      title: t('Variabler', 'Variables'),
      n: variables.length,
      meta: count(t('booleska', 'boolean'), variables.filter((v) => v.type === 'boolean').length),
      color: 'green',
      Icon: Braces,
      page: 'variables',
    },
    {
      title: t('Avvikelser', 'Issues'),
      n: issues,
      meta: issues ? t('Behöver granskas', 'Need review') : t('Inga kända', 'None known'),
      color: 'amber',
      Icon: TriangleAlert,
      page: 'issues',
    },
  ]
  const v = (pattern: RegExp) => variables.find((v) => pattern.test(v.name))?.value
  const labels = widgets(t)
  const cards: Record<string, React.ReactNode> = {
    stats: (
      <div className="metricgrid">
        {stats.map(({ title, n, meta, color, Icon, page }) => (
          <button
            className="panel metric"
            key={page}
            onClick={() =>
              page === 'issues'
                ? (document.getElementById('issues')?.scrollIntoView({ behavior: 'smooth' }) ??
                  (settings.hidden.includes('issues') && go('diagnostics')))
                : go(page)
            }
          >
            <div className="row">
              <span className={'badge ' + color}>
                <Icon />
              </span>
              <h2>{title}</h2>
              <ArrowUpRight className="end" />
            </div>
            <div className="numbers">
              <strong>{lastSync ? n : '—'}</strong>
              <span className={color === 'amber' && issues ? 'amber' : ''}>
                {lastSync ? meta : t('Saknar data', 'No data')}
              </span>
            </div>
          </button>
        ))}
      </div>
    ),
    energy: <Energy />,
    climate: <Rooms />,
    events: (
      <>
        <div className="panel-title">
          <Activity className="blue" />
          <h2>{labels.events}</h2>
          <button className="link end" onClick={() => go('monitor')}>
            {t('Livemonitor', 'Live Monitor')}
            <ArrowRight />
          </button>
        </div>
        <EventRows rows={latest.slice(0, 6)} compact />
      </>
    ),
    status: (
      <>
        <div className="panel-title">
          <House className="blue" />
          <h2>{labels.status}</h2>
        </div>
        <div className="details">
          {[
            [t('Husläge', 'House mode'), display(v(/^(husläge|house mode)$/i))],
            [
              t('Närvaro', 'Presence'),
              v(/^(någonhemma|anyone home)$/i) === true
                ? t('Hemma', 'Home')
                : v(/^(någonhemma|anyone home)$/i) === false
                  ? t('Borta', 'Away')
                  : '—',
            ],
            [
              t('Manuella undantag', 'Manual overrides'),
              variables
                .filter((v) => v.name.toLowerCase().startsWith('manu') && v.value === true)
                .map((v) => v.name)
                .join(', ') || '—',
            ],
            [t('Otillgängliga enheter', 'Unavailable devices'), lastSync ? unavailable.length : '—'],
            ['Advanced Flows', lastSync ? flows.filter((f) => f.advanced).length : '—'],
            [t('Inaktiverade Flows', 'Disabled Flows'), lastSync ? flows.length - active : '—'],
          ].map(([label, value]) => (
            <div key={label}>
              {label}
              <b>{value}</b>
            </div>
          ))}
        </div>
      </>
    ),
    issues: (
      <>
        <div className="panel-title">
          <TriangleAlert className="amber" />
          <h2>{labels.issues}</h2>
          <button className="link end" onClick={() => go('diagnostics')}>
            {t('Diagnostik', 'Diagnostics')}
            <ArrowRight />
          </button>
        </div>
        <div className="details">
          {!issues && (
            <Empty>
              {lastSync ? t('Inga kända avvikelser', 'No known issues') : t('Saknar data', 'No data')}
            </Empty>
          )}
          {unavailable
            .concat(battery)
            .slice(0, 8)
            .map((d) => (
              <button key={d.id} onClick={() => go('devices', d.id)}>
                {d.name}
                <span className="amber">
                  {!d.available
                    ? t('Otillgänglig', 'Unavailable')
                    : display(d.capabilities.measure_battery.value, '%')}
                </span>
              </button>
            ))}
          {findings.slice(0, 5).map((f) => (
            <button key={f.id} onClick={() => go('analyzer')}>
              {f.title}
              <ArrowUpRight />
            </button>
          ))}
        </div>
      </>
    ),
    coverage: (
      <>
        <div className="panel-title">
          <Radio className="blue" />
          <h2>{labels.coverage}</h2>
        </div>
        <div className="details">
          <div>
            {t('Källa', 'Source')}
            <b>
              {mode === 'demo' ? 'Demo' : 'Homey Pro'} · {health.status}
            </b>
          </div>
          <div>
            {t('Första händelse', 'First event')}
            <b>{stamp(first)}</b>
          </div>
          <div>
            {t('Senaste synkning', 'Last sync')}
            <b>{stamp(lastSync)}</b>
          </div>
          <div>
            {t('Händelser · 1 h', 'Events · 1 h')}
            <b>{number(eventCount)}</b>
          </div>
          <div>
            {t('Lagrade händelser', 'Stored events')}
            <b>{number(size)}</b>
          </div>
        </div>
      </>
    ),
  }
  return (
    <div className="dashboard">
      {(settings.order.length ? settings.order : defaultOrder)
        .filter((k) => !settings.hidden.includes(k) && Object.hasOwn(cards, k))
        .map((k) => (
          <section
            key={k}
            id={k}
            title={(mode === 'demo' ? 'Demo' : 'Homey Pro') + ' · ' + stamp(updated)}
            className={
              k === 'stats'
                ? 'all'
                : 'panel widget ' +
                  (settings.wide.includes(k)
                    ? 'all'
                    : ['energy', 'events', 'issues'].includes(k)
                      ? 'large'
                      : 'small')
            }
          >
            {cards[k]}
          </section>
        ))}
    </div>
  )
}

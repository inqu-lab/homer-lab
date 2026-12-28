import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw, Save, FlaskConical, Plus } from 'lucide-react'
import { z } from 'zod'
import { DAY, HOUR, type Device, type LabEvent, type ShadowExperiment } from '../../packages/domain/index.js'
import { analyseEnergy, exampleTariff, imbalance, tariffSchema } from '../../packages/intelligence/energy.js'
import {
  activity,
  binaryStats,
  contribution,
  demand,
  dewPoint,
  median,
  reading,
  thermalModel,
} from '../../packages/intelligence/models.js'
import { compareShadow } from '../../packages/simulation/shadow.js'
import {
  useLab,
  useData,
  number,
  display,
  stamp,
  series,
  Empty,
  State,
  fieldTime,
  fromField,
} from './shared.js'
import { Chart } from './Chart.js'
import './intelligence.css'

type Period = { from: number; until: number }
const value = (n: number | null | undefined, unit = '', digits = 1) =>
  n == null || !Number.isFinite(n) ? '—' : number(n, digits) + unit
const hours = (ms: number | null) => value(ms == null ? null : ms / HOUR, ' h', 2)
function read<T>(stored: string | undefined, schema: z.ZodType<T>, fallback: T) {
  try {
    return schema.parse(JSON.parse(stored ?? ''))
  } catch {
    return fallback
  }
}

function Block({ title, children, tools }: { title: string; children: ReactNode; tools?: ReactNode }) {
  return (
    <section className="panel">
      <div className="row">
        <h2>{title}</h2>
        {tools}
      </div>
      {children}
    </section>
  )
}
function Stats({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="intel-values">
      {items.map(([name, amount]) => (
        <div key={name}>
          <small>{name}</small>
          <strong>{amount}</strong>
        </div>
      ))}
    </div>
  )
}
function Grid({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return rows.length ? (
    <div className="intel-table">
      <table>
        <thead>
          <tr>
            {columns.map((col, i) => (
              <th key={i}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty />
  )
}
function Pick({
  items,
  current,
  onSelect,
  title,
}: {
  items: { id: string; name: string }[]
  current: string
  onSelect: (id: string) => void
  title: string
}) {
  return (
    <select value={current} aria-label={title} onChange={(event) => onSelect(event.target.value)}>
      {items.map((item) => (
        <option key={item.id} value={item.id}>
          {item.name}
        </option>
      ))}
    </select>
  )
}
function useSeries(id: string | undefined, key: string, period: Period) {
  const { mode } = useLab()
  return useQuery({
    queryKey: [mode, 'measurements', id, key, period],
    enabled: !!id,
    queryFn: () => series(mode, id!, key, period.from, period.until),
  })
}
function useSetting() {
  const { settings, save } = useLab()
  return (key: string, data: unknown) =>
    save({ intelligence: { ...settings.intelligence, [key]: JSON.stringify(data) } })
}

const trainingSchema = z.array(z.object({ name: z.string().max(80), watts: z.number().positive() }))
function Energy({ period }: { period: Period }) {
  const { inventory, t, settings } = useLab()
  const save = useSetting()
  const meters = inventory.devices.filter((d) => d.capabilities.measure_power)
  const [device, select] = useState('')
  const meter =
    meters.find((d) => d.id === device) ??
    meters.find((d) => Object.keys(d.capabilities).some((k) => k.startsWith('measure_current'))) ??
    meters[0]
  const query = useSeries(meter?.id, 'measure_power', period)
  const [raw, setRaw] = useState(() =>
    JSON.stringify(read(settings.intelligence.tariff, tariffSchema, exampleTariff), null, 2),
  )
  const tariff = useMemo(() => read(raw, tariffSchema.nullable(), null), [raw])
  const result = useMemo(
    () => analyseEnergy(query.data ?? [], period.from, period.until, tariff ?? exampleTariff),
    [query.data, period, tariff],
  )
  const phases = Object.values(meter?.capabilities ?? {})
    .filter((c) => c.id.startsWith('measure_current.'))
    .sort((a, b) => a.id.localeCompare(b.id))
  const imbalancePercent = imbalance(phases.map((c) => (typeof c.value === 'number' ? c.value : null)))
  const [label, setLabel] = useState('')
  const [step, chooseStep] = useState('')
  const trainingKey = 'signatures/' + meter?.id
  const labels = read(settings.intelligence[trainingKey], trainingSchema, [])
  const candidates = result.steps.slice(-100)
  const example = candidates.find((s) => String(s.at) === step) ?? candidates[0]
  const power = meter?.capabilities.measure_power
  if (!meter) return <Empty />
  return (
    <>
      <Block
        title={t('Effekt och faser', 'Power and phases')}
        tools={<Pick items={meters} current={meter.id} onSelect={select} title={t('Mätare', 'Meter')} />}
      >
        <Stats
          items={[
            [t('Senaste effekt', 'Latest power'), display(power.value, ' W')],
            ...phases.map(
              (c) =>
                [
                  c.id.split('.')[1].toUpperCase(),
                  <span
                    className={typeof c.value === 'number' && tariff && c.value > tariff.fuse ? 'red' : ''}
                  >
                    {display(c.value, ' A')}
                  </span>,
                ] as [string, ReactNode],
            ),
            [t('Fasobalans', 'Phase imbalance'), value(imbalancePercent, ' %')],
          ]}
        />
        <small>
          {meter.name} · {stamp(power.updatedAt)}{' '}
          {phases.map((c) => ' · ' + c.id.split('.')[1] + ' ' + stamp(c.updatedAt))}
        </small>
        <State query={query}>
          <Chart samples={query.data ?? []} unit="W" gap={HOUR / 4} />
        </State>
        {!!result.knownMs && (
          <>
            <Stats
              items={[
                [t('Import', 'Import'), value(result.importKWh, ' kWh')],
                [t('Export', 'Export'), value(result.exportKWh, ' kWh')],
                [t('Baslast · P10', 'Base load · P10'), value(result.base, ' W', 0)],
                [t('Toppeffekt', 'Peak power'), value(result.peak, ' W', 0)],
                [
                  t('Täckning', 'Coverage'),
                  value((100 * result.knownMs) / (period.until - period.from), ' %'),
                ],
              ]}
            />
            <p>
              {t(
                'Beräknat från nettoeffekt. Positivt är import. Värden gäller högst 15 minuter. Fasobalans är största avvikelsen från medelströmmen.',
                'Calculated from net power. Positive values indicate import. Readings expire after 15 min. Imbalance is the largest deviation from mean current.',
              )}
            </p>
          </>
        )}
      </Block>
      <Block title={t('Nätavgift och elpris', 'Grid tariff and electricity price')}>
        <p className="amber">
          {!tariff
            ? t('Ogiltiga tariffregler.', 'Invalid tariff rules.')
            : raw !== JSON.stringify(read(settings.intelligence.tariff, tariffSchema, exampleTariff), null, 2)
              ? t('Förhandsvisning av osparade regler.', 'Previewing unsaved rules.')
              : settings.intelligence.tariff
                ? t('Beräkning med sparade regler.', 'Estimate from saved rules.')
                : t(
                    'Exempelpriser. Ange ditt avtal för en egen uppskattning.',
                    'Example rates. Enter your own contract to estimate charges.',
                  )}
        </p>
        {tariff && !!result.knownMs && (
          <>
            <Stats
              items={[
                [
                  t('Energi inkl. skatt', 'Energy incl. taxes'),
                  value(result.pricedMs ? result.cost : null, ' kr', 2),
                ],
                [
                  t('Preliminär effektavgift', 'Provisional peak fees'),
                  value(
                    result.demand.length ? result.demand.reduce((sum, m) => sum + m.charge, 0) : null,
                    ' kr',
                    2,
                  ),
                ],
                [t('Prissatt tid', 'Priced time'), hours(result.pricedMs)],
                [t('Huvudsäkring', 'Main fuse'), tariff.fuse + ' A'],
              ]}
            />
            <p>
              {t(
                'Endast kompletta mätfönster ingår. Del av månad och dataluckor kan underskatta avgiften.',
                'Only complete windows are eligible. Partial months and missing readings may underestimate charges.',
              )}
            </p>
            <Grid
              columns={[
                t('Månad', 'Month'),
                t('Valda toppar', 'Selected peaks'),
                t('Medel', 'Mean'),
                t('Avgift', 'Fee'),
              ]}
              rows={result.demand.map((m) => [
                m.month,
                m.selected.map((p) => stamp(p.at) + ' · ' + value(p.kw, ' kW', 2)).join(' / '),
                value(m.kw, ' kW', 2),
                value(m.charge, ' kr', 2),
              ])}
            />
          </>
        )}
        <details>
          <summary>{t('Redigera tariffregler', 'Edit tariff rules')}</summary>
          <p>
            {t(
              'Belopp anges i SEK före moms. Export är slutlig ersättning. Ange datum som ÅÅÅÅ-MM-DD och helgdagar i excludedDates. prices anger kvartpriser med UTC-tid, exempelvis 2026-01-01T10:15:00Z. seasonalRates anger kr/kW med månadsnummer. Saknas kvartpris används energy.',
              'Rates use SEK before VAT. Export is final compensation. Dates use YYYY-MM-DD. List holidays in excludedDates. prices maps UTC quarter starts such as 2026-01-01T10:15:00Z to rates. seasonalRates maps month numbers to SEK/kW. Missing quarters use energy.',
            )}
          </p>
          <textarea
            className="mono"
            aria-label="Tariff JSON"
            rows={16}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
          />
          <div className="row">
            <button
              className="btn primary"
              disabled={!tariff || raw.length > 100000}
              onClick={() => {
                save('tariff', tariff)
                setRaw(JSON.stringify(tariff, null, 2))
              }}
            >
              <Save />
              {t('Spara tariff', 'Save tariff')}
            </button>
            <button className="btn" onClick={() => setRaw(JSON.stringify(exampleTariff, null, 2))}>
              {t('Visa exempel', 'Show example')}
            </button>
          </div>
        </details>
      </Block>
      <Block title={t('Dygnsprofil', 'Daily profile')}>
        <Grid
          columns={[
            t('Datum', 'Date'),
            'Import',
            'Export',
            t('Täckning', 'Coverage'),
            t('Energiavgift', 'Energy fee'),
          ]}
          rows={result.days.map((d) => [
            d.date,
            value(d.importKWh, ' kWh', 2),
            value(d.exportKWh, ' kWh', 2),
            hours(d.knownMs),
            value(tariff && d.pricedMs ? d.cost : null, ' kr', 2),
          ])}
        />
      </Block>
      <Block title={t('Lastmönster · experiment', 'Load signatures · experimental')}>
        <p>
          {t('Medianintervall', 'Median interval')}{' '}
          {value(result.medianMs == null ? null : result.medianMs / 1000, ' s')}.{' '}
          {t(
            'Kräver högst 60 s mellan mätningar. Steg på minst 100 W jämförs med dina exempel. Likhet är ett mått på effektavstånd, ingen verifierad identifiering.',
            'Requires samples at most 60 s apart. Steps of at least 100 W are compared with your examples. Similarity indicates power proximity. Appliance identities are unverified.',
          )}
        </p>
        {example && (
          <>
            <div className="row">
              <Pick
                title={t('Effektsteg', 'Power step')}
                items={candidates.map((s) => ({
                  id: String(s.at),
                  name: stamp(s.at) + ' +' + number(s.watts) + ' W',
                }))}
                current={String(example.at)}
                onSelect={chooseStep}
              />
              <input
                value={label}
                maxLength={80}
                aria-label={t('Apparat', 'Appliance')}
                placeholder={t('Apparat', 'Appliance')}
                onChange={(e) => setLabel(e.target.value)}
              />
              <button
                className="btn"
                disabled={!label.trim()}
                onClick={() => {
                  save(trainingKey, [...labels.slice(-99), { name: label.trim(), watts: example.watts }])
                  setLabel('')
                }}
              >
                {t('Märk exempel', 'Label example')}
              </button>
            </div>
            <Grid
              columns={[
                t('Tid', 'Time'),
                t('Steg', 'Step'),
                t('Närmaste exempel', 'Nearest example'),
                t('Likhet', 'Similarity'),
              ]}
              rows={candidates.slice(-15).map((s) => {
                const nearest = labels
                  .map((l) => ({ ...l, similarity: Math.max(0, 1 - Math.abs(l.watts - s.watts) / l.watts) }))
                  .sort((a, b) => b.similarity - a.similarity)[0]
                return [
                  stamp(s.at),
                  value(s.watts, ' W'),
                  nearest?.name ?? '—',
                  value(nearest ? nearest.similarity * 100 : null, ' %'),
                ]
              })}
            />
          </>
        )}
      </Block>
    </>
  )
}

function Climate({ period }: { period: Period }) {
  const { inventory, t } = useLab()
  const sensors = inventory.devices.filter((d) => d.capabilities.measure_temperature)
  const [id, select] = useState('')
  const d = sensors.find((d) => d.id === id) ?? sensors[0]
  const query = useSeries(d?.id, 'measure_temperature', period)
  const [target, setTarget] = useState(21)
  const model = thermalModel(query.data ?? [], target)
  if (!d) return <Empty />
  return (
    <>
      <Block
        title={t('Temperaturmodell', 'Temperature model')}
        tools={
          <>
            <Pick title={t('Sensor', 'Sensor')} items={sensors} current={d.id} onSelect={select} />
            <label>
              {t('Mål °C', 'Target °C')}{' '}
              <input
                type="number"
                step=".1"
                value={Number.isFinite(target) ? target : ''}
                onChange={(e) => setTarget(e.target.valueAsNumber)}
              />
            </label>
          </>
        }
      >
        <State query={query}>
          <Chart samples={query.data ?? []} unit="°C" color="#f0b44c" gap={HOUR} />
        </State>
        <Stats
          items={[
            [t('Medel', 'Mean'), value(model.average, ' °C')],
            [t('Standardavvikelse', 'Standard deviation'), value(model.deviation, ' °C', 2)],
            [t('Uppvärmning', 'Heating'), value(model.heating, ' °C/h')],
            [t('Avsvalning', 'Cooling'), value(model.cooling, ' °C/h')],
            [t('Senaste trend', 'Recent trend'), value(model.slope, ' °C/h', 2)],
            [t('Prognos till mål', 'Predicted time to target'), value(model.hours, ' h', 2)],
          ]}
        />
        <p>
          {t('Senaste mätning', 'Latest reading')} {stamp(query.data?.at(-1)?.at)} ·{' '}
          {t('Medianintervall', 'Median interval')} {value(model.frequencyMinutes, ' min')} ·{' '}
          {t('Hopp ≥ 3 °C inom 15 min', 'Jumps ≥ 3 °C within 15 min')}{' '}
          {model.average === null ? '—' : model.jumps}
        </p>
        <p>
          {t(
            'Prognosen utgår från senaste mätningen och en linjär trend under högst 90 minuter. Visas endast för mål inom sex timmar i aktuell riktning. Väder och värmecykler kan ändra utfallet.',
            'Forecast starts at the last reading and uses a linear trend over up to 90 minutes. Only targets within six hours in the current direction are shown. Weather and heating cycles can change the outcome.',
          )}
        </p>
      </Block>
      <Block title={t('Rum och referenstemperatur', 'Rooms and reference temperatures')}>
        <p>
          {t(
            'Referensen är medianen för tillgängliga sensorer i rummet med värden från den senaste timmen. Kontrollera placeringen om en sensor avviker över 2 °C.',
            'Reference is the room median for available sensors reporting within the past hour. Check placement for deviations above 2 °C.',
          )}
        </p>
        <Grid
          columns={[
            t('Rum', 'Room'),
            t('Sensor', 'Sensor'),
            '°C',
            t('Referens', 'Reference'),
            'Δ °C',
            t('Luftfuktighet', 'Humidity'),
            t('Daggpunkt', 'Dew point'),
            t('Börvärde', 'Setpoint'),
            t('Senast', 'Latest'),
          ]}
          rows={sensors.map((sensor) => {
            const neighbors = sensors.filter(
              (s) =>
                s.zone &&
                s.zone === sensor.zone &&
                s.available !== false &&
                (s.capabilities.measure_temperature.updatedAt ?? 0) >= period.until - HOUR,
            )
            const reference = median(
              neighbors.map((s) => reading(s, 'measure_temperature')).filter((v): v is number => v !== null),
            )
            const temp = reading(sensor, 'measure_temperature'),
              humidity = reading(sensor, 'measure_humidity')
            const delta = reference === null || temp === null ? null : temp - reference
            const at = sensor.capabilities.measure_temperature.updatedAt,
              relativeAt = sensor.capabilities.measure_humidity?.updatedAt
            const dew =
              at && relativeAt && Math.abs(at - relativeAt) <= HOUR / 4 ? dewPoint(temp, humidity) : null
            return [
              inventory.zones.find((z) => z.id === sensor.zone)?.name ?? '—',
              sensor.name,
              value(temp),
              value(reference),
              <span className={delta !== null && Math.abs(delta) > 2 ? 'amber' : ''}>{value(delta)}</span>,
              value(humidity, ' %'),
              value(dew, ' °C'),
              value(reading(sensor, 'target_temperature'), ' °C'),
              [
                ...new Set(
                  [at, relativeAt, sensor.capabilities.target_temperature?.updatedAt]
                    .filter(Boolean)
                    .map((a) => stamp(a)),
                ),
              ].join(' · ') || '—',
            ]
          })}
        />
      </Block>
    </>
  )
}

const curveSchema = z
  .object({ half: z.number().nonnegative(), full: z.number().nonnegative() })
  .refine((c) => c.full >= c.half)
function Lighting({ period }: { period: Period }) {
  const { inventory, t, settings, go } = useLab()
  const save = useSetting()
  const lights = inventory.devices.filter((d) => d.class === 'light' && d.capabilities.onoff)
  const meters = inventory.devices.filter((d) => d.capabilities.measure_luminance)
  const [id, select] = useState(''),
    [meterId, chooseMeter] = useState('')
  const d = lights.find((item) => item.id === id) ?? lights[0]
  const meter =
    meters.find((item) => item.id === meterId) ?? meters.find((m) => m.zone === d?.zone) ?? meters[0]
  const motion = inventory.devices.find((m) => m.zone === d?.zone && m.capabilities.alarm_motion)
  const query = useSeries(d?.id, 'onoff', period)
  const lux = useSeries(meter?.id, 'measure_luminance', period)
  const movement = useSeries(motion?.id, 'alarm_motion', period)
  const stats = binaryStats(query.data ?? [], period.from, period.until)
  const triggers = (movement.data ?? [])
    .filter((s) => s.value === true && s.quality !== 'unknown')
    .map((s) => s.at)
  let next = 0
  const responses: number[] = []
  for (const at of stats.starts) {
    while (next < triggers.length && triggers[next] <= at) next++
    if (next && at - triggers[next - 1] <= 120000) responses.push((at - triggers[next - 1]) / 1000)
  }
  const key = (light: Device) => 'lux/' + JSON.stringify([meter?.id, light.id])
  const curve = (light: Device) => read(settings.intelligence[key(light)], curveSchema.nullable(), null)
  const measured = reading(meter, 'measure_luminance')
  const rows = lights.flatMap((light) => {
    const c = curve(light)
    if (!c) return []
    const active = light.capabilities.onoff.value
    const level =
      active === false ? 0 : active === true ? (light.capabilities.dim ? reading(light, 'dim') : 1) : null
    return [{ light, lux: contribution(level, c) }]
  })
  const estimated =
    measured !== null && rows.length && rows.every((r) => r.lux !== null)
      ? Math.max(0, measured - rows.reduce((sum, r) => sum + r.lux!, 0))
      : null
  const overrides = inventory.variables.filter((v) => /^(manuell|manual)/i.test(v.name) && v.value === true)
  if (!d) return <Empty />
  return (
    <>
      <Block
        title={t('Ljus och gångtid', 'Light and runtime')}
        tools={
          <>
            <Pick title={t('Lampa', 'Lamp')} items={lights} current={d.id} onSelect={select} />
            {meter && (
              <Pick
                title={t('Luxsensor', 'Lux sensor')}
                items={meters}
                current={meter.id}
                onSelect={chooseMeter}
              />
            )}
            <button className="btn end" onClick={() => go('simulation')}>
              <FlaskConical />
              {t('Testa hysteres', 'Test hysteresis')}
            </button>
          </>
        }
      >
        {meter && (
          <State query={lux}>
            <Chart samples={lux.data ?? []} unit=" lx" gap={HOUR} color="#f0b44c" />
          </State>
        )}
        <State query={query} empty={!stats.known}>
          <Stats
            items={[
              [t('Tid tänd', 'On time'), hours(stats.active)],
              [t('Känd tid', 'Known time'), hours(stats.known)],
              [t('Växlingar', 'Switches'), stats.switches],
              [t('Inom 2 min', 'Within 2 min'), stats.short],
              [t('Rörelse till ljus', 'Motion to light'), value(median(responses), ' s')],
            ]}
          />
        </State>
        <p>
          {t(
            'Läget antas bestå mellan händelser. Median från senaste rörelse till tändning inom två minuter är en tidskorrelation.',
            'States are held between events. Median time between motion and the next switch-on within two minutes is a correlation.',
          )}{' '}
          {motion?.name ?? '—'}
        </p>
        {motion && movement.isError && (
          <span className="amber">
            {t('Rörelsehistoriken kunde inte läsas.', 'Unable to load motion history.')}
          </span>
        )}
        <p>
          {t('Aktiva manuella undantag efter variabelnamn', 'Active manual overrides by variable name')} ·{' '}
          {overrides.map((v) => v.name).join(', ') || '—'}
        </p>
      </Block>
      {meter && (
        <Block title={t('Beräknat dagsljus · experiment', 'Estimated daylight · experiment')}>
          <p>
            {meter.name} · {value(measured, ' lx')} · {stamp(meter.capabilities.measure_luminance.updatedAt)}{' '}
            · {t('Kvar efter avdrag', 'Remaining after subtraction')} <b>{value(estimated, ' lx')}</b>
          </p>
          <p>
            {t(
              'Ange uppmätt ljusbidrag vid två nivåer för vald lampa och sensor. Linjär interpolation per delsträcka. Okalibrerade lampor, tidsskillnader och mätbrus ger osäkerhet. Inga lampor ändras.',
              'Enter measured contributions at two levels for the selected lamp and sensor. Each segment uses linear interpolation. Other lamps, timing and noise add uncertainty. No lights change.',
            )}
          </p>
          <form
            className="row"
            key={key(d)}
            onSubmit={(event) => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const valid = curveSchema.safeParse({
                half: Number(data.get('half')),
                full: Number(data.get('full')),
              })
              const full = event.currentTarget.elements.namedItem('full') as HTMLInputElement
              full.setCustomValidity(
                valid.success ? '' : t('100 % ska minst motsvara 50 %.', '100% must equal or exceed 50%.'),
              )
              if (valid.success) save(key(d), valid.data)
              else full.reportValidity()
            }}
            onInput={(e) =>
              (e.currentTarget.elements.namedItem('full') as HTMLInputElement).setCustomValidity('')
            }
          >
            <strong>{d.name}</strong>
            <label>
              50 % · lx{' '}
              <input name="half" type="number" step="any" min={0} defaultValue={curve(d)?.half} required />
            </label>
            <label>
              100 % · lx{' '}
              <input name="full" type="number" step="any" min={0} defaultValue={curve(d)?.full} required />
            </label>
            <button className="btn">
              <Save />
              {t('Spara mätning', 'Save measurement')}
            </button>
          </form>
          {rows.map((r) => (
            <small key={r.light.id}>
              {r.light.name} · {value(r.lux, ' lx')} · {stamp(r.light.capabilities.onoff.updatedAt)} /{' '}
              {stamp(r.light.capabilities.dim?.updatedAt)}
            </small>
          ))}
        </Block>
      )}
      <Block title={t('Belysning per rum', 'Lights by room')}>
        <Grid
          columns={[
            t('Rum', 'Room'),
            t('Lampa', 'Lamp'),
            t('Läge', 'State'),
            t('Ljusstyrka', 'Brightness'),
            t('Färgtemperatur', 'Colour temperature'),
            t('Senast', 'Updated'),
          ]}
          rows={lights.map((light) => {
            const { onoff, dim, light_temperature: color } = light.capabilities
            return [
              inventory.zones.find((z) => z.id === light.zone)?.name ?? '—',
              light.name,
              onoff.value === true ? t('På', 'On') : onoff.value === false ? t('Av', 'Off') : '—',
              value(typeof dim?.value === 'number' ? dim.value * 100 : null, ' %', 0),
              display(color?.value, color?.unit),
              [
                ...new Set(
                  [onoff.updatedAt, dim?.updatedAt, color?.updatedAt].filter(Boolean).map((a) => stamp(a)),
                ),
              ].join(' · ') || '—',
            ]
          })}
        />
      </Block>
    </>
  )
}

const evidence = z.record(z.string(), z.number().int().nonnegative())
function Activity({ period, cleaning }: { period: Period; cleaning: boolean }) {
  const { inventory, settings, t } = useLab()
  const save = useSetting()
  const motion = useData<LabEvent[]>(
    'events?kind=device&key=alarm_motion&limit=5000&from=' + period.from + '&to=' + period.until,
  )
  const rooms = inventory.zones.filter((z) => inventory.devices.some((d) => d.zone === z.id))
  const roomByDevice = new Map(inventory.devices.map((d) => [d.id, d.zone]))
  const events = (motion.data ?? []).map((e) => ({ ...e, zone: roomByDevice.get(e.id) }))
  const robots = inventory.devices.filter(
    (d) => d.class === 'vacuumcleaner' || d.capabilities.vacuumcleaner_state,
  )
  const robot = robots[0]
  const state = robot?.capabilities.vacuumcleaner_state
  const status = useData<LabEvent[]>(
    'events?limit=100&id=' +
      encodeURIComponent(robot?.id ?? '') +
      '&from=' +
      period.from +
      '&to=' +
      period.until,
    !!robot && cleaning,
  )
  const confirmed = read(settings.intelligence.completed, evidence, {})
  const [roomId, setRoom] = useState('')
  const guests = inventory.variables.some(
    (v) => /^(har gäster|guests|guest mode)$/i.test(v.name) && v.value === true,
  )
  const priority = rooms
    .map((room) => ({
      room,
      ...demand(events, room.id, period.from, period.until, confirmed[room.id] ?? null, guests),
    }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
  const active = events.filter((e) => e.value === true && e.quality !== 'unknown' && e.zone)
  const paths = active.flatMap((e, i) => {
    const earlier = active[i + 1]
    if (!earlier || earlier.zone === e.zone || e.at <= earlier.at || e.at - earlier.at > 5 * 60000) return []
    return [
      [
        stamp(e.at),
        rooms.find((z) => z.id === earlier.zone)?.name,
        rooms.find((z) => z.id === e.zone)?.name,
        value((e.at - earlier.at) / 1000, ' s', 0),
      ],
    ]
  })
  const hour = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit' })
  const bins = Array.from({ length: 24 }, () => 0)
  for (const event of active) bins[Number(hour.format(event.at))]++
  const max = Math.max(1, ...bins)
  const [invalid, setInvalid] = useState(false)
  const notice = (
    <>
      {events.length >= 5000 && (
        <p className="amber">
          {t('Endast de senaste 5 000 händelserna visas.', 'Limited to the most recent 5,000 events.')}
        </p>
      )}
      <p>
        {t(
          'Aktiv tid är en uppskattning på 15 minuter efter varje rörelsesignal. Överlapp räknas en gång. Stillastående personer kan missas. Djur och robotar kan aktivera sensorer.',
          'Activity assumes 15 minutes after each motion signal. Overlaps count once. Stationary occupants may be missed. Pets and robots can trigger sensors.',
        )}
      </p>
    </>
  )
  if (cleaning)
    return (
      <>
        <Block title={t('Rekommenderad städordning', 'Suggested cleaning order')}>
          {notice}
          <p>
            {t(
              'Poäng av 100 för rörelser (40), aktivitetstid (20), tid sedan bekräftad städning (30) och gästläge (10). Rum används som planeringsytor. Robotens valbara områden är inte verifierade.',
              'Score out of 100 for motion (40), activity duration (20), time since confirmed cleaning (30) and guest mode (10). Rooms are planning areas. Selectable robot areas are unverified.',
            )}
          </p>
          <State query={motion}>
            <Grid
              columns={[
                t('Rum', 'Room'),
                t('Behov', 'Demand'),
                t('Rörelser', 'Motions'),
                t('Aktiv tid', 'Active time'),
                t('Bekräftad städning', 'Confirmed cleaning'),
              ]}
              rows={priority.map((p) => [
                p.room.name,
                p.score === null ? (
                  '—'
                ) : (
                  <span className="row">
                    <meter value={p.score} min={0} max={100} />
                    {p.score}
                  </span>
                ),
                p.events,
                p.events ? hours(p.occupiedMs) : '—',
                stamp(confirmed[p.room.id]),
              ])}
            />
          </State>
          {!!rooms.length && (
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault()
                const at = fromField(String(new FormData(event.currentTarget).get('date')))
                const valid = Number.isSafeInteger(at) && at > 0 && at <= Date.now()
                setInvalid(!valid)
                if (valid) save('completed', { ...confirmed, [roomId || rooms[0].id]: at })
              }}
            >
              <Pick
                title={t('Rum', 'Room')}
                current={roomId || rooms[0]?.id}
                items={rooms}
                onSelect={setRoom}
              />
              <input
                aria-label={t('Slutförd', 'Completed')}
                type="datetime-local"
                name="date"
                defaultValue={fieldTime(period.until).slice(0, 16)}
                required
              />
              <button className="btn">
                <Save />
                {t('Bekräfta slutförd städning', 'Confirm completed cleaning')}
              </button>
              {invalid && <span className="amber">{t('Kontrollera datumet.', 'Check the date.')}</span>}
            </form>
          )}
          <p>
            {t(
              'Endast din bekräftelse uppdaterar datumet. En begäran eller återgång till laddaren bevisar inte att ett rum blev städat.',
              'Only your confirmation updates the date. A request or return to the dock cannot verify completion.',
            )}
          </p>
        </Block>
        <Block title={robot?.name ?? t('Robotdammsugare', 'Robot vacuum')}>
          {!robot ? (
            <Empty />
          ) : (
            <>
              <Stats
                items={[
                  [t('Läge', 'State'), display(state?.value)],
                  [t('Batteri', 'Battery'), display(robot.capabilities.measure_battery?.value, ' %')],
                ]}
              />
              <small>
                {stamp(state?.updatedAt)} · {stamp(robot.capabilities.measure_battery?.updatedAt)}
              </small>
              <State query={status}>
                <Grid
                  columns={[t('Tid', 'Time'), t('Funktion', 'Capability'), t('Värde', 'Value')]}
                  rows={(status.data ?? []).map((event) => [
                    stamp(event.at),
                    event.key,
                    display(event.value),
                  ])}
                />
              </State>
            </>
          )}
        </Block>
      </>
    )
  return (
    <>
      <Block title={t('Närvaro per rum', 'Presence by room')}>
        {notice}
        {state?.value === 'cleaning' && (
          <p className="amber">
            {robot?.name} · {stamp(state.updatedAt)} ·{' '}
            {t('Möjlig störning från robot.', 'Possible robot interference.')}
          </p>
        )}
        <State query={motion}>
          <Grid
            columns={[
              t('Rum', 'Room'),
              t('Uppskattning', 'Estimate'),
              t('Signaler', 'Signals'),
              t('Aktiv tid', 'Active time'),
              t('Senaste rörelse', 'Last motion'),
              t('Kontakt', 'Contact'),
            ]}
            rows={rooms.map((room) => {
              const info = activity(events, room.id, period.from, period.until)
              const age = info.latest === null ? Infinity : period.until - info.latest
              const contact = inventory.devices.find(
                (d) => d.zone === room.id && d.capabilities.alarm_contact,
              )
              const door = contact?.capabilities.alarm_contact
              return [
                room.name,
                age <= 5 * 60000 ? (
                  <span className="green">{t('Trolig', 'Likely')}</span>
                ) : age <= 15 * 60000 ? (
                  t('Möjlig', 'Possible')
                ) : (
                  t('Okänd', 'Unknown')
                ),
                info.events,
                info.events ? hours(info.occupiedMs) : '—',
                stamp(info.latest),
                door?.value == null
                  ? '—'
                  : (door.value ? t('Öppen', 'Open') : t('Stängd', 'Closed')) + ' · ' + stamp(door.updatedAt),
              ]
            })}
          />
        </State>
        <small>
          {t(
            'Trolig inom 5 minuter, möjlig inom 15. FP2-koordinater är inte tillgängliga. Ingen positionshistorik sparas.',
            'Likely within 5 minutes, possible within 15. FP2 coordinates are unavailable. Position history is disabled.',
          )}
        </small>
      </Block>
      <Block title={t('Rörelsesignaler per timme', 'Motion signals by hour')}>
        {!active.length ? (
          <Empty />
        ) : (
          <div className="intel-bars">
            {bins.map((n, index) => (
              <div key={index} title={index + ' h · ' + n}>
                <i style={{ height: Math.round((100 * n) / max) + '%' }} />
                <small>{String(index).padStart(2, '0')}</small>
              </div>
            ))}
          </div>
        )}
        <p>
          {t(
            'Lokal tid i Stockholm. Upprepade timmar summeras.',
            'Stockholm local time. Repeated hours are combined.',
          )}
        </p>
      </Block>
      <Block title={t('Möjliga förflyttningar', 'Possible movement')}>
        <p>
          {t(
            'Två signaler i olika rum inom fem minuter. Kan gälla olika personer.',
            'Two signals in different rooms within five minutes. May involve different people.',
          )}
        </p>
        <Grid
          columns={[t('Tid', 'Time'), t('Från', 'From'), t('Till', 'To'), t('Tidsskillnad', 'Interval')]}
          rows={paths.slice(0, 25)}
        />
      </Block>
    </>
  )
}

const strategySchema = z.object({
  motion: z.boolean(),
  darkMinutes: z.number().min(0).max(1440),
  brightMinutes: z.number().min(0).max(1440),
  minimumKwh: z.number().nonnegative(),
})
const baseStrategy = { motion: false, darkMinutes: 5, brightMinutes: 15, minimumKwh: 0 }
function Shadow({ period }: { period: Period }) {
  const { inventory, t, settings, save } = useLab()
  const lights = inventory.devices.filter((d) => d.class === 'light' && d.capabilities.onoff)
  const [motion, useMotion] = useState(false)
  const inputs = inventory.devices.filter(
    (d) => d.capabilities[motion ? 'alarm_motion' : 'measure_luminance'],
  )
  const [input, setInput] = useState(''),
    [light, setLight] = useState('')
  const [selected, select] = useState('')
  const currentInput = inputs.find((d) => input === d.id) ?? inputs[0]
  const currentLight =
    lights.find((d) => light === d.id) ?? lights.find((d) => d.zone === currentInput?.zone) ?? lights[0]
  const [invalid, warn] = useState(false)
  const active = settings.experiments.find((item) => item.id === selected) ?? settings.experiments.at(-1)
  const title = (e: ShadowExperiment) => {
    const source = inventory.devices.find((d) => d.id === e.input)?.name ?? '—'
    const target = inventory.devices.find((d) => d.id === e.light)?.name ?? '—'
    return source + ' → ' + target + ' · ' + stamp(e.start)
  }
  return (
    <>
      <Block title={t('Nytt skuggexperiment', 'New shadow experiment')}>
        <p className="purple">
          {t(
            'Endast simulering. Alternativet beräknas på lokalt sparade händelser när du öppnar rapporten. Inga ändringar skickas till Homey.',
            'Simulation only. Alternatives are evaluated from local observations when you open the report. Nothing is sent to Homey.',
          )}
        </p>
        <div className="row">
          <select
            value={motion ? 'motion' : 'lux'}
            aria-label={t('Strategi', 'Strategy')}
            onChange={(event) => useMotion(event.target.value === 'motion')}
          >
            <option value="lux">{t('Luxhysteres', 'Lux hysteresis')}</option>
            <option value="motion">{t('Rörelsetimer', 'Motion timeout')}</option>
          </select>
          {!!currentInput && (
            <Pick
              title={t('Sensor', 'Sensor')}
              items={inputs}
              current={currentInput.id}
              onSelect={setInput}
            />
          )}
          {!!currentLight && (
            <Pick title={t('Lampa', 'Lamp')} items={lights} current={currentLight.id} onSelect={setLight} />
          )}
        </div>
        {!currentInput || !currentLight ? (
          <Empty>
            {t(
              'Välj en strategi med tillgänglig sensor och lampa.',
              'Choose a strategy with an available sensor and lamp.',
            )}
          </Empty>
        ) : (
          <form
            className="intel-form"
            key={String(motion)}
            onSubmit={(event) => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const n = (key: string) => Number(data.get(key))
              const strategy = {
                motion,
                darkMinutes: motion ? 0 : n('on'),
                brightMinutes: n('off'),
                minimumKwh: n('minimum'),
              }
              const dark = motion ? 40 : n('dark'),
                bright = motion ? 100 : n('bright')
              const start = data.get('period') === 'future' ? Date.now() : period.until - n('days') * DAY
              const plan = {
                id: Date.now().toString(36),
                input: currentInput.id,
                light: currentLight.id,
                watts: n('watts'),
                dark,
                bright,
                start,
                end: start + n('days') * DAY,
              }
              warn(dark >= bright)
              if (dark >= bright) return
              save({
                experiments: [...settings.experiments, plan],
                intelligence: { ...settings.intelligence, ['shadow/' + plan.id]: JSON.stringify(strategy) },
              })
              select(plan.id)
            }}
          >
            <label>
              {t('Period', 'Period')}
              <select name="period">
                <option value="past">{t('Historisk', 'Historical')}</option>
                <option value="future">{t('Från nu', 'From now')}</option>
              </select>
            </label>
            <label>
              {t('Dygn', 'Days')}
              <input type="number" name="days" min={1} max={30} defaultValue={7} required />
            </label>
            {!motion && (
              <>
                <label>
                  {t('På under (lx)', 'On below (lx)')}
                  <input type="number" name="dark" min={0} max={999999} defaultValue={40} required />
                </label>
                <label>
                  {t('Av över (lx)', 'Off above (lx)')}
                  <input type="number" name="bright" min={1} max={1000000} defaultValue={80} required />
                </label>
                <label>
                  {t('Vänta på (min)', 'On delay (min)')}
                  <input type="number" name="on" min={0} max={1440} defaultValue={5} required />
                </label>
              </>
            )}
            <label>
              {t('Vänta av (min)', 'Off delay (min)')}
              <input type="number" name="off" min={0} max={1440} defaultValue={motion ? 5 : 15} required />
            </label>
            <label>
              {t('Antaget W', 'Assumed W')}
              <input type="number" name="watts" min={0} max={100000} defaultValue={10} required />
            </label>
            <label>
              {t('Sparmål kWh', 'Savings goal kWh')}
              <input type="number" name="minimum" min={0} step="any" defaultValue={0} required />
            </label>
            <button className="btn primary" disabled={settings.experiments.length >= 50}>
              <Plus />
              {t('Skapa', 'Create')}
            </button>
          </form>
        )}
        {invalid && (
          <p role="alert" className="amber">
            {t('Kontrollera luxgränserna.', 'Check lux limits.')}
          </p>
        )}
        {settings.experiments.length >= 50 && (
          <p className="amber">{t('Högst 50 experiment.', 'Limit of 50 experiments.')}</p>
        )}
      </Block>
      {active ? (
        <Block
          title={t('Sparade experiment', 'Saved experiments') + ' · ' + settings.experiments.length}
          tools={
            <Pick
              title={t('Välj experiment', 'Choose experiment')}
              items={settings.experiments.map((e) => ({ id: e.id, name: title(e) }))}
              current={active.id}
              onSelect={select}
            />
          }
        >
          <ShadowReport plan={active} now={period.until} />
        </Block>
      ) : (
        <Block title={t('Sparade experiment', 'Saved experiments')}>
          <Empty />
        </Block>
      )}
    </>
  )
}
function ShadowReport({ plan, now }: { plan: ShadowExperiment; now: number }) {
  const { settings, t } = useLab()
  const strategy = read(settings.intelligence['shadow/' + plan.id], strategySchema, baseStrategy)
  const { motion } = strategy
  const period = { from: plan.start, until: Math.min(now, plan.end) }
  const inputs = useSeries(plan.input, motion ? 'alarm_motion' : 'measure_luminance', period)
  const light = useSeries(plan.light, 'onoff', period)
  const result = useMemo(() => {
    if (
      !inputs.data ||
      !light.data ||
      period.from >= period.until ||
      plan.bright <= plan.dark ||
      plan.dark < 0 ||
      plan.bright > 10000000 ||
      plan.watts > 10000000
    )
      return null
    // Encode the binary state into the same strict threshold timer used by the lux model.
    const readings = motion
      ? inputs.data.map((item) => ({
          ...item,
          value: item.value === true ? 0 : item.value === false ? 200 : null,
        }))
      : inputs.data
    return compareShadow(readings, light.data, period.from, period.until, {
      dark: plan.dark,
      bright: plan.bright,
      watts: plan.watts,
      darkMinutes: strategy.darkMinutes,
      brightMinutes: strategy.brightMinutes,
      maxGapMinutes: motion ? 1440 : 60,
    })
  }, [
    inputs.data,
    light.data,
    period.from,
    period.until,
    motion,
    plan,
    strategy.brightMinutes,
    strategy.darkMinutes,
  ])
  const m = result?.metrics
  const state = (on: boolean) => (on ? t('På', 'On') : t('Av', 'Off'))
  return (
    <>
      <p>
        {stamp(plan.start)} – {stamp(plan.end)} ·{' '}
        {now < plan.end ? t('Pågår', 'In progress') : t('Avslutat intervall', 'Interval ended')} ·{' '}
        {plan.watts} W · {motion ? t('Rörelse', 'Motion') : plan.dark + '/' + plan.bright + ' lx'} ·{' '}
        {strategy.darkMinutes}/{strategy.brightMinutes} min
      </p>
      <p>
        {motion
          ? t(
              'Tänd direkt vid rörelse och släck efter obruten frånvaro. Signalen gäller högst 24 timmar.',
              'Turn on immediately on motion and off after continuous absence. Signal expires after 24 hours.',
            )
          : t(
              'Ljusändringar kan påverka nästa luxvärde. Mätvärden gäller högst 60 minuter.',
              'Changes in lighting may influence later lux readings. Samples expire after 60 minutes.',
            )}
      </p>
      <p>
        {t(
          'Det virtuella ljuset startar släckt. Faktiskt läge antas bestå mellan händelser. Endast gemensamt känd tid jämförs. Avvikelser är tidsintervall och bevisar ingen orsak.',
          'The virtual lamp starts off. Observed states are held between events. Only common coverage is compared. Divergence intervals do not establish cause.',
        )}
      </p>
      <State query={inputs}>
        <State query={light}>
          {m && result ? (
            <>
              <Stats
                items={[
                  [t('Observerad tid', 'Observed time'), hours(m.actualMs)],
                  [
                    t('Simulerad tid', 'Simulated time'),
                    <span className="purple">{hours(m.simulatedMs)}</span>,
                  ],
                  [t('Skillnad', 'Difference'), hours(m.savedMs)],
                  [t('Beräknad besparing', 'Estimated savings'), value(m.savedKWh, ' kWh', 3)],
                  [t('Avvikelser', 'Divergences'), result.divergences.length],
                  [t('Täckning', 'Coverage'), value(100 * result.coverage, ' %')],
                ]}
              />
              <p>
                {t('Sparmål', 'Savings goal')} {strategy.minimumKwh} kWh ·{' '}
                {m.savedKWh >= strategy.minimumKwh
                  ? t('Inom målet för jämförd tid', 'Met for compared time')
                  : t('Under målet för jämförd tid', 'Below goal for compared time')}{' '}
                · {t('Möjlig komfortförlust', 'Potential comfort loss')} {hours(m.darkWhileOffMs)}
              </p>
              <Grid
                columns={[
                  t('Från', 'From'),
                  t('Till', 'Until'),
                  t('Observerat', 'Observed'),
                  t('Simulerat', 'Simulated'),
                ]}
                rows={result.divergences.map((g) => [
                  stamp(g.from),
                  stamp(g.until),
                  state(g.actual),
                  <span className="purple">{state(g.on)}</span>,
                ])}
              />
            </>
          ) : (
            <Empty>
              {t(
                'Gemensamma observationer saknas. Uppdatera när båda källorna har mätvärden.',
                'No overlapping observations. Refresh when both sources have readings.',
              )}
            </Empty>
          )}
        </State>
      </State>
    </>
  )
}

export default function Intelligence({ page }: { page: string }) {
  const { t, mode } = useLab()
  const [days, setDays] = useState(7)
  const [until, refresh] = useState(() => Date.now())
  const period = useMemo(() => ({ from: until - days * DAY, until }), [days, until])
  return (
    <div className="intel">
      <div className="row">
        {page !== 'shadow' && (
          <div className="segments">
            {[1, 7, 30].map((n) => (
              <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>
                {n} d
              </button>
            ))}
          </div>
        )}
        <small>
          {mode === 'demo'
            ? t('Syntetisk historik', 'Synthetic history')
            : t('Lokal historik', 'Local history')}{' '}
          · {page !== 'shadow' && stamp(period.from) + ' – '}
          {stamp(until)}
        </small>
        <button className="btn end" onClick={() => refresh(Date.now())}>
          <RefreshCw />
          {t('Uppdatera', 'Refresh')}
        </button>
      </div>
      {page === 'energy' ? (
        <Energy period={period} />
      ) : page === 'climate' ? (
        <Climate period={period} />
      ) : page === 'lighting' ? (
        <Lighting period={period} />
      ) : page === 'shadow' ? (
        <Shadow period={period} />
      ) : (
        <Activity period={period} cleaning={page === 'cleaning'} />
      )}
    </div>
  )
}

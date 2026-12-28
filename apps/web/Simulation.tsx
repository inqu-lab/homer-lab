import { useEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, RotateCcw, Save } from 'lucide-react'
import { init, use } from 'echarts/core'
import {
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  DataZoomComponent,
} from 'echarts/components'
import { LineChart } from 'echarts/charts'
import { CanvasRenderer } from 'echarts/renderers'
import type { Flow, Inventory, Sample, Translate } from '../../packages/domain/index.js'
import {
  alternatives,
  daylight,
  reference,
  simulateLux,
  validateLux,
  type LuxConfig,
} from '../../packages/simulation/lux.js'
import { parseFlow } from '../../packages/flows/parser.js'
import { translate } from '../../packages/simulation/translate.js'
import { simulate, type Trace, type Input } from '../../packages/simulation/engine.js'
import './simulation.css'

use([
  GridComponent,
  DataZoomComponent,
  TooltipComponent,
  MarkAreaComponent,
  MarkLineComponent,
  LineChart,
  CanvasRenderer,
])

interface Props {
  inventory: Inventory
  t: Translate
  series: (id: string, key: string, from: number, to: number) => Promise<Sample[]>
  scenarios: Record<string, string>
  save: (name: string, config: string) => void
}

const hour = 3600000
const syntheticStart = Date.UTC(2025, 0, 5, 23)
const zone = 'Europe/Stockholm'
const stamp = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: zone,
})
const clock = new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: zone })
const duration = (ms: number) => Math.round(ms / 60000) + ' min'
type Outcome = ReturnType<typeof simulateLux>
type TraceProps = { t: Translate; trace: Trace[] }

function TraceTable({ t, trace }: TraceProps) {
  const [offset, setOffset] = useState(0)
  const [all, setAll] = useState(false)
  const rows = all ? trace : trace.filter((e) => !['test', 'input'].includes(e.kind))
  const start = offset >= rows.length ? 0 : offset
  const label = {
    input: t('Indata', 'Input'),
    test: t('Villkor', 'Condition'),
    scheduled: t('Väntar', 'Scheduled'),
    cancelled: t('Avbruten', 'Cancelled'),
    write: t('Ändring', 'Write'),
    unsupported: t('Saknar stöd', 'Unsupported'),
    unknown: t('Okänt', 'Unknown'),
    restart: t('Omstart', 'Restart'),
    limit: t('Avbruten körning', 'Limit reached'),
  }
  return (
    <section className="panel">
      <div className="sim-bar">
        <h2>{t('Simulerad händelselogg', 'Simulation trace')}</h2>
        <label className="sim-check">
          <input
            type="checkbox"
            checked={all}
            onChange={(event) => {
              setAll(event.target.checked)
              setOffset(0)
            }}
          />
          {t('Visa även indata och villkor', 'Include input and conditions')}
        </label>
      </div>
      {rows.length ? (
        <>
          <div className="sim-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    t('Tid', 'Time'),
                    t('Typ', 'Type'),
                    t('Regel', 'Rule'),
                    t('Nyckel', 'Key'),
                    t('Värde', 'Value'),
                    t('Planerad tid', 'Due'),
                  ].map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(start, start + 20).map((e, i) => (
                  <tr key={i}>
                    <td>{stamp.format(e.at)}</td>
                    <td>{label[e.kind]}</td>
                    <td>{e.rule ?? '–'}</td>
                    <td>{e.key ?? '–'}</td>
                    <td>{e.value == null ? '–' : String(e.value)}</td>
                    <td>{e.due == null ? '–' : stamp.format(e.due)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 20 && (
            <div className="sim-bar">
              <button className="btn" disabled={!start} onClick={() => setOffset(start - 20)}>
                {t('Föregående', 'Previous')}
              </button>
              <span>
                {start + 1}–{Math.min(rows.length, start + 20)} / {rows.length}
              </span>
              <button
                className="btn"
                disabled={start + 20 >= rows.length}
                onClick={() => setOffset(start + 20)}
              >
                {t('Nästa', 'Next')}
              </button>
            </div>
          )}
        </>
      ) : (
        <p>{t('Inga händelser för detta filter.', 'No events for this filter.')}</p>
      )}
    </section>
  )
}

interface ChartProps {
  t: Translate
  result: Outcome
  config: LuxConfig
  from: number
  until: number
}

function LuxChart({ t, result, config, from, until }: ChartProps) {
  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = element.current!
    const chart = init(node)
    const format = (at: number) =>
      until - from > 24 * hour ? stamp.format(at).slice(0, -3) : clock.format(at)
    const points = result.trace.filter((e) => e.kind === 'input').map((e) => [e.at, e.value])
    if (points.length) points.push([until, points.at(-1)![1]])
    const light = result.transitions.map((e) => [e.at, Number(e.on)])
    light.unshift([from, Number(config.initialOn)])
    light.push([until, light.at(-1)![1]])
    const on = t('På', 'On'),
      off = t('Av', 'Off')
    function render() {
      const css = getComputedStyle(node)
      const muted = css.getPropertyValue('--muted'),
        line = css.getPropertyValue('--line')
      const purple = css.getPropertyValue('--purple'),
        blue = css.getPropertyValue('--blue')
      const power = t('Simulerat ljus', 'Simulated light')
      const axisLabel = { color: muted, fontSize: 11, hideOverlap: true }
      chart.setOption({
        animation: false,
        grid: { top: 16, left: 50, right: 40, bottom: 60 },
        tooltip: { trigger: 'axis', renderMode: 'richText' },
        dataZoom: [
          { type: 'inside', zoomOnMouseWheel: 'ctrl' },
          {
            type: 'slider',
            bottom: 4,
            height: 18,
            borderColor: line,
            fillerColor: '#9282f029',
            showDetail: false,
          },
        ],
        xAxis: {
          type: 'time',
          min: from,
          max: until,
          axisLabel: { ...axisLabel, formatter: format },
          axisLine: { lineStyle: { color: line } },
          axisPointer: { label: { formatter: ({ value }: { value: number }) => stamp.format(value) } },
        },
        yAxis: [
          { type: 'value', min: 0, axisLabel, splitLine: { lineStyle: { color: line } } },
          {
            type: 'value',
            min: 0,
            max: 1,
            interval: 1,
            splitLine: { show: false },
            axisLabel: { ...axisLabel, color: purple, formatter: (v: number) => (v ? on : off) },
          },
        ],
        series: [
          {
            type: 'line',
            name: 'Lux',
            data: points,
            showSymbol: false,
            step: 'end',
            color: blue,
            lineStyle: { width: 1.6 },
            connectNulls: false,
            markLine: {
              symbol: 'none',
              silent: true,
              label: { position: 'insideEndTop' },
              lineStyle: { color: muted, type: 'dashed' },
              data: [{ yAxis: config.dark }, { yAxis: config.bright }],
            },
            markArea: {
              silent: true,
              itemStyle: { color: '#afaeb328' },
              data: result.gaps.map((gap) => [{ xAxis: gap.from }, { xAxis: gap.until }]),
            },
          },
          {
            type: 'line',
            yAxisIndex: 1,
            name: power,
            data: light,
            showSymbol: false,
            step: 'end',
            tooltip: { valueFormatter: (v: number) => (v ? on : off) },
            color: purple,
            areaStyle: { opacity: 0.1 },
          },
        ],
      })
    }
    render()
    const size = new ResizeObserver(() => chart.resize())
    size.observe(node)
    const theme = new MutationObserver(render)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => {
      theme.disconnect()
      size.disconnect()
      chart.dispose()
    }
  }, [result, config, from, until, t])
  return (
    <div
      ref={element}
      className="sim-chart"
      role="img"
      aria-label={t('Lux och simulerat ljus över tid', 'Lux and simulated light over time')}
    />
  )
}

interface LuxSetup {
  config: LuxConfig
  seed: number
  source: string
  until: number
  hours: number
}
const initialLux = (): LuxSetup => ({
  config: alternatives[1],
  seed: 42,
  source: '',
  hours: 24,
  until: Date.now(),
})

function ScenarioStore({
  t,
  save,
  scenarios,
  config,
  load,
  disabled,
}: Pick<Props, 'save' | 'scenarios' | 't'> & {
  config: string
  load: (raw: string) => void
  disabled: boolean
}) {
  const names = Object.keys(scenarios).filter((key) => {
    try {
      return Boolean(JSON.parse(scenarios[key]).copy) === Boolean(JSON.parse(config).copy)
    } catch {
      return false
    }
  })
  const [name, setName] = useState('')
  const [error, setError] = useState(false)
  return (
    <div className="sim-bar">
      <select
        value=""
        aria-label={t('Öppna scenario', 'Load scenario')}
        onChange={(event) => {
          const next = event.target.value
          if (!next) return
          try {
            load(scenarios[next])
            setName(next)
            setError(false)
          } catch {
            setError(true)
          }
        }}
      >
        <option value="">
          {t('Öppna scenario', 'Load scenario')} ({names.length})
        </option>
        {names.map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </select>
      <input
        placeholder={t('Scenarionamn', 'Scenario name')}
        aria-label={t('Scenarionamn', 'Scenario name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={60}
      />
      <button className="btn" disabled={disabled || !name.trim()} onClick={() => save(name.trim(), config)}>
        <Save size={15} />
        {Object.hasOwn(scenarios, name.trim())
          ? t('Skriv över', 'Overwrite')
          : t('Spara scenario', 'Save scenario')}
      </button>
      {error && <span role="alert">{t('Ogiltigt scenario.', 'Invalid scenario.')}</span>}
    </div>
  )
}

function LuxLab({ t, inventory, series, save, scenarios }: Props) {
  const [setup, setSetup] = useState(initialLux)
  const { config, source, seed, until: savedEnd, hours } = setup
  const [samples, setSamples] = useState<Sample[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const sensors = inventory.devices.flatMap((d) =>
    Object.keys(d.capabilities)
      .filter((key) => key.split('.')[0] === 'measure_luminance')
      .map((key) => ({
        value: JSON.stringify([d.id, key]),
        label: d.name + (key.includes('.') ? ' · ' + key : ''),
      })),
  )
  const until = source ? savedEnd : syntheticStart + 24 * hour
  const from = source ? until - hours * hour : syntheticStart
  const update = (patch: Partial<LuxSetup>) => setSetup((prev) => ({ ...prev, ...patch }))
  const edit = (patch: Partial<LuxConfig>) => update({ config: { ...config, ...patch } })
  const valid = validateLux(config) && Number.isSafeInteger(seed)
  const history = useRef(series)
  history.current = series
  useEffect(() => {
    let cancelled = false
    setError(false)
    setSamples(null)
    if (!source) {
      if (Number.isSafeInteger(seed)) setSamples(daylight(seed, from, until))
    } else {
      const [id, key] = JSON.parse(source)
      history.current(id, key, from, until).then(
        (data) => {
          if (!cancelled) setSamples(data)
        },
        () => {
          if (!cancelled) setError(true)
        },
      )
    }
    return () => {
      cancelled = true
    }
  }, [source, seed, from, until, attempt])

  const runs = useMemo(() => {
    if (!samples || !valid) return []
    const options = [
      reference,
      ...alternatives
        .slice(1)
        .filter(
          (option) =>
            option.dark !== config.dark ||
            option.bright !== config.bright ||
            option.brightMinutes !== config.brightMinutes ||
            option.darkMinutes !== config.darkMinutes,
        ),
      config,
    ]
    return options.map((option, i) => {
      const c = {
        ...option,
        initialOn: config.initialOn,
        watts: config.watts,
        maxGapMinutes: config.maxGapMinutes,
      }
      return { c, run: simulateLux(samples, c, from, until), custom: i === options.length - 1 }
    })
  }, [samples, valid, config, from, until])
  const result = runs.at(-1)?.run
  const fields: [Exclude<keyof LuxConfig, 'initialOn'>, string][] = [
    ['dark', t('På under (lux)', 'On below (lux)')],
    ['bright', t('Av över (lux)', 'Off above (lux)')],
    ['darkMinutes', t('Vänta på (min)', 'On delay (min)')],
    ['brightMinutes', t('Vänta av (min)', 'Off delay (min)')],
    ['watts', t('Antagen effekt (W)', 'Assumed power (W)')],
    ['maxGapMinutes', t('Giltighet (min)', 'Expiry (min)')],
  ]
  const baseline = runs[0]?.run.metrics?.onMs
  const kWh = new Intl.NumberFormat(t('sv-SE', 'en-GB'), { maximumFractionDigits: 4 })
  const count = samples?.length ?? 0
  return (
    <>
      <section className="panel">
        <div className="sim-bar">
          <h2>{t('Ljusstyrning med hysteres', 'Lux hysteresis')}</h2>
          <button className="btn" onClick={() => setSetup(initialLux())}>
            <RotateCcw size={14} />
            {t('Återställ', 'Reset')}
          </button>
        </div>
        <div className="sim-fields">
          <label>
            {t('Indata', 'Input')}
            <select
              aria-label={t('Indata', 'Input')}
              value={source}
              onChange={(event) => update({ source: event.target.value, until: Date.now() })}
            >
              <option value="">{t('Syntetiskt dygn', 'Synthetic day')}</option>
              {source && !sensors.some((s) => s.value === source) && (
                <option value={source}>{t('Historisk sensor', 'Historical sensor')}</option>
              )}
              {sensors.map((sensor) => (
                <option key={sensor.value} value={sensor.value}>
                  {sensor.label}
                </option>
              ))}
            </select>
          </label>
          {source ? (
            <label>
              {t('Historik', 'History')}
              <select value={hours} onChange={(e) => update({ hours: +e.target.value, until: Date.now() })}>
                {[6, 24, 72, 168].map((value) => (
                  <option key={value} value={value}>
                    {value} h
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {t('Slumpfrö', 'Seed')}
              <input
                type="number"
                step={1}
                value={Number.isFinite(seed) ? seed : ''}
                onChange={(e) => update({ seed: e.target.valueAsNumber })}
              />
            </label>
          )}
          {fields.map(([key, title]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                min={key === 'maxGapMinutes' ? 1 : 0}
                step="any"
                value={Number.isFinite(config[key]) ? config[key] : ''}
                onChange={(e) => edit({ [key]: e.target.valueAsNumber })}
              />
            </label>
          ))}
          <label>
            {t('Startläge', 'Initial state')}
            <select
              value={Number(config.initialOn)}
              onChange={(e) => edit({ initialOn: e.target.value === '1' })}
            >
              <option value={0}>{t('Släckt', 'Off')}</option>
              <option value={1}>{t('Tänt', 'On')}</option>
            </select>
          </label>
        </div>
        <ScenarioStore
          t={t}
          save={save}
          scenarios={scenarios}
          disabled={!valid}
          config={JSON.stringify({ version: 1, setup })}
          load={(raw) => {
            const stored = JSON.parse(raw)
            const next = stored.setup
            if (
              stored.version !== 1 ||
              !validateLux(next.config) ||
              !Number.isSafeInteger(next.seed) ||
              typeof next.source !== 'string' ||
              !Number.isSafeInteger(next.until) ||
              Math.abs(next.until) > 864000000000000 ||
              ![6, 24, 72, 168].includes(next.hours)
            )
              throw new Error()
            if (next.source) {
              const input = JSON.parse(next.source)
              if (!Array.isArray(input) || input.length !== 2 || !input.every((id) => typeof id === 'string'))
                throw new Error()
            }
            setSetup(next)
          }}
        />
      </section>
      {!valid ? (
        <section className="panel" role="alert">
          {t(
            'Kontrollera värdena. Gränsen för av måste vara högre än gränsen för på. Använd ett heltal som slumpfrö.',
            'Check values. The off threshold must exceed the on threshold. Use an integer seed.',
          )}
        </section>
      ) : error ? (
        <section className="panel" role="alert">
          {t('Kunde inte läsa historiken.', 'Failed to read history.')}{' '}
          <button className="btn" onClick={() => setAttempt(attempt + 1)}>
            {t('Försök igen', 'Retry')}
          </button>
        </section>
      ) : !result ? (
        <section className="panel" role="status">
          {t('Läser mätningar…', 'Loading measurements…')}
        </section>
      ) : result.limited ? (
        <section className="panel" role="alert">
          {t('Steggränsen nåddes. Välj kortare tid.', 'Step limit reached. Select a shorter interval.')}
        </section>
      ) : !result.metrics ? (
        <section className="panel">
          {t('Inga användbara luxvärden för perioden.', 'No usable lux values for the interval.')}
        </section>
      ) : (
        <>
          <section className="panel">
            <div className="sim-bar">
              <h2>{t('Ljus över tid', 'Light over time')}</h2>
              <span className="sim-key">
                <i />
                Lux
                <i />
                {t('Simulerat ljus', 'Simulated light')}
              </span>
              <span>
                {Math.round(result.coverage * 100)} % {t('täckning', 'coverage')} · {count}{' '}
                {t('värden', 'samples')}
              </span>
            </div>
            <LuxChart t={t} result={result} config={config} from={from} until={until} />
            <p>
              {source ? t('Lokal historik', 'Local history') : t('Syntetiska värden', 'Synthetic readings')} ·{' '}
              {stamp.format(from)} – {stamp.format(until)} · Europe/Stockholm
            </p>
            <p>
              {t(
                'Tiden börjar om när gränsvillkoret bryts. Grå luckor stoppar väntetiden och räknas bort från drifttiden. Lampans läge antas vara oförändrat.',
                'Crossing back cancels the timer. Grey gaps cancel waits and are excluded from runtime. Lamp state is assumed unchanged.',
              )}
            </p>
            {source && (
              <p className="sim-warn">
                {t(
                  'Glesa mätningar och medelvärden kan dölja tröskelpassager. Ändrat ljus kan påverka sensorn.',
                  'Sparse or aggregated readings can hide crossings. Changing the light can affect the sensor.',
                )}
              </p>
            )}
          </section>
          <section className="panel">
            <h2>{t('Scenariojämförelse', 'Scenario comparison')}</h2>
            <div className="sim-scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      'Lux',
                      t('Väntan (min)', 'Delay (min)'),
                      t('På / av', 'On / off'),
                      t('Först på', 'First on'),
                      t('Sist av', 'Last off'),
                      t('Drifttid', 'Runtime'),
                      'Δ',
                      '≈ kWh',
                      t('Korta cykler', 'Short cycles'),
                      t('Mörkt & släckt', 'Dark & off'),
                    ].map((title) => (
                      <th key={title}>{title}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {runs.map(({ c, run, custom }, i) => {
                    const m = run.metrics
                    const diff = (m?.onMs ?? 0) - (baseline ?? 0)
                    return (
                      <tr key={i} className={custom ? 'sim-current' : undefined}>
                        <td>
                          {c.dark}/{c.bright} {custom ? t('· test', '· test') : !i && t('· bas', '· base')}
                        </td>
                        <td>
                          {c.darkMinutes} / {c.brightMinutes}
                        </td>
                        {m ? (
                          <>
                            <td>
                              {m.activations} / {m.deactivations}
                            </td>
                            <td>{m.firstOn == null ? '–' : stamp.format(m.firstOn)}</td>
                            <td>{m.lastOff == null ? '–' : stamp.format(m.lastOff)}</td>
                            <td>{duration(m.onMs)}</td>
                            <td>{!i || baseline == null ? '–' : (diff > 0 ? '+' : '') + duration(diff)}</td>
                            <td>{kWh.format(m.kWh)}</td>
                            <td>{m.shortCycles}</td>
                            <td>{duration(m.darkWhileOffMs)}</td>
                          </>
                        ) : (
                          <td colSpan={8}>–</td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p>
              {t(
                'Δ visar ändrad drifttid mot basen. Tändningar under 5 min och tid under respektive mörkergräns med släckt lampa är möjliga komfortproblem.',
                'Δ compares runtime with the baseline. Cycles shorter than 5 min and time spent off below each threshold indicate possible comfort issues.',
              )}
            </p>
          </section>
          <TraceTable t={t} trace={result.trace} />
        </>
      )}
    </>
  )
}

export default function Simulation(props: Props) {
  const { t } = props
  const [copy, setCopy] = useState(false)
  return (
    <div className="sim-lab">
      <div className="sim-bar">
        <span className="sim-safety">
          <FlaskConical size={16} />
          {t('Isolerad simulering', 'Isolated simulation')}
        </span>
        <span>{t('Inga kommandon skickas till Homey.', 'No commands sent to Homey.')}</span>
      </div>
      <div className="sim-bar">
        <button className="btn" aria-pressed={!copy} onClick={() => setCopy(false)}>
          {t('Luxhysteres', 'Lux hysteresis')}
        </button>
        <button className="btn" aria-pressed={copy} onClick={() => setCopy(true)}>
          {t('Virtuell Flow-kopia', 'Virtual Flow copy')}
        </button>
      </div>
      {copy ? <FlowLab {...props} /> : <LuxLab {...props} />}
    </div>
  )
}

type Copy = {
  id: string
  name: string
  advanced: boolean
  raw: string
  initial: string
  synthetic: string
  trigger: string
  history: boolean
  end: number
}

function example(input?: { example: Sample['value'] }) {
  const value = input?.example ?? 0
  return JSON.stringify(
    [
      { minute: 0, value },
      { minute: 30, value: typeof value === 'boolean' ? !value : typeof value === 'number' ? 120 : 'B' },
    ],
    null,
    2,
  )
}

function duplicate(flow: Flow, inventory: Inventory): Copy {
  const model = translate(parseFlow(flow), inventory)
  return {
    id: flow.id,
    name: flow.name,
    advanced: flow.advanced,
    raw: JSON.stringify(flow.raw, null, 2),
    trigger: model.inputs[0]?.key ?? '',
    initial: JSON.stringify(model.initial, null, 2),
    synthetic: example(model.inputs[0]),
    history: false,
    end: Date.now(),
  }
}
function compile(copy: Copy, inventory: Inventory) {
  try {
    const raw = JSON.parse(copy.raw)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    const parsed = parseFlow({ ...copy, raw, enabled: true })
    if (!parsed.cards.length || parsed.cards.length > 500) return
    return translate(parsed, inventory)
  } catch {
    return
  }
}
const primitive = (x: unknown) =>
  x === null || typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x)
function execute(copy: Copy, model: ReturnType<typeof translate>, history: Sample[] | null) {
  const binding = model.inputs.find((i) => i.key === copy.trigger)
  if (!binding) return
  const key = binding.key
  const from = copy.history ? copy.end - 24 * hour : syntheticStart
  const until = from + 24 * hour
  try {
    const initial = JSON.parse(copy.initial)
    if (
      !initial ||
      typeof initial !== 'object' ||
      Array.isArray(initial) ||
      !Object.values(initial).every(primitive)
    )
      return
    let samples: Input[]
    if (copy.history) {
      if (!history) return
      samples = history.map((s) => ({ at: s.at, key, value: s.quality === 'unknown' ? null : s.value }))
    } else {
      const events = JSON.parse(copy.synthetic)
      if (!Array.isArray(events)) return
      samples = events.map((event) => {
        if (
          !Number.isFinite(event.minute) ||
          event.minute < 0 ||
          event.minute > 1440 ||
          (!primitive(event.value) && event.restart !== true)
        )
          throw new Error()
        const at = from + Math.round(event.minute * 60000)
        return event.restart === true ? { at, restart: true } : { at, key, value: event.value }
      })
    }
    const result = simulate({ from, until, samples, initial, rules: model.rules, maxSteps: 60_000 })
    return { ...result, count: samples.length, from, until }
  } catch {
    return
  }
}

function FlowLab(props: Props) {
  const { t, inventory, series, save, scenarios } = props
  const flows = inventory.flows
  const [copy, setCopy] = useState<Copy | undefined>(() => {
    const flow =
      flows.find(
        (f) =>
          f.advanced &&
          Object.values(f.raw.cards ?? {}).some(
            (card: any) => typeof card?.id === 'string' && card.id.endsWith(':measure_luminance_changed'),
          ),
      ) ?? flows[0]
    return flow ? duplicate(flow, inventory) : undefined
  })
  const [history, setHistory] = useState<Sample[] | null>(null)
  const [error, setError] = useState(false)
  const model = useMemo(() => copy && compile(copy, inventory), [copy, inventory])
  const binding = model?.inputs.find((i) => i.key === copy?.trigger)
  const { id, cap } = binding ?? {}
  const end = copy?.end
  const historical = copy?.history
  useEffect(() => {
    let stale = false
    setHistory(null)
    setError(false)
    if (historical && id && cap && end) {
      series(id, cap, end - 24 * hour, end).then(
        (data) => {
          if (!stale) setHistory(data)
        },
        () => {
          if (!stale) setError(true)
        },
      )
    }
    return () => {
      stale = true
    }
  }, [id, cap, end, historical, series])
  const result = useMemo(() => copy && model && execute(copy, model, history), [copy, model, history])
  const update = (patch: Partial<Copy>) => setCopy((prev) => prev && { ...prev, ...patch })
  const config = JSON.stringify({ version: 1, copy })
  if (!copy) return <section className="panel">{t('Inga Flows har lästs in.', 'No Flows imported.')}</section>
  return (
    <>
      <section className="panel">
        <div className="sim-bar">
          <h2>{t('Virtuell kopia', 'Virtual copy')}</h2>
          <select
            aria-label={t('Välj Flow', 'Choose Flow')}
            value={copy.id}
            onChange={(event) => {
              const selected = flows.find((f) => f.id === event.target.value)
              if (selected) setCopy(duplicate(selected, inventory))
            }}
          >
            {!flows.some((f) => f.id === copy.id) && <option value={copy.id}>{copy.name}</option>}
            {flows.map((flow) => (
              <option key={flow.id} value={flow.id}>
                {flow.name}
              </option>
            ))}
          </select>
          <button
            className="btn"
            disabled={!flows.some((f) => f.id === copy.id)}
            onClick={() =>
              setCopy(
                duplicate(
                  flows.find((f) => f.id === copy.id)!,
                  inventory,
                ),
              )
            }
          >
            <RotateCcw size={14} />
            {t('Läs originalet', 'Reload original')}
          </button>
        </div>
        <p>
          {t(
            'Redigera kopians JSON. Resultatet uppdateras direkt. En utlösare spelas upp under 24 timmar. Övriga värden utgår från angivet startläge, där null betyder okänt.',
            'Edit the JSON copy. Results update immediately. One trigger stream plays for 24 hours. Other values start from the supplied initial state, where null means unknown.',
          )}
        </p>
        <div className="sim-bar">
          <select
            aria-label={t('Utlösare', 'Trigger')}
            value={binding?.key ?? ''}
            onChange={(event) => {
              const target = model?.inputs.find((i) => i.key === event.target.value)
              if (target) update({ trigger: target.key, synthetic: example(target) })
            }}
          >
            {!binding && <option value="">{t('Välj utlösare', 'Choose trigger')}</option>}
            {model?.inputs.map((input) => (
              <option key={input.key} value={input.key}>
                {input.name} · {input.cap}
              </option>
            ))}
          </select>
          <select
            aria-label={t('Indata', 'Input')}
            value={Number(copy.history)}
            onChange={(event) => update({ history: event.target.value === '1', end: Date.now() })}
          >
            <option value={0}>{t('Syntetiska värden', 'Synthetic values')}</option>
            <option value={1}>{t('Senaste 24 timmarna', 'Latest 24 hours')}</option>
          </select>
          {model && (
            <strong>
              {model.total - model.unsupported.length} / {model.total} {t('kort stöds', 'cards supported')}
            </strong>
          )}
        </div>
        {model && model.unsupported.length > 0 && (
          <p className="sim-warn">
            {t('Grenar avbryts vid kort utan stöd', 'Branches stop at unsupported cards')} ·{' '}
            {model.unsupported.join(', ')}
          </p>
        )}
        <div className="sim-editor">
          <label>
            {t('Flow-konfiguration', 'Flow configuration')}
            <textarea
              spellCheck={false}
              value={copy.raw}
              onChange={(event) => update({ raw: event.target.value })}
            />
          </label>
          <div>
            <label>
              {t('Startläge', 'Initial state')}
              <textarea
                spellCheck={false}
                value={copy.initial}
                onChange={(event) => update({ initial: event.target.value })}
              />
            </label>
            {!copy.history && (
              <label>
                {t('Händelser · minuter från start', 'Events · minutes from start')}
                <textarea
                  spellCheck={false}
                  value={copy.synthetic}
                  onChange={(event) => update({ synthetic: event.target.value })}
                />
              </label>
            )}
          </div>
        </div>
        <ScenarioStore
          t={t}
          save={save}
          scenarios={scenarios}
          disabled={!result || config.length > 200000}
          config={config}
          load={(raw) => {
            const { version, copy: next } = JSON.parse(raw)
            if (
              version !== 1 ||
              !next ||
              ![next.name, next.id, next.raw, next.synthetic, next.trigger, next.initial].every(
                (field) => typeof field === 'string',
              ) ||
              typeof next.advanced !== 'boolean' ||
              typeof next.history !== 'boolean' ||
              !Number.isSafeInteger(next.end) ||
              next.end < 24 * hour ||
              next.end > 864000000000000 ||
              !compile(next, inventory)
            )
              throw new Error()
            setCopy(next)
          }}
        />
        {config.length > 200000 && (
          <p role="alert">{t('Kopian är för stor för att spara.', 'Copy is too large to save.')}</p>
        )}
        {!model ? (
          <p role="alert">
            {t('Kontrollera JSON och antalet kort (1–500).', 'Check JSON and card count (1–500).')}
          </p>
        ) : !binding ? (
          <p role="alert">{t('En utlösare med stöd krävs.', 'Choose a supported trigger.')}</p>
        ) : copy.history && error ? (
          <p role="alert">
            {t('Historiken kunde inte hämtas.', 'Could not load history.')}{' '}
            <button className="btn" onClick={() => update({ end: Date.now() })}>
              {t('Försök igen', 'Retry')}
            </button>
          </p>
        ) : copy.history && !history ? (
          <p role="status">{t('Läser historik…', 'Loading history…')}</p>
        ) : !result ? (
          <p role="alert">
            {t('Kontrollera startläge och händelser.', 'Check initial state and input events.')}
          </p>
        ) : result.limited ? (
          <p role="alert">{t('Körningen avbröts efter 60 000 steg.', 'Stopped after 60,000 steps.')}</p>
        ) : !result.count ? (
          <p>{t('Inga utlösarvärden i intervallet.', 'No trigger samples in the interval.')}</p>
        ) : (
          <>
            <p>
              {stamp.format(result.from)} – {stamp.format(result.until)} · Europe/Stockholm · {result.count}{' '}
              {t('händelser', 'events')} · {result.steps} {t('steg', 'steps')}
            </p>
            <p>
              {t(
                'Modellen behandlar varje värde som en ny signal. Varje fördröjning körs separat. Glesa mätningar kan ge missvisande resultat.',
                'The model treats each value as a new signal. Delays run independently. Sparse samples may give misleading results.',
              )}
            </p>
          </>
        )}
      </section>
      {result && result.count > 0 && (
        <>
          <TraceTable t={t} trace={result.trace} />
          {!result.limited && (
            <section className="panel">
              <h2>{t('Simulerat slutläge', 'Simulated final state')}</h2>
              <pre className="sim-scroll">{JSON.stringify(result.state, null, 2)}</pre>
            </section>
          )}
        </>
      )}
    </>
  )
}

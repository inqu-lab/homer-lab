import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Activity,
  CalendarClock,
  DoorOpen,
  House,
  Lightbulb,
  LocateFixed,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCw,
  Save,
  Scan,
  Thermometer,
  Upload,
  UserRound,
  X,
  Zap,
} from 'lucide-react'
import type { Device, StateSnapshot } from '../../packages/domain/index.js'
import {
  clamp,
  height,
  layers,
  marker,
  measurement,
  place,
  schematic,
  width,
  type Layer,
  type Plan,
  type Position,
} from '../../packages/twin/index.js'
import { display, fieldTime, fromField, stamp, useData, useLab } from './shared.js'
import './twin.css'

function symbol(d: Device, layer: Layer) {
  const key = measurement(d, layer)?.id
  if (key === 'alarm_motion' || key === 'alarm_presence') return UserRound
  if (key === 'locked') return Lock
  if (key === 'alarm_contact') return DoorOpen
  if (key?.includes('temperature')) return Thermometer
  if (key?.includes('power')) return Zap
  if (d.class === 'light') return Lightbulb
  if (key === 'onoff') return Power
  return Activity
}
const viewport = { x: 0, y: 0, zoom: 1 }
type Drag = {
  pointer: number
  startX: number
  startY: number
  before: typeof viewport
  device?: { id: string; pos: Position }
}

export default function Twin() {
  const { t, settings, inventory, updated, mode, focus, first, post, go } = useLab()
  const [saved, setSaved] = useState(settings.floors.length > 0)
  const [plans, setPlans] = useState<Plan[]>(() => (saved ? settings.floors : schematic(inventory, t)))
  const [index, floor] = useState(0)
  const [layer, setLayer] = useState<Layer>('overview')
  const [selected, select] = useState('')
  const [expanded, expand] = useState(false)
  const [edit, editing] = useState(false)
  const [dirty, mark] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, warn] = useState('')
  const [placing, setPlacing] = useState(false)
  const [name, setName] = useState('')
  const [points, draw] = useState<number[][] | null>(null)
  const [at, time] = useState<number | null>(focus && /^\d{1,15}$/.test(focus) ? Number(focus) : null)
  const [playing, play] = useState(false)
  const [view, setView] = useState(viewport)
  const [preview, move] = useState<{ id: string; pos: Position }>()
  const drag = useRef<Drag | null>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const plan = plans[index]
  const snapshot = useData<StateSnapshot | null>('state?at=' + at, at != null)
  const data = at == null ? inventory : snapshot.data?.inventory
  const devices = data?.devices ?? []
  const device = devices.find((d) => d.id === selected)
  const room = data?.zones.find((z) => z.id === device?.zone)?.name
  const current = selected && Object.hasOwn(plan.positions, selected) ? plan.positions[selected] : undefined
  const source = mode === 'demo' ? t('Syntetiska data', 'Synthetic data') : 'Homey'
  const layersText = [
    t('Översikt', 'Overview'),
    t('Belysning', 'Lighting'),
    t('Temperatur', 'Temperature'),
    t('Luftfuktighet', 'Humidity'),
    t('Närvaro', 'Presence'),
    t('Energi', 'Energy'),
    t('Dörrar', 'Doors'),
    t('Diagnostik', 'Diagnostics'),
  ]
  const firstAt = first ?? updated
  const now = Date.now()
  const change = (next: Plan[]) => {
    setPlans(next)
    mark(true)
    warn('')
  }
  const patch = (partial: Partial<Plan>) =>
    change(plans.map((f, i) => (i === index ? { ...f, ...partial } : f)))
  const selectFloor = (i: number) => {
    floor(i)
    setView(viewport)
    select('')
    setPlacing(false)
    draw(null)
    warn('')
  }
  const zoom = (factor: number) => {
    const next = clamp(view.zoom * factor, 1, 7)
    setView(
      next === 1
        ? viewport
        : {
            zoom: next,
            x: view.x + (width / 2) * (1 / view.zoom - 1 / next),
            y: view.y + (height / 2) * (1 / view.zoom - 1 / next),
          },
    )
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        expand(false)
        setPlacing(false)
        draw(null)
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  useEffect(() => {
    if (!playing || at == null || snapshot.isPending) return
    if (at >= updated || snapshot.isError || !snapshot.data) {
      play(false)
      return
    }
    const timer = setTimeout(() => time(Math.min(at + 300000, updated)), 1000)
    return () => clearTimeout(timer)
  }, [playing, at, updated, snapshot.isPending, snapshot.isError, snapshot.data])
  async function persist() {
    setSaving(true)
    warn('')
    const ok = await post('settings', { floors: plans })
    if (ok) {
      mark(false)
      setSaved(true)
      editing(false)
      setPlacing(false)
      draw(null)
    } else
      warn(
        t(
          'Kunde inte spara planen. Kontrollera bildstorlek och anslutning.',
          'Could not save this plan. Check image sizes and connectivity.',
        ),
      )
    setSaving(false)
  }
  function readImage(file: File) {
    const failure = () =>
      warn(
        t('Använd PNG, JPG eller SVG. Högst 2,8 MB per bild.', 'Use PNG, JPG or SVG up to 2.8 MB per image.'),
      )
    if (file.size > 2800000 || !['image/png', 'image/jpeg', 'image/svg+xml'].includes(file.type))
      return failure()
    const reader = new FileReader()
    reader.onerror = failure
    reader.onload = () => {
      const image = String(reader.result)
      const img = new Image()
      img.onerror = failure
      img.onload = () => {
        if (plans.reduce((sum, p, i) => sum + (i === index ? 0 : p.image.length), image.length) > 7400000)
          return warn(
            t(
              'Bilderna överskrider den gemensamma gränsen på ca 5,5 MB.',
              'Combined image size exceeds approximately 5.5 MB.',
            ),
          )
        patch({ image })
      }
      img.src = image
    }
    reader.readAsDataURL(file)
  }

  function locate(e: PointerEvent<SVGSVGElement>) {
    const matrix = canvas.current?.getScreenCTM()
    return matrix ? new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse()) : null
  }
  function start(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0 || saving) return
    const point = locate(e)
    if (!point || point.x < 0 || point.x > width || point.y < 0 || point.y > height) return
    if (points) {
      draw([...points, [point.x, point.y]])
      return
    }
    if (placing && selected) {
      change(place(plans, index, selected, { x: point.x, y: point.y, rotation: current?.rotation ?? 0 }))
      setPlacing(false)
      return
    }
    const id = (e.target as Element).closest('[data-marker]')?.getAttribute('data-marker')
    if (id) select(id)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      pointer: e.pointerId,
      startX: point.x,
      startY: point.y,
      before: view,
      device: edit && id ? { id, pos: plan.positions[id] } : undefined,
    }
  }
  function dragging(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current,
      p = locate(e)
    if (!d || !p || d.pointer !== e.pointerId) return
    if (d.device) {
      const { id, pos } = d.device
      move({
        id,
        pos: {
          x: clamp(pos.x + p.x - d.startX, 16, width - 16),
          y: clamp(pos.y + p.y - d.startY, 16, height - 16),
          rotation: pos.rotation,
        },
      })
    } else if (view.zoom > 1) {
      setView({
        ...view,
        x: clamp(view.x + d.startX - p.x, 0, width * (1 - 1 / view.zoom)),
        y: clamp(view.y + d.startY - p.y, 0, height * (1 - 1 / view.zoom)),
      })
    }
  }
  function finish() {
    if (preview) change(place(plans, index, preview.id, preview.pos))
    move(undefined)
    drag.current = null
  }
  const unavailable = at != null && !data
  const disabled = saving || !!points
  const visible = devices.filter(
    (d) =>
      Object.hasOwn(plan.positions, d.id) &&
      (edit || layer === 'overview' || layer === 'diagnostics' || measurement(d, layer)),
  )
  const toggleEdit = () => {
    editing(!edit)
    setPlacing(false)
    draw(null)
    if (edit && dirty) {
      setPlans(settings.floors.length ? settings.floors : schematic(inventory, t))
      selectFloor(0)
      mark(false)
    }
  }
  return (
    <div className={'panel twin' + (expanded ? ' twin-expanded' : '')}>
      <div className="tw-bar">
        <House size={16} />
        <select
          aria-label={t('Våning', 'Floor')}
          value={index}
          onChange={(e) => selectFloor(Number(e.target.value))}
          disabled={disabled}
        >
          {plans.map((p, i) => (
            <option key={i} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        {!edit && (
          <select
            aria-label={t('Lager', 'Layer')}
            value={layer}
            onChange={(e) => setLayer(e.target.value as Layer)}
          >
            {layers.map((l, i) => (
              <option key={l} value={l}>
                {layersText[i]}
              </option>
            ))}
          </select>
        )}
        <div className="tw-space" />
        {!edit && (
          <button
            className="btn"
            aria-pressed={at != null}
            disabled={!updated}
            onClick={() => {
              time(at == null ? Math.max(firstAt, updated - 3600000) : null)
              play(false)
            }}
          >
            <CalendarClock />
            {at == null ? t('Historik', 'History') : t('Visa nuläge', 'Current state')}
          </button>
        )}
        {at == null && (
          <button className="btn" onClick={toggleEdit} disabled={saving}>
            {edit ? <X /> : <Pencil />}
            {edit ? t('Avbryt', 'Cancel') : t('Redigera', 'Edit')}
          </button>
        )}
        {edit && (
          <button
            className="btn primary"
            onClick={persist}
            disabled={disabled || plans.some((p) => !p.name.trim())}
          >
            <Save />
            {saving ? t('Sparar…', 'Saving…') : t('Spara', 'Save')}
          </button>
        )}
        <button className="btn" aria-label={t('Helskärm', 'Full screen')} onClick={() => expand(!expanded)}>
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      {at != null && (
        <div className="tw-bar tw-history">
          <button
            className="btn"
            aria-label={t('Spela upp eller pausa', 'Play or pause')}
            onClick={() => {
              if (!playing && at >= updated) time(firstAt)
              play(!playing)
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <input
            type="datetime-local"
            step="1"
            value={fieldTime(at)}
            aria-label={t('Historisk tid', 'Historical time')}
            onChange={(e) => {
              const value = fromField(e.target.value)
              if (Number.isFinite(value)) {
                play(false)
                time(clamp(value, 0, now))
              }
            }}
          />
          <input
            type="range"
            min={Math.min(firstAt, at)}
            max={Math.max(at, updated)}
            value={at}
            aria-label={t('Tidslinje', 'Timeline')}
            onChange={(e) => {
              play(false)
              time(+e.target.value)
            }}
          />
          <small>
            {t('5 min per steg · Aktuell plan', '5 min per step · Current plan')}{' '}
            {snapshot.data && ' · v' + snapshot.data.version}
          </small>
        </div>
      )}
      {error && (
        <div role="alert" className="tw-bar red">
          {error}
        </div>
      )}
      <div className="tw-body">
        <div className="tw-left">
          <div className="tw-note">
            <span>
              {saved
                ? t('Lokal plan', 'Local plan')
                : t('Schematisk plan från zoner · Antagna positioner', 'Zone schematic · Assumed positions')}
            </span>
            <span>
              {source} · {stamp(at ?? updated)}
            </span>
          </div>
          <div className="tw-stage">
            {unavailable ? (
              <div className="empty">
                {snapshot.isPending
                  ? t('Laddar tillstånd…', 'Loading state…')
                  : snapshot.isError
                    ? t('Kunde inte läsa historik.', 'Cannot read history.')
                    : t('Historiska värden saknas.', 'Historical values unavailable.')}
                {snapshot.isError && (
                  <button className="btn" onClick={() => snapshot.refetch()}>
                    {t('Försök igen', 'Retry')}
                  </button>
                )}
              </div>
            ) : (
              <svg
                className="tw-plan"
                ref={canvas}
                viewBox={[view.x, view.y, width / view.zoom, height / view.zoom].join(' ')}
                style={{ cursor: placing || points ? 'crosshair' : view.zoom > 1 ? 'grab' : 'default' }}
                onPointerDown={start}
                onPointerMove={dragging}
                onPointerUp={finish}
                onPointerCancel={() => {
                  move(undefined)
                  drag.current = null
                }}
              >
                {plan.image && <image href={plan.image} width={width} height={height} />}
                {plan.rooms
                  .filter((r) => r.points.length >= 3)
                  .map((r, i) => {
                    const x = Math.min(...r.points.map((p) => p[0])),
                      y = Math.min(...r.points.map((p) => p[1]))
                    return (
                      <g key={i}>
                        <polygon
                          points={r.points.join(' ')}
                          className="tw-room"
                          fillOpacity={plan.image ? 0.12 : 0.64}
                        />
                        <text x={x + 16} y={y + 29} className="tw-name">
                          {r.name.slice(0, 30)}
                        </text>
                      </g>
                    )
                  })}
                {device &&
                  current &&
                  plan.scale &&
                  plan.coverage &&
                  (device.capabilities.alarm_motion || device.capabilities.alarm_presence) && (
                    <circle
                      cx={current.x}
                      cy={current.y}
                      r={(width * plan.coverage) / plan.scale}
                      className="tw-coverage"
                    />
                  )}
                {visible.map((d) => {
                  const position = preview?.id === d.id ? preview.pos : plan.positions[d.id]
                  const { text, tone } = marker(d, edit ? 'overview' : layer, t)
                  const Icon = symbol(d, edit ? 'overview' : layer)
                  const cap = measurement(d, edit ? 'overview' : layer)
                  return (
                    <g
                      key={d.id}
                      data-marker={d.id}
                      tabIndex={0}
                      role="button"
                      aria-label={d.name}
                      transform={'translate(' + position.x + ' ' + position.y + ')'}
                      style={{ color: 'var(--' + tone + ')', cursor: edit ? 'move' : 'pointer' }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          select(d.id)
                        }
                      }}
                    >
                      <title>{d.name + ' · ' + text + ' · ' + source + ' · ' + stamp(cap?.updatedAt)}</title>
                      {selected === d.id && (
                        <circle r={26} fill="none" stroke="var(--blue)" strokeWidth="2" />
                      )}
                      <circle r={20} fill="var(--surface)" stroke="currentColor" strokeWidth="2.5" />
                      <g transform={'rotate(' + position.rotation + ')'}>
                        <path d="M-5 -18 L0 -26 L5 -18Z" fill="currentColor" />
                        <Icon x={-10} y={-10} width={20} height={20} />
                      </g>
                      <text y={40} textAnchor="middle" className="tw-value">
                        {text.slice(0, 12)}
                      </text>
                    </g>
                  )
                })}
                {points && (
                  <g>
                    <polyline points={points.join(' ')} className="tw-new" />
                    {points.map(([x, y], i) => (
                      <circle key={i} cx={x} cy={y} r={6} fill="var(--blue)" />
                    ))}
                  </g>
                )}
              </svg>
            )}
            <div className="tw-zoom">
              <button
                className="btn"
                disabled={view.zoom >= 7}
                aria-label={t('Zooma in', 'Zoom in')}
                onClick={() => zoom(1.35)}
              >
                <Plus />
              </button>
              <button
                className="btn"
                disabled={view.zoom <= 1}
                aria-label={t('Zooma ut', 'Zoom out')}
                onClick={() => zoom(1 / 1.35)}
              >
                <Minus />
              </button>
              <button
                className="btn"
                aria-label={t('Återställ vy', 'Reset view')}
                onClick={() => setView(viewport)}
              >
                <Scan />
              </button>
            </div>
          </div>
          <div className="tw-note">
            <span>
              {visible.length} {t('visade enheter', 'visible devices')}
            </span>
            <span>
              {points
                ? t('Klicka för att lägga till hörn.', 'Click to add vertices.')
                : placing
                  ? t('Välj en position på kartan.', 'Select a point on the map.')
                  : edit
                    ? t('Dra markörer för att flytta enheter.', 'Drag markers to move devices.')
                    : t('Välj en markör för att visa mätvärden.', 'Select a marker to inspect readings.')}
            </span>
          </div>
        </div>
        <fieldset disabled={saving} className="tw-side">
          <h3>{t('Enhet', 'Device')}</h3>
          <select
            value={selected}
            aria-label={t('Välj enhet', 'Select device')}
            onChange={(e) => {
              select(e.target.value)
              setPlacing(false)
              if (!edit) {
                const i = plans.findIndex((p) => Object.hasOwn(p.positions, e.target.value))
                if (i >= 0) {
                  floor(i)
                  setView(viewport)
                }
              }
            }}
          >
            <option value="">{t('Välj enhet', 'Select device')}</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {device && (
            <small>
              {[room, device.class, device.available === false ? t('Ej tillgänglig', 'Unavailable') : null]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
          {device && !edit && (
            <>
              {!current && <small>{t('Enheten saknar position.', 'The device has no position.')}</small>}
              {Object.values(device.capabilities).map((c) => (
                <div className="tw-reading" key={c.id}>
                  <small>{c.id}</small>
                  <b>{display(c.value, c.unit)}</b>
                  <small>
                    {source} · {stamp(c.updatedAt)}
                  </small>
                </div>
              ))}
              {current &&
                !!plan.scale &&
                !!plan.coverage &&
                (device.capabilities.alarm_motion || device.capabilities.alarm_presence) && (
                  <small>
                    {t('Antagen radie', 'Assumed radius')} · {plan.coverage} m
                  </small>
                )}
              {at == null && (
                <button className="btn" onClick={() => go('dependencies', device.id)}>
                  {t('Visa beroenden', 'View dependencies')}
                </button>
              )}
            </>
          )}
          {!edit && !device && (
            <p>
              {t(
                'Använd zonerna som utgångspunkt eller lägg till en egen ritning i redigeringsläget.',
                'Use zones as a starting point or add your own floor plan in edit mode.',
              )}
            </p>
          )}
          {edit && (
            <>
              {device && (
                <div className="tw-actions">
                  <button
                    className="btn"
                    disabled={!!points}
                    aria-pressed={placing}
                    onClick={() => setPlacing(!placing)}
                  >
                    <LocateFixed />
                    {t('Placera', 'Place')}
                  </button>
                  {current && (
                    <>
                      <button
                        className="btn"
                        onClick={() =>
                          change(
                            place(plans, index, device.id, {
                              ...current,
                              rotation: (current.rotation + 45) % 360,
                            }),
                          )
                        }
                      >
                        <RotateCw />
                        {current.rotation}°
                      </button>
                      <button
                        className="btn"
                        aria-label={t('Ta bort position', 'Remove position')}
                        onClick={() => change(place(plans, -1, device.id, current))}
                      >
                        <X />
                      </button>
                    </>
                  )}
                </div>
              )}
              <h3>{t('Våning', 'Floor')}</h3>
              <input
                value={plan.name}
                aria-label={t('Våningsnamn', 'Floor name')}
                maxLength={100}
                onChange={(e) => patch({ name: e.target.value })}
              />
              <div className="tw-actions">
                <button
                  className="btn"
                  disabled={plans.length >= 20 || !!points}
                  onClick={() => {
                    change([
                      ...plans,
                      {
                        name: t('Plan ', 'Floor ') + (plans.length + 1),
                        image: '',
                        positions: {},
                        rooms: [],
                      },
                    ])
                    selectFloor(plans.length)
                  }}
                >
                  <Plus />
                  {t('Ny våning', 'New floor')}
                </button>
                {plans.length > 1 && (
                  <button
                    className="btn"
                    disabled={!!points}
                    onClick={() => {
                      change(plans.filter((_, i) => index !== i))
                      selectFloor(0)
                    }}
                  >
                    {t('Ta bort', 'Remove')}
                  </button>
                )}
              </div>
              <input
                hidden
                ref={upload}
                type="file"
                accept=".jpg,.jpeg,.png,.svg"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) readImage(file)
                  e.target.value = ''
                }}
              />
              <div className="tw-actions">
                <button className="btn" onClick={() => upload.current?.click()}>
                  <Upload />
                  {t('Ladda ritning', 'Upload plan')}
                </button>
                {plan.image && (
                  <button className="btn" onClick={() => patch({ image: '' })}>
                    <X />
                    {t('Bild', 'Image')}
                  </button>
                )}
              </div>
              <small>PNG · JPG · SVG · 2.8 MB</small>
              <label>
                {t('Planens hela bredd i meter', 'Full canvas width in meters')}
                <input
                  type="number"
                  step=".1"
                  min=".1"
                  value={plan.scale ?? ''}
                  onChange={(e) => patch({ scale: +e.target.value > 0 ? +e.target.value : undefined })}
                />
              </label>
              <label>
                {t('Antagen sensorradie i meter', 'Assumed sensor radius in meters')}
                <input
                  type="number"
                  step=".1"
                  min=".1"
                  value={plan.coverage ?? ''}
                  onChange={(e) => patch({ coverage: +e.target.value > 0 ? +e.target.value : undefined })}
                />
              </label>
              <h3>{t('Rum', 'Rooms')}</h3>
              {points ? (
                <>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('Rumsnamn', 'Room name')}
                    maxLength={100}
                  />
                  <div className="tw-actions">
                    <button
                      className="btn"
                      disabled={!points.length}
                      onClick={() => draw(points.slice(0, -1))}
                    >
                      {t('Ångra', 'Undo')}
                    </button>
                    <button
                      className="btn"
                      disabled={points.length < 3 || !name.trim()}
                      onClick={() => {
                        patch({ rooms: [...plan.rooms, { name: name.trim(), points }] })
                        draw(null)
                      }}
                    >
                      {t('Slutför', 'Finish')}
                    </button>
                    <button
                      className="btn"
                      aria-label={t('Avbryt ritning', 'Cancel drawing')}
                      onClick={() => draw(null)}
                    >
                      <X />
                    </button>
                  </div>
                </>
              ) : (
                <button
                  className="btn"
                  onClick={() => {
                    setPlacing(false)
                    setName('')
                    draw([])
                  }}
                >
                  <Pencil />
                  {t('Rita rum', 'Draw room')}
                </button>
              )}
              {plan.rooms.map((r, i) => (
                <div className="tw-actions" key={i}>
                  <span>{r.name}</span>
                  <button
                    className="btn"
                    aria-label={t('Ta bort rum', 'Remove room') + ' ' + r.name}
                    onClick={() => patch({ rooms: plan.rooms.filter((_, j) => j !== i) })}
                  >
                    <X />
                  </button>
                </div>
              ))}
            </>
          )}
        </fieldset>
      </div>
    </div>
  )
}

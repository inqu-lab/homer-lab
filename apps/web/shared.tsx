import { createContext, useContext, useRef, useLayoutEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { LoaderCircle, SearchX, X } from 'lucide-react'
import type { Overview, Mode, Preferences, Translate, Sample, Value } from '../../packages/domain/index.js'

export const clock = (at: number, seconds = true) =>
  new Date(at).toLocaleTimeString('sv-SE', {
    timeZone: 'Europe/Stockholm',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
  })
export const stamp = (at?: number | null) =>
  at ? new Date(at).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' }) : '—'
export const fieldTime = (at: number) => stamp(at).replace(' ', 'T')
export function fromField(date: string, late = false) {
  const utc = Date.parse(date + 'Z')
  if (!isFinite(utc)) return NaN
  const matches = [2, 1]
    .map((offset) => utc - offset * 3600000)
    .filter((at) => fieldTime(at).startsWith(date))
  return matches[late ? matches.length - 1 : 0] ?? NaN
}
export const number = (n: number, digits = 0) =>
  n.toLocaleString('sv-SE', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export function display(v?: Value, unit = '') {
  return v == null
    ? '—'
    : (typeof v === 'number' ? v.toLocaleString('sv-SE') : String(v)) + (unit ? ' ' + unit : '')
}
export async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(
    url,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Homey-Lab': '1' },
          body: JSON.stringify(body),
        },
  )
  if (res.status === 401 && url !== '/api/login') location.reload()
  if (!res.ok) throw Error(String(res.status))
  return res.json()
}
export interface Context extends Overview {
  mode: Mode
  t: Translate
  go: (page: string, focus?: string) => void
  focus?: string
  save: (settings: Partial<Preferences>) => void
  post: (path: string, body: unknown) => Promise<boolean>
}
export const Lab = createContext<Context>(null!)
export const useLab = () => useContext(Lab)
export const url = (mode: Mode, path: string) => '/api/' + mode + '/' + path
export function useData<T>(path: string, enabled = true) {
  const { mode } = useLab()
  return useQuery<T>({ queryKey: [mode, path], queryFn: () => api<T>(url(mode, path)), enabled })
}
export function series(mode: Mode, id: string, key: string, from: number, to: number, bucket = 0) {
  return api<Sample[]>(
    url(
      mode,
      'series?' +
        new URLSearchParams({ id, key, from: String(from), to: String(to), bucket: String(bucket) }),
    ),
  )
}
export function State({
  query,
  empty = false,
  children,
}: {
  query: any
  empty?: boolean
  children?: ReactNode
}) {
  const { t } = useLab()
  return query.isError ? (
    <div role="alert" className="empty">
      {t('Kunde inte hämta data', 'Could not fetch data')}{' '}
      <button className="btn" onClick={() => query.refetch()}>
        {t('Försök igen', 'Retry')}
      </button>
    </div>
  ) : query.isPending ? (
    <div className="empty">
      <LoaderCircle className="spin" />
      {t('Laddar', 'Loading')}
    </div>
  ) : empty ? (
    <Empty />
  ) : (
    children
  )
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useLab()
  return (
    <div className="empty">
      <SearchX />
      {children ?? t('Inga uppgifter', 'No data')}
    </div>
  )
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const element = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = element.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={element}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === element.current) close()
      }}
    >
      <div className="pad stack">
        <div className="row">
          <h2>{title}</h2>
          <button className="icon end" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function download(name: string, data: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], {
      type: 'application/octet-stream',
    }),
  )
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function csv(rows: any[]) {
  if (!rows.length) return ''
  const keys = Object.keys(rows[0])
  return [keys, ...rows.map((row) => keys.map((k) => row[k]))]
    .map((cols) =>
      cols
        .map((cell) => {
          const v = String(cell ?? '')
          return '"' + (/^[=+@\-\s]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
}

import type { coverage } from '../../packages/database/coverage.js'
import { stamp, useData, useLab } from './shared.js'

interface Props {
  first: number
  updated: number
  seek: (time: number) => void
}

export default function Coverage({ first, updated, seek }: Props) {
  const { t } = useLab()
  const query = useData<ReturnType<typeof coverage>>('coverage?from=' + first + '&to=' + updated)
  const title = t('Synkroniseringar', 'Synchronizations')
  if (query.isError)
    return (
      <button className="link" onClick={() => query.refetch()}>
        {t('Kunde inte hämta täckning. Försök igen', 'Coverage unavailable. Retry')}
      </button>
    )
  if (!query.data) return <small>{title} …</small>
  const { gaps, intervalMs, graceMs } = query.data
  const duration = Math.max(1, updated - first + 1)
  const names = {
    stale: t('Möjlig insamlingslucka', 'Possible collection gap'),
    missing: t('Saknar sparat tillstånd', 'No retained state'),
  }
  const descriptions = gaps.map((g) => names[g.kind] + ' · ' + stamp(g.from) + ' → ' + stamp(g.to))
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div className="row">
        <small>
          {title} · {t('gräns', 'threshold')} {(intervalMs + graceMs) / 60000} min
        </small>
        <small className="end blue">{t('Inom gränsen', 'Within threshold')}</small>
        <small className="amber">{names.stale}</small>
        <small>{names.missing}</small>
      </div>
      <button
        type="button"
        aria-label={t('Välj tid på täckningslinjen', 'Select time on coverage bar')}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const fraction =
            event.detail === 0 ? 0.5 : Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
          seek(Math.round(first + fraction * (updated - first)))
        }}
        style={{
          position: 'relative',
          height: 14,
          overflow: 'hidden',
          borderRadius: 4,
          background: 'var(--blue)',
        }}
      >
        {gaps.map((gap, i) => (
          <span
            key={gap.from}
            title={descriptions[i]}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: (100 * (gap.from - first)) / duration + '%',
              width: (100 * (gap.to - gap.from + 1)) / duration + '%',
              minWidth: 2,
              background:
                gap.kind === 'stale'
                  ? 'var(--amber)'
                  : 'repeating-linear-gradient(45deg, var(--line) 0px 3px,var(--muted) 3px 6px)',
            }}
          />
        ))}
      </button>
      {gaps.length > 0 && (
        <details>
          <summary>
            {t('Visa luckor', 'Inspect gaps')} ({gaps.length})
          </summary>
          <div style={{ display: 'grid', gap: 4, maxHeight: 160, overflowY: 'auto' }}>
            {gaps.map((gap, i) => (
              <button type="button" className="link" key={gap.from} onClick={() => seek(gap.from)}>
                {descriptions[i]}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

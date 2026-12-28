import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useState, lazy, Suspense, useCallback } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  LayoutDashboard,
  Radio,
  History,
  Workflow,
  ScanSearch,
  Network,
  Braces,
  Stethoscope,
  Clock3,
  FlaskConical,
  Layers3,
  Box,
  Zap,
  Thermometer,
  Lightbulb,
  Users,
  Brush,
  Cpu,
  Map,
  GitBranch,
  BookOpen,
  Bot,
  Plug,
  Settings,
  Activity,
  Search,
  ChevronRight,
  ChevronDown,
  PanelLeft,
  Sun,
  Moon,
  SlidersHorizontal,
  ArrowRight,
  LockKeyhole,
  LogOut,
  Check,
  Menu,
  ChevronsUpDown,
  Globe,
  Ellipsis,
  ShieldCheck,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import './style.css'
import { api, Lab, url, Dialog, series, stamp, Empty, type Context } from './shared.js'
import { Dashboard, Customize } from './Dashboard.js'
import { Events, Registry, Replay, Incidents } from './History.js'
import { Tools } from './Tools.js'
import type { Mode, Overview, Translate } from '../../packages/domain/index.js'
const Flows = lazy(() => import('./Flows.js'))
const Simulation = lazy(() => import('./Simulation.js'))
const Intelligence = lazy(() => import('./Intelligence.js'))
const Twin = lazy(() => import('./Twin.js'))
const query = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10000, gcTime: 30000 } } })
type Entry = [string, string, string, typeof Activity]
const groups: [string, string, Entry[]][] = [
  [
    'Översikt',
    'Overview',
    [
      ['dashboard', 'Dashboard', 'Dashboard', LayoutDashboard],
      ['monitor', 'Livemonitor', 'Live Monitor', Radio],
      ['timeline', 'Händelsetidslinje', 'Event Timeline', History],
    ],
  ],
  [
    'Automation',
    'Automation',
    [
      ['explorer', 'Flow-utforskare', 'Flow Explorer', Workflow],
      ['analyzer', 'Flow-analys', 'Flow Analyzer', ScanSearch],
      ['dependencies', 'Beroendegraf', 'Dependency Graph', Network],
      ['variables', 'Variabler', 'Variables', Braces],
      ['diagnostics', 'Diagnostik', 'Diagnostics', Stethoscope],
    ],
  ],
  [
    'Laboratorium',
    'Laboratory',
    [
      ['machine', 'Tidsmaskin', 'Time Machine', Clock3],
      ['simulation', 'Simuleringslabb', 'Simulation Lab', FlaskConical],
      ['shadow', 'Skuggläge', 'Shadow Mode', Layers3],
      ['incidents', 'Svarta lådan', 'Automation Black Box', Box],
    ],
  ],
  [
    'Heminsikter',
    'Home Intelligence',
    [
      ['energy', 'Energilabb', 'Energy Lab', Zap],
      ['climate', 'Klimatlabb', 'Climate Lab', Thermometer],
      ['lighting', 'Belysning', 'Lighting Lab', Lightbulb],
      ['presence', 'Närvaro', 'Presence Lab', Users],
      ['cleaning', 'Städning', 'Cleaning Intelligence', Brush],
    ],
  ],
  [
    'Infrastruktur',
    'Infrastructure',
    [
      ['devices', 'Enheter', 'Devices', Cpu],
      ['twin', 'Digital tvilling', 'Digital Twin', Map],
      ['versions', 'Versionshantering', 'Version Control', GitBranch],
      ['docs', 'Dokumentation', 'Documentation', BookOpen],
    ],
  ],
  [
    'System',
    'System',
    [
      ['assistant', 'AI-assistent', 'AI Assistant', Bot],
      ['integrations', 'Integrationer', 'Integrations', Plug],
      ['settings', 'Inställningar', 'Settings', Settings],
      ['health', 'Systemhälsa', 'System Health', Activity],
    ],
  ],
]
const pages = groups.flatMap((g) => g[2])

function usePreference(key: string, initial: string) {
  const [v, set] = useState(localStorage.getItem(key) ?? initial)
  return [
    v,
    (value: string) => {
      localStorage.setItem(key, value)
      set(value)
    },
  ] as const
}
function App() {
  const [lang, language] = usePreference('language', 'sv')
  const [theme, setTheme] = usePreference('theme', 'dark')
  const [mode, select] = usePreference('mode', 'demo')
  const t: Translate = useCallback((sv, en) => (lang === 'sv' ? sv : en), [lang])
  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => api<{ authenticated: boolean; protected: boolean; live: boolean }>('/api/session'),
  })
  const [error, setError] = useState(false)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.lang = lang
  }, [theme, lang])
  if (!session.data)
    return (
      <div className="empty">
        {session.isError
          ? t('Servern svarar inte', 'Server unavailable')
          : t('Startar Homey Lab…', 'Starting Homey Lab…')}
      </div>
    )
  if (!session.data.authenticated)
    return (
      <form
        className="panel pad login stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setError(false)
          try {
            await api('/api/login', { password: new FormData(e.currentTarget).get('password') })
            await session.refetch()
          } catch {
            setError(true)
          }
        }}
      >
        <img width={48} src="/mark.svg" />
        <h1>Homey Lab</h1>
        <input required autoFocus name="password" type="password" placeholder={t('Lösenord', 'Password')} />
        <button className="btn primary">
          <LockKeyhole />
          {t('Logga in', 'Sign in')}
        </button>
        {error && <span className="red">{t('Inloggningen misslyckades', 'Sign-in failed')}</span>}
      </form>
    )
  return (
    <Workspace
      key={mode}
      mode={mode === 'live' ? 'live' : 'demo'}
      select={(v) => {
        query.clear()
        select(v)
      }}
      t={t}
      language={language}
      theme={theme}
      setTheme={setTheme}
      locked={session.data.protected}
    />
  )
}
function Workspace({
  mode,
  t,
  select,
  theme,
  setTheme,
  language,
  locked,
}: {
  mode: Mode
  t: Translate
  select: (v: Mode) => void
  theme: string
  setTheme: (v: string) => void
  language: (v: string) => void
  locked: boolean
}) {
  const [hash, setHash] = useState(location.hash)
  const [page, focus] = hash.slice(1).split('?')
  const current = pages.find((p) => p[0] === page) ?? pages[0]
  const id = current[0],
    title = t(current[1], current[2])
  const section = groups.find((g) => g[2].includes(current))!
  const [overlay, open] = useState('')
  const [search, find] = useState('')
  const [collapsed, toggle] = useState(false)
  const [mobile, showMenu] = useState(false)
  const [warning, warn] = useState('')
  const [stream, setStream] = useState(true)
  const overview = useQuery<Overview>({
    queryKey: [mode, 'overview'],
    queryFn: () => api(url(mode, 'overview')),
  })
  const refresh = useCallback(
    () =>
      query.invalidateQueries({
        queryKey: [mode],
        predicate: (q) => q.queryKey[1] !== 'health' && !String(q.queryKey[1]).startsWith('insights?'),
      }),
    [mode],
  )
  const getSeries = useCallback(
    (a: string, b: string, c: number, d: number) => series(mode, a, b, c, d),
    [mode],
  )
  useEffect(() => {
    const source = new EventSource(url(mode, 'stream'))
    let pending: number | undefined
    source.onmessage = () => {
      setStream(true)
      if (pending === undefined)
        pending = window.setTimeout(() => {
          pending = undefined
          void refresh()
        }, 1250)
    }
    source.onerror = () => {
      setStream(false)
      void query.invalidateQueries({ queryKey: ['session'] })
    }
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open('search')
      }
      if (e.key === 'Escape') {
        open('')
        showMenu(false)
      }
    }
    const change = () => {
      setHash(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('hashchange', change)
    return () => {
      window.clearTimeout(pending)
      source.close()
      window.removeEventListener('keydown', key)
      window.removeEventListener('hashchange', change)
    }
  }, [mode, refresh])
  useEffect(() => {
    document.title = title + ' · Homey Lab'
  }, [title])
  const go = (id: string, target?: string) => {
    location.hash = id + (target ? '?' + encodeURIComponent(target) : '')
    open('')
    showMenu(false)
    find('')
  }
  const post = useCallback(
    async (path: string, body: unknown) => {
      try {
        await api(url(mode, path), body)
        await refresh()
        return true
      } catch {
        warn(
          t(
            'Kunde inte spara. Kontrollera inmatning och anslutning.',
            'Save failed. Check input and connection.',
          ),
        )
        return false
      }
    },
    [mode, refresh, t],
  )
  const save = useCallback<Context['save']>((settings) => void post('settings', settings), [post])
  const data = overview.data
  const matches = useMemo(() => {
    if (!data) return []
    const { devices, flows, variables } = data.inventory
    const results = pages
      .map(([id, sv, en]) => ({ id, label: t(sv, en), resource: '' }))
      .concat(
        ...[devices, flows, variables].map((set, i) =>
          set.map((r) => ({ id: ['devices', 'explorer', 'variables'][i], label: r.name, resource: r.id })),
        ),
      )
    return results
      .filter((r) => (r.label + r.resource).toLowerCase().includes(search.toLowerCase()))
      .slice(0, 40)
  }, [data, search, t])
  if (!data)
    return (
      <div className="empty">
        {overview.isError ? (
          <button className="btn" onClick={() => overview.refetch()}>
            {t('Försök igen', 'Retry')}
          </button>
        ) : (
          t('Hämtar översikt…', 'Loading overview…')
        )}
      </div>
    )
  const context: Context = {
    ...data,
    t,
    mode,
    focus: focus ? (new URLSearchParams('id=' + focus).get('id') ?? undefined) : undefined,
    go,
    post,
    save,
  }
  const demo = mode === 'demo'
  const online = stream && !overview.isError && data.health.connected

  const flowPage = ['explorer', 'analyzer', 'dependencies', 'diagnostics'].includes(id)
  return (
    <Lab.Provider value={context}>
      <div className={'shell ' + (collapsed ? 'collapsed ' : '') + (mobile ? 'mobile' : '')}>
        {mobile && <div className="scrim" onClick={() => showMenu(false)} />}
        <aside className="sidebar">
          <button className="brand" onClick={() => go('dashboard')}>
            <img src="/mark.svg" />
            <span>
              Homey <b>Lab</b>
            </span>
          </button>
          <nav>
            {groups.map(([sv, en, entries]) => (
              <section key={en}>
                <h4>{t(sv, en)}</h4>
                {entries.map(([key, sv, en, Icon]) => (
                  <button
                    key={key}
                    aria-current={id === key ? 'page' : undefined}
                    title={t(sv, en)}
                    onClick={() => go(key)}
                  >
                    <Icon />
                    <span>{t(sv, en)}</span>
                    {key === 'monitor' && online && <i className="dot green end" />}
                  </button>
                ))}
              </section>
            ))}
          </nav>
          <button className="environment" onClick={() => open('mode')}>
            <div className="hub">
              <i />
            </div>
            <span>
              Homey Pro
              <small>
                <i className={'dot ' + (online ? 'green' : 'muted')} />
                {demo
                  ? t('Demo', 'Demo')
                  : online
                    ? t('Ansluten', 'Connected')
                    : t('Frånkopplad', 'Disconnected')}
              </small>
            </span>
            <ChevronsUpDown className="end" />
          </button>
        </aside>
        <div className="workspace">
          <header>
            <button
              className="icon desktop"
              aria-label={t('Sidomeny', 'Sidebar')}
              onClick={() => toggle(!collapsed)}
            >
              <PanelLeft />
            </button>
            <button className="icon mobileonly" aria-label="Menu" onClick={() => showMenu(true)}>
              <Menu />
            </button>
            <div className="crumb">
              <span>{t(section[0], section[1])}</span>
              <ChevronRight />
              {title}
            </div>
            <button className="search end" onClick={() => open('search')}>
              <Search />
              {t('Sök i Homey Lab…', 'Search Homey Lab…')}
              <kbd>Ctrl K</kbd>
            </button>
            <button className={'mode ' + (demo ? 'amber' : 'blue')} onClick={() => open('mode')}>
              <i className="dot" />
              {demo ? t('Demoläge', 'Demo mode') : 'Live'}
              <ChevronDown />
            </button>
            <button
              className="icon"
              title={t('Byt tema', 'Toggle theme')}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </button>
            <button className="icon" title={t('Inställningar', 'Settings')} onClick={() => go('settings')}>
              <Settings />
            </button>
          </header>
          <main>
            <div className="pageTitle">
              <div>
                <h1>{title}</h1>
                <div className="meta">
                  <i className={'dot ' + (online ? 'green' : 'amber')} />
                  {demo
                    ? t('Syntetiska data', 'Synthetic data')
                    : online
                      ? t('Skrivskyddad', 'Read only')
                      : t('Ingen anslutning', 'Disconnected')}
                  <span>·</span>
                  {t('Senast uppdaterad', 'Last updated')} {stamp(data.updated).slice(-8)}{' '}
                </div>
              </div>
              {id === 'dashboard' && (
                <button className="btn" onClick={() => open('customize')}>
                  <SlidersHorizontal />
                  {t('Anpassa', 'Customize')}
                </button>
              )}
            </div>
            {(!stream || overview.isError) && (
              <div className="notice amber">
                {t('Kontakten med servern bröts. Försöker igen…', 'Server disconnected. Retrying…')}
              </div>
            )}
            {data.health.status === 'partial' && id !== 'integrations' && (
              <button className="notice amber" onClick={() => go('integrations')}>
                {t(
                  'Vissa läsbehörigheter eller händelseströmmar saknas. Kontrollera täckning',
                  'Some read permissions or event streams are missing. Review coverage',
                )}{' '}
                <ArrowRight />
              </button>
            )}
            {warning && (
              <button className="notice red" onClick={() => warn('')}>
                {warning} ×
              </button>
            )}
            {!demo && !data.health.connected && id !== 'integrations' && (
              <button className="notice amber" onClick={() => go('integrations')}>
                {t(
                  'Homey är frånkopplad. Eventuella värden är sparade. Visa anslutning',
                  'Homey offline. Any values shown are cached. View connection',
                )}{' '}
                <ArrowRight />
              </button>
            )}
            <Suspense fallback={<div className="empty">{t('Laddar…', 'Loading…')}</div>}>
              {id === 'dashboard' ? (
                <Dashboard />
              ) : id === 'devices' || id === 'variables' ? (
                <Registry key={id} devices={id === 'devices'} />
              ) : id === 'timeline' || id === 'monitor' ? (
                <Events key={id} live={id === 'monitor'} />
              ) : id === 'machine' ? (
                <Replay />
              ) : id === 'incidents' ? (
                <Incidents />
              ) : flowPage ? (
                <Flows
                  page={id as 'explorer'}
                  inventory={data.inventory}
                  t={t}
                  acknowledged={data.settings.acknowledged}
                  acknowledge={(key) => save({ acknowledged: flip(data.settings.acknowledged, key) })}
                  focus={context.focus}
                />
              ) : id === 'simulation' ? (
                <Simulation
                  inventory={data.inventory}
                  t={t}
                  series={getSeries}
                  scenarios={data.settings.scenarios}
                  save={(name, config) => save({ scenarios: { ...data.settings.scenarios, [name]: config } })}
                />
              ) : id === 'twin' ? (
                <Twin />
              ) : ['energy', 'climate', 'lighting', 'presence', 'cleaning', 'shadow'].includes(id) ? (
                <Intelligence key={id} page={id} />
              ) : (
                <Tools key={id} page={id} language={language} locked={locked} />
              )}
            </Suspense>
          </main>
        </div>
      </div>
      {overlay === 'customize' && <Customize close={() => open('')} />}
      {overlay === 'mode' && (
        <Dialog title={t('Välj miljö', 'Choose environment')} close={() => open('')}>
          {(['demo', 'live'] as const).map((v) => (
            <button
              key={v}
              className="btn"
              onClick={() => {
                open('')
                go('dashboard')
                if (v !== mode) select(v)
              }}
            >
              {v === 'demo' ? <FlaskConical /> : <ShieldCheck />}
              {v === 'demo'
                ? t('Demo · syntetiska data', 'Demo · synthetic data')
                : t('Homey Pro · skrivskyddad', 'Homey Pro · read only')}
              {v === mode && <Check className="end" />}
            </button>
          ))}
          <p>
            {t(
              'Miljöerna har separata databaser och inställningar.',
              'Each environment has its own database and settings.',
            )}
          </p>
        </Dialog>
      )}
      {overlay === 'search' && (
        <Dialog title={t('Sök', 'Search')} close={() => open('')}>
          <input
            autoFocus
            placeholder={t('Sidor, enheter, Flows eller variabler', 'Pages, devices, Flows or variables')}
            value={search}
            onChange={(e) => find(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches.length) go(matches[0].id, matches[0].resource)
            }}
          />
          <div className="results">
            {matches.map((m) => (
              <button key={m.id + m.resource} onClick={() => go(m.id, m.resource)}>
                {m.label}
                <ArrowRight className="end" />
              </button>
            ))}
            {!matches.length && <Empty />}
          </div>
        </Dialog>
      )}
    </Lab.Provider>
  )
}
export function flip(values: string[], key: string) {
  return values.includes(key) ? values.filter((v) => v !== key) : [...values, key]
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={query}>
    <App />
  </QueryClientProvider>,
)

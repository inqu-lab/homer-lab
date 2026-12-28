import Fastify from 'fastify'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import cookie from '@fastify/cookie'
import swagger from '@fastify/swagger'
import serve from '@fastify/static'
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import { answer } from '../../packages/assistant/index.js'
import { coverage } from '../../packages/database/coverage.js'
import { Store } from '../../packages/database/store.js'
import { DemoProvider } from '../../packages/demo/index.js'
import {
  HOUR,
  type Change,
  type Provider,
  type Health,
  type Mode,
  type Overview,
} from '../../packages/domain/index.js'

const text = z.string().max(512)
const time = z.coerce.number().int().min(0).max(8640000000000000)
const filter = z.object({
  from: time.optional(),
  to: time.optional(),
  q: text.optional(),
  kind: text.optional(),
  id: text.optional(),
  key: text.optional(),
  bookmark: z
    .enum(['1', '0'])
    .transform((x) => x === '1')
    .optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  offset: time.optional(),
})
const list = z.array(text).max(10000)
const settings = z
  .object({
    intelligence: z.record(text, z.string().max(100000)),
    acknowledged: list,
    order: list,
    wide: list,
    hidden: list,
    notes: z.string().max(100000),
    retention: z.number().int().min(1).max(3650),
    scenarios: z.record(text, z.string().max(200000)),
    experiments: z
      .array(
        z.object({
          id: text,
          start: time,
          end: time,
          input: text,
          light: text,
          dark: z.number(),
          bright: z.number(),
          watts: z.number().nonnegative(),
        }),
      )
      .max(50),
    floors: z
      .array(
        z.object({
          scale: z.number().positive().optional(),
          coverage: z.number().positive().optional(),
          name: text,
          image: z
            .string()
            .max(4000000)
            .regex(/^(?:data:image\/(?:png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+)?$/),
          positions: z.record(text, z.object({ x: z.number(), y: z.number(), rotation: z.number() })),
          rooms: z.array(z.object({ name: text, points: z.array(z.array(z.number()).length(2)) })),
        }),
      )
      .max(20),
  })
  .partial()
  .strict()
const hash = (text: string) => createHash('sha256').update(text).digest()
export interface Options {
  directory: string
  ollamaModel?: string
  password?: string
  live?: Provider & { insights?(id: string, key: string): Promise<unknown> }
  demo?: Provider
  secure?: boolean
  logging?: boolean
  staticRoot?: string
}
export async function server(options: Options) {
  if (options.live && (!options.password || options.password.length < 12))
    throw Error('Live mode requires LAB_PASSWORD (12 or more characters)')
  mkdirSync(options.directory, { recursive: true, mode: 0o700 })
  const app = Fastify({
    logger: options.logging ?? false,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    bodyLimit: 8000000,
    forceCloseConnections: true,
  })
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        upgradeInsecureRequests: null,
      },
    },
    strictTransportSecurity: options.secure ?? false,
  })
  await app.register(cookie)
  await app.register(rateLimit, { max: 600, timeWindow: 60000 })
  await app.register(swagger, { openapi: { info: { title: 'Homey Lab', version: '1.0.0' } } })
  const sessions = new Map<string, number>()
  const stores: Store[] = []
  const authorized = (session?: string) =>
    !options.password || (!!session && (sessions.get(session) ?? 0) > Date.now())
  app.setErrorHandler((err, request, reply) => {
    const code =
      err instanceof z.ZodError || err instanceof RangeError ? 400 : ((err as any).statusCode ?? 500)
    if (code >= 500) app.log.error({ route: request.routeOptions.url, code }, 'Request failed')
    reply
      .code(code)
      .send({ error: code === 429 ? 'rate-limit' : code === 400 ? 'invalid-input' : 'request-failed' })
  })
  app.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.url?.startsWith('/api/')) return
    reply.header('Cache-Control', 'no-store')
    if (req.method === 'POST' && !options.live && req.routeOptions.url.startsWith('/api/live/'))
      return reply.code(409).send({ error: 'unconfigured' })
    if (req.method !== 'GET' && req.headers['x-homey-lab'] !== '1')
      return reply.code(403).send({ error: 'origin' })
    if (!['/api/login', '/api/session'].includes(req.routeOptions.url) && !authorized(req.cookies.sid))
      return reply.code(401).send({ error: 'login' })
  })
  app.get('/healthz', async () => ({ ok: true }))
  app.get('/api/openapi.json', async () => app.swagger())
  app.get('/api/session', async (req) => ({
    authenticated: authorized(req.cookies.sid),
    protected: !!options.password,
    live: !!options.live,
  }))
  app.post('/api/login', { config: { rateLimit: { max: 7, timeWindow: 60000 } } }, async (req, res) => {
    const { password } = z.object({ password: z.string().max(1024) }).parse(req.body)
    const valid = !!options.password && timingSafeEqual(hash(password), hash(options.password))
    for (const store of stores) store.audit(valid ? 'login' : 'login-failed')
    if (!valid) return res.code(401).send({ error: 'login' })
    const sid = randomBytes(32).toString('hex')
    sessions.set(sid, Date.now() + 12 * HOUR)
    return res
      .setCookie('sid', sid, {
        httpOnly: true,
        sameSite: 'strict',
        secure: !!options.secure,
        path: '/',
        maxAge: 43200,
      })
      .send({ ok: true })
  })
  app.post('/api/logout', async (req, res) => {
    sessions.delete(req.cookies.sid ?? '')
    for (const store of stores) store.audit('logout')
    return res.clearCookie('sid', { path: '/' }).send({ ok: true })
  })
  for (const mode of ['demo', 'live'] as Mode[]) {
    const store = new Store(
      mode === 'live' && !options.live ? ':memory:' : resolve(options.directory, mode + '.sqlite'),
    )
    stores.push(store)
    const provider = mode === 'demo' ? (options.demo ?? new DemoProvider(store)) : options.live
    const base = '/api/' + mode
    let health: Health = {
      connected: false,
      status: provider ? 'connecting' : 'unconfigured',
      permissions: {},
    }
    const streams = new Set<{ send: () => void; close: () => void }>()
    let count = 0
    const notify = () => {
      for (const stream of streams) stream.send()
    }
    let queue: Change[] = []
    function flush() {
      if (!queue.length) return
      count += store.write(queue)
      queue = []
      notify()
    }
    let flushTimer: NodeJS.Timeout | undefined
    const timers = [
      setInterval(() => {
        for (const [sid, expires] of sessions) if (expires <= Date.now()) sessions.delete(sid)
        notify()
      }, 30000),
      setInterval(prune, HOUR),
    ]
    function prune() {
      store.prune()
      count = Number(store.db.prepare('SELECT count(*) n FROM events').get()!.n)
    }
    prune()
    const start = provider
      ?.start({
        health(status) {
          if (health.status !== status.status) store.audit('provider:' + status.status)
          health = status
          notify()
        },
        inventory(inv) {
          flush()
          store.sync(inv)
          notify()
        },
        event(change) {
          queue.push(change)
          flushTimer ??= setTimeout(() => {
            flushTimer = undefined
            flush()
          }, 150)
        },
      })
      .catch(() => {
        health = { connected: false, status: 'offline', permissions: {} }
        app.log.error({ mode }, 'Provider startup failed')
      })
    if (mode === 'demo') {
      await start
      count = Number(store.db.prepare('SELECT count(*) n FROM events').get()!.n)
    }
    app.addHook('preClose', async () => {
      for (const stream of streams) stream.close()
    })
    app.addHook('onClose', async () => {
      timers.forEach(clearInterval)
      await provider?.stop()
      clearTimeout(flushTimer)
      flush()
      store.close()
    })
    app.get(base + '/stream', async (req, res) => {
      res.hijack()
      res.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      const stream = {
        send: () => {
          if (!authorized(req.cookies.sid)) return stream.close()
          res.raw.write('data: ' + store.updated + '\n\n')
        },
        close: () => res.raw.end(),
      }
      streams.add(stream)
      stream.send()
      res.raw.once('close', () => streams.delete(stream))
    })
    app.get(base + '/overview', async (): Promise<Overview> => {
      const { db, inventory, lastSync, updated, settings } = store
      return {
        inventory,
        lastSync,
        updated,
        settings,
        health,
        latest: store.events({ limit: 12 }),
        size: count,
        first: db.prepare('SELECT min(at) at FROM events').get()!.at as number | null,
        eventCount: Number(db.prepare('SELECT count(*) n FROM events WHERE at>?').get(Date.now() - HOUR)!.n),
      }
    })
    app.post(base + '/assistant', { config: { rateLimit: { max: 15, timeWindow: 60000 } } }, async (req) => {
      const { question, language, useModel } = z
        .object({
          question: z.string().trim().min(1).max(500),
          language: z.enum(['sv', 'en']),
          useModel: z.boolean().default(false),
        })
        .strict()
        .parse(req.body)
      return answer(
        store.inventory,
        store.events({ limit: 500 }),
        question,
        language,
        useModel ? options.ollamaModel : undefined,
      )
    })
    app.get(base + '/events', async (req) => store.events(filter.parse(req.query)))
    if (mode === 'live')
      app.get(base + '/insights', { config: { rateLimit: { max: 15, timeWindow: 60000 } } }, async (req) => {
        const { id, key } = z.object({ id: text, key: text }).parse(req.query)
        return options.live?.insights?.(id, key) ?? { status: 'offline', samples: [] }
      })
    app.get(base + '/series', async (req) => {
      const { id, key, from, to, bucket } = z
        .object({ id: text, key: text, from: time, to: time, bucket: time.default(0) })
        .parse(req.query)
      if (from > to || (bucket > 0 && (to - from) / bucket > 50000)) throw RangeError()
      return store.series(id, key, from, to, bucket)
    })
    app.get(base + '/coverage', async (req) => {
      const { from, to } = z.object({ from: time, to: time }).parse(req.query)
      return coverage(store.db, from, to, mode)
    })
    app.get(base + '/state', async (req) => store.replay(z.object({ at: time }).parse(req.query).at))
    app.get(base + '/versions', async () => store.versions())
    app.get(base + '/config', async (req) => store.config(z.object({ seq: time }).parse(req.query).seq))
    app.post(base + '/versions', async (req) => {
      const { label } = z.object({ label: text.min(1) }).parse(req.body)
      if (!store.lastSync) throw new RangeError()
      flush()
      store.nameSnapshot(label)
      store.audit('version')
      notify()
      return { ok: true }
    })
    app.post(base + '/bookmark', async (req) => {
      const { seq, value } = z.object({ seq: time, value: z.boolean() }).parse(req.body)
      store.db.prepare('UPDATE events SET bookmarked=? WHERE seq=?').run(Number(value), seq)
      store.audit('bookmark')
      notify()
      return { ok: true }
    })
    app.get(base + '/incidents', async () => store.incidents())
    app.post(base + '/incidents', async (req) => {
      const { before, after, note, seq } = z
        .object({
          before: z.number().min(0).max(1440).default(30),
          after: z.number().min(0).max(1440).default(10),
          note: z.string().max(10000).default(''),
          seq: time.optional(),
        })
        .parse(req.body)
      if (seq) store.db.prepare('UPDATE incidents SET note=? WHERE seq=?').run(note, seq)
      else store.incident(Date.now(), before * 60000, after * 60000, note)
      store.audit(seq ? 'incident-note' : 'incident')
      notify()
      return { ok: true }
    })
    app.post(base + '/settings', async (req) => {
      store.save(settings.parse(req.body))
      store.audit('preferences')
      notify()
      return { ok: true }
    })
    let lastCheck = 0,
      integrity = 'unknown'
    function quickCheck() {
      if (Date.now() - lastCheck > 60000) {
        integrity = String(store.db.prepare('PRAGMA quick_check(1)').get()?.quick_check)
        lastCheck = Date.now()
      }
      return integrity
    }
    app.get(base + '/health', async () => ({
      health,
      integrity: quickCheck(),
      integrityCheckedAt: lastCheck,
      memory: process.memoryUsage().rss,
      uptime: process.uptime(),
      audit: store.db.prepare('SELECT * FROM audit ORDER BY rowid DESC LIMIT 50').all(),
    }))
  }
  if (options.staticRoot) await app.register(serve, { root: options.staticRoot })
  return app
}

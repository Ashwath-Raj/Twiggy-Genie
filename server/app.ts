import {
  redactBenchMetadata,
  redactSecretsAndPII,
  safePreferenceText,
} from './security/redaction.ts'
import { mutate } from './persistence/mutation-receipts.ts'
import { captureRequestTrace } from './request-traces.ts'
import { mountCataloguePublication } from './catalogue-publication.ts'
import { mountFoodKnowledge } from './food-knowledge-import.ts'
import { mountCommerce } from './commerce-http.ts'
import { mountSimulation } from './simulation.ts'
import { mountRecommendations } from './recommendations.ts'
import {
  listBenchRuns,
  mountBenchReplay,
  requireBenchVisibility,
  sameBenchDataset,
} from './bench-replay.ts'
import { episodes, forgetEpisode } from './preferences/episodes.ts'
import { mountDiscovery } from './discovery.ts'
import { mountPlanning, dueReminders, reminderBrowserAlerts } from './planning.ts'
import { recordSecurityEvent } from './control-runtime.ts'
import { mountControl } from './control.ts'
import { mountOperations } from './operations.ts'
import { mountVoice } from './voice.ts'
import { saveMemory, clearMemory, editMemory } from './memory.ts'
import { effective, endOrder } from './policy.ts'
import { compare } from '../bench/evaluate.ts'
import {
  agentRequestProgress,
  correctWorkflowTask,
  preparePendingSelection,
  resumeAgentReads,
  resumePendingMealDraft,
} from './runtime/agent-requests.ts'
import { chat, turns, reset } from './agent.ts'
import express, { type Request, type Response, type NextFunction } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import {
  authenticate,
  evaluation,
  issueRecoveryCode,
  recoverAccount,
  register,
  signIn,
} from './auth.ts'
import { serveMcp, tools } from './mcp.ts'
import { profile, did, Fault, errorResult, fail } from './schema.ts'
import { reconcileAtStartup } from './persistence/erasures.ts'
import { db, all, log, user, hash, run, one } from './db.ts'
import { history, updateProfile } from './commerce.ts'
import { item, exclusion, memory } from './catalogue.ts'
import { invite, group, propose, inbox, decide } from './groups.ts'
export function makeApp() {
  reconcileAtStartup(db)
  const app = express()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1)
  app.use((req, res, next) => {
    const start = Date.now()
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'",
    })
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) {
      res.set('Cache-Control', 'no-store')
      res.on('finish', () =>
        log('http', {
          method: req.method,
          route: req.route?.path,
          uid: res.locals.uid,
          status: res.statusCode,
          ms: Date.now() - start,
        }),
      )
      if (
        req.headers.origin &&
        req.headers.origin !==
          (process.env.PUBLIC_ORIGIN || req.protocol + '://' + req.get('host')) &&
        !process.env.INSPECTOR_ORIGIN?.split(',').includes(req.headers.origin)
      )
        return next(new Fault('ORIGIN', 'Origin not allowed.', 403))
    }
    next()
  })
  const limiter = (limit: number, byAccount = false) =>
    rateLimit({
      windowMs: 60000,
      ...(byAccount
        ? { keyGenerator: (_req: express.Request, res: express.Response) => String(res.locals.uid) }
        : {}),
      limit,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: 'LIMIT', message: 'Too many requests. Try again in a minute.' } },
    })
  app.get('/health', (_, res) =>
    res.json({
      ok: true,
      dataset: one<{ value: string }>("SELECT value FROM meta WHERE key='dataset'")?.value,
    }),
  )
  app.get('/ready', (_, res) => {
    try {
      const seeded = one("SELECT 1 FROM meta WHERE key='dataset' AND length(value)>0")
      const available = !!seeded && !!one('SELECT 1 FROM dishes LIMIT 1')
      res.status(available ? 200 : 503).json({ ready: available })
    } catch {
      res.status(503).json({ ready: false })
    }
  })
  app.use(['/api', '/mcp'], captureRequestTrace, limiter(1500))
  app.use('/api/bench/suites/run', limiter(20), express.json({ limit: '768kb' }))
  app.use(express.json({ limit: '24kb' }))
  const authLimit = limiter(20)
  app.post('/api/eval/token', limiter(120), (req, res) => res.json(evaluation(req.body)))
  app.post('/api/register', authLimit, async (req, res) => res.json(await register(req.body)))
  app.post('/api/login', authLimit, async (req, res) => res.json(await signIn(req.body)))
  const recoveryLimit = limiter(8)
  app.post('/api/recovery/reset', recoveryLimit, async (req, res) =>
    res.json(await recoverAccount(req.body)),
  )
  app.use(['/api', '/mcp'], (req, res, next) => {
    Object.assign(res.locals, authenticate(req.get('Authorization')))
    const flow = req.get('X-Genie-Workflow-Id')
    if (
      flow &&
      one(
        'SELECT 1 FROM workflow_owners WHERE flow=? AND (uid<>? OR session_tag<>?)',
        flow,
        res.locals.uid,
        hash('trace:' + res.locals.session).slice(0, 20),
      )
    ) {
      res
        .status(403)
        .json({ error: { code: 'SCOPE', message: 'Workflow belongs to another session.' } })
      return
    }
    next()
  })
  app.post('/api/recovery/code', recoveryLimit, async (req, res) =>
    res.status(201).json(await issueRecoveryCode(res.locals.uid, res.locals.session, req.body)),
  )
  mountCommerce(app)
  mountFoodKnowledge(app)
  mountCataloguePublication(app)
  mountSimulation(app)
  mountRecommendations(app)
  mountBenchReplay(app)
  mountOperations(app)
  mountControl(app)
  mountDiscovery(app)
  mountPlanning(app)
  mountVoice(app)
  app.post('/api/memory', (req, res) => {
    saveMemory(res.locals.uid, req.body, req.get('Idempotency-Key'))
    res.status(201).json({ ok: true })
  })
  app.delete('/api/memory', (req, res) => {
    clearMemory(res.locals.uid, req.get('Idempotency-Key'))
    res.json({ ok: true })
  })
  app.delete('/api/memory/episodes/:id', (req, res) => {
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    res.json(
      mutate(uid, 'memory:delete-episode', req.get('Idempotency-Key'), { id }, () => {
        forgetEpisode(uid, id)
        return { ok: true }
      }),
    )
  })
  app.delete('/api/memory/:key', (req, res) => {
    editMemory(res.locals.uid, req.params.key, undefined, req.get('Idempotency-Key'))
    res.json({ ok: true })
  })
  app.put('/api/memory/:key', (req, res) => {
    editMemory(res.locals.uid, req.params.key, req.body, req.get('Idempotency-Key'))
    res.json({ ok: true })
  })
  app.all('/mcp', serveMcp)
  app.get('/api/runs', (_, res) => res.json(listBenchRuns(res.locals.uid).map(redactBenchMetadata)))
  app.get('/api/runs/:id', (req, res) => {
    const { baseline, q, category, status } = z
      .strictObject({
        baseline: z.string().max(40),
        q: z.string().max(100),
        category: z.string().max(40),
        status: z.enum(['', '0', '1']),
      })
      .partial()
      .parse(req.query)
    const runId = z.uuid().parse(req.params.id)
    requireBenchVisibility(res.locals.uid, runId)
    if (baseline) requireBenchVisibility(res.locals.uid, z.uuid().parse(baseline))
    res.json(
      redactSecretsAndPII(
        compare(
          runId,
          baseline && sameBenchDataset(runId, baseline) ? baseline : undefined,
          q,
          category,
          status,
        ),
      ),
    )
  })
  app.post('/api/chat', limiter(90, true), chat)
  app.get('/api/chat/requests/:id', (req, res) => {
    res.json(
      agentRequestProgress(res.locals.uid, res.locals.session, z.uuid().parse(req.params.id)),
    )
  })
  app.post('/api/chat/requests/:id/resume-reads', limiter(30, true), (req, res) => {
    res.json(resumeAgentReads(res.locals.uid, res.locals.session, z.uuid().parse(req.params.id)))
  })
  app.post('/api/chat/requests/:id/resume-meal-draft', limiter(30, true), (req, res) => {
    const { task, revision } = z
      .strictObject({
        task: z.int().min(1).max(4),
        confirm: z.literal(true),
        revision: z.int().nonnegative().default(0),
      })
      .parse(req.body)
    res.json(
      resumePendingMealDraft(
        res.locals.uid,
        res.locals.session,
        z.uuid().parse(req.params.id),
        task,
        revision,
      ),
    )
  })
  app.patch('/api/chat/requests/:id/tasks/:task', limiter(30, true), (req, res) => {
    if (req.body?.action === 'prepare-selection') {
      const { review, revision } = z
        .strictObject({
          action: z.literal('prepare-selection'),
          confirm: z.literal(true),
          revision: z.int().nonnegative(),
          review: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .parse(req.body)
      const task = Number(
        z
          .string()
          .regex(/^[1-4]$/)
          .parse(req.params.task),
      )
      res.json(
        preparePendingSelection(
          res.locals.uid,
          res.locals.session,
          z.uuid().parse(req.params.id),
          task,
          revision,
          review,
        ),
      )
      return
    }
    const { text, revision } = z
      .strictObject({
        text: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .refine(safePreferenceText, 'Remove contact details and credentials from this request.'),
        revision: z.int().min(0),
      })
      .parse(req.body)
    const task = z
      .string()
      .regex(/^[1-4]$/)
      .parse(req.params.task)
    res.json(
      correctWorkflowTask(
        res.locals.uid,
        res.locals.session,
        z.uuid().parse(req.params.id),
        Number(task),
        text,
        revision,
      ),
    )
  })
  app.get('/api/chat', (_, res) => res.json(turns(res.locals.uid)))
  app.delete('/api/chat', (req, res) => {
    reset(res.locals.uid, req.get('Idempotency-Key'))
    res.json({ ok: true })
  })
  app.post('/api/logout', (_, res) => {
    run('DELETE FROM sessions WHERE hash=?', hash(res.locals.token))
    res.json({ ok: true })
  })
  app.get('/api/profile', (_, res) => res.json(user(res.locals.uid)))
  app.put('/api/profile', (req, res) =>
    res.json(updateProfile(res.locals.uid, profile.parse(req.body), req.get('Idempotency-Key'))),
  )
  app.post('/api/order-policy/reset', (req, res) => {
    const { version } = z
      .strictObject({ version: z.int().nonnegative(), confirm: z.literal(true) })
      .parse(req.body)
    res.json(endOrder(res.locals.uid, version, req.get('Idempotency-Key')))
  })
  app.get('/api/memory', (_, res) => {
    const { receipts, ...preferences } = memory(res.locals.uid)
    res.json({ ...preferences, episodes: episodes(res.locals.uid) })
  })
  app.get('/api/dishes/:id', (req, res) => {
    const p = effective(res.locals.uid),
      d = item(did.parse(req.params.id), p)
    res.json({ ...d, excluded: exclusion(d, p) })
  })
  app.get('/api/orders', (_, res) => res.json(history(res.locals.uid)))
  app.get('/api/events', (req, res) => {
    const uid = res.locals.uid
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    res.flushHeaders()
    let previous = ''
    const send = () => {
      try {
        authenticate(req.get('Authorization'))
        const currentCart = tools.view_cart.invoke(uid, {}, res.locals.session)
        const body = JSON.stringify({
          orders: history(uid).slice(0, 5),
          proposals: inbox(uid),
          reminders: dueReminders(uid),
          browserAlerts: reminderBrowserAlerts(uid),
          cartBlocked: currentCart.blocked ?? null,
          version: currentCart.version,
        })
        if (body !== previous) {
          res.write('data: ' + body + '\n\n')
          previous = body
        } else res.write(': keepalive\n\n')
      } catch {
        res.end()
      }
    }
    const timer = setInterval(send, 3000)
    res.on('close', () => clearInterval(timer))
    send()
  })
  app.post('/api/invite', (_, res) => res.json(invite(res.locals.uid)))
  app.post('/api/group', (req, res) => res.json(group(req.body.key)))
  app.post('/api/propose', (req, res) =>
    res.json(propose(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.post('/api/decide', (req, res) =>
    res.json(decide(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  const paths = {
    search_restaurants: 'restaurants/search',
    get_menu: 'menu',
    view_cart: 'cart',
    add_to_cart: 'cart/items',
    preview_order: 'orders/preview',
    place_order: 'orders',
    track_order: 'orders/track',
    cancel_order: 'orders/cancel',
  }
  for (const [name, tool] of Object.entries(tools))
    app.post('/api/' + paths[name as keyof typeof tools], async (req, res) =>
      res.json(
        await tool.invoke(
          res.locals.uid,
          req.body ?? {},
          res.locals.session,
          req.get('Idempotency-Key'),
        ),
      ),
    )
  app.get('/api/cart', (_, res) =>
    res.json(tools.view_cart.invoke(res.locals.uid, {}, res.locals.session)),
  )
  app.use(express.static('dist'))
  app.use((_req, _res, next) => next(new Fault('NOT_FOUND', 'Unknown route.', 404)))
  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      res.end()
      return
    }
    if (
      e instanceof SyntaxError ||
      (e instanceof Error && 'type' in e && e.type === 'entity.too.large')
    )
      e = new Fault('JSON', 'Invalid request body.', 400)
    const error = errorResult(e)
    if (e instanceof Fault && [401, 403].includes(e.status)) recordSecurityEvent(error.code)
    if (error.code === 'INTERNAL')
      log('internal', { type: e instanceof Error ? e.name : 'unknown' })
    res.status(e instanceof Fault ? e.status : e instanceof z.ZodError ? 400 : 500).json({ error })
  })
  return app
}

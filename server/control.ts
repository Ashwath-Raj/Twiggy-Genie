import { cloud, hostedIndexStatus } from './providers/cloud.ts'
import { modelInvocations, safeModelId } from './runtime/model-records.ts'
import { mutationJob } from './persistence/mutation-jobs.ts'
import { recentRequestTraces, requestTraceById } from './request-traces.ts'
import type { Express } from 'express'
import { z } from 'zod'
import { all, hash, log, one } from './db.ts'
import { requireOperator } from './roles.ts'
import {
  activeVariant,
  budgets,
  buildVersion,
  componentVersions,
  datasetVersion,
  flowSteps,
  instruments,
  modelSettings,
  recentFlows,
  policyEventsForWorkflows,
  policyEvents,
  type ProfileKey,
} from './control-runtime.ts'
import {
  compareExperiment,
  experiment,
  experimentInput,
  experiments,
  promote,
  rollback,
} from './control-experiments.ts'
import { foodIndex } from './retrieval-index.ts'
import { rebuildCatalogueIndex } from './retrieval-hybrid.ts'
import { fail } from './schema.ts'
function overview(uid: number, tag: string) {
  const owned = new Set(
    all<{ flow: string }>(
      'SELECT flow FROM workflow_owners WHERE uid=? AND session_tag=?',
      uid,
      tag,
    ).map((r) => r.flow),
  )
  return {
    active: activeVariant(),
    storage: { catalogue: cloud() ? hostedIndexStatus() : foodIndex.status() },
    budgets,
    build: buildVersion(),
    dataset: datasetVersion(),
    workflows: recentFlows().map((flow) => ({ ...flow, investigable: owned.has(flow.id) })),
    requests: recentRequestTraces(),
    policies: policyEvents().map((event) =>
      event.workflow_id && owned.has(event.workflow_id)
        ? event
        : {
            ...event,
            amount: null,
            lines: null,
            context: null,
          },
    ),
    profiles: (Object.keys(instruments) as ProfileKey[]).map((id) => ({
      id,
      ...instruments[id],
      components: componentVersions(id),
      available: modelSettings(id).available,
      model:
        instruments[id].provider === 'local'
          ? 'deterministic'
          : safeModelId(modelSettings(id).model),
    })),
    registry: all<{
      id: number
      variant: string
      previous: string
      reason: string
      experiment: string | null
      created: number
    }>('SELECT * FROM control_versions ORDER BY id DESC LIMIT 50'),
    experiments: experiments(),
  }
}
export type ControlData = ReturnType<typeof overview>
export type StepList = ReturnType<typeof flowSteps>
function investigate(id: string, uid: number, session: string) {
  const owner = one<{ session_tag: string; request_id: string | null; experiment: string | null }>(
    'SELECT session_tag,request_id,experiment FROM workflow_owners WHERE flow=? AND uid=?',
    id,
    uid,
  )
  if (!owner || owner.session_tag !== hash('trace:' + session).slice(0, 20))
    fail('NOT_FOUND', 'Workflow not found.', 404)
  const execution = one<{
    variant: string
    status: string
    reason: string | null
    started: number
    ended: number | null
  }>('SELECT variant,status,reason,started,ended FROM control_flows WHERE id=?', id)!
  const receipt =
    one<{ id: string; status: string; remembered: number }>(
      `SELECT o.id,o.status,EXISTS(SELECT 1 FROM memory_orders m WHERE m.oid=o.id AND m.uid=o.uid) AS remembered
   FROM control_steps s JOIN orders o ON o.id=json_extract(s.details,'$.receipt') AND o.uid=?
   WHERE s.flow=? AND s.stage='result' AND s.operation='commerce-outcome'`,
      uid,
      id,
    ) ?? null
  const comparison = owner.experiment
    ? (one<{
        id: string
        baseline: string
        candidate: string
        dataset: string
        build: string
        started: number
      }>(
        'SELECT id,baseline,candidate,dataset,build,started FROM control_experiments WHERE id=? AND candidate=?',
        owner.experiment,
        execution.variant,
      ) ?? null)
    : null
  return {
    id,
    execution,
    receipt,
    comparison,
    account: hash('account:' + uid).slice(0, 16),
    request: owner.request_id,
    invocations: modelInvocations(id),
    session: owner.session_tag,
    experiment: owner.experiment,
    candidates: all<{ dish: string }>(
      `SELECT DISTINCT c.value AS dish FROM control_steps s,
      json_each(s.details,'$.candidates') c WHERE s.flow=? AND s.stage='discovery' ORDER BY dish`,
      id,
    ).map((row) => row.dish),
    twins: all<{ id: string; dish: string; status: string; published: number }>(
      `SELECT j.id,
      json_extract(j.context,'$.inputs.dish') AS dish,j.status,r.id IS NOT NULL AS published
      FROM simulation_jobs j LEFT JOIN simulation_runs r ON r.id=j.id AND r.uid=j.uid
      WHERE j.uid=? AND json_extract(j.context,'$.inputs.sourceWorkflow')=? ORDER BY j.started DESC`,
      uid,
      id,
    ),
    requests: all<{ id: string; method: string; route: string; status: number }>(
      'SELECT id,method,route,status FROM request_traces WHERE workflow=? ORDER BY created',
      id,
    ),
    tasks: owner.request_id
      ? all<{ id: number; specialist: string; dependency: number | null; status: string }>(
          'SELECT id,specialist,dependency,status FROM agent_request_tasks WHERE uid=? AND request_id=? ORDER BY id',
          uid,
          owner.request_id,
        )
      : [],
    decisions: policyEventsForWorkflows([id]).map(({ operation, decision, reason }) => ({
      operation,
      decision,
      reason,
    })),
  }
}
export type Investigation = ReturnType<typeof investigate>
export function mountControl(app: Express) {
  app.use('/api/control', requireOperator)
  app.get('/api/control', (_req, res) =>
    res.json(overview(res.locals.uid, hash('trace:' + res.locals.session).slice(0, 20))),
  )
  app.get('/api/control/workflows/:id/investigation', (req, res) =>
    res.json(investigate(z.uuid().parse(req.params.id), res.locals.uid, res.locals.session)),
  )
  app.get('/api/control/workflows/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT id FROM control_flows WHERE id=?', id))
      fail('NOT_FOUND', 'Workflow not found.', 404)
    const steps = flowSteps(id)
    const owned = one(
      'SELECT 1 FROM workflow_owners WHERE flow=? AND uid=? AND session_tag=?',
      id,
      res.locals.uid,
      hash('trace:' + res.locals.session).slice(0, 20),
    )
    // Orphaned customer workflows must not become public after the user record expires.
    const scoped =
      steps.some((s) => s.stage === 'identity' || s.stage === 'result') ||
      one('SELECT 1 FROM workflow_owners WHERE flow=?', id)
    res.json(
      scoped && !owned
        ? steps
            .filter((s) => s.stage !== 'identity' && s.stage !== 'result')
            .map((s) => ({ ...s, details: { outcome: s.details.outcome, error: s.details.error } }))
        : steps,
    )
  })
  app.get('/api/control/traces/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const trace = requestTraceById(id)
    if (!trace) fail('NOT_FOUND', 'Trace not found.', 404)
    res.json(trace)
  })
  app.post('/api/control/storage/rebuild-catalogue', async (req, res) => {
    const input = z.strictObject({ approve: z.literal(true) }).parse(req.body)
    const uid = res.locals.uid
    res.json(
      await mutationJob(
        uid,
        'catalogue:rebuild',
        req.get('Idempotency-Key'),
        input,
        async (complete) => {
          if ((cloud() ? hostedIndexStatus() : foodIndex.status()).rebuilding)
            fail('BUSY', 'The catalogue rebuild is already running.')
          try {
            await rebuildCatalogueIndex()
            log('catalogue_recovered', { uid })
            const status = cloud() ? hostedIndexStatus() : foodIndex.status()
            complete(status)
            return status
          } catch {
            log('catalogue_recovery_failed', { uid })
            fail(
              'INDEX',
              'The catalogue projection could not be rebuilt. Check the storage configuration.',
              503,
            )
          }
        },
        (status: ReturnType<typeof foodIndex.status> | ReturnType<typeof hostedIndexStatus>) =>
          status,
      ),
    )
  })
  app.post('/api/control/experiments', async (req, res) => {
    const input = experimentInput.parse(req.body)
    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    res.json(
      await mutationJob(
        res.locals.uid,
        'control:experiment',
        req.get('Idempotency-Key'),
        input,
        (complete) =>
          compareExperiment(
            input,
            'http://127.0.0.1:' + req.socket.localPort,
            complete,
            controller.signal,
          ),
        ({ id }: { id: string }) => experiment(id),
      ),
    )
  })
  app.post('/api/control/promote', (req, res) =>
    res.json(
      promote(
        res.locals.uid,
        z.strictObject({ id: z.uuid() }).parse(req.body).id,
        req.get('Idempotency-Key'),
      ),
    ),
  )
  app.post('/api/control/rollback', (req, res) =>
    res.json(
      rollback(
        res.locals.uid,
        z.strictObject({ version: z.int().positive() }).parse(req.body).version,
        req.get('Idempotency-Key'),
      ),
    ),
  )
}

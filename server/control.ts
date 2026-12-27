import { mutationJob } from './persistence/mutation-jobs.ts'
import { recentRequestTraces, requestTraceById } from './request-traces.ts'
import type { Express } from 'express'
import { z } from 'zod'
import { all, log, one } from './db.ts'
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
function overview() {
  return {
    active: activeVariant(),
    storage: { catalogue: foodIndex.status() },
    budgets,
    build: buildVersion(),
    dataset: datasetVersion(),
    workflows: recentFlows(),
    requests: recentRequestTraces(),
    policies: policyEvents(),
    profiles: (Object.keys(instruments) as ProfileKey[]).map((id) => ({
      id,
      ...instruments[id],
      components: componentVersions(id),
      available: modelSettings(id).available,
      model:
        instruments[id].provider === 'local'
          ? 'deterministic'
          : (modelSettings(id).model ?? 'unconfigured'),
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
function investigate(id: string, uid: number) {
  const owner = one<{ session_tag: string; request_id: string | null; experiment: string | null }>(
    'SELECT session_tag,request_id,experiment FROM workflow_owners WHERE flow=? AND uid=?',
    id,
    uid,
  )
  if (!owner) fail('NOT_FOUND', 'Workflow not found.', 404)
  return {
    id,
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
  app.get('/api/control', (_req, res) => res.json(overview()))
  app.get('/api/control/workflows/:id/investigation', (req, res) =>
    res.json(investigate(z.uuid().parse(req.params.id), res.locals.uid)),
  )
  app.get('/api/control/workflows/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT id FROM control_flows WHERE id=?', id))
      fail('NOT_FOUND', 'Workflow not found.', 404)
    const steps = flowSteps(id)
    const foreign = one('SELECT 1 FROM workflow_owners WHERE flow=? AND uid<>?', id, res.locals.uid)
    res.json(foreign ? steps.filter((s) => s.stage !== 'identity' && s.stage !== 'result') : steps)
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
          if (foodIndex.status().rebuilding)
            fail('BUSY', 'The catalogue rebuild is already running.')
          try {
            await rebuildCatalogueIndex()
            log('catalogue_recovered', { uid })
            const status = foodIndex.status()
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
        (status: ReturnType<typeof foodIndex.status>) => status,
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

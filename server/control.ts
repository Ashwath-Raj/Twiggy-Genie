import { recentRequestTraces } from './request-traces.ts'
import type { Express } from 'express'
import { z } from 'zod'
import { all, log, one } from './db.ts'
import { requireOperator } from './roles.ts'
import {
  activeVariant,
  budgets,
  buildVersion,
  datasetVersion,
  flowSteps,
  instruments,
  modelSettings,
  recentFlows,
  policyEvents,
  type ProfileKey,
} from './control-runtime.ts'
import {
  compareExperiment,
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
export function mountControl(app: Express) {
  app.use('/api/control', requireOperator)
  app.get('/api/control', (_req, res) => res.json(overview()))
  app.get('/api/control/workflows/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT id FROM control_flows WHERE id=?', id))
      fail('NOT_FOUND', 'Workflow not found.', 404)
    res.json(flowSteps(id))
  })
  app.post('/api/control/storage/rebuild-catalogue', async (req, res) => {
    z.strictObject({ approve: z.literal(true) }).parse(req.body)
    if (foodIndex.status().rebuilding) fail('BUSY', 'The catalogue rebuild is already running.')
    const uid = res.locals.uid
    try {
      await rebuildCatalogueIndex()
      log('catalogue_recovered', { uid })
      res.json(foodIndex.status())
    } catch {
      log('catalogue_recovery_failed', { uid })
      fail(
        'INDEX',
        'The catalogue projection could not be rebuilt. Check the storage configuration.',
        503,
      )
    }
  })
  app.post('/api/control/experiments', async (req, res) =>
    res.json(
      await compareExperiment(
        experimentInput.parse(req.body),
        'http://127.0.0.1:' + req.socket.localPort,
      ),
    ),
  )
  app.post('/api/control/promote', (req, res) =>
    res.json(promote(z.strictObject({ id: z.uuid() }).parse(req.body).id)),
  )
  app.post('/api/control/rollback', (req, res) =>
    res.json(rollback(z.strictObject({ version: z.int().positive() }).parse(req.body).version)),
  )
}

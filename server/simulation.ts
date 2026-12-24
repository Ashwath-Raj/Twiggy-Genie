import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import type { Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import { all, db, log, one, run } from './db.ts'
import { buildVersion, datasetVersion } from './control-runtime.ts'
import { isPlatformOperator, requireOperator } from './roles.ts'
import { fail } from './schema.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationEventCheckpoint,
  type SimulationReport,
  type SavedSimulation,
} from './simulation-contract.ts'

import {
  checkpointSimulationArm,
  checkpointSimulationEvent,
  simulationEventCheckpoint,
  createSimulationJob,
  listSimulationJobs,
  nextSimulationAttempt,
  publishSimulationReport,
  simulationAttemptLimit,
  simulationUnits,
  startSimulationJob,
  stopSimulationJob,
  unfinishedSimulation,
} from './simulation-journal.ts'

db.exec(`
  CREATE TABLE IF NOT EXISTS simulation_runs (
    id TEXT PRIMARY KEY,
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    started INTEGER NOT NULL,
    report TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS simulation_owner ON simulation_runs(uid,started);
  CREATE TABLE IF NOT EXISTS simulation_scenarios (
    id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    name TEXT NOT NULL, inputs TEXT NOT NULL, UNIQUE(uid,name)
  );

`)

type Job = NonNullable<ReturnType<typeof unfinishedSimulation>>
type Unit = ReturnType<typeof simulationUnits>[number]
let active: { id: string; uid: number; controller: AbortController } | undefined
class WorkerInterrupted extends Error {}
async function execute(
  inputs: SimulationConfig,
  unit: Unit,
  signal: AbortSignal,
  job: string,
  position: number,
) {
  signal.throwIfAborted()
  // Only isolated synthetic state enters the worker. Production rows and credentials stay in the parent.
  const worker = new Worker(new URL('./simulation-worker.ts', import.meta.url), {
    workerData: { inputs, ...unit, resume: simulationEventCheckpoint(job, position) },
    env: {
      DB_PATH: ':memory:',
      STEP_MS: '30000',
      QUIET: '1',
      ...(process.env.DISCOVERY_MODELS && { DISCOVERY_MODELS: process.env.DISCOVERY_MODELS }),
    },
  })
  let timeout: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  try {
    return await new Promise<SimulationArm>((resolve, reject) => {
      cancel = () => reject(Error('CANCELLED'))
      timeout = setTimeout(() => reject(new WorkerInterrupted('Simulation timed out.')), 45_000)
      signal.addEventListener('abort', cancel, { once: true })
      worker.on(
        'message',
        (message: {
          result?: SimulationArm
          event?: SimulationEventCheckpoint
          error?: 'NO_FIXTURE' | 'FAILED'
        }) => {
          if (message.event) {
            try {
              checkpointSimulationEvent(job, position, message.event)
              worker.postMessage(message.event.tick)
            } catch (error) {
              reject(error)
            }
          } else if (message.result) resolve(message.result)
          else reject(Error(message.error ?? 'FAILED'))
        },
      )
      worker.once('error', () => reject(new WorkerInterrupted('Simulation worker failed.')))
      worker.once('exit', () => reject(new WorkerInterrupted('Simulation worker stopped.')))
    })
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
    clearTimeout(timeout)
    await worker.terminate()
  }
}

async function runJob(job: Job) {
  if (active) fail('BUSY', 'Another scenario is running.')
  const context = JSON.parse(job.context) as Pick<SimulationReport, 'inputs' | 'build' | 'dataset'>
  if (
    context.build !== buildVersion() ||
    context.dataset !== datasetVersion() ||
    !isPlatformOperator(job.uid)
  ) {
    stopSimulationJob(job.id, 'failed')
    fail('REPLAY_CONTEXT', 'The build, catalogue or operator authorization changed.')
  }
  if (!startSimulationJob(job.id)) throw Error('CANCELLED')
  const controller = new AbortController()
  active = { id: job.id, uid: job.uid, controller }
  try {
    const results: SimulationArm[] = []
    for (const [position, unit] of simulationUnits(context.inputs).entries()) {
      for (;;) {
        const checkpoint = nextSimulationAttempt(job.id, position)
        if (checkpoint.result) {
          results.push(checkpoint.result)
          break
        }
        try {
          const result = await execute(context.inputs, unit, controller.signal, job.id, position)
          checkpointSimulationArm(job.id, position, result)
          results.push(result)
          break
        } catch (error) {
          if (
            !(error instanceof WorkerInterrupted) ||
            checkpoint.attempts >= simulationAttemptLimit
          )
            throw error
          log('simulation_worker_retry', { id: job.id, position, attempt: checkpoint.attempts })
        }
      }
    }
    return publishSimulationReport(job, results)
  } catch (error) {
    stopSimulationJob(job.id, controller.signal.aborted ? 'cancelled' : 'failed')
    throw error
  } finally {
    active = undefined
  }
}

// Shutdown leaves unfinished work in the journal. Startup resumes only an unchanged build and dataset.
export async function recoverUnfinishedSimulation() {
  const job = unfinishedSimulation()
  if (!job) return
  try {
    await runJob(job)
  } catch (error) {
    log('simulation_recovery_failed', {
      id: job.id,
      type: error instanceof Error ? error.name : 'unknown',
    })
  }
}

export function mountSimulation(app: Express) {
  app.use('/api/simulation', requireOperator)
  app.get('/api/simulation/jobs', (_req, res) => res.json(listSimulationJobs(res.locals.uid)))
  app.get('/api/simulation/runs', (_req, res) => {
    const rows = all<{ report: string }>(
      'SELECT report FROM simulation_runs WHERE uid=? ORDER BY started DESC,rowid DESC LIMIT 12',
      res.locals.uid,
    )
    res.json(rows.map((row) => JSON.parse(row.report)))
  })
  app.get('/api/simulation/scenarios', (_req, res) => {
    const rows = all<{ id: string; name: string; inputs: string }>(
      'SELECT id,name,inputs FROM simulation_scenarios WHERE uid=? ORDER BY name COLLATE NOCASE',
      res.locals.uid,
    )
    res.json(rows.map((row) => ({ ...row, inputs: JSON.parse(row.inputs) })))
  })
  app.post('/api/simulation/scenarios', (req, res) => {
    const uid = res.locals.uid
    const { name, inputs } = z
      .strictObject({
        name: z.string().trim().min(1).max(80),
        inputs: simulationInput,
      })
      .parse(req.body)
    if (one('SELECT 1 FROM simulation_scenarios WHERE uid=? AND name=?', uid, name))
      fail('DUPLICATE', 'That scenario name is already saved.')
    if (
      one<{ count: number }>('SELECT COUNT(*) count FROM simulation_scenarios WHERE uid=?', uid)!
        .count >= 30
    )
      fail('LIMIT', 'Delete a saved scenario before saving another.')
    const value: SavedSimulation = { id: randomUUID(), name, inputs }
    run(
      'INSERT INTO simulation_scenarios VALUES(?,?,?,?)',
      value.id,
      uid,
      name,
      JSON.stringify(inputs),
    )
    res.status(201).json(value)
  })
  app.delete('/api/simulation/scenarios/:id', (req, res) => {
    if (
      !run(
        'DELETE FROM simulation_scenarios WHERE uid=? AND id=?',
        res.locals.uid,
        z.uuid().parse(req.params.id),
      ).changes
    )
      fail('NOT_FOUND', 'Scenario unavailable.', 404)
    res.json({ ok: true })
  })
  app.delete('/api/simulation/active', (_req, res) => {
    if (!active || active.uid !== res.locals.uid)
      fail('NOT_FOUND', 'No active run for this operator.', 404)
    stopSimulationJob(active.id, 'cancelled')
    active.controller.abort()
    res.json({ ok: true })
  })
  app.post(
    ['/api/simulation/runs', '/api/simulation/runs/:id/replay'],
    rateLimit({
      windowMs: 60_000,
      limit: 8,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (_req, res) => String(res.locals.uid),
      message: {
        error: { code: 'LIMIT', message: 'Allow one minute before replaying more scenarios.' },
      },
    }),
    async (req, res) => {
      const uid = res.locals.uid
      const build = buildVersion()
      const dataset = datasetVersion()
      let inputs: SimulationConfig
      let replayOf: string | undefined
      if (req.params.id) {
        const row = one<{ report: string }>(
          'SELECT report FROM simulation_runs WHERE uid=? AND id=?',
          uid,
          z.uuid().parse(req.params.id),
        )
        if (!row) fail('NOT_FOUND', 'Run unavailable.', 404)
        const original = JSON.parse(row.report) as SimulationReport
        if (original.build !== build || original.dataset !== dataset)
          fail(
            'REPLAY_CONTEXT',
            'This saved run belongs to a different build or catalogue version.',
          )
        inputs = simulationInput.parse(original.inputs)
        replayOf = original.id
      } else inputs = simulationInput.parse(req.body)
      if (active) fail('BUSY', 'Another scenario is running.')
      const job = createSimulationJob(uid, { inputs, build, dataset, replayOf })
      try {
        res.status(201).json(await runJob(job))
      } catch (e) {
        if (e instanceof Error && e.message === 'CANCELLED')
          fail('CANCELLED', 'The operator cancelled the scenario.')
        if (e instanceof Error && e.message === 'NO_FIXTURE')
          fail(
            'NO_FIXTURE',
            'No available dish fits this synthetic profile. Choose another dish or adjust the profile.',
            400,
          )
        log('simulation_fault', { type: e instanceof Error ? e.name : 'unknown' })
        fail('SIMULATION', 'The scenario stopped. Try running it again.', 503)
      }
    },
  )
}

import { safePreferenceText } from './security/redaction.ts'
import { mutate } from './persistence/mutation-receipts.ts'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import type { Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import { all, db, hash, log, one, run } from './db.ts'
import { buildVersion, datasetVersion } from './control-runtime.ts'
import { isPlatformOperator, requireOperator } from './roles.ts'
import { fail, Fault } from './schema.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationEventCheckpoint,
  type SimulationReport,
  type SavedSimulation,
} from './simulation/simulation-contract.ts'

import {
  beginSimulationEffect,
  completeSimulationEffect,
  failSimulationEffect,
  simulationEventEffects,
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
} from './simulation/simulation-journal.ts'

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
  attempt: number,
) {
  signal.throwIfAborted()
  // Only isolated synthetic state enters the worker. Production rows and credentials stay in the parent.
  const workerId = `${job}:${position}:${attempt}`
  const worker = new Worker(new URL('./simulation-worker.ts', import.meta.url), {
    workerData: {
      inputs,
      ...unit,
      resume: simulationEventCheckpoint(job, position),
      jobId: job,
      position,
      attempt,
      workerId,
    },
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
          effect?: {
            seq: number
            phase: 'begin' | 'complete' | 'fail'
            eventId: string
            tick: number
            effectId: string
            beforeState?: unknown
            afterState?: unknown
            reason?: string
          }
          error?: 'NO_FIXTURE' | 'FAILED'
        }) => {
          if (message.effect) {
            try {
              const eff = message.effect
              if (eff.phase === 'begin') {
                const begun = beginSimulationEffect({
                  job,
                  position,
                  eventId: eff.eventId,
                  tick: eff.tick,
                  effectId: eff.effectId,
                  workerId,
                  attempt,
                  beforeState: eff.beforeState ?? {},
                })
                worker.postMessage({
                  effectAck: eff.seq,
                  alreadyCompleted: begun.alreadyCompleted,
                  state: begun.record.state,
                  afterState: begun.record.after_state,
                })
              } else if (eff.phase === 'complete') {
                completeSimulationEffect(
                  job,
                  position,
                  eff.eventId,
                  eff.effectId,
                  eff.afterState ?? {},
                  workerId,
                )
                // Deterministic test-only failpoint (disabled unless env var is explicitly set).
                if (process.env.TWIGGY_TEST_SIM_EXIT_AFTER_EFFECT === eff.effectId) {
                  process.stderr.write(`TWIGGY_EFFECT_COMMITTED:${job}:${eff.effectId}\n`)
                  setTimeout(() => process.exit(137), 5000).unref()
                  return
                }
                worker.postMessage({ effectAck: eff.seq, alreadyCompleted: false })
              } else {
                failSimulationEffect(
                  job,
                  position,
                  eff.eventId,
                  eff.effectId,
                  eff.reason ?? 'Simulated effect failure',
                  workerId,
                )
                worker.postMessage({ effectAck: eff.seq, alreadyCompleted: false })
              }
            } catch (error) {
              reject(error)
            }
          } else if (message.event) {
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
          const result = await execute(
            context.inputs,
            unit,
            controller.signal,
            job.id,
            position,
            checkpoint.attempts,
          )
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

const executions = new Map<string, Promise<SimulationReport>>()

function runOrObserve(job: Job) {
  const existing = executions.get(job.id)
  if (existing) return existing
  const result = coordinateJob(job).finally(() => executions.delete(job.id))
  executions.set(job.id, result)
  return result
}

// Hold an OS-backed SQLite write lock outside the commerce database while a
// worker runs. SIGKILL releases it. No lease clock or stale PID can steal a job.
async function coordinateJob(job: Job) {
  const file = one<{ file: string }>(
    "SELECT file FROM pragma_database_list WHERE name='main'",
  )?.file
  if (!file || !['pending', 'running'].includes(job.status)) return runOrRead(job)
  const lock = new DatabaseSync(file + '.simulation-lock')
  try {
    const deadline = performance.now() + 120000
    for (;;) {
      try {
        lock.exec('BEGIN IMMEDIATE')
        break
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error
        if (performance.now() >= deadline)
          fail('BUSY', 'The scenario is still running. Check its status.', 409)
        await delay(75)
      }
    }
    const fresh = one<Job>('SELECT * FROM simulation_jobs WHERE id=? AND uid=?', job.id, job.uid)
    if (!fresh) fail('NOT_FOUND', 'Simulation job unavailable.', 404)
    return await runOrRead(fresh)
  } finally {
    lock.close()
  }
}

function runOrRead(job: Job) {
  if (job.status === 'complete') {
    const saved = one<{ report: string }>(
      'SELECT report FROM simulation_runs WHERE uid=? AND id=?',
      job.uid,
      job.id,
    )
    if (!saved) fail('NOT_FOUND', 'Simulation report unavailable.', 404)
    return Promise.resolve(JSON.parse(saved.report) as SimulationReport)
  }
  if (job.status === 'cancelled') fail('CANCELLED', 'The operator cancelled the scenario.')
  if (job.status === 'failed')
    fail('SIMULATION_STOPPED', 'The original simulation already stopped. Start a new run.', 409)
  return runJob(job)
}

// Shutdown leaves unfinished work in the journal. Startup resumes only an unchanged build and dataset.
export async function recoverUnfinishedSimulation() {
  const job = unfinishedSimulation()
  if (!job) return
  try {
    await runOrObserve(job)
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
  app.get('/api/simulation/jobs/:id/effects', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT 1 FROM simulation_jobs WHERE id=? AND uid=?', id, res.locals.uid))
      fail('NOT_FOUND', 'Simulation job unavailable.', 404)
    res.json(simulationEventEffects(id))
  })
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
        name: z.string().trim().min(1).max(80).refine(safePreferenceText),
        inputs: simulationInput,
      })
      .parse(req.body)
    const { id } = mutate(
      uid,
      'simulation:save',
      req.get('Idempotency-Key'),
      { name, inputs },
      () => {
        if (one('SELECT 1 FROM simulation_scenarios WHERE uid=? AND name=?', uid, name))
          fail('DUPLICATE', 'That scenario name is already saved.')
        if (
          one<{ count: number }>(
            'SELECT COUNT(*) count FROM simulation_scenarios WHERE uid=?',
            uid,
          )!.count >= 30
        )
          fail('LIMIT', 'Delete a saved scenario before saving another.')
        const id = randomUUID()
        run(
          'INSERT INTO simulation_scenarios VALUES(?,?,?,?)',
          id,
          uid,
          name,
          JSON.stringify(inputs),
        )
        return { id }
      },
    )
    res.status(201).json({ id, name, inputs } satisfies SavedSimulation)
  })
  app.delete('/api/simulation/scenarios/:id', (req, res) => {
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    res.json(
      mutate(uid, 'simulation:delete', req.get('Idempotency-Key'), { id }, () => {
        if (!run('DELETE FROM simulation_scenarios WHERE uid=? AND id=?', uid, id).changes)
          fail('NOT_FOUND', 'Scenario unavailable.', 404)
        return { ok: true }
      }),
    )
  })
  app.delete('/api/simulation/active', (req, res) => {
    const uid = res.locals.uid
    const { id } = mutate(uid, 'simulation:cancel', req.get('Idempotency-Key'), {}, () => {
      const current = unfinishedSimulation()
      if (!current || current.uid !== uid)
        fail('NOT_FOUND', 'No active run for this operator.', 404)
      stopSimulationJob(current.id, 'cancelled')
      return { id: current.id }
    })
    if (active?.id === id) active.controller.abort()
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
      const id = req.params.id ? z.uuid().parse(req.params.id) : undefined
      const input = id ? { id } : simulationInput.parse(req.body)
      const job = createSimulationJob(
        uid,
        id ? 'simulation:replay' : 'simulation:run',
        req.get('Idempotency-Key'),
        input,
        () => {
          if (active) fail('BUSY', 'Another scenario is running.')
          const build = buildVersion()
          const dataset = datasetVersion()
          if (!id) {
            const inputs = simulationInput.parse(input)
            if (
              inputs.sourceWorkflow &&
              (!inputs.dish ||
                !one(
                  `SELECT 1 FROM workflow_owners w JOIN control_steps s ON s.flow=w.flow,
              json_each(s.details,'$.candidates') c
              WHERE w.uid=? AND w.flow=? AND w.session_tag=? AND s.stage='discovery' AND c.value=?`,
                  uid,
                  inputs.sourceWorkflow,
                  hash('trace:' + res.locals.session).slice(0, 20),
                  inputs.dish,
                ))
            )
              fail('NOT_FOUND', 'Discovery candidate unavailable.', 404)
            return { inputs, build, dataset }
          }
          const row = one<{ report: string }>(
            'SELECT report FROM simulation_runs WHERE uid=? AND id=?',
            uid,
            id,
          )
          if (!row) fail('NOT_FOUND', 'Run unavailable.', 404)
          const original = JSON.parse(row.report) as SimulationReport
          if (original.build !== build || original.dataset !== dataset)
            fail(
              'REPLAY_CONTEXT',
              'This saved run belongs to a different build or catalogue version.',
            )
          return { inputs: simulationInput.parse(original.inputs), build, dataset, replayOf: id }
        },
      )
      try {
        res.status(201).json(await runOrObserve(job))
      } catch (e) {
        if (e instanceof Fault) throw e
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

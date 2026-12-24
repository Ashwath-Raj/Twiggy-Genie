import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import type { Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import { all, db, log, one, run } from './db.ts'
import { buildVersion, datasetVersion } from './control-runtime.ts'
import { requireOperator } from './roles.ts'
import { fail } from './schema.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationReport,
  type SavedSimulation,
} from './simulation-contract.ts'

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

let active: { uid: number; controller: AbortController } | undefined
function execute(input: SimulationConfig, signal: AbortSignal) {
  return new Promise<SimulationArm[]>((resolve, reject) => {
    // The child gets an in-memory DB and explicitly selected variables. Provider and user credentials stay in the parent.
    const worker = new Worker(new URL('./simulation-worker.ts', import.meta.url), {
      workerData: input,
      env: {
        DB_PATH: ':memory:',
        STEP_MS: '30000',
        QUIET: '1',
        ...(process.env.DISCOVERY_MODELS && { DISCOVERY_MODELS: process.env.DISCOVERY_MODELS }),
      },
    })
    const cancel = () => {
      void worker.terminate()
      reject(Error('CANCELLED'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    const timeout = setTimeout(() => {
      void worker.terminate()
      reject(Error('Simulation timed out.'))
    }, 45_000)
    worker.once(
      'message',
      (message: { results?: SimulationArm[]; error?: 'NO_FIXTURE' | 'FAILED' }) => {
        clearTimeout(timeout)
        void worker.terminate()
        if (message.results) resolve(message.results)
        else if (message.error === 'NO_FIXTURE') reject(new Error('NO_FIXTURE'))
        else reject(new Error('Simulation could not complete.'))
      },
    )
    worker.once('error', () => {
      clearTimeout(timeout)
      reject(new Error('Simulation could not complete.'))
    })
    worker.once('exit', () => {
      signal.removeEventListener('abort', cancel)
      clearTimeout(timeout)
      reject(new Error('Simulation stopped.'))
    })
  })
}

export function mountSimulation(app: Express) {
  app.use('/api/simulation', requireOperator)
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
      const controller = new AbortController()
      active = { uid, controller }
      const started = Date.now()
      try {
        const results = await execute(inputs, controller.signal)
        const report: SimulationReport = {
          id: randomUUID(),
          started,
          build,
          dataset,
          replayOf,
          inputs,
          results,
        }
        run(
          'INSERT INTO simulation_runs VALUES(?,?,?,?)',
          report.id,
          res.locals.uid,
          started,
          JSON.stringify(report),
        )
        run(
          'DELETE FROM simulation_runs WHERE uid=? AND id NOT IN (SELECT id FROM simulation_runs WHERE uid=? ORDER BY started DESC,rowid DESC LIMIT 12)',
          res.locals.uid,
          res.locals.uid,
        )
        res.status(201).json(report)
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
      } finally {
        active = undefined
      }
    },
  )
}

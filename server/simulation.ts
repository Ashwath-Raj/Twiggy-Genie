import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import type { Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import { all, db, log, run } from './db.ts'
import { buildVersion, datasetVersion } from './control-runtime.ts'
import { requireOperator } from './roles.ts'
import { fail } from './schema.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationReport,
} from './simulation-contract.ts'

db.exec(`
  CREATE TABLE IF NOT EXISTS simulation_runs (
    id TEXT PRIMARY KEY,
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    started INTEGER NOT NULL,
    report TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS simulation_owner ON simulation_runs(uid,started);
`)

let running = false
function execute(input: SimulationConfig) {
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
  app.post(
    '/api/simulation/runs',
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
      const inputs = simulationInput.parse(req.body)
      if (running) fail('BUSY', 'Another scenario is running.')
      running = true
      const started = Date.now()
      try {
        const results = await execute(inputs)
        const report: SimulationReport = {
          id: randomUUID(),
          started,
          build: buildVersion(),
          dataset: datasetVersion(),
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
        if (e instanceof Error && e.message === 'NO_FIXTURE')
          fail(
            'NO_FIXTURE',
            'No available dish fits this synthetic profile. Choose another dish or adjust the profile.',
            400,
          )
        log('simulation_fault', { type: e instanceof Error ? e.name : 'unknown' })
        fail('SIMULATION', 'The scenario stopped. Try running it again.', 503)
      } finally {
        running = false
      }
    },
  )
}

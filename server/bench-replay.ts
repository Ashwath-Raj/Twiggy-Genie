import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Express } from 'express'
import { z } from 'zod'
import { indexReport } from '../bench/evaluate.ts'
import { datasetVersion, buildVersion } from './control-runtime.ts'
import { samples } from './seed.ts'
import { one } from './db.ts'
import { fail } from './schema.ts'
import { requireOperator } from './roles.ts'
import { archiveStatus, similarFailures } from '../bench/archive.ts'
import { compareRunMetrics } from '../bench/comparison.ts'

const execute = promisify(execFile)
type Report = Parameters<typeof indexReport>[0]
let busy = false
export function mountBenchReplay(app: Express) {
  app.get('/api/bench/archive/:run', async (req, res) => {
    const runId = z.uuid().parse(req.params.run)
    if (!one('SELECT 1 FROM runs WHERE id=?', runId))
      fail('SCENARIO', 'Unknown evaluation run.', 404)
    res.json(await archiveStatus(runId))
  })
  app.get('/api/bench/comparison/:run', (req, res) => {
    const runId = z.uuid().parse(req.params.run)
    const { baseline } = z.strictObject({ baseline: z.uuid() }).parse(req.query)
    res.json(compareRunMetrics(runId, baseline))
  })
  app.post('/api/bench/similar', requireOperator, async (req, res) => {
    const { runId, query } = z
      .strictObject({ runId: z.uuid(), query: z.string().trim().min(2).max(120) })
      .parse(req.body)
    if (!one('SELECT 1 FROM runs WHERE id=?', runId))
      fail('SCENARIO', 'Unknown evaluation run.', 404)
    res.json(await similarFailures(runId, query))
  })
  app.post('/api/bench/replay', requireOperator, async (req, res) => {
    const { id, runId } = z
      .strictObject({ id: z.int().positive(), runId: z.uuid() })
      .parse(req.body)
    const source = one<{ dataset: string }>('SELECT dataset FROM runs WHERE id=?', runId)
    if (
      source?.dataset !== datasetVersion() ||
      !samples.some((s) => s.id === id) ||
      !one('SELECT 1 FROM cases WHERE run=? AND id=?', runId, id)
    )
      fail('SCENARIO', 'Choose an official case from the active catalogue version.', 404)
    if (busy) fail('BUSY', 'Another replay is running.')
    busy = true
    try {
      const { stdout } = await execute(process.execPath, ['bench/replay-worker.ts', String(id)], {
        env: {
          ...process.env,
          DB_PATH: ':memory:',
          QUIET: '1',
          OPENAI_API_KEY: '',
          GENIE_SECONDARY_API_KEY: '',
          BUILD_REVISION: buildVersion(),
        },
        timeout: 45000,
        maxBuffer: 2 * 1024 * 1024,
      })
      const report: Report = JSON.parse(stdout)
      indexReport(report)
      res.json({ id: report.id })
    } catch {
      fail(
        'REPLAY',
        'The isolated replay could not complete. The original run is still available.',
        503,
      )
    } finally {
      busy = false
    }
  })
}

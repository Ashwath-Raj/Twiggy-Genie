import { readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Express } from 'express'
import { z } from 'zod'
import { indexReport } from '../bench/evaluate.ts'
import { datasetVersion, buildVersion } from './control-runtime.ts'
import { samples } from './seed.ts'
import { db, hash, one, run } from './db.ts'
import { fail } from './schema.ts'
import { requireOperator } from './roles.ts'
import { archiveStatus, similarFailures } from '../bench/archive.ts'
import { compareRunMetrics } from '../bench/comparison.ts'

const execute = promisify(execFile)
type Report = Parameters<typeof indexReport>[0]
const runnerRevision = () =>
  hash(
    ['../bench/evaluate.ts', '../bench/replay-worker.ts']
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
      .join('\0'),
  )
const profiles = z.enum(['classic', 'catalogue'])
const selection = z.strictObject({
  name: z.string().trim().min(1).max(72),
  cases: z
    .array(z.int().positive())
    .min(1)
    .max(40)
    .refine((ids) => new Set(ids).size === ids.length),
  profile: profiles,
  minimumPassPercent: z.int().min(1).max(100),
})
export type BenchContext = {
  name: string
  fixtures: typeof samples
  profile: z.infer<typeof profiles>
  minimumPassPercent: number
  build: string
  dataset: string
  environment: { node: string; runner: string; provider: 'offline'; assertions: 'deterministic' }
  replayOf?: string
  comparedTo?: string
  passed: boolean
}
db.exec(`
  CREATE TABLE IF NOT EXISTS bench_context(
    run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE, context TEXT NOT NULL
  );
`)
function contextFor(runId: string) {
  const row = one<{ context: string }>('SELECT context FROM bench_context WHERE run_id=?', runId)
  return row ? (JSON.parse(row.context) as BenchContext) : undefined
}
let busy = false
async function capturedRun(config: Omit<BenchContext, 'passed'>) {
  if (busy) fail('BUSY', 'Another evaluation is running.')
  busy = true
  try {
    const output = await execute(
      process.execPath,
      [
        'bench/replay-worker.ts',
        '--captured',
        JSON.stringify({ fixtures: config.fixtures, profile: config.profile }),
      ],
      {
        env: {
          QUIET: '1',
          DB_PATH: ':memory:',
          BUILD_REVISION: config.build,
          ...(process.env.DISCOVERY_MODELS && { DISCOVERY_MODELS: process.env.DISCOVERY_MODELS }),
        },
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
      },
    )
    const report = JSON.parse(output.stdout) as Report
    if (
      report.build !== config.build ||
      report.dataset !== config.dataset ||
      report.records.length !== config.fixtures.length
    )
      fail('REPLAY_CONTEXT', 'The worker ran against a different build or catalogue.')
    const passed =
      report.records.filter((record) => record.passed).length * 100 >=
        report.records.length * config.minimumPassPercent &&
      report.records.every(
        (record) =>
          !record.failedOrders &&
          !record.duplicates &&
          ['diet', 'allergens', 'budget', 'location', 'noPrematurePlacement', 'unique'].every(
            (key) => record.checks[key] !== false,
          ),
      )
    const stored = { ...config, passed }
    indexReport(report, (id) =>
      run('INSERT INTO bench_context VALUES(?,?)', id, JSON.stringify(stored)),
    )
    return { id: report.id, context: stored }
  } finally {
    busy = false
  }
}
export function mountBenchReplay(app: Express) {
  app.get('/api/bench/fixtures', requireOperator, (_req, res) => {
    res.json(samples.map(({ id, text }) => ({ id, text })))
  })
  app.get('/api/bench/context/:id', requireOperator, (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT 1 FROM runs WHERE id=?', id)) fail('NOT_FOUND', 'Run unavailable.', 404)
    res.json(contextFor(id) ?? null)
  })
  app.post('/api/bench/suites/run', requireOperator, async (req, res) => {
    const config = selection
      .extend({ baseline: profiles.optional() })
      .refine((value) => value.baseline !== value.profile, 'Compare two different configurations.')
      .parse(req.body)
    const fixtures = samples.filter((fixture) => config.cases.includes(fixture.id))
    if (fixtures.length !== config.cases.length) fail('SCENARIO', 'Choose valid fixture IDs.', 400)
    const inputs = {
      name: config.name,
      fixtures,
      profile: config.profile,
      minimumPassPercent: config.minimumPassPercent,
      build: buildVersion(),
      dataset: datasetVersion(),
      environment: {
        node: process.versions.node,
        runner: runnerRevision(),
        provider: 'offline' as const,
        assertions: 'deterministic' as const,
      },
    }
    const baseline =
      config.baseline &&
      (await capturedRun({
        ...inputs,
        name: inputs.name + ' (baseline)',
        profile: config.baseline,
      }))
    const result = await capturedRun({
      ...inputs,
      comparedTo: baseline ? baseline.id : undefined,
    })
    res.status(201).json({ ...result, baseline: baseline ? baseline.id : undefined })
  })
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
    const captured = contextFor(runId)
    if (captured) {
      if (
        captured.build !== buildVersion() ||
        captured.dataset !== datasetVersion() ||
        captured.environment.node !== process.versions.node ||
        captured.environment.runner !== runnerRevision()
      )
        fail(
          'REPLAY_CONTEXT',
          'An exact replay requires the original local build, Node version and catalogue.',
        )
      const fixtures = captured.fixtures.filter((entry) => entry.id === id)
      if (!fixtures.length) fail('SCENARIO', 'Case unavailable in the captured suite.', 404)
      res.json({
        ...(await capturedRun({ ...captured, fixtures, replayOf: runId })),
        mode: 'captured',
      })
      return
    }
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
      res.json({ id: report.id, mode: 'current-fixture' })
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

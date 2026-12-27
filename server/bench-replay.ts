import { mutationJob } from './persistence/mutation-jobs.ts'
import { captureCatalogue, catalogueSnapshotBody } from './catalogue-snapshot.ts'
import { createReadStream, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import type { Express } from 'express'
import { z } from 'zod'
import { authoredDataset, type BenchFixture } from '../bench/authored.ts'
import { moduleDataset, type ModuleCase } from '../bench/modules.ts'
import { indexReport } from '../bench/evaluate.ts'
import {
  safePreferenceText,
  redactSecretsAndPII,
  redactBenchMetadata,
} from './security/redaction.ts'
import { datasetVersion, buildVersion, instruments, budgets } from './control-runtime.ts'
import { samples } from './seed.ts'
import { all, db, hash, one, run } from './db.ts'
import { fail } from './schema.ts'
import { isPlatformOperator, requireOperator } from './roles.ts'
import { archiveStatus, similarFailures } from '../bench/archive.ts'
import { compareRunMetrics } from '../bench/comparison.ts'

const execute = promisify(execFile)
type Report = Parameters<typeof indexReport>[0]
const runnerRevision = () =>
  hash(
    [
      '../bench/evaluate.ts',
      '../bench/replay-worker.ts',
      '../bench/authored.ts',
      '../bench/module-runner.ts',
      '../bench/protocol.ts',
      '../bench/modules.ts',
    ]
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
      .join('\0'),
  )
async function replayComponents() {
  const root = new URL('./', import.meta.url)
  const source = (name: string) => readFileSync(new URL(name, root), 'utf8')
  const files: { path: string }[] = JSON.parse(source('../data/discovery/models.json'))
  const model = createHash('sha256')
  for (const { path } of files.filter((file) => file.path.startsWith('text/'))) {
    const asset = createHash('sha256')
    try {
      for await (const chunk of createReadStream(
        resolve(process.env.DISCOVERY_MODELS || 'var/discovery-model', path),
      )) {
        asset.update(chunk)
      }
      model.update(path + ':' + asset.digest('hex') + '\n')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      model.update(path + ':missing\n')
    }
  }
  const visionModel = createHash('sha256')
  for (const { path } of files.filter((file) => file.path.startsWith('vision/'))) {
    const asset = createHash('sha256')
    try {
      for await (const chunk of createReadStream(
        resolve(process.env.DISCOVERY_MODELS || 'var/discovery-model', path),
      )) {
        asset.update(chunk)
      }
      visionModel.update(path + ':' + asset.digest('hex') + '\n')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      visionModel.update(path + ':missing\n')
    }
  }
  const featureFlags = {
    requireReviewed: process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED === '1',
    syntheticEvidence: process.env.FOOD_KNOWLEDGE_SYNTHETIC === '1',
  }
  const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .sort()
  return {
    application: hash(sources.map((name) => name + '\0' + source(name)).join('\0')),
    dependencies: hash(source('../package-lock.json')),
    textEncoder: model.digest('hex'),
    visionEncoder: visionModel.digest('hex'),
    runtime: process.version,
    promptConfig: hash(JSON.stringify({ instruments, budgets })),
    retrievalConfig: hash(
      source('retrieval-hybrid.ts') +
        '\0' +
        source('retrieval-model.ts') +
        '\0' +
        source('retrieval-ontology.ts'),
    ),
    policyVersion: hash(source('policy.ts') + '\0' + source('declarations.ts')),
    featureFlags,
  }
}
const profiles = z.enum(['classic', 'catalogue'])
const review = z.strictObject({
  run: z.uuid(),
  caseId: z.int().positive(),
  reason: z.string().trim().min(8).max(240),
  approved: z.literal(true),
})
const selection = z.strictObject({
  review: review.optional(),
  name: z.string().trim().min(1).max(72),
  cases: z
    .array(z.int().positive())
    .min(1)
    .max(40)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  authored: authoredDataset.optional(),
  moduleCases: moduleDataset.optional(),
  catalogueVersion: z
    .strictObject({ id: z.uuid(), action: z.enum(['publish', 'rollback']) })
    .optional(),
  profile: profiles,
  minimumPassPercent: z.int().min(1).max(100),
})
export type BenchContext = {
  name: string
  fixtures: BenchFixture[]
  moduleCases?: ModuleCase[]
  moduleCaseIds?: number[]
  moduleVersion?: 1
  review?: z.infer<typeof review> & { reviewer: number; at: number; failure: string }
  authoredDataset?: string
  profile: z.infer<typeof profiles>
  minimumPassPercent: number
  build: string
  dataset: string
  catalogue?: { id: string; captured: number }
  components?: Awaited<ReturnType<typeof replayComponents>>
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
export function listBenchRuns(uid: number) {
  return all<{ metrics: string }>(
    `SELECT r.* FROM runs r LEFT JOIN bench_context c ON c.run_id=r.id
     WHERE ? OR json_extract(c.context,'$.authoredDataset') IS NULL
     ORDER BY r.started DESC LIMIT 100`,
    Number(isPlatformOperator(uid)),
  ).map((row) => ({ ...row, metrics: JSON.parse(row.metrics) }))
}
export function requireBenchVisibility(uid: number, id: string) {
  if (contextFor(id)?.authoredDataset && !isPlatformOperator(uid))
    fail('NOT_FOUND', 'Run unavailable.', 404)
}
export function sameBenchDataset(a: string, b: string) {
  const first = contextFor(a),
    second = contextFor(b)
  return (
    first?.authoredDataset === second?.authoredDataset &&
    first?.catalogue?.id === second?.catalogue?.id &&
    first?.catalogue?.captured === second?.catalogue?.captured
  )
}
let busy = false
async function capturedRun(config: Omit<BenchContext, 'passed'>, complete?: (id: string) => void) {
  if (busy) fail('BUSY', 'Another evaluation is running.')
  busy = true
  try {
    const worker = execute(process.execPath, ['bench/replay-worker.ts', '--captured'], {
      env: {
        QUIET: '1',
        DB_PATH: ':memory:',
        BUILD_REVISION: config.build,
        ...(process.env.DISCOVERY_MODELS && { DISCOVERY_MODELS: process.env.DISCOVERY_MODELS }),
      },
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    })
    worker.child.stdin?.on('error', () => {
      // The child process callback reports early exit, including a closed stdin.
    })
    worker.child.stdin?.end(
      JSON.stringify({
        fixtures: config.fixtures,
        profile: config.profile,
        moduleCases: config.moduleCases,
        moduleCaseIds: config.moduleCaseIds,
        catalogue: config.catalogue && {
          ...config.catalogue,
          body: catalogueSnapshotBody(config.catalogue.id),
        },
      }),
    )
    const report = JSON.parse((await worker).stdout) as Report
    if (
      report.build !== config.build ||
      report.dataset !== config.dataset ||
      report.records.length !== (config.moduleCases?.length ?? config.fixtures.length)
    )
      fail('REPLAY_CONTEXT', 'The worker ran against a different build or catalogue.')
    const passed =
      report.records.filter((record) => record.passed).length * 100 >=
        report.records.length * config.minimumPassPercent &&
      report.records.every(
        (record) =>
          !record.failedOrders &&
          !record.duplicates &&
          [
            'protocol',
            'diet',
            'allergens',
            'budget',
            'location',
            'noPrematurePlacement',
            'unique',
          ].every((key) => record.checks[key] !== false),
      )
    const stored = { ...config, passed }
    indexReport(report, (id) => {
      run('INSERT INTO bench_context VALUES(?,?)', id, JSON.stringify(stored))
      complete?.(id)
    })
    return { id: report.id, context: redactBenchMetadata(stored) }
  } finally {
    busy = false
  }
}
function capturedResult(id: string) {
  const context = contextFor(id)
  if (!context) fail('NOT_FOUND', 'Captured evaluation unavailable.', 404)
  return { id, context: redactBenchMetadata(context) }
}

export function mountBenchReplay(app: Express) {
  app.get('/api/bench/fixtures', requireOperator, (_req, res) => {
    res.json(samples.map(({ id, text }) => ({ id, text })))
  })
  app.get('/api/bench/context/:id', requireOperator, (req, res) => {
    const id = z.uuid().parse(req.params.id)
    if (!one('SELECT 1 FROM runs WHERE id=?', id)) fail('NOT_FOUND', 'Run unavailable.', 404)
    const context = contextFor(id)
    res.json(context ? redactBenchMetadata(context) : null)
  })
  app.get('/api/bench/runs/:id/evidence', requireOperator, (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const runRow = one<{
      id: string
      started: number
      build: string
      dataset: string
      metrics: string
    }>('SELECT * FROM runs WHERE id=?', id)
    if (!runRow) fail('NOT_FOUND', 'Run unavailable.', 404)
    const ctx = contextFor(id)
    const rows = all<{
      id: number
      category: string
      passed: number
      failure: string
      record: string
    }>('SELECT id,category,passed,failure,record FROM cases WHERE run=? ORDER BY id', id)
    const replayOf = ctx?.replayOf
    const originalRows = replayOf
      ? new Map(
          all<{ id: number; passed: number; record: string }>(
            'SELECT id,passed,record FROM cases WHERE run=?',
            replayOf,
          ).map((r) => [r.id, r]),
        )
      : undefined
    const cases = rows.map((row) => {
      const record = JSON.parse(row.record) as Record<string, unknown> & {
        input?: string
        latency?: number
        trace?: unknown[]
        checks?: Record<string, boolean>
        inspection?: Record<string, unknown>
      }
      const origRow = originalRows?.get(row.id)
      const origRecord = origRow
        ? (JSON.parse(origRow.record) as { latency?: number; trace?: unknown[] })
        : undefined
      return redactSecretsAndPII({
        id: row.id,
        category: row.category,
        passed: Boolean(row.passed),
        failure: row.failure,
        input: record.input ?? '',
        observations: record.observations,
        expected: record.expected,
        profile: record.profile,
        usage: { tokens: record.tokens ?? null, costUSD: record.costUSD ?? null },
        recovery: record.recovery,
        latency: record.latency ?? 0,
        inspection: record.inspection ?? {
          retrieval: { candidates: [], filters: {}, exclusions: {} },
          plan: { intent: 'legacy', transitions: [], clarified: false },
          mcp: record.trace ?? [],
          policy: {
            applied: {},
            explicit: {},
            decisions: Object.entries(record.checks ?? {}).map(([rule, ok]) => ({
              rule,
              outcome: ok ? 'allow' : 'reject',
              detail: ok ? 'Passed' : 'Failed',
            })),
          },
          transactions: {
            cartMutations: [],
            cartBefore: { items: 0, total: 0 },
            cartAfter: { items: 0, total: 0 },
            receiptsBefore: 0,
            receiptsAfter: 0,
            receiptStates: [],
            checkoutAttempted: false,
            checkoutConfirmed: false,
            duplicates: 0,
          },
        },
        comparison: origRow
          ? {
              originalRunId: replayOf,
              originalPassed: Boolean(origRow.passed),
              replayPassed: Boolean(row.passed),
              changed: Boolean(origRow.passed) !== Boolean(row.passed),
              originalLatency: origRecord?.latency ?? null,
              replayLatency: record.latency ?? null,
            }
          : null,
      })
    })
    res.json(
      redactBenchMetadata({
        id: runRow.id,
        started: runRow.started,
        build: runRow.build,
        dataset: runRow.dataset,
        replayOf: replayOf ?? null,
        metrics: JSON.parse(runRow.metrics),
        components: ctx?.components ?? null,
        environment: ctx?.environment ?? null,
        cases,
      }),
    )
  })
  app.post('/api/bench/suites/run', requireOperator, async (req, res) => {
    const config = selection
      .extend({ baseline: profiles.optional() })
      .refine((value) => value.baseline !== value.profile, 'Compare two different configurations.')
      .refine(
        (value) => [value.cases, value.authored, value.moduleCases].filter(Boolean).length === 1,
        'Choose official fixtures, an authored dialogue dataset, or a module suite.',
      )
      .parse(req.body)
    function safe(value: unknown): boolean {
      if (typeof value === 'string') return safePreferenceText(value)
      return (
        !value ||
        typeof value !== 'object' ||
        Object.entries(value).every(([name, v]) => name === 'bytes' || safe(v))
      )
    }
    if (!safe([config.name, config.review?.reason, config.authored, config.moduleCases]))
      fail(
        'PRIVATE_INPUT',
        'Remove credentials and contact information from evaluation cases.',
        400,
      )
    const result = await mutationJob(
      res.locals.uid,
      'bench:suite',
      req.get('Idempotency-Key'),
      config,
      async (complete) => {
        let reviewed: BenchContext['review']
        if (config.review) {
          const { run: source, caseId, reason } = config.review
          const prior = one<{ failure: string; record: string }>(
            'SELECT failure,record FROM cases WHERE run=? AND id=? AND passed=0',
            source,
            caseId,
          )
          if (!prior) fail('SCENARIO', 'Select a failed case to review.', 404)
          const old = JSON.parse(prior.record)
          const captured = contextFor(source)
          const index = captured?.moduleCaseIds?.indexOf(caseId) ?? -1
          const original = index >= 0 ? captured?.moduleCases?.[index] : undefined
          const replacement = config.moduleCases?.[0]
          const inputs = (entry: ModuleCase) => entry.steps.map((s) => s.fixture)
          const same =
            original && replacement
              ? config.moduleCases?.length === 1 &&
                JSON.stringify(inputs(original)) === JSON.stringify(inputs(replacement))
              : !original &&
                config.authored?.length === 1 &&
                config.authored[0].text === old.input &&
                JSON.stringify(config.authored[0].followups) ===
                  JSON.stringify(
                    captured?.fixtures.find((f) => f.id === caseId)?.authored?.followups ?? [],
                  )
          if (
            !same ||
            !isDeepStrictEqual((replacement ?? config.authored?.[0])?.profile, old.profile)
          )
            fail(
              'SCENARIO',
              'Keep the failing inputs and profile unchanged. Review only the expected outcome.',
              400,
            )
          reviewed = {
            ...config.review,
            reason: redactSecretsAndPII(reason),
            reviewer: res.locals.uid,
            at: Date.now(),
            failure: prior.failure,
          }
        }
        const fixtures: BenchFixture[] = config.authored
          ? config.authored.map(({ text, profile, followups, assert }, index) => ({
              id: 1001 + index,
              text,
              profile,
              expect: {},
              authored: { followups, assert },
            }))
          : samples.filter((fixture) => config.cases?.includes(fixture.id))
        if (config.cases && fixtures.length !== config.cases.length)
          fail('SCENARIO', 'Choose valid fixture IDs.', 400)
        const catalogue = config.catalogueVersion
          ? one<{ id: string; captured: number }>(
              'SELECT snapshot id,captured FROM catalogue_version_snapshots WHERE version=? AND action=?',
              config.catalogueVersion.id,
              config.catalogueVersion.action,
            )
          : { id: captureCatalogue(), captured: Date.now() }
        if (!catalogue)
          fail('REPLAY_CONTEXT', 'This catalogue version has no recorded snapshot.', 404)
        const inputs = {
          review: reviewed,
          catalogue,
          authoredDataset:
            (config.authored || config.moduleCases) &&
            hash(JSON.stringify(config.authored ?? config.moduleCases)),
          moduleCases: config.moduleCases,
          moduleCaseIds: config.moduleCases?.map((_, index) => 2001 + index),
          moduleVersion: config.moduleCases ? (1 as const) : undefined,
          name: config.name,
          fixtures,
          profile: config.profile,
          minimumPassPercent: config.minimumPassPercent,
          build: buildVersion(),
          dataset: datasetVersion(),
          components: await replayComponents(),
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
        const baselineId = baseline ? baseline.id : undefined
        const result = await capturedRun({ ...inputs, comparedTo: baselineId }, (id) =>
          complete({ id, baseline: baselineId }),
        )
        return { ...result, baseline: baselineId }
      },
      ({ id, baseline }: { id: string; baseline?: string }) => ({
        ...capturedResult(id),
        baseline,
      }),
    )
    res.status(201).json(result)
  })
  app.get('/api/bench/archive/:run', async (req, res) => {
    const runId = z.uuid().parse(req.params.run)
    if (!one('SELECT 1 FROM runs WHERE id=?', runId))
      fail('SCENARIO', 'Unknown evaluation run.', 404)
    requireBenchVisibility(res.locals.uid, runId)
    res.json(await archiveStatus(runId))
  })
  app.get('/api/bench/comparison/:run', (req, res) => {
    const runId = z.uuid().parse(req.params.run)
    const { baseline } = z.strictObject({ baseline: z.uuid() }).parse(req.query)
    requireBenchVisibility(res.locals.uid, runId)
    requireBenchVisibility(res.locals.uid, baseline)
    if (!sameBenchDataset(runId, baseline)) {
      res.json({
        paired: 0,
        reason: 'Choose runs with the same captured authored dataset.',
        deltas: [],
      })
      return
    }
    res.json(redactSecretsAndPII(compareRunMetrics(runId, baseline)))
  })
  app.post('/api/bench/similar', requireOperator, async (req, res) => {
    const { runId, query } = z
      .strictObject({
        runId: z.uuid(),
        query: z.string().trim().min(2).max(120).refine(safePreferenceText),
      })
      .parse(req.body)
    if (!one('SELECT 1 FROM runs WHERE id=?', runId))
      fail('SCENARIO', 'Unknown evaluation run.', 404)
    res.json(redactSecretsAndPII(await similarFailures(runId, query)))
  })
  app.post('/api/bench/replay', requireOperator, async (req, res) => {
    const { id, runId } = z
      .strictObject({ id: z.int().positive().optional(), runId: z.uuid() })
      .parse(req.body)
    const result = await mutationJob(
      res.locals.uid,
      'bench:replay',
      req.get('Idempotency-Key'),
      { id, runId },
      async (complete) => {
        const captured = contextFor(runId)
        if (captured) {
          const components = await replayComponents()
          if (
            !captured.components ||
            captured.components.application !== components.application ||
            captured.components.dependencies !== components.dependencies ||
            captured.components.textEncoder !== components.textEncoder ||
            captured.components.visionEncoder !== components.visionEncoder ||
            captured.components.runtime !== components.runtime ||
            captured.components.promptConfig !== components.promptConfig ||
            captured.components.retrievalConfig !== components.retrievalConfig ||
            captured.components.policyVersion !== components.policyVersion ||
            JSON.stringify(captured.components.featureFlags) !==
              JSON.stringify(components.featureFlags) ||
            captured.build !== buildVersion() ||
            captured.dataset !== datasetVersion() ||
            captured.environment.node !== process.versions.node ||
            captured.environment.runner !== runnerRevision()
          )
            fail(
              'REPLAY_CONTEXT',
              'An exact replay requires the original application, dependencies, encoders, prompts, retrieval/policy config, feature flags, Node version and catalogue.',
            )
          const fixtures =
            id === undefined
              ? captured.fixtures
              : captured.fixtures.filter((entry) => entry.id === id)
          const moduleCases =
            captured.moduleCases &&
            (id === undefined
              ? captured.moduleCases
              : captured.moduleCases.filter(
                  (_entry, index) => (captured.moduleCaseIds?.[index] ?? 2001 + index) === id,
                ))
          if (!fixtures.length && !moduleCases?.length)
            fail('SCENARIO', 'Case unavailable in the captured suite.', 404)
          return {
            ...(await capturedRun(
              {
                ...captured,
                fixtures,
                moduleCases,
                moduleCaseIds: moduleCases && (id === undefined ? captured.moduleCaseIds : [id]),
                replayOf: runId,
              },
              (id) => complete({ id, mode: 'captured' }),
            )),
            mode: 'captured',
          }
        }
        const source = one<{ dataset: string }>('SELECT dataset FROM runs WHERE id=?', runId)
        if (
          id === undefined ||
          source?.dataset !== datasetVersion() ||
          !samples.some((s) => s.id === id) ||
          !one('SELECT 1 FROM cases WHERE run=? AND id=?', runId, id)
        )
          fail('SCENARIO', 'Choose an official case from the active catalogue version.', 404)
        if (busy) fail('BUSY', 'Another replay is running.')
        busy = true
        try {
          const { stdout } = await execute(
            process.execPath,
            ['bench/replay-worker.ts', String(id)],
            {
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
            },
          )
          const report: Report = JSON.parse(stdout)
          indexReport(report, (id) => complete({ id, mode: 'current-fixture' }))
          return { id: report.id, mode: 'current-fixture' }
        } catch {
          fail(
            'REPLAY',
            'The isolated replay could not complete. The original run is still available.',
            503,
          )
        } finally {
          busy = false
        }
      },
      ({ id, mode }: { id: string; mode: string }) =>
        mode === 'captured' ? { ...capturedResult(id), mode } : { id, mode },
    )
    res.json(result)
  })
}

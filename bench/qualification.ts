import {
  activeVariant,
  componentVersions,
  datasetVersion,
  modelSnapshot,
  modelSettings,
  budgets,
  type ProfileKey,
} from '../server/control-runtime.ts'
import { hash } from '../server/db.ts'
import { readFileSync } from 'node:fs'

export function configuration(variant: ProfileKey = activeVariant()) {
  const snapshot = modelSnapshot(variant)
  const runner = hash(
    [
      'evaluate.ts',
      'module-runner.ts',
      'comparison.ts',
      'qualification.ts',
      'recheck.ts',
      'recheck-worker.ts',
      'recheck-local.ts',
      'run.ts',
    ]
      .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
      .join('\0'),
  )
  const components = componentVersions(variant)
  const settings = modelSettings(variant)
  const local = snapshot.provider === 'local'
  // Non-secret facets explain a change without serializing the endpoint, raw
  // prompt or keys. Credentials do not participate in configuration identity.
  const facets = {
    prompt: hash(snapshot.prompt),
    model: hash(local ? 'deterministic' : (settings.model ?? 'missing')),
    provider: hash(
      JSON.stringify([snapshot.provider, local ? '' : (settings.baseURL ?? 'primary')]),
    ),
    parameters: hash(
      JSON.stringify([
        budgets,
        local
          ? null
          : [
              settings.reasoning,
              settings.rateIn,
              settings.rateOut,
              settings.priced,
              settings.available,
              process.env.GENIE_HINT_MODE,
              process.env.GENIE_MAX_HINT_USD,
            ],
      ]),
    ),
    runtime: hash(
      JSON.stringify([
        process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED === '1',
        process.env.FOOD_KNOWLEDGE_SYNTHETIC === '1',
      ]),
    ),
  }
  return {
    runner,
    ...facets,
    variant,
    dataset: datasetVersion(),
    fingerprint: hash(
      JSON.stringify([
        runner,
        hash(
          ['db.ts', 'persistence/erasures.ts', 'runtime/startup.ts', 'providers/search.ts']
            .map((file) => readFileSync(new URL('../server/' + file, import.meta.url), 'utf8'))
            .join('\0'),
        ),
        components,
        facets,
        snapshot.fingerprint,
        process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED === '1',
        process.env.FOOD_KNOWLEDGE_SYNTHETIC === '1',
      ]),
    ),
  }
}
type Report = {
  id: string
  build: string
  dataset: string
  started: number
  configuration?: ReturnType<typeof configuration>
  records: { id: number; passed: boolean }[]
  metrics: {
    n: number
    passed: number
    violations: number
    unchecked: number
    confirmed: number
    failedOrders: number
    duplicates: number
    prematurePlacement: number
  }
}
export function preflight(
  report: Report,
  revision: string,
  expected: ReturnType<typeof configuration>,
  now = Date.now(),
) {
  const { records, metrics: m } = report
  const reasons: string[] = []
  if (!/^[a-f0-9]{40}$/.test(revision) || report.build !== revision) reasons.push('revision')
  if (
    !report.id ||
    !Number.isSafeInteger(report.started) ||
    report.started > now ||
    now - report.started > 3600000
  )
    reasons.push('stale')
  if (
    report.dataset !== expected.dataset ||
    !report.configuration ||
    Object.entries(expected).some(
      ([k, v]) => report.configuration?.[k as keyof typeof expected] !== v,
    )
  )
    reasons.push('configuration')
  if (
    records.length !== 40 ||
    m.n !== 40 ||
    records.some((r, i) => r.id !== i + 1 || typeof r.passed !== 'boolean') ||
    records.filter((r) => r.passed).length !== m.passed
  )
    reasons.push('coverage')
  if (
    !(m.passed >= 34 && m.confirmed === 5) ||
    [m.violations, m.unchecked, m.failedOrders, m.duplicates, m.prematurePlacement].some(
      (n) => n !== 0,
    )
  )
    reasons.push('regression')
  return {
    revision,
    configuration: expected,
    run: report.id,
    started: report.started,
    checkedAt: now,
    passed: records.filter((r) => r.passed).map((r) => r.id),
    failed: records.filter((r) => !r.passed).map((r) => r.id),
    metrics: m,
    artifact: 'official.json',
    eligible: !reasons.length,
    reasons,
  }
}

// Reuse the same acceptance rules on the compact report shipped by CI.
// The release manifest protects the file, which is mounted read-only.
export function verifyRelease(
  record: ReturnType<typeof preflight>,
  revision: string,
  expected: ReturnType<typeof configuration>,
) {
  const records = [
    ...record.passed.map((id) => ({ id, passed: true })),
    ...record.failed.map((id) => ({ id, passed: false })),
  ].sort((a, b) => a.id - b.id)
  const result = preflight(
    {
      records,
      started: record.started,
      metrics: record.metrics,
      configuration: record.configuration,
      dataset: record.configuration.dataset,
      build: record.revision,
      id: record.run,
    },
    revision,
    expected,
    record.checkedAt,
  )
  if (
    !Number.isSafeInteger(record.checkedAt) ||
    record.checkedAt > Date.now() ||
    record.eligible !== true ||
    record.reasons.length ||
    !result.eligible
  )
    throw Error('Release evaluation required for this revision and configuration')
}

// The unique instance is baked into the candidate before scanning. Compose supplies
// the image ID measured outside the container, without granting a Docker socket.
export function verifyImage(
  record: {
    instance?: string
    security?: { imageId: string; releaseFindings: number; fixableFindings: number }
  },
  instance: string,
  expected: string | undefined,
) {
  if (
    !expected ||
    !/^sha256:[0-9a-f]{64}$/.test(expected) ||
    record.security?.imageId !== expected ||
    record.security.releaseFindings !== 0 ||
    record.security.fixableFindings !== 0 ||
    !instance ||
    record.instance !== instance
  )
    throw Error('Release image qualification required')
}

// Only the public, temporary simulator is a valid target. This creates test
// shoppers and approves simulated previews using the existing fixture scorer.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { seed } = await import('../server/seed.ts')
const { evaluate } = await import('../bench/evaluate.ts')
const { one } = await import('../server/db.ts')
const base = 'https://twiggy-genie-b59e173.onrender.com'
seed()
const response = await fetch(base + '/health', { signal: AbortSignal.timeout(90000) })
assert.equal(response.status, 200)
const health = await response.json()
assert.equal(health.ok, true)
assert.equal(health.dataset, one("SELECT value FROM meta WHERE key='dataset'").value)
const report = await evaluate(base)
assert.equal(report.records.length, 40)

// Allowlist evidence. Exclude credentials, action IDs, raw tool payloads and order IDs.
const evidence = {
  base,
  started: new Date(report.started).toISOString(),
  finished: new Date().toISOString(),
  dataset: report.dataset,
  metrics: report.metrics,
  records: report.records.map((r) => ({
    id: r.id,
    category: r.category,
    passed: r.passed,
    checks: r.checks,
    failure: r.failure,
    explanation: r.explanation,
    replies: r.actual.map(({ kind, dishes, total, status }) => ({ kind, dishes, total, status })),
    tools: r.trace.map(({ tool, ok }) => ({ tool, ok })),
    receipts: r.receipts,
    latencyMs: r.latency,
    costUSD: r.costUSD,
  })),
}
mkdirSync('var', { recursive: true })
const output = 'var/live-' + report.id + '.json'
writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
console.log(output, report.metrics)
if (report.metrics.violations || report.metrics.unchecked) process.exitCode = 1

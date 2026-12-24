import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { readdirSync, readFileSync } from 'node:fs'

const paths = readdirSync('var').filter((name) => /^[\da-f-]{36}\.json$/u.test(name))
assert.equal(paths.length, 1, 'Expected one fresh benchmark report')
const report = JSON.parse(readFileSync('var/' + paths[0], 'utf8'))
assert.equal(report.build, process.env.BUILD_REVISION)
assert.equal(report.records.length, 40)
assert.equal(new Set(report.records.map(({ id }) => id)).size, 40)
const { n, passed, violations, failedOrders, duplicates, prematurePlacement, unchecked } =
  report.metrics
assert.equal(n, 40)
assert.ok(passed >= 34, 'Official baseline regressed')
assert.deepEqual(
  [violations, failedOrders, duplicates, prematurePlacement, unchecked],
  [0, 0, 0, 0, 0],
)
// Reconcile the published denominators against each persisted case and its original fixture.
const fixtures = JSON.parse(readFileSync('data/twiggy_genie_v1/intents.json', 'utf8'))
const latencies = []
let calls = 0
let tokens = 0
let cost = 0
let labels = 0
let correct = 0
const failures = {}
for (const [index, row] of report.records.entries()) {
  const fixture = fixtures[index]
  assert.equal(row.id, fixture.id)
  assert.equal(row.input, fixture.text)
  assert.deepEqual(row.expected, fixture.expect)
  assert.ok(row.latency >= 0 && Number.isFinite(row.latency))
  latencies.push(row.latency)
  calls += row.trace.length
  for (const { usage } of row.turns) {
    assert.ok(Number.isInteger(usage.tokens) && usage.tokens >= 0)
    assert.ok(Number.isFinite(usage.estimatedCostUsd) && usage.estimatedCostUsd >= 0)
  }
  const turnTokens = row.turns.reduce((sum, turn) => sum + turn.usage.tokens, 0)
  const turnCost = row.turns.reduce((sum, turn) => sum + turn.usage.estimatedCostUsd, 0)
  assert.equal(row.tokens, turnTokens)
  assert.equal(row.costUSD, turnCost)
  tokens += row.tokens
  cost += row.costUSD
  for (const label of row.extraction) {
    labels++
    const sorted = (value) => (Array.isArray(value) ? [...value].sort() : value)
    const matches = isDeepStrictEqual(sorted(label.actual), sorted(label.expected))
    assert.equal(label.matched, matches)
    if (matches) correct++
  }
  if (!row.passed) {
    assert.ok(row.failure && row.explanation)
    failures[row.failure] = (failures[row.failure] ?? 0) + 1
  }
}
latencies.sort((a, b) => a - b)
const metrics = report.metrics
assert.equal(metrics.passed, report.records.filter((row) => row.passed).length)
assert.equal(metrics.successRate, passed / n)
assert.deepEqual(metrics.failures, failures)
assert.equal(metrics.averageCalls, Number((calls / n).toFixed(2)))
assert.equal(metrics.medianMs, latencies[Math.ceil(n / 2) - 1])
assert.equal(metrics.p95Ms, latencies[Math.ceil(0.95 * n) - 1])
assert.equal(metrics.tokens, tokens)
assert.equal(metrics.costUSD, cost)
assert.equal(metrics.costPerTask, cost / n)
assert.equal(metrics.costPerSuccess, cost / passed)
assert.equal(metrics.extraction.labels, labels)
assert.equal(metrics.extraction.correct, correct)
assert.equal(metrics.extraction.accuracy, labels ? correct / labels : null)
process.stdout.write(JSON.stringify(report, null, 2) + '\n')

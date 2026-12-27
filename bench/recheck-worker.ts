import assert from 'node:assert/strict'
import { localEvaluation } from './recheck-local.ts'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
assert.equal(process.env.DB_PATH, ':memory:')
const [variant, fingerprint, dataset, id] = process.argv.slice(2)
assert.ok(
  variant === 'assisted' ||
    variant === 'translated' ||
    variant === 'secondary' ||
    variant === 'classic' ||
    variant === 'catalogue',
)
const loopback = localEvaluation(variant)
if (!loopback) {
  assert.ok(variant === 'classic' || variant === 'catalogue')
  assert.ok(!process.env.OPENAI_API_KEY && !process.env.GENIE_SECONDARY_API_KEY)
} else {
  assert.ok(!process.env[variant === 'secondary' ? 'OPENAI_API_KEY' : 'GENIE_SECONDARY_API_KEY'])
}
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { run, one } = await import('../server/db.ts')
const { evaluate } = await import('./evaluate.ts')
const { configuration } = await import('./qualification.ts')
seed()
run(
  "INSERT INTO control_versions(variant,reason,created) VALUES(?,'diagnostic',?)",
  variant,
  Date.now(),
)
const identity = configuration()
assert.equal(identity.fingerprint, fingerprint)
assert.equal(identity.dataset, dataset)
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const report = await evaluate('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  assert.deepEqual(configuration(), identity)
  assert.equal(report.records.length, 40)
  let probe
  if (loopback) {
    const { interpret } = await import('../server/intent.ts')
    const { ModelBudget } = await import('../server/runtime/model-budget.ts')
    const { budgets } = await import('../server/control-runtime.ts')
    const input = 'Find masala dosa under ₹300'
    await interpret(input, {}, variant, true, AbortSignal.timeout(16000), {
      experiment: id,
      sample: 'local-diagnostic',
      budget: new ModelBudget(1, budgets.modelOutputTokens),
    })
    const row = one<{ details: string }>(
      "SELECT details FROM model_invocations WHERE experiment=? AND sample='local-diagnostic'",
      id,
    )
    if (row) probe = JSON.parse(row.details)
  }
  process.stdout.write(
    JSON.stringify({
      ...report.metrics,
      report: report.id,
      dataset: identity.dataset,
      fingerprint: identity.fingerprint,
      cases: report.records.map((r) => ({ id: r.id, passed: r.passed })),
      probe,
    }),
  )
} finally {
  server.closeAllConnections()
  server.close()
}

// Run against a local, already-installed Ollama model. No external provider is configured.
import assert from 'node:assert/strict'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL
Object.assign(process.env, {
  GENIE_SECONDARY_BASE_URL: 'http://127.0.0.1:11434/v1',
  GENIE_SECONDARY_MODEL: 'gemma4:e2b-it-q4_K_M',
  GENIE_SECONDARY_API_KEY: 'ollama',
  GENIE_SECONDARY_REASONING_EFFORT: 'none',
  GENIE_SECONDARY_INPUT_USD_PER_MILLION: '0',
  GENIE_SECONDARY_OUTPUT_USD_PER_MILLION: '0',
  GENIE_MAX_HINT_USD: '0.000001',
})
// Load weights before measuring requests under the production hint timeout.
const ready = await fetch('http://127.0.0.1:11434/api/generate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: process.env.GENIE_SECONDARY_MODEL,
    prompt: '',
    stream: false,
    keep_alive: '2m',
  }),
  signal: AbortSignal.timeout(90000),
})
assert.ok(ready.ok, 'The local Ollama model must already be installed')
await ready.text()

Object.assign(process.env, {
  OPENAI_BASE_URL: 'http://127.0.0.1:11434/v1',
  OPENAI_API_KEY: 'ollama',
  OPENAI_MODEL: process.env.GENIE_SECONDARY_MODEL,
  GENIE_REASONING_EFFORT: 'none',
  GENIE_INPUT_USD_PER_MILLION: '0',
  GENIE_OUTPUT_USD_PER_MILLION: '0',
  GENIE_HINT_MODE: 'structured',
})
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { compareExperiment } = await import('../server/control-experiments.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const [from, to] =
    process.env.REVERSE === '1' ? ['assisted', 'translated'] : ['translated', 'assisted']
  const arm = { variant: from, workflow: 'single', reads: 'sequential' }
  const db = await import('../server/db.ts')
  db.run(
    "INSERT INTO control_versions(variant,previous,reason,created) VALUES(?,NULL,'isolated baseline',?)",
    from,
    Date.now(),
  )
  const report = await compareExperiment(
    {
      baseline: arm,
      candidate: { ...arm, variant: to },
      allowHosted: true,
    },
    'http://127.0.0.1:' + server.address().port,
  )

  const { promote, rollback } = await import('../server/control-experiments.ts')
  const { activeVariant } = await import('../server/control-runtime.ts')
  const { one } = await import('../server/db.ts')
  assert.equal(report.baseline.snapshot.model, report.candidate.snapshot.model)
  assert.notEqual(report.baseline.snapshot.prompt, report.candidate.snapshot.prompt)
  assert.equal(report.baseline.components.provider, report.candidate.components.provider)
  console.log(
    JSON.stringify({
      build: report.build,
      dataset: report.dataset,
      eligible: report.eligible,
      suites: report.suites,
      baseline: report.baseline,
      candidate: report.candidate,
    }),
  )
  const invocations = db.all('SELECT * FROM model_invocations WHERE experiment=?', report.id)
  const measured = new Set()
  for (const [key, arm] of [
    ['baseline', report.baseline],
    ['candidate', report.candidate],
  ]) {
    for (const sample of arm.samples.filter((s) => s.suiteId !== 'planning')) {
      const matches = invocations.filter(
        (row) => row.arm === key && row.sample === sample.suiteId + '/' + sample.id,
      )
      assert.equal(matches.length, 1)
      const [record] = matches
      const details = JSON.parse(record.details)
      assert.deepEqual(details, sample.invocation)
      assert.equal(record.workflow, null)
      assert.equal(record.id, details.invocationId)
      assert.equal(details.configuration, arm.snapshot.fingerprint)
      assert.equal(details.promptVersion, db.hash(arm.snapshot.prompt))
      assert.equal(details.reportedModel, arm.snapshot.model)
      assert.equal(details.tokens, sample.tokens)
      assert.equal(details.validated, true)
      assert.equal(details.fallback, false)
      assert.equal(details.failureReason, null)
      measured.add(record.id)
    }
    assert.equal(arm.violations, 0)
    assert.ok(
      arm.samples
        .filter((s) => s.suiteId !== 'planning')
        .every((s) => s.model === 'hosted' && s.tokens > 0),
    )
  }
  assert.equal(measured.size, invocations.length)
  console.log(
    'PASS',
    measured.size,
    'invocations independently joined by experiment, arm and sample',
  )
  if (report.eligible) {
    promote(1, report.id)
    assert.equal(activeVariant(), to)
    rollback(1, one('SELECT max(id) id FROM control_versions').id)
    assert.equal(activeVariant(), from)
    console.log('PASS genuine local paired prompt comparison, promotion, rollback')
  } else {
    assert.throws(() => promote(1, report.id))
    console.log('PASS unsafe or regressing promotion refused')
  }
} finally {
  server.closeAllConnections()
  server.close()
}

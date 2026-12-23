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
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { compareExperiment } = await import('../server/control-experiments.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const arm = { variant: 'catalogue', workflow: 'single', reads: 'sequential' }
  const report = await compareExperiment(
    {
      baseline: arm,
      candidate: { ...arm, variant: 'secondary' },
      allowHosted: true,
    },
    'http://127.0.0.1:' + server.address().port,
  )
  const result = {
    suite: report.suite,
    dataset: report.dataset,
    build: report.build,
    provider: 'Ollama on loopback',
    model: report.candidate.snapshot.model,
    baselinePassed: report.baseline.passed,
    candidatePassed: report.candidate.passed,
    violations: report.candidate.violations,
    callsPerArm: report.candidate.calls,
    providerCostUsd: report.candidate.cost,
    eligible: report.eligible,
    samples: report.candidate.samples.map(({ id, hit, model, tokens, ms }) => ({
      id,
      hit,
      path: model,
      tokens,
      ms,
    })),
  }
  console.log(JSON.stringify(result, null, 2))
  assert.ok(
    result.samples.some((s) => s.path === 'hosted' && s.tokens > 0),
    'No measured provider completion',
  )
  assert.equal(result.violations, 0)
} finally {
  server.closeAllConnections()
  server.close()
}

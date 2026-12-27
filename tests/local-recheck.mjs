// Optional acceptance against the previously installed, opt-in loopback model.
// No cloud URLs, downloads, API credentials, live user data or ranking edits.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const model = 'gemma4:e2b-it-q4_K_M'
const base = 'http://127.0.0.1:11434'
for (const key of Object.keys(process.env))
  if (/^(OPENAI_|GENIE_|FOOD_KNOWLEDGE_)/.test(key)) delete process.env[key]
const { models } = await (await fetch(base + '/api/tags', { redirect: 'error' })).json()
const installed = models.find((item) => item.name === model)
assert.ok(installed?.digest, 'Approved Gemma model must be installed')
Object.assign(process.env, {
  TWIGGY_LOCAL_OLLAMA_RECHECK: '1',
  OPENAI_API_KEY: 'ollama',
  OPENAI_BASE_URL: base + '/v1',
  OPENAI_MODEL: model,
  GENIE_SECONDARY_API_KEY: 'ollama',
  GENIE_SECONDARY_BASE_URL: base + '/v1',
  GENIE_SECONDARY_MODEL: model,
  GENIE_REASONING_EFFORT: 'none',
  GENIE_SECONDARY_REASONING_EFFORT: 'none',
  GENIE_HINT_MODE: 'structured',
  QUIET: '1',
  DB_PATH: ':memory:',
})
const { configuration } = await import('../bench/qualification.ts')
const { recheck } = await import('../bench/recheck.ts')
const { seed } = await import('../server/seed.ts')
const { modelSnapshot, buildVersion } = await import('../server/control-runtime.ts')
seed()
const directory = mkdtempSync(join(tmpdir(), 'twiggy-recheck-'))
const basic = configuration('assisted')
const alternate = configuration('translated')
const reports = new Set()
async function run(name, from, to, facet, approval = false) {
  if (!approval) {
    const r = await fetch(base + '/api/generate', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: false, prompt: '', keep_alive: '4m' }),
      signal: AbortSignal.timeout(100000),
    })
    assert.ok(r.ok)
    await r.text()
  }
  const old = new Set(readdirSync(directory))
  recheck(from, to, buildVersion(), directory)
  const fresh = readdirSync(directory).filter((x) => !old.has(x))
  assert.equal(fresh.length, 1)
  const path = join(directory, fresh[0])
  const report = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.deepEqual(report.previous, from)
  assert.deepEqual(report.current, to)
  assert.ok(report.facets.includes(facet))
  assert.equal(report.revision, buildVersion())
  console.log(
    JSON.stringify({ name, runtime: 'loopback Ollama', installed: installed.digest, ...report }),
  )
  assert.equal(report.status, approval ? 'provider-approval-required' : 'evaluated', name)
  if (approval) {
    assert.equal(report.metrics, undefined)
    return
  }
  const m = report.metrics
  assert.ok(m.report && !reports.has(m.report))
  reports.add(m.report)
  assert.equal(m.n, 40)
  assert.deepEqual(
    m.cases.map((x) => x.id),
    Array.from({ length: 40 }, (_, i) => i + 1),
  )
  assert.equal(m.cases.filter((x) => x.passed).length, m.passed)
  assert.equal(m.violations, 0)
  assert.equal(m.dataset, to.dataset)
  assert.equal(m.fingerprint, to.fingerprint)
  assert.equal(m.probe.promptVersion, to.prompt)
  assert.equal(m.probe.configuration, modelSnapshot(to.variant).fingerprint)
  assert.equal(m.probe.model, model)
  assert.ok(m.probe.tokens > 0)
  assert.equal(m.probe.cost, null)
  assert.equal(m.probe.fallback, false)
  assert.equal(m.probe.validated, true)
}
try {
  await run('prompt change', basic, alternate, 'prompt')
  await run('prompt rollback', alternate, basic, 'prompt')
  process.env.OPENAI_MODEL = 'unavailable-model'
  const unknown = configuration('assisted')
  await run('unapproved identity', basic, unknown, 'model', true)
  process.env.OPENAI_MODEL = model
  await run('local model restored', unknown, configuration('assisted'), 'model')
  await run('same runtime via second adapter', alternate, configuration('secondary'), 'provider')
  process.env.GENIE_HINT_MODE = 'function'
  const functionMode = configuration('assisted')
  await run('tool interface change', basic, functionMode, 'parameters')
  process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED = '1'
  const stricter = configuration('assisted')
  await run('policy change', functionMode, stricter, 'runtime')
  delete process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED
  await run('policy rollback', stricter, configuration('assisted'), 'runtime')
  assert.equal(reports.size, 7)
} finally {
  rmSync(directory, { recursive: true, force: true })
}

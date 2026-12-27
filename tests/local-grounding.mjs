process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
import assert from 'node:assert/strict'
const { modelHint } = await import('../server/providers/search.ts')
const { configuration } = await import('../bench/qualification.ts')
const url = 'http://127.0.0.1:11434'
const model = 'gemma4:e2b-it-q4_K_M'
Object.assign(process.env, {
  OPENAI_BASE_URL: url + '/v1',
  OPENAI_API_KEY: 'ollama',
  OPENAI_MODEL: model,
  GENIE_REASONING_EFFORT: 'none',
  GENIE_HINT_MODE: 'function',
})
const baseline = configuration('assisted')
for (const [name, value] of Object.entries({
  OPENAI_MODEL: 'different',
  OPENAI_BASE_URL: url + '/other',
  GENIE_REASONING_EFFORT: 'default',
  GENIE_HINT_MODE: 'structured',
  GENIE_MAX_HINT_USD: '0.002',
})) {
  const current = process.env[name]
  process.env[name] = value
  assert.notEqual(configuration('assisted').fingerprint, baseline.fingerprint)
  if (current === undefined) delete process.env[name]
  else process.env[name] = current
  assert.deepEqual(configuration('assisted'), baseline)
  console.log('PASS drift and rollback', name)
}
const warm = await fetch(url + '/api/generate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model, stream: false, prompt: '', keep_alive: '2m' }),
  signal: AbortSignal.timeout(60000),
})
assert.ok(warm.ok)
await warm.text()
let measured = 0
for (const query of ['Find dosa under 400 rupees', 'paneer please', 'dosa chahiye']) {
  const start = Date.now()
  try {
    const response = await modelHint(query, 'assisted')
    console.log('actual function', query, JSON.stringify(response), Date.now() - start)
    assert.ok(response.tokens > 0)
    assert.equal(response.cost, null)
    measured++
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e
    console.log('rejected or unavailable', query, e.name, e.status ?? null, Date.now() - start)
  }
}
assert.ok(measured > 0)
const { interpret } = await import('../server/intent.ts')
const { seed } = await import('../server/seed.ts')
seed()
for (const query of [
  'Find something for my lunch break',
  'suggest something tasty',
  'kuch achha chahiye',
]) {
  const result = await interpret(query, {}, 'assisted')
  assert.equal(result.f.max_spice, undefined)
  assert.equal(result.f.max_eta, undefined)
  assert.equal(result.f.max_price, undefined)
  console.log(query, result.model, JSON.stringify(result.f))
}

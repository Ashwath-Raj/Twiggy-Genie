// Copy under evidence/pass2 in a clean candidate checkout. No external provider is contacted.
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { one } = await import('../../server/db.ts')
const { seed } = await import('../../server/seed.ts')
const { request } = await import('../../bench/evaluate.ts')
const { evaluation } = await import('../../server/auth.ts')
const { budgets } = await import('../../server/control-runtime.ts')
seed()
const gateway = express()
let mode,
  calls,
  requests = 0
gateway.post('/v1/responses', express.json(), (req, res) => {
  requests++
  assert.equal(req.body.max_output_tokens, 180)
  res.status(429).json({ error: { message: 'Synthetic limit' } })
})
gateway.post('/mcp', express.json(), (req, res, next) => {
  if (req.body?.method !== 'tools/call') return next()
  calls.push(req.body.params.name)
  if (mode === 'invalid')
    return res.json({
      jsonrpc: '2.0',
      id: req.body.id,
      result: {
        content: [{ type: 'text', text: '{}' }],
        structuredContent: { total: 0 },
      },
    })
  if (mode === 'down' || (mode === 'write' && req.body.params.name === 'add_to_cart'))
    return res.sendStatus(503)
  next()
})
gateway.use(makeApp())
const server = gateway.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const original = { ...budgets }
try {
  async function turn(which, text) {
    mode = which
    calls = []
    const token = evaluation({
      diet: 'veg',
      city: 'Bengaluru',
      budget: 500,
      allergens: ['peanut'],
    }).token
    const response = await request(base, 'chat', token, { text })
    const events = (await response.text())
      .split('\n')
      .filter((s) => s.startsWith('data: '))
      .map((s) => JSON.parse(s.slice(6)))
    const error = events.find((e) => e.event === 'error')
    const r = events.find((e) => e.event === 'reply')?.value || { kind: 'error' }
    assert.ok(error || events.some((e) => e.event === 'reply'))
    const f = one(
      'SELECT id,status,reason,calls,retries,ended FROM control_flows ORDER BY rowid DESC LIMIT 1',
    )
    console.log(which, r.kind, f.status, f.reason, f.calls, f.retries, requests, calls.join(','))
    assert.ok(f.ended)
    assert.equal(f.calls, calls.length)
    if (f.reason) {
      assert.equal(r.kind, 'error')
      const details = one(
        "SELECT details FROM control_steps WHERE flow=? AND stage='supervisor' AND operation='execution-error'",
        f.id,
      )
      if (error) assert.equal(error.value.code, f.reason)
      else assert.equal(JSON.parse(details.details).error, f.reason)
    }
    for (const table of ['orders', 'cart', 'confirmations'])
      assert.equal(one('SELECT count(*) AS n FROM ' + table).n, 0)
    return f
  }
  const query = 'Find masala dosa'
  for (const [which, overrides, code, n] of [
    ['deadline', { durationMs: 0 }, 'DEADLINE', 0],
    ['limit', { calls: 1 }, 'LIMIT', 1],
    ['invalid', {}, 'INVALID_TOOL_RESULT', 1],
    ['down', {}, 'ERROR', 2],
    ['loop', { repeats: 1 }, 'LOOP', 1],
    ['write', {}, 'ERROR', 2],
  ]) {
    Object.assign(budgets, original, overrides)
    const f = await turn(
      which === 'loop' ? 'down' : which,
      ['limit', 'write'].includes(which) ? 'Add a masala dosa' : query,
    )
    assert.equal(f.reason, code)
    assert.equal(calls.length, n)
    if (which === 'write') assert.deepEqual(calls, ['search_restaurants', 'add_to_cart'])
    if (which === 'down') assert.equal(f.retries, 1)
  }
  Object.assign(budgets, original)
  Object.assign(process.env, {
    OPENAI_API_KEY: randomUUID(),
    OPENAI_BASE_URL: base + '/v1',
    GENIE_INPUT_USD_PER_MILLION: '1',
    GENIE_OUTPUT_USD_PER_MILLION: '2',
    GENIE_MAX_HINT_USD: '0.000001',
  })
  const meal = 'Find something for my lunch break'
  await turn('underfunded', meal)
  assert.equal(requests, 0)
  process.env.GENIE_MAX_HINT_USD = '1'
  await turn('eligible', meal)
  assert.equal(requests, 1)
  console.log(
    'PASS supervisor persisted classified failures and denied excess spending, one authorized loopback model request, no commerce writes',
  )
} finally {
  Object.assign(budgets, original)
  server.closeAllConnections()
  server.close()
}

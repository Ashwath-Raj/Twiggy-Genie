import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { interpret } = await import('../server/intent.ts')
const { seed } = await import('../server/seed.ts')
seed()
test('both provider adapters fail closed on rate limit, auth, outage, malformed output and timeout, then recover without widening constraints', async () => {
  let mode = 401,
    calls = 0
  const secret = crypto.randomUUID()
  const server = createServer((req, res) => {
    calls++
    req.resume()
    assert.equal(req.headers.authorization, 'Bearer ' + secret)
    res.setHeader('content-type', 'application/json')
    if (mode === 408) return
    if (mode !== 200) {
      res.statusCode = mode
      res.end(JSON.stringify({ error: { message: secret } }))
      return
    }
    const hint = { food: 'dosa', cuisine: null, max_price: 100, max_eta: 30, spice: 'mild' }
    res.end(
      JSON.stringify({
        id: 'resp_test',
        object: 'response',
        model: 'fixture',
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: JSON.stringify(hint), annotations: [] }],
          },
        ],
        usage: { input_tokens: 30, output_tokens: 20, total_tokens: 50 },
      }),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1'
  Object.assign(process.env, {
    OPENAI_MODEL: 'fixture',
    OPENAI_API_KEY: secret,
    OPENAI_BASE_URL: url,
    GENIE_SECONDARY_API_KEY: secret,
    GENIE_SECONDARY_BASE_URL: url,
    GENIE_SECONDARY_MODEL: 'fixture',
    GENIE_INPUT_USD_PER_MILLION: '1',
    GENIE_OUTPUT_USD_PER_MILLION: '2',
    GENIE_SECONDARY_INPUT_USD_PER_MILLION: '1',
    GENIE_SECONDARY_OUTPUT_USD_PER_MILLION: '2',
  })
  delete process.env.GENIE_MAX_HINT_USD
  try {
    for (mode of [401, 429, 503, 201, 408, 200]) {
      const start = calls
      await Promise.all(
        (['assisted', 'secondary'] as const).map(async (variant) => {
          const result = await interpret(
            'Find something for my lunch break',
            { diet: 'veg', max_price: 300, exclude_allergens: ['peanut'] },
            variant,
          )
          assert.equal(result.f.max_price, 300)
          assert.equal(result.f.max_eta, undefined)
          assert.equal(result.f.max_spice, undefined)
          assert.equal(result.f.diet, 'veg')
          assert.deepEqual(result.f.exclude_allergens, ['peanut'])
          assert.ok(!JSON.stringify(result).includes(secret))
          if (mode === 200) {
            assert.equal(result.f.query, 'dosa')
            assert.equal(result.tokens, 50)
            assert.equal(result.cost, 70 / 1e6)
          } else {
            assert.equal(result.model, 'fallback', String(mode))
            assert.equal(result.cost, null)
          }
        }),
      )
      assert.equal(calls - start, 2)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
test('rejected tool proposals preserve metered usage without applying unsafe filters', async () => {
  const good = { food: 'dosa', cuisine: null, max_price: 50, max_eta: 20, spice: 'any' }
  let proposal: unknown
  const server = createServer((req, res) => {
    req.resume()
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        model: 'fixture',
        status: 'completed',
        output: [
          { type: 'function_call', name: 'food_search', arguments: JSON.stringify(proposal) },
        ],
        usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
      }),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  Object.assign(process.env, {
    OPENAI_MODEL: 'fixture',
    OPENAI_API_KEY: crypto.randomUUID(),
    OPENAI_BASE_URL: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
    GENIE_HINT_MODE: 'function',
    GENIE_INPUT_USD_PER_MILLION: '1',
    GENIE_OUTPUT_USD_PER_MILLION: '2',
  })
  try {
    for (proposal of [
      { extra: true },
      { food: 'a'.repeat(101) },
      { max_price: -1 },
      { max_eta: 1.5 },
      { spice: 'bad' },
      { food: { name: 'dosa' } },
      { food: undefined },
    ]) {
      proposal = { ...good, ...(proposal as object) }
      const result = await interpret('Find something for my lunch break', {}, 'assisted')
      assert.equal(result.model, 'fallback')
      assert.equal(result.tokens, 30)
      assert.equal(result.cost, 40 / 1e6)
      assert.equal(result.invocation?.validated, false)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

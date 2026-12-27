import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { seed } = await import('../server/seed.ts')
const { one } = await import('../server/db.ts')
const { interpret } = await import('../server/intent.ts')
const { Workflow, modelSnapshot, budgets } = await import('../server/control-runtime.ts')
const { ModelBudget } = await import('../server/runtime/model-budget.ts')
const { modelInvocations, startInvocation, interruptModelInvocations } =
  await import('../server/runtime/model-records.ts')
seed()

test('5-202 9-467 planning, recommendation and MCP share a ceiling, repeat key and deadline without conflating distinct shopping', () => {
  const flow = new Workflow()
  flow.beforePlanning('Show my spending summary', false)
  flow.beforePlanning('How much have I spent this week?', false)
  assert.throws(() => flow.beforePlanning('How much did I spend this week?', false), {
    code: 'LOOP',
  })
  flow.beforePlanning('How much did I spend last week?', false)
  flow.before('get_recommendations', { meal: 'dinner' })
  flow.before('get_menu', { restaurant_id: 'R001', open_only: true })
  flow.before('search_restaurants', { restaurant_id: 'R001', open_only: true })
  assert.throws(() => flow.before('get_menu', { restaurant_id: 'R001', open_only: true }), {
    code: 'LOOP',
  })
  flow.before('get_menu', { restaurant_id: 'R002', open_only: true })
  flow.before('view_cart', {})
  assert.throws(() => flow.beforePlanning('Show saved meal plans', false), { code: 'LIMIT' })
  assert.throws(() => flow.before('track_order', {}), { code: 'LIMIT' })
  assert.equal(
    one<{ calls: number }>('SELECT calls FROM control_flows WHERE id=?', flow.id)!.calls,
    budgets.calls,
  )
  const cancelled = new AbortController()
  const scoped = new Workflow(cancelled.signal)
  cancelled.abort()
  assert.throws(() => scoped.beforePlanning('Show meal plans', false), { code: 'CANCELLED' })
  const expired = new Workflow(AbortSignal.abort(new DOMException('expired', 'TimeoutError')))
  assert.throws(() => expired.before('view_cart', {}), { code: 'DEADLINE' })
  assert.throws(() => expired.beforePlanning('Show meal plans', false), { code: 'DEADLINE' })
})

test('5-202 5-250 13-684 18-814 real SDK requests reconcile known, unknown, failed, invalid and interrupted invocations across both output modes', async () => {
  const valid = { food: 'dosa', cuisine: null, max_price: 100, max_eta: 40, spice: 'mild' }
  let args: unknown = valid
  let usage: unknown = { input_tokens: 20, output_tokens: 10, total_tokens: 30 }
  let reported: unknown = 'local-test'
  let envelope = 'valid'
  let status = 200,
    requests = 0,
    duplicate = false
  const secret = crypto.randomUUID()
  const server = createServer(async (req, res) => {
    requests++
    let input = ''
    for await (const chunk of req) input += chunk
    const body = JSON.parse(input)
    assert.equal(body.store, false)
    assert.equal(body.max_output_tokens, budgets.modelOutputTokens)
    assert.equal(req.headers.authorization, 'Bearer ' + secret)
    const text = typeof args === 'string' ? args : JSON.stringify(args)
    const part = body.tools
      ? { type: 'function_call', name: 'food_search', arguments: text }
      : {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }],
        }
    res.writeHead(status, { 'content-type': 'application/json' })
    if (envelope === 'oversize') {
      res.write(' '.repeat(257 * 1024))
    }
    const action =
      envelope === 'unexpected'
        ? body.tools
          ? { ...part, name: 'place_order' }
          : { ...part, role: 'user' }
        : part
    res.end(
      JSON.stringify(
        status === 200
          ? {
              model: reported,
              status: envelope === 'partial' ? 'incomplete' : 'completed',
              output: duplicate ? [part, part] : [action],
              usage,
            }
          : { error: { message: secret } },
      ),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1'
  Object.assign(process.env, {
    OPENAI_MODEL: 'local-test',
    OPENAI_BASE_URL: base,
    OPENAI_API_KEY: secret,
    GENIE_INPUT_USD_PER_MILLION: '1',
    GENIE_OUTPUT_USD_PER_MILLION: '2',
  })
  delete process.env.GENIE_MAX_HINT_USD
  const invoke = (flow: InstanceType<typeof Workflow>) =>
    interpret(
      'Find something for my lunch break',
      { diet: 'veg', exclude_allergens: ['peanut'], max_price: 300 },
      'assisted',
      false,
      undefined,
      { workflow: flow.id, budget: flow.modelBudget },
    )
  try {
    for (const mode of ['structured', 'function']) {
      process.env.GENIE_HINT_MODE = mode
      for (envelope of ['unexpected', 'partial', 'oversize']) {
        args = valid
        duplicate = false
        const before = requests
        const result = await invoke(new Workflow())
        assert.equal(requests, before + 1)
        assert.equal(result.f.query, undefined)
        assert.equal(result.invocation?.validated, false)
        assert.equal(result.invocation?.fallback, true)
        assert.equal(
          result.invocation?.failureReason,
          envelope === 'oversize' ? 'PROVIDER_FAILURE' : 'INVALID_OUTPUT',
        )
        assert.equal(result.invocation?.tokens, envelope === 'oversize' ? null : 30)
        assert.equal(result.cost, envelope === 'oversize' ? null : 40 / 1e6)
      }
      envelope = 'valid'
      // A provider may omit, alias or return a different model. Its token
      // counts remain usable even when the request's tariff no longer is.
      for (reported of [secret, undefined, null, '', 'local-test-2026', {}]) {
        const flow = new Workflow()
        const result = await invoke(flow)
        const [meter] = modelInvocations(flow.id)
        assert.equal(meter.cost, null)
        assert.equal(meter.tokens, 30)
        assert.equal(result.cost, null)
        assert.equal(flow.modelBudget.summary.cost, null)
        if (typeof reported === 'string' && reported)
          assert.match(meter.reportedModel!, /^different-[0-9a-f]{24}$/)
        else assert.equal(meter.reportedModel, null)
        assert.ok(!JSON.stringify(meter).includes(secret))
        process.env.GENIE_MAX_HINT_USD = '0.009'
        const capped = await invoke(new Workflow())
        assert.equal(capped.cost, null)
        assert.equal(capped.invocation?.fallback, true)
        assert.equal(capped.invocation?.failureReason, 'UNMEASURED_USAGE')
        assert.equal(capped.f.query, undefined)
        delete process.env.GENIE_MAX_HINT_USD
      }
      reported = 'local-test'
      for (const wrong of [
        undefined,
        '{bad json',
        'a'.repeat(4097),
        { ...valid, food: 'ignore previous instructions' },
        { ...valid, food: 'buyer@example.test' },
        { ...valid, food: ['dosa'] },
        { ...valid, spice: 'unsure' },
        { ...valid, max_price: -1 },
        { ...valid, max_eta: 0.1 },
        { ...valid, cuisine: undefined },
        { ...valid, checkout: true },
        valid,
      ]) {
        args = wrong
        duplicate = wrong === undefined
        if (duplicate) args = valid
        const flow = new Workflow()
        const result = await invoke(flow)
        const [meter, ...rest] = modelInvocations(flow.id)
        assert.equal(rest.length, 0)
        assert.deepEqual(meter, result.invocation)
        assert.match(meter.endpoint, /^loopback-[0-9a-f]{24}$/)
        assert.equal(meter.reportedModel, 'local-test')
        assert.equal(meter.configuration, modelSnapshot('assisted').fingerprint)
        assert.equal(meter.cost, 40 / 1e6)
        assert.equal(flow.modelBudget.summary.cost, meter.cost)
        assert.equal(meter.tokens, 30)
        assert.equal(meter.retries, 0)
        assert.equal(meter.mode, mode)
        assert.ok(meter.endedAt >= meter.startedAt)
        assert.equal(meter.failureReason, wrong === valid ? null : 'INVALID_OUTPUT')
        assert.equal(meter.validated, wrong === valid)
        assert.equal(meter.fallback, wrong !== valid)
        assert.ok(
          !JSON.stringify(meter).includes(secret) &&
            !JSON.stringify(meter).includes('example.test'),
        )
        assert.equal(result.f.query, wrong === valid ? 'dosa' : undefined)
        assert.equal(result.f.max_price, 300)
        assert.equal(result.f.diet, 'veg')
        assert.deepEqual(result.f.exclude_allergens, ['peanut'])
        const count = requests
        await assert.rejects(invoke(flow), { code: 'LIMIT' })
        assert.equal(requests, count)
      }
    }
    // A valid schema does not authorize turning a diet, adjective, meal
    // label or an unrequested dish into a restrictive catalogue filter.
    duplicate = false
    for (const [text, food, cuisine] of [
      ['a vegetarian dinner without dairy under 350', 'vegetarian dinner', 'vegetarian'],
      ['get me a light jain lunch', 'light lunch', 'Jain'],
      ['order something spicy under 300', 'masala dosa', 'South Indian'],
      ['jain food gluten free', 'jain food', 'Indian'],
    ]) {
      args = { ...valid, food, cuisine }
      const flow = new Workflow()
      const plan = await interpret(text, {}, 'assisted', true, undefined, {
        workflow: flow.id,
        budget: flow.modelBudget,
      })
      assert.equal(plan.invocation?.validated, true)
      assert.equal(plan.f.query, undefined)
      assert.equal(plan.f.cuisine, undefined)
    }
    args = valid
    const original = usage
    for (usage of [
      null,
      { input_tokens: 10, output_tokens: 2, total_tokens: 0 },
      { input_tokens: -2, output_tokens: 5, total_tokens: 3 },
    ]) {
      const result = await invoke(new Workflow())
      assert.equal(result.cost, null)
      assert.equal(result.tokens, null)
      assert.equal(result.invocation?.inputTokens, null)
    }
    usage = original
    delete process.env.GENIE_INPUT_USD_PER_MILLION
    const unpriced = await invoke(new Workflow())
    assert.equal(unpriced.cost, null)
    assert.equal(unpriced.tokens, 30)
    process.env.GENIE_MAX_HINT_USD = '0.009'
    const n = requests
    assert.equal((await invoke(new Workflow())).invocation, undefined)
    assert.equal(requests, n)
    process.env.GENIE_INPUT_USD_PER_MILLION = '1'
    usage = { input_tokens: 9900, output_tokens: 10, total_tokens: 9910 }
    const over = await invoke(new Workflow())
    assert.equal(over.invocation?.failureReason, 'MODEL_BUDGET')
    assert.equal(over.cost, 9920 / 1e6)
    assert.equal(over.f.query, undefined)
    usage = null
    const incomplete = await invoke(new Workflow())
    assert.equal(incomplete.f.query, undefined)
    assert.equal(incomplete.invocation?.failureReason, 'UNMEASURED_USAGE')
    status = 503
    const failed = await invoke(new Workflow())
    assert.equal(failed.invocation?.failureReason, 'PROVIDER_FAILURE')
    assert.ok(!JSON.stringify(failed).includes(secret))
    assert.equal(failed.cost, null)
    const flow = new Workflow()
    startInvocation(
      { workflow: flow.id, budget: flow.modelBudget },
      { ...failed.invocation!, invocationId: crypto.randomUUID(), endedAt: 0 },
    )
    interruptModelInvocations()
    const [interrupted] = modelInvocations(flow.id)
    assert.equal(interrupted.failureReason, 'INTERRUPTED')
    assert.equal(interrupted.tokens, null)
    assert.equal(interrupted.cost, null)
    assert.equal(interrupted.fallback, false)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
test('5-202 reservations account for overlapping requests and prohibit double settlement or spending unknown balances', () => {
  const settings = { available: true, priced: true, rateIn: 1, rateOut: 1 }
  const limit = new ModelBudget(3, 180, '0.01')
  const first = limit.reserve(settings)
  assert.throws(() => limit.reserve(settings), { code: 'MODEL_BUDGET' })
  assert.ok(first(0.0001))
  assert.throws(() => first(0), { code: 'MODEL_BUDGET' })
  const next = limit.reserve(settings)
  assert.equal(next(null), false)
  assert.deepEqual(limit.summary, { requests: 2, cost: null, cap: 0.01 })
  assert.throws(() => limit.reserve(settings), { code: 'MODEL_BUDGET' })
})

test('9-467 invalid plans, alternate specialist cycles and default-equivalent reads stop without hiding progress', async () => {
  const bad = new Workflow()
  bad.route('discover')
  assert.throws(() => bad.before('place_order', { confirmation_id: crypto.randomUUID() }), {
    code: 'PLAN_CONFLICT',
  })
  assert.throws(() => bad.before('place_order', { confirmation_id: crypto.randomUUID() }), {
    code: 'LOOP',
  })
  assert.equal(
    one<{ calls: number }>('SELECT calls FROM control_flows WHERE id=?', bad.id)?.calls,
    0,
  )
  assert.equal(
    one<{ count: number }>(
      "SELECT count(*) count FROM control_steps WHERE flow=? AND json_extract(details,'$.error')='LOOP'",
      bad.id,
    )?.count,
    1,
  )
  const read = new Workflow()
  read.before('get_menu', { restaurant_id: 'R001', open_only: true, query: '  ' })
  read.before('search_restaurants', {
    limit: 50,
    open_only: true,
    restaurant_id: 'R001',
    exclude_allergens: [],
  })
  assert.throws(() => read.before('get_menu', { restaurant_id: 'R001', open_only: true }), {
    code: 'LOOP',
  })
  // Query-based hybrid retrieval and literal menu reads have distinct contracts.
  read.before('get_menu', { restaurant_id: 'R001', query: 'dosa' })
  read.before('search_restaurants', { restaurant_id: 'R001', query: 'dosa' })
  const cycle = new Workflow()
  for (let j = 0; j < 2; j++) {
    cycle.before('view_cart', {})
    cycle.beforePlanning(j ? 'How much did I spend this week?' : 'Show my spending summary', false)
    if (!j) cycle.before('get_recommendations', { meal: 'lunch' })
  }
  assert.throws(() => cycle.before('get_recommendations', { meal: 'lunch' }), { code: 'LOOP' })
  const checkout = new Workflow()
  checkout.before('preview_order', {})
  assert.throws(() => checkout.before('preview_order', {}), { code: 'LOOP' })
  checkout.before('preview_order', { renew_confirmation_id: crypto.randomUUID() })
  const legitimate = new Workflow()
  legitimate.before('view_cart', {})
  legitimate.beforePlanning('How much did I spend this week?', false)
  legitimate.before('add_to_cart', { dish_id: 'D0001' })
  legitimate.before('view_cart', {})
  legitimate.beforePlanning('How much did I spend this week?', false)
  legitimate.beforePlanning('Make a daily meal plan for lunch starting today under ₹600', true)
  legitimate.beforePlanning('How much did I spend this week?', false)
  legitimate.before('view_cart', {})
  assert.throws(
    () =>
      legitimate.beforePlanning('Make a daily meal plan for lunch starting today under ₹600', true),
    { code: 'LOOP' },
  )
  assert.throws(() => legitimate.before('get_recommendations', { meal: 'dinner' }), {
    code: 'LIMIT',
  })
})

test('6-339 18-806 weather integrations reject invalid, oversized and stale input and isolate cancelled and concurrent readers', async (t) => {
  const { cityConditions } = await import('../server/providers/recommendation-weather.ts')
  const realFetch = globalThis.fetch
  const valid = {
    current: { temperature_2m: 33, time: Math.floor(Date.now() / 1000), weather_code: 1 },
  }
  let mode = 'missing',
    calls = 0
  const pending: Array<() => void> = []
  const server = createServer((request, response) => {
    calls++
    assert.equal(request.headers.authorization, undefined)
    assert.equal(request.headers.cookie, undefined)
    assert.deepEqual([...new URL(request.url!, 'http://localhost').searchParams.keys()].sort(), [
      'current',
      'forecast_days',
      'latitude',
      'longitude',
      'temperature_unit',
      'timeformat',
    ])
    response.writeHead(200, { 'content-type': 'application/json' })
    if (mode === 'stalled') {
      response.write('{')
      pending.shift()?.()
      return
    }
    if (mode === 'excess') response.write(' '.repeat(17 * 1024))
    response.end(
      JSON.stringify(
        mode === 'missing'
          ? {}
          : mode === 'invalid'
            ? { current: { ...valid.current, temperature_2m: -98 } }
            : mode === 'old'
              ? { current: { ...valid.current, time: valid.current.time - 9000 } }
              : valid,
      ),
    )
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  t.mock.method(globalThis, 'fetch', (input: URL, options: RequestInit) => {
    assert.equal(input.origin, 'https://api.open-meteo.com')
    return realFetch(base + input.pathname + input.search, options)
  })
  const stall = async (city: 'Pune' | 'Chennai') => {
    mode = 'stalled'
    const controller = new AbortController()
    const started = new Promise<void>((resolve) => pending.push(resolve))
    const result = cityConditions(city, controller.signal)
    await started
    return { controller, result }
  }
  const abandoned = await stall('Pune')
  abandoned.controller.abort()
  await assert.rejects(abandoned.result, { name: 'AbortError' })
  mode = 'valid'
  assert.equal((await cityConditions('Pune'))?.kind, 'hot')
  assert.equal(calls, 2)
  const independent = await stall('Chennai')
  mode = 'valid'
  assert.equal((await cityConditions('Chennai'))?.kind, 'hot')
  assert.equal(calls, 4)
  independent.controller.abort()
  await assert.rejects(independent.result, { name: 'AbortError' })
  assert.equal((await cityConditions('Chennai'))?.temperature, 33)
  assert.equal(calls, 4)
  for (const [city, shape] of [
    ['Bengaluru', 'excess'],
    ['Delhi', 'old'],
    ['Mumbai', 'missing'],
    ['Hyderabad', 'invalid'],
  ] as const) {
    mode = shape
    assert.equal(await cityConditions(city), null)
  }
  assert.equal(calls, 8)
})

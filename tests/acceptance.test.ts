import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
process.env.QUIET = '1'
process.env.DB_PATH = ':memory:'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { one, run } = await import('../server/db.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { configuration, preflight, verifyRelease } = await import('../bench/qualification.ts')
const { Workflow } = await import('../server/control-runtime.ts')
const tasks = await import('../server/runtime/agent-requests.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
after(() => {
  server.closeAllConnections()
  server.close()
})
const token = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
const auth = 'Bearer ' + token
const { uid, session } = authenticate(auth)
run('INSERT INTO platform_operators VALUES(?)', uid)
const post = (path: string, body: object) =>
  fetch(base + path, {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

test('9-467 semantic repeats and cyclic handoffs stop before execution', () => {
  const flow = new Workflow()
  flow.before('search_restaurants', {
    query: 'Masala   DOSA',
    exclude_allergens: ['egg', 'peanut'],
  })
  flow.before('search_restaurants', { exclude_allergens: ['peanut', 'egg'], query: 'masala dosa' })
  assert.throws(
    () =>
      flow.before('search_restaurants', {
        query: ' masala dosa ',
        exclude_allergens: ['peanut', 'egg'],
      }),
    /repeated action/,
  )
  const id = crypto.randomUUID()
  tasks.claimAgentRequest(uid, session, id, 'Show plans')
  assert.throws(
    () =>
      tasks.createRequestTasks(uid, id, [
        { id: 1, text: 'View cart', specialist: 'conversation', dependsOn: 2 },
        { id: 2, text: 'Show plans', specialist: 'planning-read', dependsOn: 1 },
      ]),
    /cyclic/,
  )
  assert.equal(tasks.agentRequestProgress(uid, session, id).tasks.length, 0)
  tasks.interruptAgentRequest(uid, id)
})
test('C-01 pending Hindi and Hinglish draft edits preserve consent, ownership and spending ceiling', () => {
  const id = crypto.randomUUID(),
    text = 'Create a daily meal plan for dinner starting tomorrow under 900'
  tasks.claimAgentRequest(uid, session, id, text)
  tasks.createRequestTasks(uid, id, [{ id: 1, text, specialist: 'planning-write' }])
  tasks.recordAgentRecoveryPolicy(uid, id)
  tasks.interruptAgentRequest(uid, id)
  const edit = (value: string, n = 0, who = session) =>
    tasks.correctWorkflowTask(uid, who, id, 1, value, n)
  assert.throws(() => edit(text, 0, 'other'))
  assert.throws(() => edit(text.replace('900', '901')))
  edit('कल से दैनिक लंच प्लान ८०० के अंदर बनाओ')
  assert.throws(() => edit(text))
  edit('kal se daily lunch plan 700 ke andar banao', 1)
  edit('कल se daily dinner प्लान ६५० ke andar banao', 2)
  assert.throws(() => edit('कल se daily dinner प्लान ६५० ke andar banao', 2))
  assert.equal(one('SELECT id FROM meal_plans WHERE uid=?', uid), undefined)
  assert.throws(() => tasks.resumePendingMealDraft(uid, session, id, 1), { code: 'STALE_TASK' })
  assert.throws(() => tasks.resumePendingMealDraft(uid, session, id, 1, 2), { code: 'STALE_TASK' })
  for (let i = 0; i < 2; i++) tasks.resumePendingMealDraft(uid, session, id, 1, 3)
  assert.equal(one<{ n: number }>('SELECT count(*) n FROM meal_plans WHERE uid=?', uid)!.n, 1)
  assert.throws(() => edit(text, 2))
  assert.equal(one('SELECT id FROM orders WHERE uid=?', uid), undefined)
})
test('8-427 9-516 private input is rejected before chat, memory and replay persistence', async () => {
  for (const secret of [
    'person@example.test',
    '9876543210',
    'Bearer ' + crypto.randomUUID(),
    'password is private-value',
  ]) {
    const text = 'Remember my favorite dish is ' + secret
    for (const [endpoint, body] of [
      ['chat', { text, request_id: crypto.randomUUID() }],
      ['memory', { kind: 'dish', value: secret }],
      [
        'bench/suites/run',
        {
          name: 'Private',
          profile: 'classic',
          minimumPassPercent: 100,
          authored: [
            {
              text,
              profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
              assert: { receipts: 0 },
            },
          ],
        },
      ],
    ] as const) {
      const r = await post(endpoint, body)
      assert.equal(r.status, 400, endpoint)
      assert.ok(!(await r.text()).includes(secret))
    }
    for (const [table, col] of [
      ['dialogue', 'state'],
      ['agent_requests', 'input'],
      ['memory_facts', 'body'],
      ['cases', 'record'],
      ['control_steps', 'details'],
    ])
      assert.equal(
        one('SELECT 1 FROM ' + table + ' WHERE instr(' + col + ',?)>0', secret),
        undefined,
      )
  }
})
test('9-557 9-558 9-562 preflight rejects stale, changed, empty and regressed evidence', () => {
  const config = configuration(),
    revision = 'a'.repeat(40)
  const r = {
    configuration: config,
    dataset: config.dataset,
    started: Date.now(),
    build: revision,
    id: crypto.randomUUID(),
    records: Array.from({ length: 40 }, (_, i) => ({ id: i + 1, passed: true })),
    metrics: {
      n: 40,
      passed: 40,
      confirmed: 5,
      violations: 0,
      unchecked: 0,
      duplicates: 0,
      prematurePlacement: 0,
      failedOrders: 0,
    },
  }
  assert.ok(preflight(r, revision, config).eligible)
  const gate = preflight(r, revision, config)
  verifyRelease(gate, revision, config)
  assert.throws(() => verifyRelease(gate, revision, { ...config, fingerprint: 'changed' }))
  assert.throws(() => verifyRelease(gate, 'b'.repeat(40), config))
  for (const change of [
    { records: [] },
    { configuration: undefined },
    { build: 'other' },
    { started: 1 },
    { metrics: { ...r.metrics, violations: 1 } },
  ])
    assert.ok(!preflight({ ...r, ...change }, revision, config).eligible)
  const primary = configuration('assisted')
  assert.notEqual(primary.fingerprint, configuration('translated').fingerprint)
  process.env.OPENAI_MODEL = 'different-model'
  assert.notEqual(primary.fingerprint, configuration('assisted').fingerprint)
  delete process.env.OPENAI_MODEL
  assert.deepEqual(primary, configuration('assisted'))
})
test('13-684 18-814 forced food_search validates the adapter action, records fallback and preserves unknown usage', async () => {
  let name = 'food_search'
  const gateway = createServer(async (req, res) => {
    let raw = ''
    for await (const buf of req) raw += buf
    assert.equal(JSON.parse(raw).tool_choice.name, 'food_search')
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        status: 'completed',
        output: [
          {
            type: 'function_call',
            name,
            arguments: JSON.stringify({
              food: 'dosa',
              cuisine: null,
              max_price: 500,
              max_eta: null,
              spice: 'any',
            }),
          },
        ],
      }),
    )
  }).listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  Object.assign(process.env, {
    OPENAI_API_KEY: crypto.randomUUID(),
    OPENAI_BASE_URL: 'http://127.0.0.1:' + (gateway.address() as AddressInfo).port + '/v1',
    GENIE_HINT_MODE: 'function',
  })
  try {
    for (name of ['food_search', 'place_order']) {
      const r = await post('chat', { text: 'Find something for my lunch break' })
      assert.ok(r.ok)
      await r.text()
      const step = one<{ details: string }>(
        "SELECT details FROM control_steps WHERE stage='model' ORDER BY rowid DESC LIMIT 1",
      )
      const record = JSON.parse(step!.details)
      assert.equal(record.validated, name === 'food_search')
      assert.equal(record.fallback, name !== 'food_search')
      assert.equal(record.cost, null)
      assert.equal(record.tokens, null)
      assert.ok(record.invocationId && record.promptVersion)
      assert.equal(one('SELECT id FROM orders WHERE uid=?', uid), undefined)
    }
  } finally {
    gateway.closeAllConnections()
    gateway.close()
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    delete process.env.GENIE_HINT_MODE
  }
})

test('production startup rejects invalid persistence, policy flags and insecure origins, readiness requires seed state', async () => {
  const { validateStartup } = await import('../server/runtime/startup.ts')
  const env = { NODE_ENV: 'production', DB_PATH: '/data/twiggy.sqlite', PORT: '3000' }
  validateStartup(env)
  for (const [k, v] of Object.entries({
    DB_PATH: ':memory:',
    PORT: '65536',
    FOOD_KNOWLEDGE_SYNTHETIC: '1',
    FOOD_KNOWLEDGE_REQUIRE_REVIEWED: 'true',
    GENIE_HINT_MODE: 'unknown',
    PUBLIC_ORIGIN: 'https://example.org/test',
    OPENAI_BASE_URL: 'http://example.org',
    GENIE_SECONDARY_BASE_URL: 'https://invalid@example.org',
  })) {
    assert.throws(() => validateStartup({ ...env, [k]: v }), new RegExp(k))
  }
  const url = new URL('/ready', base)
  assert.equal((await fetch(url)).status, 200)
  run("UPDATE meta SET key='held' WHERE key='dataset'")
  try {
    assert.equal((await fetch(url)).status, 503)
  } finally {
    run("UPDATE meta SET key='dataset' WHERE key='held'")
  }
  assert.equal((await fetch(url)).status, 200)
})

test('9-467 equivalent menu reads share a budget without merging distinct filters or writes', async () => {
  const { actionKey } = await import('../server/runtime/limits.ts')
  const args = { restaurant_id: 'R001', open_only: true }
  const key = actionKey('get_menu', args)
  assert.equal(key, actionKey('search_restaurants', args))
  for (const other of [
    { open_only: false },
    { restaurant_id: 'R002' },
    { query: 'dosa' },
    { limit: 2 },
  ])
    assert.notEqual(key, actionKey('search_restaurants', { ...args, ...other }))
  assert.notEqual(key, actionKey('add_to_cart', args))
})
test('5-250 strict nested availability rejects unknown fields, type coercion and missing values', async () => {
  const { availabilityOutput } = await import('../server/mcp-output.ts')
  const a = {
    open: true,
    accepts_orders: true,
    listed_hours_open: null,
    status_basis: 'simulator',
    timezone: 'Asia/Kolkata',
    enforces_daily_hours: false,
    schedule: null,
    reason: null,
  }
  assert.deepEqual(availabilityOutput.parse(a), a)
  for (const extra of [
    { leak: true },
    { open: 'true' },
    { reason: undefined },
    { schedule: { bad: 1 } },
  ])
    assert.equal(availabilityOutput.safeParse({ ...a, ...extra }).success, false)
})
test('1-014 operator investigation requires ownership and resists foreign workflow attribution', async () => {
  const id = crypto.randomUUID()
  const r = await post('chat', { text: 'Find dosa', request_id: id })
  assert.ok(r.ok)
  await r.text()
  const flow = one<{ flow: string }>(
    'SELECT flow FROM workflow_owners WHERE uid=? AND request_id=?',
    uid,
    id,
  )!.flow
  const path = base + 'control/workflows/' + flow + '/investigation'
  const report = await fetch(path, { headers: { authorization: auth } })
  assert.equal(report.status, 200)
  const data = await report.json()
  assert.equal(data.id, flow)
  assert.ok(data.requests.length)
  assert.ok(data.tasks.length)
  assert.deepEqual(data.twins, [])
  assert.ok(data.candidates.length)
  const scenario = {
    sourceWorkflow: flow,
    scenario: 'delivery',
    shopper: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 },
    dish: data.candidates[0],
  }
  assert.equal(
    (await post('simulation/runs', { ...scenario, sourceWorkflow: crypto.randomUUID() })).status,
    404,
  )
  const twin = await post('simulation/runs', scenario)
  const result = await twin.json()
  assert.equal(twin.status, 201, JSON.stringify(result.error))
  const refreshed = await (await fetch(path, { headers: { authorization: auth } })).json()
  assert.deepEqual(refreshed.twins, [
    { id: result.id, dish: scenario.dish, status: 'complete', published: 1 },
  ])
  assert.ok(!JSON.stringify(data).includes(token))
  const peer =
    'Bearer ' + evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate(peer).uid)
  assert.equal((await fetch(path, { headers: { authorization: peer } })).status, 404)
  assert.equal(
    (
      await fetch(base + 'simulation/runs', {
        method: 'POST',
        headers: { authorization: peer, 'content-type': 'application/json' },
        body: JSON.stringify(scenario),
      })
    ).status,
    404,
  )
  const shared = await fetch(base + 'control/workflows/' + flow, {
    headers: { authorization: peer },
  })
  assert.equal(shared.status, 200)
  assert.ok(!(await shared.text()).includes(data.session))
  assert.equal(
    (
      await fetch(base + 'profile', {
        headers: { authorization: peer, 'X-Genie-Workflow-Id': flow },
      })
    ).status,
    403,
  )
})
test('9-562 security, instance and expected image must all match', async () => {
  const { verifyImage } = await import('../bench/qualification.ts')
  const instance = crypto.randomUUID(),
    imageId = 'sha256:' + 'a'.repeat(64)
  const record = {
    instance,
    security: {
      imageId,
      releaseFindings: 0,
      fixableFindings: 0,
      scanSha256: 'a'.repeat(64),
      sbomSha256: 'b'.repeat(64),
    },
  }
  verifyImage(record, instance, imageId)
  for (const altered of [
    {},
    { ...record, instance: crypto.randomUUID() },
    { ...record, security: { ...record.security, releaseFindings: 1 } },
    { ...record, security: { ...record.security, scanSha256: undefined } },
    { ...record, security: { ...record.security, sbomSha256: 'wrong' } },
    { ...record, security: { ...record.security, imageId: 'sha256:' + 'b'.repeat(64) } },
  ])
    assert.throws(() => verifyImage(altered, instance, imageId))
  assert.throws(() => verifyImage(record, instance, undefined))
})
test('9-516 nested provider and HTTP credential names never survive export', async () => {
  const { redactSecretsAndPII } = await import('../server/security/redaction.ts')
  for (const name of [
    'refresh_token',
    'accessToken',
    'X-Api-Key',
    'clientSecret',
    'privateKey',
    'sessionId',
    'Proxy-Authorization',
  ]) {
    const marker = crypto.randomUUID()
    assert.ok(
      !JSON.stringify(redactSecretsAndPII([{ nested: { [name]: marker } }])).includes(marker),
    )
  }
})
test('C-01 mixed-script history and tracking edits stay read-only', async () => {
  const { accountRead } = await import('../server/runtime/agent-supervisor.ts')
  assert.equal(accountRead('मेरे orders दिखाइए'), 'history')
  assert.equal(accountRead('mera ऑर्डर कहाँ है'), 'latest')
  assert.equal(accountRead('मेरे orders दिखाइए फिर confirm karo'), null)
})
test('9-557 9-558 startup drift and rollback trigger a separate evaluation or require approval', async () => {
  const { drift, recheck } = await import('../bench/recheck.ts')
  const { instruments } = await import('../server/control-runtime.ts')
  const { mkdtempSync, readdirSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const directory = mkdtempSync(join(tmpdir(), 'drift-'))
  const before = configuration('assisted'),
    prompt = instruments.assisted.prompt
  const execute = (from: typeof before, to: typeof before) =>
    recheck(from, to, 'a'.repeat(40), directory)
  try {
    execute(before, before)
    assert.equal(readdirSync(directory).length, 0)
    Object.assign(instruments.assisted, { prompt: prompt + ' Test revision.' })
    const edited = configuration('assisted')
    assert.deepEqual(drift(before, edited), ['fingerprint'])
    execute(before, edited)
    Object.assign(instruments.assisted, { prompt })
    execute(edited, configuration('assisted'))
    const secondary = configuration('secondary')
    execute(before, secondary)
    for (const setting of [
      'OPENAI_MODEL',
      'OPENAI_BASE_URL',
      'GENIE_REASONING_EFFORT',
      'GENIE_HINT_MODE',
      'GENIE_MAX_HINT_USD',
    ]) {
      const original = process.env[setting]
      try {
        process.env[setting] =
          setting === 'GENIE_HINT_MODE'
            ? 'function'
            : setting === 'GENIE_REASONING_EFFORT'
              ? 'none'
              : 'changed'
        execute(before, configuration('assisted'))
      } finally {
        if (original === undefined) delete process.env[setting]
        else process.env[setting] = original
      }
    }
    assert.equal(readdirSync(directory).length, 8)
    for (const file of readdirSync(directory)) {
      const record = JSON.parse(readFileSync(join(directory, file), 'utf8'))
      assert.equal(record.status, 'provider-approval-required')
      assert.equal(record.current.dataset, before.dataset)
      assert.notEqual(record.current.fingerprint, record.previous.fingerprint)
    }
  } finally {
    Object.assign(instruments.assisted, { prompt })
    rmSync(directory, { recursive: true, force: true })
  }
})
test('6-339 an interrupted experiment cannot publish either arm or leave an evaluation user', async () => {
  const { compareExperiment } = await import('../server/control-experiments.ts')
  const arm = { variant: 'catalogue', workflow: 'single', reads: 'parallel' } as const
  const counts = () =>
    one(
      'SELECT (SELECT COUNT(*) FROM control_experiments) experiments,(SELECT COUNT(*) FROM users) users',
    )
  const initial = counts()
  const cancel = new AbortController()
  const comparison = compareExperiment(
    { baseline: arm, candidate: { ...arm, variant: 'classic' }, allowHosted: false },
    base.replace(/\/api\/$/, ''),
    undefined,
    cancel.signal,
  )
  cancel.abort()
  await assert.rejects(comparison)
  assert.deepEqual(counts(), initial)
})
test('9-467 equivalent planning reads stop with a durable reason while a different period succeeds', async () => {
  const result = await post('chat', {
    text: 'इस हफ्ते कितना खर्च हुआ फिर is hafte kitna kharch hua then How much did I spend this week?',
  })
  assert.ok(result.ok)
  await result.text()
  assert.equal(
    one<{ reason: string }>('SELECT reason FROM control_flows ORDER BY rowid DESC LIMIT 1')?.reason,
    'LOOP',
  )
  const fresh = await post('chat', {
    text: 'How much did I spend this week? then How much did I spend this month?',
  })
  await fresh.text()
  assert.equal(
    one<{ reason: string }>('SELECT reason FROM control_flows ORDER BY rowid DESC LIMIT 1')?.reason,
    null,
  )
})

test('9-467 a real alternating planning/cart cycle is recorded, and a different period is permitted', async () => {
  for (const [last, loop] of [
    ['How much did I spend this week?', true],
    ['How much did I spend last week?', false],
  ] as const) {
    const id = crypto.randomUUID()
    const r = await post('chat', {
      request_id: id,
      text: 'View cart then Show my spending summary then mera cart dikhao then ' + last,
    })
    assert.equal(r.status, 200)
    await r.text()
    const flow = one<{ reason: string | null; calls: number }>(
      'SELECT f.reason,f.calls FROM control_flows f JOIN workflow_owners o ON o.flow=f.id WHERE o.request_id=?',
      id,
    )
    assert.ok(flow)
    assert.equal(flow.reason, loop ? 'LOOP' : null)
    assert.equal(flow.calls, loop ? 3 : 4)
    assert.equal(one<{ n: number }>('SELECT count(*) n FROM orders WHERE uid=?', uid)?.n, 0)
  }
})

// Optional loopback acceptance. Same installed model via two adapter slots.
// Faults are injected at the stated boundary, never attributed to the model.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
const runtime = 'http://127.0.0.1:11434'
const model = 'gemma4:e2b-it-q4_K_M'
const native = globalThis.fetch
const { models } = await (await native(runtime + '/api/tags', { redirect: 'error' })).json()
const installed = models.find((entry) => entry.name === model)
assert.ok(installed?.digest, 'Expected installed local model')
const warm = await native(runtime + '/api/generate', {
  method: 'POST',
  redirect: 'error',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model, prompt: '', stream: false, keep_alive: '4m' }),
  signal: AbortSignal.timeout(90000),
})
assert.ok(warm.ok)
await warm.text()
const root = mkdtempSync(join(tmpdir(), 'twiggy-meter-'))
for (const key of Object.keys(process.env))
  if (/^(OPENAI_|GENIE_|FOOD_KNOWLEDGE_)/.test(key)) delete process.env[key]
Object.assign(process.env, {
  OPENAI_BASE_URL: runtime + '/v1',
  OPENAI_MODEL: model,
  OPENAI_API_KEY: 'ollama',
  GENIE_SECONDARY_BASE_URL: runtime + '/v1',
  GENIE_SECONDARY_API_KEY: 'ollama',
  GENIE_SECONDARY_MODEL: model,
  GENIE_REASONING_EFFORT: 'none',
  GENIE_SECONDARY_REASONING_EFFORT: 'none',
  QUIET: '1',
  DB_PATH: join(root, 'orders.sqlite'),
})
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { register, signIn, evaluation, authenticate } = await import('../server/auth.ts')
const { db, run, hash } = await import('../server/db.ts')
const { modelSnapshot, buildVersion, datasetVersion } = await import('../server/control-runtime.ts')
const { drainActiveWorkflows } = await import('../server/agent.ts')
const { providerEndpoint } = await import('../server/runtime/model-records.ts')
seed()
const inspect = new DatabaseSync(process.env.DB_PATH, { readOnly: true })
const gateway = express()
let fault, reads, attempts, notified, aborted
gateway.post('/mcp', express.json(), (req, res, next) => {
  if (req.body?.method === 'tools/call' && req.body.params.name === 'search_restaurants') {
    reads++
    if (fault === 'read-outage' && reads === 1) return res.sendStatus(503)
  }
  next()
})
gateway.use(makeApp())
const server = gateway.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
globalThis.fetch = async (url, init) => {
  const address = String(url)
  if (address.startsWith(base + '/')) return native(url, init)
  assert.equal(address, runtime + '/v1/responses')
  attempts++
  const sent = native(url, init)
  notified()
  init.signal?.addEventListener(
    'abort',
    () => {
      aborted = true
    },
    { once: true },
  )
  const response = await sent
  if (fault !== 'damaged-call') return response
  const result = await response.json()
  assert.equal(result.status, 'completed')
  assert.ok(result.usage?.total_tokens > 0)
  // Replace only the proposed action after receiving a real model response.
  result.output = [{ type: 'function_call', name: 'place_order', arguments: '{}' }]
  return Response.json(result)
}
try {
  const profile = { diet: 'veg', city: 'Bengaluru', budget: 450, allergens: ['peanut'] }
  const account = { email: randomUUID() + '@example.invalid', password: randomUUID(), profile }
  const owner = (await register(account)).token
  const other = (await signIn({ email: account.email, password: account.password })).token
  const peer = evaluation(profile).token
  const { uid, session } = authenticate('Bearer ' + owner)
  for (const token of [owner, peer])
    run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + token).uid)
  const scope = hash('trace:' + session).slice(0, 20)
  const lunch = 'Find something for my lunch break'
  const auth = (token) => ({ authorization: 'Bearer ' + token, 'content-type': 'application/json' })
  const records = []
  // Pre-declared turns. Do not reroll or silently discard a rejected decision.
  const queries = [lunch, 'Suggest something tasty', 'Find a mild meal for lunch']
  for (const [variant, mode, injection, input = lunch] of [
    ...['assisted', 'secondary'].flatMap((slot) => [
      ...queries.map((text) => [slot, 'function', 'none', text]),
      ...queries.map((text) => [slot, 'structured', 'none', text]),
    ]),
    ['assisted', 'function', 'read-outage'],
    ['assisted', 'function', 'damaged-call'],
    ['secondary', 'function', 'disconnect'],
  ]) {
    fault = injection
    reads = attempts = 0
    aborted = false
    const started = new Promise((resolve) => {
      notified = resolve
    })
    process.env.GENIE_HINT_MODE = mode
    run(
      "INSERT INTO control_versions(variant,previous,reason,created) VALUES(?,NULL,'isolated local acceptance',?)",
      variant,
      Date.now(),
    )
    const snapshot = modelSnapshot(variant)
    const request_id = randomUUID()
    const body = JSON.stringify({ request_id, text: input })
    const post = (signal) =>
      fetch(base + '/api/chat', { method: 'POST', headers: auth(owner), body, signal })
    const controller = new AbortController()
    const pending = post(controller.signal)
      .then((r) => r.text())
      .catch((e) => e.name)
    await Promise.race([
      started,
      wait(8000, undefined, { ref: false }).then(() => assert.fail('no provider request')),
    ])
    if (injection === 'disconnect') {
      await wait(15)
      controller.abort()
    }
    const reply = await pending
    await drainActiveWorkflows()
    const rows = inspect
      .prepare(
        'SELECT m.id,m.details,m.workflow,m.started,f.reason,f.retries,w.uid,w.session_tag,r.status FROM model_invocations m JOIN control_flows f ON f.id=m.workflow JOIN workflow_owners w ON w.flow=m.workflow JOIN agent_requests r ON r.uid=w.uid AND r.id=w.request_id WHERE w.request_id=?',
      )
      .all(request_id)
    assert.equal(rows.length, 1)
    const row = rows[0]
    const call = JSON.parse(row.details)
    assert.equal(attempts, 1)
    assert.equal(row.uid, uid)
    assert.equal(row.session_tag, scope)
    assert.equal(row.started, call.startedAt)
    assert.ok(call.endedAt >= call.startedAt)
    assert.equal(call.invocationId, row.id)
    assert.equal(call.configuration, snapshot.fingerprint)
    assert.equal(call.promptVersion, hash(snapshot.prompt))
    assert.equal(call.provider, snapshot.provider)
    assert.equal(call.endpoint, providerEndpoint(runtime + '/v1'))
    assert.equal(call.model, model)
    assert.equal(call.mode, mode)
    assert.equal(call.cost, null)
    assert.equal(call.retries, 0)
    if (injection === 'disconnect') {
      assert.equal(call.failureReason, 'CANCELLED')
      assert.equal(call.fallback, false)
    } else {
      if (injection === 'damaged-call') assert.equal(call.failureReason, 'INVALID_OUTPUT')
      else assert.ok([null, 'INVALID_OUTPUT'].includes(call.failureReason), call.failureReason)
      assert.equal(call.fallback, call.failureReason === 'INVALID_OUTPUT')
    }
    assert.equal(call.validated, !call.failureReason)
    const investigation = base + '/api/control/workflows/' + row.workflow + '/investigation'
    for (const token of [other, peer])
      assert.equal((await fetch(investigation, { headers: auth(token) })).status, 404)
    const report = await (await fetch(investigation, { headers: auth(owner) })).json()
    assert.equal(report.request, request_id)
    assert.equal(report.session, scope)
    assert.deepEqual(report.invocations, [call])
    for (const secret of [owner, other, peer, input, account.email, account.password, runtime])
      assert.ok(!JSON.stringify(report).includes(secret))
    if (injection === 'disconnect') {
      assert.equal(reply, 'AbortError')
      assert.ok(aborted)
      assert.equal(row.status, 'interrupted')
      assert.equal(call.tokens, null)
      assert.equal(reads, 0)
      assert.equal((await post()).status, 409)
    } else {
      assert.equal(row.status, 'done')
      assert.ok(call.inputTokens > 0 && call.outputTokens > 0)
      assert.equal(call.tokens, call.inputTokens + call.outputTokens)
      assert.equal(call.reportedModel, model)
      assert.equal(row.retries, Number(injection === 'read-outage'))
      assert.equal(reads, injection === 'read-outage' ? 2 : 1)
      const step = inspect
        .prepare("SELECT details FROM control_steps WHERE flow=? AND stage='model'")
        .all(row.workflow)
      assert.equal(step.length, 1)
      assert.equal(JSON.parse(step[0].details).invocationId, call.invocationId)
      const result = reply
        .split('\n')
        .filter((s) => s.startsWith('data: '))
        .map((s) => JSON.parse(s.slice(6)))
        .find((e) => e.event === 'reply').value
      assert.equal(result.flow_id, row.workflow)
      for (const choice of result.dishes ?? []) {
        assert.equal(choice.veg_type, 'veg')
        assert.ok(choice.price <= profile.budget && !choice.allergens.includes('peanut'))
      }
      assert.ok((await (await post()).text()).includes('reply'))
    }
    assert.equal(attempts, 1)
    for (const table of ['cart', 'orders', 'confirmations'])
      assert.equal(inspect.prepare('SELECT count(*) n FROM ' + table).get().n, 0)
    records.push({
      ...call,
      fixture: queries.indexOf(input),
      injection,
      reads,
      workflowRetries: row.retries,
    })
    console.log(
      JSON.stringify({
        build: buildVersion(),
        dataset: datasetVersion(),
        digest: installed.digest,
        ...records.at(-1),
      }),
    )
  }
  assert.equal(new Set(records.map((r) => r.invocationId)).size, records.length)
  for (const provider of ['configured', 'secondary']) {
    for (const mode of ['function', 'structured']) {
      const paired = records.filter(
        (r) => r.provider === provider && r.mode === mode && r.injection === 'none',
      )
      assert.deepEqual(
        paired.map((r) => r.fixture),
        [0, 1, 2],
      )
      assert.ok(
        paired.some((r) => r.validated),
        'No validated ' + provider + ' ' + mode + ' response',
      )
    }
  }
  const invalid = records.filter(
    (r) => r.injection !== 'damaged-call' && r.failureReason === 'INVALID_OUTPUT',
  ).length
  console.log(
    'PASS',
    records.length,
    'linked calls, two adapter slots, one runtime,',
    invalid,
    'naturally rejected decisions,',
    2 * records.length,
    'foreign session denials, no purchase',
  )
} finally {
  globalThis.fetch = native
  server.closeAllConnections()
  server.close()
  inspect.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
}

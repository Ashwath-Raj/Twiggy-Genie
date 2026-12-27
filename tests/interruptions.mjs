process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
const { seed } = await import('../server/seed.ts')
const { makeApp } = await import('../server/app.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { one, all } = await import('../server/db.ts')
const { budgets } = await import('../server/control-runtime.ts')
const initialDeadline = budgets.durationMs
const { abortActiveWorkflows, drainActiveWorkflows } = await import('../server/agent.ts')
seed()
const host = express()
let mode, call, observed, connections
function block(req, res) {
  connections++
  const timer = setTimeout(() => res.sendStatus(503), 4000)
  res.once('close', () => {
    clearTimeout(timer)
    observed = !res.writableEnded
  })
  call()
}
host.post('/v1/responses', express.json(), block)
host.post('/mcp', express.json(), (req, res, next) => {
  if (mode === 'initialization' && req.body.method === 'initialize') return block(req, res)
  if (
    req.body.method !== 'tools/call' ||
    mode === 'model' ||
    mode === 'shutdown-model' ||
    mode === 'weather'
  )
    return next()
  if (mode === 'write' && req.body.params.name !== 'add_to_cart') return next()
  if (mode === 'preview' && req.body.params.name !== 'preview_order') return next()
  if (mode === 'retry' && !connections) {
    connections++
    res.sendStatus(503)
    call()
    return
  }
  block(req, res)
})
host.use(makeApp())
const server = host.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
try {
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (url instanceof URL && url.hostname === 'api.open-meteo.com')
      return nativeFetch(base + '/v1/responses', { method: 'POST', signal: init.signal })
    return nativeFetch(url, init)
  }
  for (mode of [
    'model',
    'tool',
    'retry',
    'shutdown',
    'initialization',
    'shutdown-model',
    'partial',
    'write',
    'preview',
    'weather',
    'deadline',
  ]) {
    budgets.durationMs = mode === 'deadline' ? 650 : initialDeadline
    delete process.env.OPENAI_API_KEY
    if (['model', 'shutdown-model'].includes(mode))
      Object.assign(process.env, {
        OPENAI_API_KEY: 'loopback-only',
        OPENAI_BASE_URL: base + '/v1',
        GENIE_HINT_MODE: 'function',
      })
    const { token } = evaluation({
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      city: 'Bengaluru',
    })
    const auth = 'Bearer ' + token,
      uid = authenticate(auth).uid,
      id = crypto.randomUUID()
    connections = 0
    observed = false
    const signal = new AbortController()
    const began = new Promise((r) => (call = r))
    const text = ['model', 'shutdown-model'].includes(mode)
      ? 'Find something for my lunch break'
      : mode === 'weather'
        ? 'Suggest something for current weather'
        : mode === 'partial'
          ? 'Create a daily meal plan for dinner starting tomorrow under 450 then Find dosa then Add the first one'
          : 'Add a masala dosa'
    const pending = fetch(base + '/api/chat', {
      method: 'POST',
      headers: { authorization: auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        request_id: id,
        text,
      }),
      signal: signal.signal,
    })
      .then((r) => r.text())
      .catch((e) => e.name)
    await Promise.race([
      began,
      wait(10000, undefined, { ref: false }).then(() => {
        throw Error('no invocation ' + mode)
      }),
    ])
    if (mode.startsWith('shutdown')) abortActiveWorkflows()
    else if (mode !== 'deadline') signal.abort()
    await pending
    await wait(200)
    await drainActiveWorkflows()
    const flow = one(
      'SELECT reason,status,ended FROM control_flows f JOIN workflow_owners o ON f.id=o.flow WHERE o.request_id=?',
      id,
    )
    const task = one('SELECT status FROM agent_requests WHERE id=?', id)
    console.log(mode, connections, observed, flow?.reason, task?.status)
    assert.equal(flow.reason, mode === 'deadline' ? 'DEADLINE' : 'CANCELLED')
    assert.equal(task.status, 'interrupted')
    for (const name of ['orders', 'cart', 'confirmations'])
      assert.equal(
        one('SELECT COUNT(*) n FROM ' + name + ' WHERE uid=?', uid).n,
        name === 'cart' && mode === 'preview' ? 1 : 0,
      )
    if (mode === 'partial') {
      const saved = () => one('SELECT COUNT(*) n FROM meal_plans WHERE uid=?', uid).n
      assert.equal(saved(), 1)
      const rows = all('SELECT status FROM agent_request_tasks WHERE request_id=? ORDER BY id', id)
      assert.deepEqual(
        rows.map((r) => r.status),
        ['results', 'running', 'pending'],
      )
      const retry = await fetch(base + '/api/chat', {
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json' },
        body: JSON.stringify({ request_id: id, text }),
      })
      assert.equal(retry.status, 409)
      assert.equal((await retry.json()).error.code, 'REQUEST_UNCERTAIN')
      assert.equal(saved(), 1)
      assert.equal(one('SELECT count(*) n FROM cart WHERE uid=?', uid).n, 0)
    }
    if (['model', 'shutdown-model'].includes(mode)) {
      const record = JSON.parse(
        one(
          'SELECT details FROM model_invocations m JOIN workflow_owners w ON w.flow=m.workflow WHERE w.request_id=?',
          id,
        ).details,
      )
      assert.equal(record.failureReason, 'CANCELLED')
      assert.equal(record.cost, null)
      assert.equal(record.tokens, null)
    }
    assert.equal(connections, 1)
    if (mode !== 'retry') assert.ok(observed)
    console.log('PASS', mode, 'no late mutation or retry')
  }
} finally {
  server.closeAllConnections()
  server.close()
}

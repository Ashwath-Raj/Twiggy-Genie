import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { seed, samples } = await import('../../server/seed.ts')
const { evaluation } = await import('../../server/auth.ts')
const { evaluate, compare, request } = await import('../../bench/evaluate.ts')
seed()
const gateway = express()
let failures = 0,
  attempts = 0
gateway.post('/mcp', express.json(), (req, res, next) => {
  if (req.body?.params?.name === 'search_restaurants' && req.body.method === 'tools/call') {
    attempts++
    if (failures-- > 0) return res.sendStatus(503)
  }
  next()
})
gateway.use(makeApp())
const server = gateway.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
try {
  const run = async (n) => {
    failures = n
    attempts = 0
    const report = await evaluate(base, [samples[0]])
    console.log(
      'outages',
      n,
      'observed searches',
      attempts,
      'success',
      report.metrics.passed,
      'retry metric',
      report.metrics.recovery,
    )
    return report
  }
  const ok = await run(0),
    failed = await run(2),
    restored = await run(1)
  assert.equal(compare(failed.id, ok.id)[0].change, 'regression')
  assert.equal(compare(restored.id, failed.id)[0].change, 'fixed')
  assert.equal(compare(ok.id, restored.id)[0].change, '')
  console.log('PASS 9-502 same fixture and dataset: regression, fixed and no change')
  assert.equal(attempts, 2)
  assert.equal(restored.metrics.recovery.recovered, 1)
  assert.equal(restored.metrics.recovery.attempts, 1)
  console.log('PASS 9-466 one read retry recorded for transient failure')
  const token = evaluation({ city: 'Bengaluru', budget: 1000, diet: 'veg', allergens: [] }).token
  const events = await request(base, 'events', token)
  const stream = events.body.getReader()
  const read = async () => {
    let buf = ''
    while (true) {
      const { done, value } = await stream.read()
      assert.ok(!done)
      buf += new TextDecoder().decode(value)
      const data = buf.match(/data: (.+)\n\n/)
      if (data) return JSON.parse(data[1])
    }
  }
  const prior = await read()
  assert.deepEqual(prior.orders, [])
  const chat = async (text, extra = {}) => {
    const res = await request(base, 'chat', token, { text, ...extra })
    for (const r of [events, res])
      assert.match(r.headers.get('content-type'), /^text\/event-stream/)
    return (await res.text())
      .split('\n')
      .filter((x) => x.startsWith('data: '))
      .map((x) => JSON.parse(x.slice(6)))
      .find((x) => x.event === 'reply').value
  }
  const preview = await chat('Add a masala dosa')
  assert.equal(preview.kind, 'preview')
  assert.ok(preview.action_id)
  const order = await chat('Confirm order', { action_id: preview.action_id })
  assert.equal(order.kind, 'order')
  assert.ok(order.order.order_id)
  let next = await read()
  while (!next.orders.length) next = await read()
  assert.equal(next.orders.length, 1)
  assert.equal(next.orders[0].order_id, order.order.order_id)
  assert.equal(next.orders[0].total, order.order.total)
  const peer = evaluation({ city: 'Bengaluru', budget: 1000, diet: 'veg', allergens: [] }).token
  const peerRes = await request(base, 'events', peer)
  const reader = peerRes.body.getReader()
  assert.deepEqual(
    JSON.parse(new TextDecoder().decode((await reader.read()).value).split('data: ')[1]).orders,
    [],
  )
  await reader.cancel()
  console.log(
    'PASS 18-816 chat and account SSE, order ID and total agree after consent, peer stream empty',
  )
  await stream.cancel()
  const { authenticate } = await import('../../server/auth.ts')
  const { one } = await import('../../server/db.ts')
  const { uid } = authenticate('Bearer ' + token)
  const request_id = crypto.randomUUID()
  const tasks =
    'Mere meal plans dikhao phir create a daily meal plan for lunch starting tomorrow under 900 then find masala dosa'
  const combined = await chat(tasks, { request_id })
  console.log(combined.tasks)
  assert.deepEqual(
    combined.tasks.map((t) => [t.specialist, t.dependsOn]),
    [
      ['planning-read', undefined],
      ['planning-write', 1],
      ['conversation', 2],
    ],
  )
  assert.match(combined.dishes[0].name, /dosa/i)
  const state = () =>
    ['meal_plans', 'cart', 'orders'].map(
      (table) => one('SELECT COUNT(*) n FROM ' + table + ' WHERE uid=?', uid).n,
    )
  assert.deepEqual(state(), [1, 0, 1])
  const progress = await (await request(base, 'chat/requests/' + request_id, token)).json()
  assert.equal(progress.tasks.length, 3)
  assert.deepEqual(
    progress.tasks.map((t) => t.status),
    combined.tasks.map((t) => t.status),
  )
  await chat(tasks, { request_id })
  assert.deepEqual(state(), [1, 0, 1])
  console.log(
    'PASS 5-205 19-829 planning-read to planning-write to conversation, one draft, no cart, no further order on replay',
  )
} finally {
  server.closeAllConnections()
  server.close()
}

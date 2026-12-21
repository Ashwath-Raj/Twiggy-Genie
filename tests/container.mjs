// Pipe into "docker exec -i ... node --input-type=module" on a disposable volume.
// Phase one records only temporary synthetic sessions in the guest. Phase three removes them.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const url = 'http://127.0.0.1:3000/'
const f = '/data/.qa-session'
const phase = Number(process.env.QA_PHASE)
const h = await (await fetch(url + 'health')).json()
assert.equal(h.ok, true)
assert.equal(process.arch, 'x64')
assert.equal(process.getuid(), 1000)
assert.match(process.env.BUILD_REVISION, /^[0-9a-f]{40}$/)
console.log(
  'phase',
  phase,
  'revision',
  process.env.BUILD_REVISION,
  'health',
  h.ok,
  'node',
  process.version,
  'uid',
  process.getuid(),
)
async function api(path, t, body, status = 200) {
  const response = await fetch(url + 'api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, status, path)
  return response.json()
}
async function chat(t, text, action_id) {
  const response = await fetch(url + 'api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t },
    body: JSON.stringify({ text, action_id }),
  })
  const r = (await response.text())
    .split('\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)))
    .find((r) => r.event === 'reply')
  assert(r)
  return r.value
}
const profile = { diet: 'nonveg', budget: 5000, city: 'Bengaluru', allergens: [] }
if (phase === 1) {
  assert(!fs.existsSync(f))
  const credentials = { email: randomUUID() + '@example.test', password: randomUUID() }
  const { token: a } = await api('register', null, { ...credentials, profile })
  const { token: b } = await api('login', null, credentials)
  const { token: c } = await api('eval/token', null, profile)
  fs.writeFileSync(f, JSON.stringify({ a, b, c }), { mode: 0o600 })
}
const { a, b, c } = JSON.parse(fs.readFileSync(f, 'utf8'))
const client = new Client({ name: 'rc-check', version: '1' })
await client.connect(
  new StreamableHTTPClientTransport(new URL(url + 'mcp'), {
    requestInit: { headers: { Authorization: 'Bearer ' + a } },
  }),
)
const names = (await client.listTools()).tools.map((x) => x.name)
assert.equal(names.length, 8)
async function call(name, args = {}, code) {
  const r = await client.callTool({ name, arguments: args })
  if (code) assert.equal(r.structuredContent?.error?.code, code)
  else assert(!r.isError, name)
  return r.structuredContent
}
if (phase === 1) {
  const p = await chat(a, 'Order a dosa')
  assert.equal(p.cart.total, 272)
  const q = await chat(b, 'Make it two')
  assert.equal(q.cart.total, 544)
  await chat(a, 'Confirm order', p.action_id)
  assert.equal((await api('orders', a)).length, 0)
  await api('orders', a, { confirmation_id: q.action_id }, 409)
  assert.equal((await api('cart', c)).total, 0)
  await chat(a, "I'm allergic to peanuts.")
  await chat(a, 'Keep the entire order under ₹600.')
  assert.equal((await call('view_cart')).total, 544)
  console.log(
    'PASS same-account stale consent, session binding, separate owner and pending restrictions',
  )
} else if (phase === 2) {
  const cart = await call('view_cart')
  assert.equal(cart.total, 544)
  assert.equal(cart.limits.budget, 600)
  assert.deepEqual(cart.limits.allergens, ['peanut'])
  await call('add_to_cart', { dish_id: 'D2118' }, 'BUDGET')
  await call('add_to_cart', { dish_id: 'D2118', mode: 'set', quantity: 0 })
  await call('add_to_cart', { dish_id: 'D0015' }, 'RESTRICTED')
  assert((await call('search_restaurants', { query: 'dosa' })).count)
  assert((await call('get_menu', { restaurant_id: 'R001' })).dishes.length)
  await call('add_to_cart', { dish_id: 'D0001' })
  const first = await call('preview_order')
  const o = await call('place_order', { confirmation_id: first.confirmation_id })
  const ref = { order_id: o.order_id }
  assert.equal(o.total, 343)
  assert.equal((await call('track_order', ref)).status, 'PLACED')
  await api('orders/cancel', c, ref, 404)
  assert.equal((await call('cancel_order', ref)).status, 'CANCELLED')
  await call('add_to_cart', { dish_id: 'D0001' })
  await call('place_order', { confirmation_id: first.confirmation_id }, 'INVALID_CONFIRMATION')
  const next = await call('preview_order')
  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: next.confirmation_id },
      }),
    ),
  )
  assert.equal(results.filter((r) => !r.isError).length, 1)
  assert.equal((await api('orders', a)).length, 2)
  console.log(
    'PASS restarted policy, menu, exclusions, cap, all eight tools, cancellation, replay and six-way single checkout',
  )
} else if (phase === 3) {
  assert.equal((await call('view_cart')).total, 0)
  const orders = await api('orders', a)
  assert.equal(orders.length, 2)
  assert(orders.some((o) => o.status === 'CANCELLED'))
  const current = orders.find((o) => o.status !== 'CANCELLED')
  assert.equal(current.total, 343)
  const ref = { order_id: current.order_id }
  for (let i = 0; i < 12; i++) {
    if ((await call('track_order', ref)).status === 'DELIVERED') break
    await new Promise((r) => setTimeout(r, 1000))
  }
  assert.equal((await call('track_order', ref)).status, 'DELIVERED')
  await call('cancel_order', ref, 'STATE')
  assert.equal((await api('orders', c)).length, 0)
  fs.unlinkSync(f)
  console.log(
    'PASS container replacement, cleared cart, isolated order history, delivery and late cancellation denial',
  )
} else throw Error('Specify QA_PHASE=1, 2 or 3')
await client.close()

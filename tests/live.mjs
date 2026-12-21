import assert from 'node:assert/strict'
const base = process.env.BASE_URL
assert(base.startsWith('http://127.0.0.1:'))
let token
async function request(path, body) {
  const r = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
    headers: {
      'Content-type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
  })
  assert.equal(r.status, 200)
  return r
}
let action_id
async function chat(text) {
  const stream = await (await request('chat', { text, action_id })).text()
  const reply = stream
    .split('\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)))
    .find((t) => t.event === 'reply').value
  action_id = reply.action_id
  return reply
}
token = (
  await (
    await request('eval/token', { diet: 'veg', city: 'Bengaluru', budget: 2500, allergens: [] })
  ).json()
).token
await request('cart/items', { dish_id: 'D0001', quantity: 6 })
const p = await chat('Checkout')
assert(p.renew && p.cart.total === 2058)
const p2 = await chat('Approve high total')
assert(!p2.renew && p2.kind === 'preview')
assert.equal((await (await request('orders')).json()).length, 0)
const order = (await chat('Confirm order')).order
assert.equal(order.total, 2058)
const stages = []
const ctrl = AbortSignal.timeout(145000)
const s = await fetch(base + '/api/events', {
  headers: { Authorization: 'Bearer ' + token },
  signal: ctrl,
})
let tail = ''
for await (const b of s.body) {
  tail += new TextDecoder().decode(b)
  const lines = tail.split('\n')
  tail = lines.pop()
  for (const l of lines.filter((l) => l.startsWith('data: '))) {
    const body = JSON.parse(l.slice(6))
    const y = body.orders[0]
    assert.equal(y.order_id, order.order_id)
    if (stages.at(-1) !== y.status) {
      stages.push(y.status)
      console.log(y.status, Date.now() - order.created, y.total)
    }
  }
  if (stages.at(-1) === 'DELIVERED') break
}
assert.equal(stages.join(), 'PLACED,ACCEPTED,PREPARING,OUT_FOR_DELIVERY,DELIVERED')
assert.equal((await (await request('orders')).json())[0].status, 'DELIVERED')
await request('logout', {})
console.log('PASS high-value renewal, explicit placement, default SSE and persisted history')

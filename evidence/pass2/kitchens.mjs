import assert from 'node:assert/strict'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { seed } = await import('../../server/seed.ts')
const { evaluation } = await import('../../server/auth.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const token = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1000 }).token
try {
  const { one } = await import('../../server/db.ts')
  const call = async (path, payload, blocked = false) => {
    const r = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: payload ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const v = await r.json()
    assert.equal(r.ok, !blocked, path + ' ' + r.status + ' ' + v.error?.code)
    if (blocked) assert.equal(v.error.code, 'INVALID_CONFIRMATION')
    return v
  }
  const plan = await call('plans', {
    name: 'Kitchen comparison',
    days: 7,
    start: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    meals: ['Lunch', 'Dinner'],
    budget: 5000,
  })
  const seen = new Set(),
    tickets = []
  for (const [index, slot] of plan.slots.entries()) {
    const kitchen = slot.dish.restaurant_id
    if (slot.blocked || !slot.dish.is_open || seen.has(kitchen)) continue
    await call('plans/' + plan.id + '/prepare', { index })
    const old = await call('orders/preview', {})
    const current = await call('orders/preview', {})
    assert.equal(current.items[0].restaurant_id, kitchen)
    assert.equal(current.items[0].id, slot.dish_id)
    assert.ok(current.confirmation_id && !tickets.includes(current.confirmation_id))
    for (const stale of [...tickets, old.confirmation_id]) {
      await call('orders', { confirmation_id: stale }, true)
      assert.equal(one('SELECT count(*) n FROM orders').n, seen.size)
    }
    const placed = await call('orders', { confirmation_id: current.confirmation_id })
    const receipt = JSON.parse(
      one('SELECT receipt FROM orders WHERE id=?', placed.order_id).receipt,
    )
    assert.equal(receipt.items[0].restaurant_id, kitchen)
    assert.equal(receipt.total, current.total)
    seen.add(kitchen)
    tickets.push(current.confirmation_id)
    if (seen.size === 2) break
  }
  assert.equal(seen.size, 2)
  assert.equal((await call('orders')).length, 2)
  console.log(
    'PASS 12-653 two separate approved plan receipts',
    ...seen,
    'three stale or reused approvals refused',
  )
} finally {
  server.closeAllConnections()
  server.close()
}

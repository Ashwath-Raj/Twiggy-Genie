// Run with node from repository root. Only the private in-memory DB is modified.
import assert from 'node:assert/strict'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { one, run } = await import('../../server/db.ts')
const { seed } = await import('../../server/seed.ts')
const { evaluation, authenticate } = await import('../../server/auth.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const profile = { city: 'Bengaluru', diet: 'veg', budget: 1200, allergens: [] }
const token = evaluation(profile).token,
  peer = evaluation(profile).token
const uid = authenticate('Bearer ' + token).uid
const api = async (path, data, who = token, method = data ? 'POST' : 'GET', status = 200) => {
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method,
    headers: { authorization: 'Bearer ' + who, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  assert.equal(response.status, status, path + ' ' + result.error?.code)
  return result
}
const now = Date.now
try {
  const recommend = (extra = {}) =>
    api('recommendations', { limit: 20, portions: 3, budget: 1000, ...extra })
  const day = new Date().toISOString().slice(0, 10)
  for (const [utc, meal] of [
    ['02:00', 'breakfast'],
    ['07:00', 'lunch'],
    ['11:30', 'snack'],
    ['14:00', 'dinner'],
  ]) {
    Date.now = () => Date.parse(day + 'T' + utc + ':00Z')
    const a = await recommend()
    assert.equal(a.context.meal, meal)
    assert.ok(
      a.picks.some((p) => p.reasons.some((r) => r.includes('Suggested for ' + meal))),
      meal,
    )
    console.log('PASS 12-664', meal, 'IST', a.picks.length, 'eligible picks')
  }
  Date.now = now
  const r = await recommend({ occasion: 'family', meal: 'lunch' })
  assert.ok(r.picks.some((p) => p.reasons.some((s) => s.includes('Family meal'))))
  assert.ok(r.pairs.length >= 2)
  for (const pair of r.pairs) {
    const [a, b] = pair.items
    assert.equal(a.dish.restaurant_id, b.dish.restaurant_id)
    assert.notEqual(a.dish.id, b.dish.id)
    assert.equal(a.quantity + b.quantity, 3)
    assert.equal(a.quantity * a.dish.price + b.quantity * b.dish.price, pair.total)
    assert.ok(pair.total <= 1000 && pair.reason.includes('budget'))
  }
  assert.deepEqual((await recommend({ budget: 1 })).pairs, [])
  assert.equal((await api('cart')).items.length, 0)
  console.log(
    'PASS 5-226 5-227 11-606 12-666',
    r.pairs.length,
    'distinct family combinations, three portions, totals',
    r.pairs.map((p) => p.total),
  )
  const rid = r.picks[0].dish.restaurant_id
  const raw = one('SELECT body FROM restaurants WHERE id=?', rid).body
  run(
    'UPDATE restaurants SET body=? WHERE id=?',
    JSON.stringify({ ...JSON.parse(raw), is_open: false }),
    rid,
  )
  const refreshed = await recommend({ occasion: 'family', meal: 'lunch' })
  assert.ok(refreshed.picks.length && refreshed.picks.every((p) => p.dish.restaurant_id !== rid))
  assert.ok(refreshed.pairs.every((p) => p.items.every((i) => i.dish.restaurant_id !== rid)))
  run('UPDATE restaurants SET body=? WHERE id=?', raw, rid)
  console.log('PASS 12-667 closed kitchen removed from singles and pairs', rid)
  const ids = []
  for (let n = 1; n <= 2; n++) {
    await api('cart/items', { dish_id: 'D0001' })
    const { confirmation_id } = await api('orders/preview', {})
    const order = await api('orders', { confirmation_id })
    ids.push(order.order_id)
    const facts = (await api('memory')).facts
    for (const kind of ['dish', 'restaurant', 'cuisine', 'spice']) {
      const f = facts.find((x) => x.kind === kind)
      assert.equal(f.source, 'receipt')
      assert.deepEqual(f.orderIds.slice().sort(), ids.slice().sort())
      assert.equal(f.confidence, n === 1 ? 0.33 : 0.5)
    }
  }
  assert.equal((await api('memory', undefined, peer)).facts.length, 0)
  assert.equal((await api('recommendations', { reorder: true })).picks[0].dish.id, 'D0001')
  assert.ok(
    (await api('recommendations', { budget: 200 })).picks.every(
      (x) => x.total <= 200 && x.dish.id !== 'D0001',
    ),
  )
  console.log(
    'PASS 5-214 8-407 8-414 8-415 two distinct orders, confidence 0.33 to 0.50, isolated accounts, explicit cap',
  )
  const learned = (await api('memory')).facts.find((x) => x.kind === 'dish')
  await api('memory/' + learned.key, { value: 'Idli Sambar' }, token, 'PUT')
  const revised = (await api('memory')).facts
  assert.ok(
    revised.some((x) => x.kind === 'dish' && x.value === 'Idli Sambar' && x.source === 'user'),
  )
  assert.ok(!revised.some((x) => x.key === learned.key))
  const cutoff = now() - 91 * 86400000
  run('UPDATE orders SET created=? WHERE uid=?', cutoff, uid)
  const after = (await api('memory')).facts
  assert.ok(!after.some((x) => x.source === 'receipt'))
  assert.ok(after.some((x) => x.value === 'Idli Sambar' && x.source === 'user'))
  assert.equal(one('SELECT count(*) n FROM memory_orders WHERE uid=?', uid).n, 0)
  assert.equal(one('SELECT count(*) n FROM orders WHERE uid=?', uid).n, 2)
  console.log(
    'PASS 8-424 8-427 explicit correction survives expiry, old links pruned and receipts retained',
  )
} finally {
  Date.now = now
  server.closeAllConnections()
  server.close()
}

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { seed } = await import('../server/seed.ts')
const { run } = await import('../server/db.ts')
const { makeApp } = await import('../server/app.ts')
const { authenticate } = await import('../server/auth.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
async function call(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  expected = 200,
  key?: string,
) {
  const r = await fetch(url + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
    body: JSON.stringify(body),
  })
  const result = await r.json()
  assert.equal(r.status, expected, path + ' ' + JSON.stringify(result))
  return result
}
const guest = async () =>
  (
    await call('', 'eval/token', 'POST', {
      city: 'Bengaluru',
      allergens: [],
      diet: 'nonveg',
      budget: 5000,
    })
  ).token as string
const id = (token: string) => authenticate('Bearer ' + token).uid
async function purchase(t: string, d: string) {
  await call(t, 'cart/items', 'POST', { dish_id: d, quantity: 1 })
  const p = await call(t, 'orders/preview', 'POST', {})
  return call(t, 'orders', 'POST', { confirmation_id: p.confirmation_id })
}
test('preference provenance, corrections, erasure, new learning and paused orders', async () => {
  const t = await guest(),
    other = await guest()
  const [d] = (await call(t, 'restaurants/search', 'POST', { limit: 1 })).dishes
  const receipt = await purchase(t, d.id)
  let view = await call(t, 'memory'),
    f = view.facts.find((v: { kind: string }) => v.kind === 'dish')
  assert.deepEqual(f.orderIds, [receipt.order_id])
  assert.equal(f.source, 'receipt')
  assert.ok(f.confidence > 0 && f.confidence < 1)
  await call(other, 'memory/' + f.key, 'DELETE', undefined, 404)
  await call(t, 'memory/' + f.key, 'PUT', { value: d.name })
  view = await call(t, 'memory')
  assert.equal(view.facts.find((v: { key: string }) => v.key === f.key).source, 'user')
  assert.ok(view.history.some((r: { action: string }) => r.action === 'user correction'))
  await call(t, 'memory/' + f.key, 'DELETE')
  assert.ok(!(await call(t, 'memory')).dishes.includes(d.name))
  await call(t, 'memory', 'POST', { kind: 'spice', value: '1' }, 201)
  assert.equal((await call(t, 'memory')).spice, 1)
  await call(t, 'memory', 'POST', { kind: 'spice', value: '9' }, 400)
  await call(t, 'memory', 'DELETE')
  assert.deepEqual((await call(t, 'memory')).facts, [])
  assert.equal((await call(t, 'orders'))[0].order_id, receipt.order_id)
  seed()
  assert.deepEqual((await call(t, 'memory')).facts, [])
  const profile = await call(t, 'profile')
  await call(t, 'profile', 'PUT', { ...profile, memory: false })
  const paused = await purchase(t, d.id)
  await call(t, 'profile', 'PUT', { ...profile, memory: true })
  assert.deepEqual((await call(t, 'memory')).facts, [])
  const next = await purchase(t, d.id)
  view = await call(t, 'memory')
  assert.ok(
    view.facts.every(
      (v: { orderIds: string[] }) =>
        v.orderIds.includes(next.order_id) && !v.orderIds.includes(paused.order_id),
    ),
  )
  await call(t, 'orders/cancel', 'POST', { order_id: next.order_id })
  assert.deepEqual((await call(t, 'memory')).facts, [])
})
test('scoped operator, persistent overrides and finite stock across independent checkouts', async () => {
  const t = await guest(),
    other = await guest(),
    outsider = await guest()
  const [d] = (await call(t, 'restaurants/search', 'POST', { limit: 1 })).dishes,
    base = 'operations/' + d.restaurant_id
  await call(t, base, 'GET', undefined, 403)
  run('INSERT INTO restaurant_operators VALUES(?,?)', id(t), d.restaurant_id)
  await call(t, 'control/overview', 'GET', undefined, 403)
  const { name, price, prep_minutes, veg_type, jain_friendly, allergens, spice_level } = d
  const candidate = { name, price, prep_minutes, veg_type, jain_friendly, allergens, spice_level }
  const { id: created } = await call(
    t,
    base + '/menu',
    'POST',
    { ...candidate, name: 'Test Rice', price: 80 },
    201,
  )
  const path = base + '/menu/' + created
  await call(t, path, 'PATCH', { price: 89 })
  await call(t, path + '/stock', 'PUT', { enabled: true, units: 1 })
  seed()
  assert.equal((await call(t, 'dishes/' + created)).price, 89)
  for (const u of [t, other]) await call(u, 'cart/items', 'POST', { dish_id: created, quantity: 1 })
  await call(t, base, 'PATCH', { manual: true })
  const previews = await Promise.all([t, other].map((u) => call(u, 'orders/preview', 'POST', {})))
  const order = await call(t, 'orders', 'POST', { confirmation_id: previews[0].confirmation_id })
  run('UPDATE orders SET created=? WHERE id=?', Date.now() - 600000, order.order_id)
  assert.equal(
    (await call(t, 'orders/track', 'POST', { order_id: order.order_id })).status,
    'PLACED',
  )
  await call(other, 'orders', 'POST', { confirmation_id: previews[1].confirmation_id }, 409)
  let board = await call(t, base)
  assert.equal(board.menu.find((d: { id: string }) => d.id === created).units, 0)
  assert.ok(board.orders.some((o: { id: string }) => o.id === order.order_id))
  assert.ok(board.summary.revenue >= 89)
  await call(outsider, base + '/orders/' + order.order_id, 'POST', { stage: 'ACCEPTED' }, 403)
  await call(t, base + '/orders/' + order.order_id, 'POST', { stage: 'ACCEPTED' })
  await call(t, 'orders/cancel', 'POST', { order_id: order.order_id })
  board = await call(t, base)
  assert.equal(board.menu.find((d: { id: string }) => d.id === created).units, 1)
  await call(t, base, 'PATCH', { is_open: false })
  seed()
  assert.equal((await call(other, 'dishes/' + created)).is_open, false)
  await call(other, 'orders/preview', 'POST', {}, 409)
  assert.ok(board.audit.some((e: { action: string }) => e.action === 'order advanced'))
})

test('keyed memory and chat edits retain newer state after retries', async () => {
  const token = await guest(),
    outsider = await guest()
  const value = { kind: 'spice', value: '1' }
  const save = () => call(token, 'memory', 'POST', value, 201, 'save-preference-1')
  await Promise.all([save(), save()])
  await call(token, 'memory', 'POST', { ...value, value: '2' }, 409, 'save-preference-1')
  const memory = await call(token, 'memory')
  assert.equal(memory.facts.length, 1)
  assert.equal(memory.history.length, 1)
  const path = 'memory/' + memory.facts[0].key
  await call(token, path, 'PUT', { value: '2' }, 200, 'edit-preference-1')
  await call(token, path, 'PUT', { value: '2' }, 200, 'edit-preference-1')
  await call(token, path, 'PUT', { value: '3' }, 409, 'edit-preference-1')
  const amended = 'memory/' + (await call(token, 'memory')).facts[0].key
  await call(outsider, amended, 'DELETE', undefined, 404, 'delete-preference-1')
  await call(token, amended, 'DELETE', undefined, 200, 'delete-preference-1')
  await call(token, amended, 'DELETE', undefined, 200, 'delete-preference-1')
  await save()
  assert.deepEqual((await call(token, 'memory')).facts, [])

  const { rememberEpisode } = await import('../server/preferences/episodes.ts')
  rememberEpisode(id(token), 'plan created', 'test-fixture', 'One lunch')
  const episode = (await call(token, 'memory')).episodes[0].id
  const activity = 'memory/episodes/' + episode
  await call(token, activity, 'DELETE', undefined, 200, 'delete-episode-1')
  await call(token, activity, 'DELETE', undefined, 200, 'delete-episode-1')
  assert.deepEqual((await call(token, 'memory')).episodes, [])

  await call(token, 'memory', 'DELETE', undefined, 200, 'clear-preferences-1')
  await call(token, 'memory', 'POST', { ...value, value: '4' }, 201)
  await call(token, 'memory', 'DELETE', undefined, 200, 'clear-preferences-1')
  assert.equal((await call(token, 'memory')).spice, 4)

  const { say } = await import('../bench/evaluate.ts')
  const base = new URL(url).origin
  await say(base, token, 'Find a dosa')
  await call(token, 'chat', 'DELETE', undefined, 200, 'clear-chat-1')
  await say(base, token, 'Find idli')
  await call(token, 'chat', 'DELETE', undefined, 200, 'clear-chat-1')
  assert.equal((await call(token, 'chat')).length, 1)
})

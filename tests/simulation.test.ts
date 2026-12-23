import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import type { SimulationReport } from '../server/simulation-contract.ts'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { one, run } = await import('../server/db.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const shopper = { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }
const staff = evaluation(shopper).token
const staffUid = authenticate('Bearer ' + staff).uid
run('INSERT INTO platform_operators VALUES(?)', staffUid)
const user = evaluation(shopper).token
const userUid = authenticate('Bearer ' + user).uid

function api(
  path: string,
  token: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
) {
  return fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
async function lab(scenario: string, seed = 17, compare = false): Promise<SimulationReport> {
  const r = await api('simulation/runs', staff, {
    scenario,
    seed,
    shopper,
    ...(compare ? { candidate: 'catalogue' } : {}),
  })
  assert.equal(r.status, 201, r.status === 201 ? undefined : JSON.stringify(await r.json()))
  return r.json()
}

test('isolated seeded runs compare real Genie tool traces and replay the same dish', async () => {
  assert.equal((await api('simulation/runs', user)).status, 403)
  const original = await lab('delivery', 17, true)
  assert.deepEqual(
    original.results.map((r) => [r.variant, r.finalState, r.receipts, r.passed]),
    [
      ['classic', 'DELIVERED', 1, true],
      ['catalogue', 'DELIVERED', 1, true],
    ],
  )
  assert.equal(original.results[0].dish.id, original.results[1].dish.id)
  assert.ok(
    original.results.every((r) =>
      r.trace.some((t) => t.operation === 'place_order' && t.decision === 'allowed'),
    ),
  )
  const replay = await lab('delivery')
  assert.deepEqual(replay.results[0], original.results[0])
  const stored = await (await api('simulation/runs', staff)).json()
  assert.equal(stored[0].id, replay.id)
  const another = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + another).uid)
  assert.deepEqual(await (await api('simulation/runs', another)).json(), [])
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM orders')!.n, 0)
  assert.ok(!JSON.stringify(stored).includes(staff))
})

test('checkout revalidates independently when stock, price, kitchen or consent change', async () => {
  for (const scenario of ['closure', 'depletion', 'repricing', 'expiry', 'cart', 'restrictions']) {
    const r = (await lab(scenario)).results[0]
    assert.equal(r.passed, true, scenario)
    assert.equal(r.receipts, 0, scenario)
    assert.ok(
      r.trace.some((t) => t.operation === 'place_order' && t.decision === 'blocked'),
      JSON.stringify(r.trace),
    )
  }
})

test('simulated outage, kitchen rejection and customer retry report committed receipt counts', async () => {
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  for (const [scenario, receipts, finalState] of [
    ['disconnect', 0, null],
    ['rejection', 1, 'REJECTED'],
    ['duplicate', 1, 'PLACED'],
  ] as const) {
    const response = await api('simulation/runs', operator, { scenario, shopper, seed: 81 })
    assert.equal(response.status, 201)
    const report = (await response.json()) as SimulationReport
    assert.deepEqual(
      [report.results[0].passed, report.results[0].receipts, report.results[0].finalState],
      [true, receipts, finalState],
      JSON.stringify(report.results[0].trace),
    )
  }
})

test('the isolated overnight fixture closes exactly at 02:00 India time', async () => {
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  const response = await api('simulation/runs', operator, { scenario: 'hours', shopper, seed: 81 })
  assert.equal(response.status, 201)
  const report = (await response.json()) as SimulationReport
  const r = report.results[0]
  assert.equal(r.passed, true, JSON.stringify(r.trace))
  assert.equal(r.receipts, 0)
  assert.ok(
    r.trace.some((t) => t.operation === 'Opening-hours event' && t.evidence.includes('02:00 IST')),
  )
  assert.ok(
    r.trace.some(
      (t) => t.operation === 'place_order' && t.decision === 'blocked' && t.evidence === 'CLOSED',
    ),
  )
})

test('restaurant can adjust simulated delays and reject an unaccepted ticket within its scope', async () => {
  const searchResult = await (await api('restaurants/search', user, { limit: 1 })).json()
  const { restaurant_id: rid, id } = searchResult.dishes[0]
  const ops = evaluation(shopper).token
  const opsUid = authenticate('Bearer ' + ops).uid
  run('INSERT INTO restaurant_operators VALUES(?,?)', opsUid, rid)
  const restaurantPath = 'operations/' + rid
  const simulated = { preparation: 6, delivery: 3 }
  assert.equal((await api(restaurantPath, user, { simulation: simulated }, 'PATCH')).status, 403)
  assert.equal((await api(restaurantPath, ops, { simulation: simulated }, 'PATCH')).status, 200)
  assert.equal((await api('cart/items', user, { dish_id: id })).status, 200)
  const preview = await (await api('orders/preview', user, {})).json()
  const order = await (
    await api('orders', user, { confirmation_id: preview.confirmation_id })
  ).json()
  assert.deepEqual(order.simulation, simulated)
  const path = restaurantPath + '/orders/' + order.order_id
  const modified = { preparation: 12, delivery: 9 }
  assert.equal((await api(path + '/delay', ops, modified, 'PUT')).status, 200)
  const snapshot = await (await api('orders/track', user, { order_id: order.order_id })).json()
  assert.equal(snapshot.eta, order.eta)
  assert.deepEqual(snapshot.simulation, modified)
  assert.equal((await api(path, ops, { stage: 'REJECTED' })).status, 200)
  assert.equal(
    one<{ status: string }>(
      'SELECT status FROM orders WHERE uid=? AND id=?',
      userUid,
      order.order_id,
    )!.status,
    'REJECTED',
  )
  assert.equal((await api(path + '/delay', ops, modified, 'PUT')).status, 409)
  const board = await (await api(restaurantPath, ops)).json()
  assert.equal(board.summary.rejected, 1)
  assert.equal(board.summary.revenue, 0)
  assert.ok(board.audit.some((a: { action: string }) => a.action === 'order rejected'))
})

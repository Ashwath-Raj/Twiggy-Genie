import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ReadResourceResult } from '@modelcontextprotocol/sdk/types.js'
import type { Cart } from '../server/commerce.ts'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
process.env.STEP_MS = '300000'
delete process.env.OPENAI_API_KEY

const { seed } = await import('../server/seed.ts')
const { makeApp } = await import('../server/app.ts')
const { one, run } = await import('../server/db.ts')
const { authenticate, evaluation } = await import('../server/auth.ts')
const { transition } = await import('../server/commerce.ts')
const { setRestaurantSimulation } = await import('../server/simulation/simulation-events.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const user = () => evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1800 }).token
const client = async (token: string, path: string, headers: Record<string, string> = {}) => {
  const c = new Client({ name: 'commerce-test', version: '1.0.0' })
  await c.connect(
    new StreamableHTTPClientTransport(new URL(path, base), {
      requestInit: { headers: { ...headers, authorization: 'Bearer ' + token } },
    }),
  )
  return c
}
async function api(token: string, path: string, payload?: unknown, method?: string) {
  return fetch(base + '/api/' + path, {
    method: method ?? (payload ? 'POST' : 'GET'),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  })
}
async function result(token: string, path: string, payload?: unknown, method?: string) {
  const r = await api(token, path, payload, method)
  assert.ok(r.ok, path + ' returned ' + r.status)
  return r.json()
}
const firstDish = async (token: string) => {
  const { dishes } = await result(token, 'restaurants/search', { limit: 1, max_price: 200 })
  assert.ok(dishes.length)
  return dishes[0]
}
const order = async (token: string, dish_id: string) => {
  await result(token, 'cart/items', { dish_id, quantity: 1 })
  const { confirmation_id } = await result(token, 'orders/preview', {})
  return result(token, 'orders', { confirmation_id })
}

function payload(response: Awaited<ReturnType<Client['callTool']>>) {
  assert.ok(!response.isError && response.structuredContent)
  return response.structuredContent as Record<string, unknown>
}
function resourceJson(response: ReadResourceResult) {
  const [content] = response.contents
  assert.ok('text' in content)
  return JSON.parse(content.text)
}

test('fresh MCP placement followed by HTTP cancellation persists a single owned receipt', async () => {
  const token = user()
  const dish = await firstDish(token)
  await result(token, 'cart/items', { dish_id: dish.id, quantity: 1, mode: 'add' })
  const { confirmation_id } = await result(token, 'orders/preview', {})
  const c = await client(token, '/mcp', { 'Idempotency-Key': crypto.randomUUID() })
  try {
    const call = () => c.callTool({ name: 'place_order', arguments: { confirmation_id } })
    const { order_id } = payload(await call())
    assert.equal(payload(await call()).order_id, order_id)
    assert.equal((await result(token, 'orders/cancel', { order_id })).status, 'CANCELLED')
    const orders = await result(token, 'orders')
    assert.equal(orders.length, 1)
    assert.equal(orders[0].status, 'CANCELLED')
  } finally {
    await c.close()
  }
})

test('standard MCP retains eight typed tools; opted-in tools, resources and prompts are scoped', async () => {
  const token = user(),
    outsider = user()
  const c = await client(token, '/mcp'),
    full = await client(token, '/mcp?extensions=all'),
    guest = await client(outsider, '/mcp?extensions=all')
  try {
    assert.equal((await c.listTools()).tools.length, 8)
    assert.ok((await c.listTools()).tools.every((t) => t.outputSchema))
    assert.equal((await full.listTools()).tools.length, 21)
    assert.equal((await full.listResources()).resources.length, 5)
    assert.equal((await full.listResourceTemplates()).resourceTemplates.length, 2)
    assert.equal((await full.listPrompts()).prompts.length, 5)
    for (const [name, instruction] of Object.entries({
      suitable_meal: /eligible meals/,
      compare_restaurants: /menu matches, availability/,
      family_meal: /each member’s dietary restrictions/,
      build_meal_plan: /budget, days and meals/,
      alternatives: /available substitutes/,
    })) {
      const { messages } = await full.getPrompt({ name, arguments: { request: 'lunch for two' } })
      assert.equal(messages.length, 1)
      const [message] = messages
      assert.equal(message.role, 'user')
      assert.ok(message.content.type === 'text')
      assert.match(message.content.text, instruction)
      assert.match(message.content.text, /wait for my confirmation/)
      assert.match(message.content.text, /lunch for two/)
    }
    assert.ok((await full.listTools()).tools.every(({ outputSchema }) => outputSchema))
    const d = await firstDish(token)
    const all = await full.callTool({
      name: 'get_restaurant_availability',
      arguments: { restaurant_id: d.restaurant_id },
    })
    assert.equal(payload(all).open, true)
    const booking = await full.callTool({
      name: 'get_delivery_estimate',
      arguments: { dish_id: d.id },
    })
    assert.equal(payload(booking).simulated, true)
    const recommendations = await full.callTool({
      name: 'get_recommendations',
      arguments: { limit: 2 },
    })
    assert.equal(recommendations.isError, undefined)
    assert.equal((payload(recommendations).picks as []).length, 2)

    const p = await result(token, 'profile')
    await result(
      token,
      'profile',
      { ...p, name: 'Demo Planner', dislikes: ['Lemon Rice'], memory: false },
      'PUT',
    )
    const edit = await full.callTool({
      name: 'update_user_preferences',
      arguments: { budget: 800 },
    })
    assert.deepEqual(payload(edit).profile, {
      ...p,
      name: 'Demo Planner',
      dislikes: ['Lemon Rice'],
      memory: false,
      budget: 800,
    })
    const changed = await full.callTool({
      name: 'update_cart_item',
      arguments: { dish_id: d.id, quantity: 2 },
    })
    assert.equal((changed.structuredContent as Cart).items[0].quantity, 2)
    const retried = await full.callTool({
      name: 'update_cart_item',
      arguments: { dish_id: d.id, quantity: 2 },
    })
    assert.equal(payload(retried).version, payload(changed).version)
    assert.ok(
      one(
        "SELECT 1 FROM control_policy_events WHERE operation='update_cart_item' AND decision='accepted'",
      ),
    )

    const read = async (uri: string) => resourceJson(await full.readResource({ uri }))
    assert.deepEqual(await read('twiggy://account/profile'), await result(token, 'profile'))
    assert.equal(
      resourceJson(await guest.readResource({ uri: 'twiggy://account/profile' })).budget,
      1800,
    )
    const policy = await read('twiggy://policy/diet')
    assert.equal(policy.diet, p.diet)
    assert.match(policy.definitions.jain, /explicit Jain-friendly flag/)
    assert.match(policy.definitions.eggetarian, /vegetarian and egg/)
    assert.deepEqual(policy.excluded_allergens, p.allergens)
    assert.match(policy.handling, /Missing information/)
    const catalogue = await read('twiggy://catalogue/restaurants')
    assert.ok(catalogue.restaurants.length > 0)
    const menu = await read('twiggy://catalogue/menu/' + d.restaurant_id)
    assert.ok(menu.dishes.some((dish: { id: string }) => dish.id === d.id))
    assert.deepEqual(await result(token, 'cart'), changed.structuredContent)
    const current = await full.readResource({ uri: 'twiggy://account/cart' })
    assert.equal(resourceJson(current).total, 2 * d.price)
    const protectedCart = await guest.readResource({ uri: 'twiggy://account/cart' })
    assert.equal(resourceJson(protectedCart).total, 0)
    const remove = await full.callTool({ name: 'remove_from_cart', arguments: { dish_id: d.id } })
    assert.equal(payload(remove).total, 0)
    const o = await order(token, d.id)
    assert.deepEqual(await read('twiggy://account/orders'), await result(token, 'orders'))
    assert.deepEqual(resourceJson(await guest.readResource({ uri: 'twiggy://account/orders' })), [])
    const scoped = await full.callTool({
      name: 'get_order_receipt',
      arguments: { order_id: o.order_id },
    })
    assert.ok(!scoped.isError)
    const hidden = await guest.callTool({
      name: 'get_order_receipt',
      arguments: { order_id: o.order_id },
    })
    assert.equal(hidden.isError, true)
    await assert.rejects(guest.readResource({ uri: 'twiggy://account/orders/' + o.order_id }))
    assert.equal(
      Array.isArray(
        payload(await full.callTool({ name: 'get_order_history', arguments: {} })).orders,
      ),
      true,
    )
  } finally {
    await Promise.all([c.close(), full.close(), guest.close()])
  }
})

test('delivery ranges expose current inputs and reorder uses current prices and stock without placing a second order', async () => {
  const token = user(),
    other = user()
  const d = await firstDish(token)
  const o = await order(token, d.id)
  const key = 'orders/' + o.order_id
  const uid = authenticate('Bearer ' + token).uid
  transition(uid, o.order_id, 'PLACED', 'ACCEPTED')
  const { events } = await result(token, key + '/events')
  assert.deepEqual(
    events.map((e: { status: string }) => e.status),
    ['PLACED', 'ACCEPTED'],
  )
  assert.equal((await api(other, key + '/events')).status, 404)
  assert.equal((await api(other, key + '/reorder', {})).status, 404)
  setRestaurantSimulation(d.restaurant_id, { preparation: 3, delivery: 4 })
  const e = await result(token, 'delivery/estimate', { dish_id: d.id })
  assert.equal(e.minutes, d.eta + 7)
  assert.ok(e.window.earliest < e.minutes && e.window.latest > e.minutes)
  assert.equal(e.preparationDelayMinutes, 3)
  assert.equal(e.destinationBasis, 'city_centre')
  run(
    "UPDATE dishes SET body=json_set(body,'$.price',price+10) FROM (SELECT json_extract(body,'$.price') price FROM dishes WHERE id=?) WHERE id=?",
    d.id,
    d.id,
  )
  run('UPDATE dishes SET available=0 WHERE id=?', d.id)
  assert.equal((await api(token, key + '/reorder', {})).status, 409)
  assert.equal((await result(token, 'cart')).items.length, 0)
  run('UPDATE dishes SET available=1 WHERE id=?', d.id)
  const staged = await result(token, key + '/reorder', {})
  assert.equal(staged.total, o.total + 10)
  assert.equal((await api(token, key + '/reorder', {})).status, 409)
  const history = await result(token, 'orders')
  assert.equal(history.length, 1)
  assert.equal(history[0].total, o.total)
})

test('positive operating-hours checks use India time and model overnight and all-day service', async () => {
  const { withinListedHours } = await import('../server/opening-hours.ts')
  const midnight = Date.UTC(2026, 0, 1, 18, 30)
  assert.equal(withinListedHours('18:00-02:00', midnight - 60_000), true)
  assert.equal(withinListedHours('18:00-02:00', midnight), true)
  assert.equal(withinListedHours('18:00-02:00', midnight + 119 * 60_000), true)
  assert.equal(withinListedHours('18:00-02:00', midnight + 120 * 60_000), false)
  assert.equal(withinListedHours('00:00-24:00', midnight), true)
  assert.equal(withinListedHours('12:00-12:00', midnight), null)
  assert.equal(withinListedHours('28:00-02:00', midnight), null)

  const token = user()
  const d = await firstDish(token)
  const path = 'operations/' + d.restaurant_id
  const op = user()
  run(
    'INSERT INTO restaurant_operators VALUES(?,?)',
    authenticate('Bearer ' + op).uid,
    d.restaurant_id,
  )
  assert.equal(
    (await api(op, path, { open_hours: '28:00-29:00', enforce_hours: true }, 'PATCH')).status,
    400,
  )
  const now = (Math.floor(Date.now() / 60_000) + 330) % 1440
  const fmt = (n: number) => {
    const m = n % 1440
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
  }
  const hours = fmt(now + 30) + '-' + fmt(now + 60)
  await result(op, path, { open_hours: hours, enforce_hours: false }, 'PATCH')
  let a = await result(token, 'restaurants/' + d.restaurant_id + '/availability')
  assert.equal(a.open, true)
  assert.equal(a.listed_hours_open, false)
  assert.equal(a.status_basis, 'simulator')
  await result(token, 'cart/items', { dish_id: d.id })
  const preview = await result(token, 'orders/preview', {})
  await result(op, path, { enforce_hours: true }, 'PATCH')
  a = await result(token, 'restaurants/' + d.restaurant_id + '/availability')
  assert.deepEqual([a.open, a.accepts_orders, a.reason], [false, true, 'outside_hours'])
  assert.equal((await api(token, 'orders/preview', {})).status, 409)
  await result(op, path, { enforce_hours: false }, 'PATCH')
  assert.equal(
    (await api(token, 'orders', { confirmation_id: preview.confirmation_id })).status,
    409,
  )
  assert.equal((await result(token, 'orders')).length, 0)
  await result(
    op,
    path,
    { open_hours: '00:00-24:00', is_open: false, enforce_hours: true },
    'PATCH',
  )
  a = await result(token, 'restaurants/' + d.restaurant_id + '/availability')
  assert.deepEqual([a.open, a.listed_hours_open, a.reason], [false, true, 'paused'])
  await result(
    op,
    path,
    { is_open: true, open_hours: '10:00-23:00', enforce_hours: false },
    'PATCH',
  )
})

test('request-key replay is per-account and keeps relative quantities and cart version stable', async () => {
  const token = user(),
    other = user()
  const d = await firstDish(token)
  const key = 'test-demo-add-once'
  const mutate = (bearer: string, quantity: number) =>
    fetch(base + '/api/cart/items', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + bearer,
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ dish_id: d.id, quantity }),
    })
  const first = await mutate(token, 1)
  assert.equal(first.status, 200)
  const original = await first.json()
  const retry = await mutate(token, 1)
  assert.equal(retry.status, 200)
  assert.equal(retry.headers.get('Idempotency-Replayed'), 'true')
  assert.deepEqual(await retry.json(), original)
  assert.equal((await mutate(token, 2)).status, 409)
  assert.equal((await mutate(other, 2)).status, 200)
  assert.equal((await result(other, 'cart')).items[0].quantity, 2)
  const latest = await result(token, 'cart')
  assert.equal(latest.version, original.version)
  assert.equal(latest.items[0].quantity, 1)
})

test('repeated additive MCP calls and HTTP retries share the same cart request key', async () => {
  const token = user()
  const dish = await firstDish(token)
  const key = 'mcp-concurrent-add'
  const c = await client(token, '/mcp', { 'Idempotency-Key': key })
  const args = { dish_id: dish.id, quantity: 1 }
  const accepted = () =>
    one<{ n: number }>(
      "SELECT count(*) n FROM control_policy_events WHERE operation='add_to_cart' AND decision='accepted'",
    )!.n
  const before = accepted()
  try {
    const calls = await Promise.all(
      Array.from({ length: 5 }, () => c.callTool({ name: 'add_to_cart', arguments: args })),
    )
    const first = payload(calls[0])
    for (const response of calls) assert.deepEqual(payload(response), first)
    const again = await fetch(base + '/api/cart/items', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(args),
    })
    assert.equal(again.headers.get('Idempotency-Replayed'), 'true')
    assert.deepEqual(await again.json(), first)
    assert.equal(accepted(), before + 1)
    const conflict = await c.callTool({ name: 'add_to_cart', arguments: { ...args, quantity: 2 } })
    assert.equal(conflict.isError, true)
    assert.equal(
      (conflict.structuredContent as { error: { code: string } }).error.code,
      'IDEMPOTENCY_CONFLICT',
    )
    assert.equal((await result(token, 'cart')).items[0].quantity, 1)
    assert.equal((await result(token, 'cart/items', args)).items[0].quantity, 2)
  } finally {
    await c.close()
  }
})

test('reversing a catalogue update cannot resurrect a checkout preview', async () => {
  const token = user()
  const d = await firstDish(token)
  const saved = one<{ body: string }>('SELECT body FROM dishes WHERE id=?', d.id)!.body
  await result(token, 'cart/items', { dish_id: d.id })
  const before = await result(token, 'orders/preview', {})
  run("UPDATE dishes SET body=json_set(body,'$.price',?) WHERE id=?", d.price + 1, d.id)
  run('UPDATE dishes SET body=? WHERE id=?', saved, d.id)
  const stale = await api(token, 'orders', { confirmation_id: before.confirmation_id })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).error.code, 'INVALID_CONFIRMATION')
  const refreshed = await result(token, 'orders/preview', {})
  assert.equal(refreshed.total, before.total)
  const placed = await result(token, 'orders', { confirmation_id: refreshed.confirmation_id })
  assert.equal(placed.total, before.total)
})

test('a lost checkout response can recover the owned persisted receipt without resubmitting placement', async () => {
  const token = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
  const other = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
  await result(token, 'cart/items', { dish_id: 'D0001', quantity: 1 })
  const preview = await result(token, 'orders/preview', {})
  const confirmation_id = preview.confirmation_id
  const receipt = await result(token, 'orders', { confirmation_id })
  const restored = await result(token, 'orders/recover', { confirmation_id })
  assert.equal(restored.order_id, receipt.order_id)
  assert.equal(restored.total, receipt.total)
  assert.equal((await api(other, 'orders/recover', { confirmation_id })).status, 404)
  assert.equal((await api(token, 'orders', { confirmation_id })).status, 409)
})

test('keyed checkout and cancellation share HTTP and MCP receipts without storing tickets', async () => {
  const shop = user()
  const uid = authenticate('Bearer ' + shop).uid
  const selected = await firstDish(shop)
  await result(shop, 'cart/items', { dish_id: selected.id })
  const request = (path: string, body: unknown, key: string, token = shop) =>
    fetch(base + '/api/' + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    })
  const issued = await request('orders/preview', {}, 'preview-test-key')
  assert.equal(issued.status, 200)
  const { confirmation_id } = await issued.json()
  const repeated = await request('orders/preview', {}, 'preview-test-key')
  assert.equal((await repeated.json()).error.code, 'PREVIEW_ALREADY_ISSUED')
  const placementKey = 'placement-test-key'
  const placement = await Promise.all(
    Array.from({ length: 3 }, () => request('orders', { confirmation_id }, placementKey)),
  )
  assert.ok(placement.every((response) => response.ok))
  const placed = await Promise.all(placement.map((response) => response.json()))
  assert.equal(new Set(placed.map((order) => order.order_id)).size, 1)
  assert.equal(
    one<{ count: number }>('SELECT COUNT(*) count FROM orders WHERE uid=?', uid)!.count,
    1,
  )
  const c = await client(shop, '/mcp', { 'Idempotency-Key': placementKey })
  try {
    assert.equal(
      payload(await c.callTool({ name: 'place_order', arguments: { confirmation_id } })).order_id,
      placed[0].order_id,
    )
  } finally {
    await c.close()
  }
  const changed = await request('orders', { confirmation_id: 'x'.repeat(40) }, placementKey)
  assert.equal((await changed.json()).error.code, 'IDEMPOTENCY_CONFLICT')
  assert.equal((await request('orders', { confirmation_id }, placementKey, user())).status, 409)
  const cancelling = await client(shop, '/mcp', { 'Idempotency-Key': 'cancellation-test-key' })
  try {
    const args = { order_id: placed[0].order_id }
    assert.equal(
      payload(await cancelling.callTool({ name: 'cancel_order', arguments: args })).status,
      'CANCELLED',
    )
    const retried = await request('orders/cancel', args, 'cancellation-test-key')
    assert.equal((await retried.json()).status, 'CANCELLED')
    const stored = one<{ n: number }>(
      "SELECT COUNT(*) n FROM mutation_receipts WHERE uid=? AND (instr(response,?)>0 OR instr(response,'confirmation_id')>0)",
      uid,
      confirmation_id,
    )
    assert.equal(stored!.n, 0)
  } finally {
    await cancelling.close()
  }
})

test('operator inventory retries do not repeat audit writes or bypass restaurant authorization', async () => {
  const operator = user()
  const uid = authenticate('Bearer ' + operator).uid
  const d = await firstDish(operator)
  run('INSERT INTO restaurant_operators VALUES(?,?)', uid, d.restaurant_id)
  const edit = (token: string, units: number) =>
    fetch(base + '/api/operations/' + d.restaurant_id + '/menu/' + d.id + '/stock', {
      method: 'PUT',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        'Idempotency-Key': 'inventory-test-key',
      },
      body: JSON.stringify({ enabled: true, units }),
    })
  assert.deepEqual(
    (await Promise.all([edit(operator, 7), edit(operator, 7)])).map((r) => r.status),
    [200, 200],
  )
  assert.equal((await edit(operator, 8)).status, 409)
  assert.equal((await edit(user(), 7)).status, 403)
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) n FROM ops_events WHERE uid=? AND action='inventory set'",
      uid,
    )!.n,
    1,
  )
  assert.equal(one<{ units: number }>('SELECT units FROM inventory WHERE did=?', d.id)!.units, 7)
})

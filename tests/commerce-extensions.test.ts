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
const { run } = await import('../server/db.ts')
const { authenticate, evaluation } = await import('../server/auth.ts')
const { transition } = await import('../server/commerce.ts')
const { setRestaurantSimulation } = await import('../server/simulation-events.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const user = () => evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1800 }).token
const client = async (token: string, path: string) => {
  const c = new Client({ name: 'commerce-test', version: '1.0.0' })
  await c.connect(
    new StreamableHTTPClientTransport(new URL(path, base), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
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
    assert.ok((await full.getPrompt({ name: 'suitable_meal' })).messages.length)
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

    const current = await full.readResource({ uri: 'twiggy://account/cart' })
    assert.equal(resourceJson(current).total, 2 * d.price)
    const protectedCart = await guest.readResource({ uri: 'twiggy://account/cart' })
    assert.equal(resourceJson(protectedCart).total, 0)
    const remove = await full.callTool({ name: 'remove_from_cart', arguments: { dish_id: d.id } })
    assert.equal(payload(remove).total, 0)
    const o = await order(token, d.id)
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

import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test, after } from 'node:test'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { connect } = await import('../server/mcp.ts')
const { evaluation } = await import('../server/auth.ts')
const { run } = await import('../server/db.ts')
const { foodIndex } = await import('../server/retrieval-index.ts')
const { interpret } = await import('../server/intent.ts')
const { say, request } = await import('../bench/evaluate.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
after(async () => {
  server.closeAllConnections()
  server.close()
  await foodIndex.close()
})
type Result = {
  count: number
  dishes: { id: string; name: string; restaurant_id: string; price: number }[]
  restaurants: { id: string; matches: number }[]
}
async function both(city: string, query: string, extra: Record<string, unknown> = {}) {
  const { token } = evaluation({ city, diet: 'nonveg', budget: 2000, allergens: [] })
  const input = { query, ...extra }
  const client = await connect(base, token)
  try {
    const rest = await fetch(base + '/api/restaurants/search', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    assert.equal(rest.status, 200)
    const body = (await rest.json()) as Result
    const mcp = await client.callTool({ name: 'search_restaurants', arguments: input })
    assert.ok(!mcp.isError)
    assert.deepEqual(
      (mcp.structuredContent as Result).dishes.map((d) => d.id),
      body.dishes.map((d) => d.id),
    )
    assert.equal((mcp.structuredContent as Result).count, body.count)
    assert.equal(
      body.restaurants.reduce((n, r) => n + r.matches, 0),
      body.count,
    )
    return body
  } finally {
    await client.close()
  }
}
test('exact unavailable compound dishes and numbered restaurant names never silently become loose alternatives via HTTP or MCP', async () => {
  for (const [city, query] of [
    ['Pune', 'paneer biryani'],
    ['Delhi', 'chicken biryani'],
    ['Pune', 'chicken biryani'],
    ['Bengaluru', 'Spice House 7'],
    ['Hyderabad', 'Spice House 6'],
    ['Hyderabad', 'Spice House 7'],
    ['Pune', 'R004'],
    ['Bengaluru', 'D9999'],
  ]) {
    const body = await both(city, query)
    assert.equal(body.count, 0, city + ' ' + query)
    assert.deepEqual(body.restaurants, [])
    assert.deepEqual(body.dishes, [])
  }
})
test('named matches persist for aliases, exact IDs and live outlets while price, inventory and diet still remove them', async () => {
  const present = await both('Hyderabad', 'chicken biryani')
  assert.ok(present.count > 0)
  assert.ok(present.dishes.every((d) => /chicken biryani/i.test(d.name)))
  const alias = await both('Hyderabad', 'chicken biriyani')
  assert.deepEqual(
    alias.dishes.map((d) => d.id),
    present.dishes.map((d) => d.id),
  )
  assert.equal((await both('Hyderabad', 'chicken biryani', { diet: 'veg' })).count, 0)
  assert.equal((await both('Hyderabad', 'chicken biryani', { max_price: 1 })).count, 0)
  const restaurant = await both('Hyderabad', 'Royal Corner 4')
  assert.ok(restaurant.count > 0)
  assert.ok(restaurant.dishes.every((d) => d.restaurant_id === 'R004'))
  const id = present.dishes[0].id
  assert.deepEqual(
    (await both('Hyderabad', id)).dishes.map((d) => d.id),
    [id],
  )
  run('UPDATE dishes SET available=0 WHERE id=?', id)
  assert.equal((await both('Hyderabad', id)).count, 0)
  const ideas = await both('Bengaluru', 'crispy crepe')
  assert.ok(ideas.dishes.some((d) => /dosa/i.test(d.name)))
})

test('a restaurant word cannot turn an unavailable dish into a menu of false matches', async () => {
  for (const [city, query, restaurant_id] of [
    ['Bengaluru', 'biryani', 'R031'],
    ['Bengaluru', 'biriyani', 'R031'],
    ['Bengaluru', 'बिरयानी', 'R031'],
    ['Delhi', 'dosa', 'R021'],
    ['Delhi', 'தோசை', 'R021'],
  ]) {
    const result = await both(city, query)
    assert.equal(result.count, 0, city + ' ' + query)
    const { token } = evaluation({ city, diet: 'veg', budget: 1200, allergens: [] })
    const client = await connect(base, token)
    try {
      const args = { restaurant_id, query }
      const response = await fetch(base + '/api/menu', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      })
      assert.equal(response.status, 200)
      const menu = await response.json()
      assert.equal(menu.restaurant.id, restaurant_id)
      assert.deepEqual(menu.dishes, [])
      const reply = await client.callTool({ name: 'get_menu', arguments: args })
      assert.ok(!reply.isError)
      assert.equal((reply.structuredContent as Result).count, 0)
    } finally {
      await client.close()
    }
  }
  const venue = await both('Bengaluru', 'Biryani Express 31')
  assert.ok(venue.count && venue.dishes.every((d) => d.restaurant_id === 'R031'))
  const food = await both('Hyderabad', 'biriyani', { diet: 'veg' })
  assert.ok(food.count && food.dishes.every((d) => /biryani/i.test(d.name)))
  const dosa = await both('Bengaluru', 'dosa')
  assert.ok(dosa.count && dosa.dishes.every((d) => /dosa/i.test(d.name)))
})

test('Genie distinguishes a restaurant name from a dish requested at that restaurant', async () => {
  const venue = await interpret('Order from Biryani Express 31', {})
  assert.equal(venue.f.restaurant_id, 'R031')
  assert.equal(venue.f.query, undefined)
  const filter = await interpret('Find dosa from Biryani Express 31', {})
  assert.equal(filter.f.restaurant_id, 'R031')
  assert.equal(filter.f.query, 'dosa')
  assert.equal((await interpret('Order from R0310', {})).named, undefined)
  const { token } = evaluation({ city: 'Bengaluru', diet: 'veg', budget: 1200, allergens: [] })
  const missing = await say(base, token, 'Add biriyani from Biryani Express 31')
  assert.equal(missing.kind, 'refuse', missing.text)
  assert.ok(!missing.trace.some((t) => t.tool === 'add_to_cart'))
  assert.deepEqual((await (await request(base, 'cart', token)).json()).items, [])
  const menu = await say(base, token, 'Show the menu of Biryani Express 31')
  assert.equal(menu.kind, 'results', menu.text)
  assert.ok(menu.dishes?.length && menu.dishes.every((d) => d.restaurant_id === 'R031'))
  const dish = await say(base, token, 'Add Gulab Jamun from Biryani Express 31')
  assert.equal(dish.kind, 'preview', dish.text)
  assert.equal(dish.cart?.items[0].restaurant_id, 'R031')
  assert.match(dish.cart!.items[0].name, /Gulab Jamun/)
  assert.deepEqual(await (await request(base, 'orders', token)).json(), [])
})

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

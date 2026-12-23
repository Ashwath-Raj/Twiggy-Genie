import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const base = new URL(process.argv[2])
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Use the isolated local demo server')
const response = await fetch(new URL('/api/eval/token', base), {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 700 }),
})
assert.ok(response.ok)
const { token } = await response.json()

async function open(path) {
  const client = new Client({ name: 'twiggy-showcase', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(path, base), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  return client
}
const core = await open('/mcp')
const full = await open('/mcp?extensions=all')
try {
  const a = await core.listTools()
  const b = await full.listTools()
  const resources = await full.listResources()
  const prompts = await full.listPrompts()
  const request = await full.callTool({
    name: 'search_restaurants',
    arguments: { query: 'dosa', limit: 3 },
  })
  const found = request.structuredContent?.dishes ?? []
  assert.ok(!request.isError && found.length)
  const quote = await full.callTool({
    name: 'get_delivery_estimate',
    arguments: { dish_id: found[0].id },
  })
  assert.ok(!quote.isError && quote.structuredContent?.minutes)
  const cartResource = await full.readResource({ uri: 'twiggy://account/cart' })
  const cart = JSON.parse(cartResource.contents[0].text)
  console.log(
    JSON.stringify({
      transport: 'Streamable HTTP',
      core: a.tools.map((t) => t.name),
      typedCore: a.tools.filter((t) => t.inputSchema && t.outputSchema).length,
      extensions: b.tools.filter((t) => !a.tools.some((u) => u.name === t.name)).map((t) => t.name),
      resources: resources.resources.map((r) => r.name),
      prompts: prompts.prompts.map((p) => p.title),
      dish: {
        name: found[0].name,
        restaurant: found[0].restaurant,
        price: found[0].price,
        range: quote.structuredContent.window,
      },
      cart: { total: cart.total, items: cart.items.length },
    }),
  )
} finally {
  await Promise.all([core.close(), full.close()])
}

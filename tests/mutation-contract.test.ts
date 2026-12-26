import { browserMutationRoutes } from '../server/browser-mutation-routes.ts'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { evaluation } = await import('../server/auth.ts')

// Classify the registered route, including read operations expressed as POST.
// A new non-GET route or MCP tool must receive an explicit contract here.
const routes = {
  keyed: [
    'POST /api/bench/suites/run',
    'POST /api/bench/replay',
    'POST /api/control/storage/rebuild-catalogue',
    'POST /api/control/experiments',
    'POST /api/discovery/menu/document',
    'POST /api/discovery/image/:mode',
    'POST /api/decide',
    'POST /api/propose',
    'DELETE /api/chat',
    'PUT /api/memory/:key',
    'DELETE /api/memory/:key',
    'DELETE /api/memory/episodes/:id',
    'DELETE /api/memory',
    'POST /api/memory',
    'POST /api/control/rollback',
    'POST /api/control/promote',
    'POST /api/simulation/runs/:id/replay',
    'POST /api/simulation/runs',
    'DELETE /api/simulation/active',
    'DELETE /api/simulation/scenarios/:id',
    'POST /api/simulation/scenarios',
    'POST /api/food-knowledge/imports/:id/review',
    'POST /api/food-knowledge/imports',
    'POST /api/order-policy/reset',
    'DELETE /api/recommendations/feedback/:id',
    'PUT /api/recommendations/feedback',
    'POST /api/cart/items',
    'POST /api/orders/:id/reorder',
    'POST /api/orders',
    'POST /api/orders/cancel',
    'PUT /api/profile',
    'POST /api/catalogue/versions',
    'POST /api/catalogue/versions/:id/actions',
    'PATCH /api/operations/:rid',
    'PUT /api/operations/:rid/schedule',
    'POST /api/operations/:rid/menu',
    'PATCH /api/operations/:rid/menu/:did',
    'PUT /api/operations/:rid/menu/:did/stock',
    'PUT /api/operations/:rid/orders/:oid/delay',
    'POST /api/operations/:rid/orders/:oid',
    'POST /api/plans',
    'DELETE /api/plans/:id',
    'POST /api/plans/:id/reuse',
    'POST /api/plans/:id/substitute',
    'POST /api/plans/:id/prepare',
    'POST /api/reminders/:id/read',
    'PUT /api/reminders/settings',
    'POST /api/reminders',
    'POST /api/reminders/:id',
    'PUT /api/spending/targets',
    'POST /api/shared-groups',
    'POST /api/shared-groups/join',
    'POST /api/shared-groups/:id',
    'POST /api/shared-groups/:id/discard',
    'DELETE /api/discovery/menu-drafts/:id',
    'POST /api/discovery/menu-drafts/:id/publish-prices',
    'PUT /api/discovery/menu-drafts/:id',
  ],
  consentOrRequestProtocol: [
    'POST /api/orders/preview',
    'POST /api/chat',
    'POST /api/chat/requests/:id/resume-reads',
    'POST /api/chat/requests/:id/resume-meal-draft',
    'PATCH /api/chat/requests/:id/tasks/:task',
  ],
  read: [
    'POST /api/orders/recover',
    'POST /api/orders/track',
    'POST /api/delivery/estimate',
    'POST /api/recommendations',
    'POST /api/bench/similar',
    'POST /api/discovery/graph',
    'POST /api/discovery/explore',
    'POST /api/discovery/search',
    'POST /api/restaurants/search',
    'POST /api/menu',
    'POST /api/cart',
    'POST /api/group',
    'POST /api/voice/transcribe',
    'POST /api/voice/speak',
    'POST /api/voice/speak/stream',
  ],
  credentialIssuanceOrRevocation: [
    'POST /api/eval/token',
    'POST /api/register',
    'POST /api/login',
    'POST /api/recovery/reset',
    'POST /api/recovery/code',
    'POST /api/logout',
    'POST /api/invite',
  ],
  ephemeralMediaSession: [
    'POST /api/voice/sessions',
    'PUT /api/voice/sessions/:id/chunks/:sequence',
    'POST /api/voice/sessions/:id/finish',
    'DELETE /api/voice/sessions/:id',
  ],
}

const mcp = {
  keyed: [
    'add_to_cart',
    'place_order',
    'cancel_order',
    'remove_from_cart',
    'update_cart_item',
    'create_group_order',
    'join_group_order',
    'update_user_preferences',
    'generate_meal_plan',
  ],
  consentOrRequestProtocol: ['preview_order'],
  read: [
    'search_restaurants',
    'get_menu',
    'view_cart',
    'track_order',
    'get_group_cart',
    'get_user_preferences',
    'get_order_history',
    'get_recommendations',
    'get_delivery_estimate',
    'get_restaurant_availability',
    'get_order_receipt',
  ],
}

test('every live HTTP write-capable route and MCP tool has an explicit retry classification', async () => {
  const app = makeApp()
  type Layer = { route?: { path: string | string[]; methods: Record<string, boolean> } }
  const registeredRoutes = new Set<string>()
  for (const layer of app.router.stack as Layer[]) {
    if (!layer.route) continue
    for (const path of [layer.route.path].flat()) {
      if (path === '/mcp') continue
      for (const [method, enabled] of Object.entries(layer.route.methods))
        if (enabled && method !== 'get') registeredRoutes.add(method.toUpperCase() + ' ' + path)
    }
  }
  assert.deepEqual([...registeredRoutes].sort(), Object.values(routes).flat().sort())
  assert.ok(browserMutationRoutes.every((route) => routes.keyed.includes(route)))

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const token = evaluation({ city: 'Bengaluru', diet: 'veg', budget: 500, allergens: [] }).token
  const connection = new Client({ name: 'retry-contract', version: '1.0.0' })
  try {
    await connection.connect(
      new StreamableHTTPClientTransport(
        new URL(
          'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/mcp?extensions=all',
        ),
        { requestInit: { headers: { Authorization: 'Bearer ' + token } } },
      ),
    )
    const { tools } = await connection.listTools()
    for (const name of mcp.keyed) {
      const tool = tools.find((t) => t.name === name)!
      assert.equal(tool.inputSchema.type, 'object')
      assert.ok(tool.description?.trim())
      const result = await connection.callTool({ name, arguments: { unknown_field: true } })
      assert.equal(result.isError, true, name)
      assert.ok(result.content && Array.isArray(result.content) && result.content.length > 0)
    }
    assert.match(
      tools.find((t) => t.name === 'place_order')!.description!,
      /explicit user approval/i,
    )
    assert.deepEqual(tools.map(({ name }) => name).sort(), Object.values(mcp).flat().sort())
  } finally {
    await connection.close()
    server.closeAllConnections()
    server.close()
  }
})

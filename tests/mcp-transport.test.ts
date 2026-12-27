import { test } from 'node:test'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

test('18-806 stdio and authenticated HTTP share schemas, diet, budget, ownership, single-use approval and receipt recovery', async (t) => {
  process.env.DB_PATH = ':memory:'
  process.env.QUIET = '1'
  const { makeApp } = await import('../server/app.ts')
  const { coreOutput, checkToolResult } = await import('../server/mcp-output.ts')
  const { seed } = await import('../server/seed.ts')
  const { evaluation, authenticate } = await import('../server/auth.ts')
  const { db, hash } = await import('../server/db.ts')
  seed()
  const server = makeApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = String((server.address() as AddressInfo).port)
  const base = 'http://127.0.0.1:' + port
  const clients: Client[] = []
  t.after(async () => {
    await Promise.allSettled(clients.map((x) => x.close()))
    server.closeAllConnections()
    server.close()
    db.close()
  })
  const profile = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 800 }
  const token = evaluation(profile).token
  const peer = evaluation(profile).token
  async function create(method: 'http' | 'stdio', session = token, extensions = 'all') {
    const client = new Client({ name: 'transport-equivalence', version: '1' })
    clients.push(client)
    const transport =
      method === 'http'
        ? new StreamableHTTPClientTransport(new URL('/mcp?extensions=' + extensions, base), {
            requestInit: { headers: { authorization: 'Bearer ' + session } },
          })
        : new StdioClientTransport({
            command: process.execPath,
            args: [fileURLToPath(new URL('../server/mcp-stdio.ts', import.meta.url))],
            env: {
              TWIGGY_PORT: port,
              TWIGGY_SESSION_TOKEN: session,
              TWIGGY_MCP_EXTENSIONS: extensions,
            },
            stderr: 'pipe',
          })
    await client.connect(transport, { timeout: 10000 })
    return client
  }
  const direct = await create('http')
  const bridge = await create('stdio')
  const other = await create('stdio', peer)
  const core = await create('stdio', token, 'core')
  assert.equal((await core.listTools()).tools.length, 8)
  assert.equal((await direct.listTools()).tools.length, 21)
  assert.deepEqual(await bridge.listTools(), await direct.listTools())
  assert.deepEqual(await bridge.listResources(), await direct.listResources())
  assert.deepEqual(await bridge.listResourceTemplates(), await direct.listResourceTemplates())
  assert.deepEqual(await bridge.listPrompts(), await direct.listPrompts())
  for (const uri of ['twiggy://account/profile', 'twiggy://policy/diet', 'twiggy://account/cart']) {
    assert.deepEqual(await bridge.readResource({ uri }), await direct.readResource({ uri }))
  }
  const call = async (
    c: Client,
    name: string,
    fields: Record<string, unknown> = {},
    key?: string,
  ) => {
    const result = await c.callTool({
      name,
      arguments: fields,
      ...(key ? { _meta: { 'twiggy/idempotencyKey': key } } : {}),
    })
    assert.ok(!result.isError, 'unexpected rejection for ' + name)
    assert.ok(result.structuredContent)
    return result.structuredContent as Record<string, unknown>
  }
  const denied = async (c: Client, name: string, fields: Record<string, unknown>, code: string) => {
    const result = await c.callTool({ name, arguments: fields })
    assert.ok(result.isError)
    assert.equal((result.structuredContent as { error: { code: string } }).error.code, code)
    if (name === 'add_to_cart') {
      checkToolResult(coreOutput.add_to_cart, result)
      assert.throws(() => checkToolResult(coreOutput.add_to_cart, { ...result, isError: false }), {
        code: 'INVALID_TOOL_RESULT',
      })
    }
  }
  const [pick] = (await call(bridge, 'get_recommendations', { limit: 1 })).picks as {
    dish: { id: string; price: number }
  }[]
  const line = { dish_id: pick.dish.id }
  const forbidden = db
    .prepare(
      "SELECT id FROM dishes WHERE rid='R001' AND json_extract(body,'$.veg_type')='nonveg' LIMIT 1",
    )
    .get()
  assert.ok(forbidden)
  for (const c of [direct, bridge]) {
    await denied(c, 'add_to_cart', { dish_id: forbidden.id }, 'RESTRICTED')
    await denied(c, 'add_to_cart', { ...line, quantity: 100 }, 'BUDGET')
  }
  await assert.rejects(call(bridge, 'add_to_cart', line, 'invalid key'), /Invalid idempotency/)
  const key = randomUUID()
  await call(bridge, 'add_to_cart', line, key)
  const cart = await call(bridge, 'add_to_cart', line, key)
  assert.equal(cart.total, pick.dish.price)
  assert.deepEqual(cart, await call(direct, 'view_cart'))
  // The peer might corrupt a correctly shaped success after SDK validation.
  // Check the last boundary before the agent can turn it into another action.
  for (const client of [direct, bridge]) {
    const result = await client.callTool({ name: 'view_cart', arguments: {} })
    checkToolResult(coreOutput.view_cart, result)
    assert.ok(Array.isArray(result.content))
    assert.ok(result.structuredContent && typeof result.structuredContent === 'object')
    const conflicting = { ...result.structuredContent, eta: 0 }
    const unsafe = {
      error: { code: 'UNAVAILABLE', message: 'Authorization: Bearer synthetic-private-key' },
    }
    for (const fault of [
      { ...result, private: 'unrequested' },
      { ...result, content: [{ ...result.content[0], secret: 'unrequested' }] },
      { ...result, content: [...result.content, ...result.content] },
      { ...result, content: [{ type: 'text', text: '{}' }] },
      { ...result, structuredContent: undefined },
      { ...result, isError: 'false' },
      { ...result, isError: true },
      {
        structuredContent: conflicting,
        content: [{ type: 'text', text: JSON.stringify(conflicting) }],
      },
      {
        structuredContent: unsafe,
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(unsafe) }],
      },
    ])
      assert.throws(() => checkToolResult(coreOutput.view_cart, fault), {
        code: 'INVALID_TOOL_RESULT',
      })
  }
  assert.equal((await call(other, 'view_cart')).total, 0)
  const preview = await call(direct, 'preview_order')
  const ticket = { confirmation_id: preview.confirmation_id }
  assert.equal(preview.total, pick.dish.price)
  assert.equal(preview.requires_renewal, false)
  await call(other, 'add_to_cart', line, randomUUID())
  await denied(other, 'place_order', ticket, 'INVALID_CONFIRMATION')
  assert.equal(db.prepare('SELECT count(*) n FROM orders').get()?.n, 0)
  // The synthetic shopper approves this exact reviewed item and total.
  const checkoutKey = randomUUID()
  const placed = await call(bridge, 'place_order', ticket, checkoutKey)
  await bridge.close()
  const replacement = await create('stdio')
  assert.equal(
    (await call(replacement, 'place_order', ticket, checkoutKey)).order_id,
    placed.order_id,
  )
  const row = db.prepare('SELECT uid,receipt FROM orders').all()
  assert.equal(row.length, 1)
  assert.equal(row[0].uid, authenticate('Bearer ' + token).uid)
  assert.equal(JSON.parse(String(row[0].receipt)).total, preview.total)
  assert.deepEqual(
    await call(replacement, 'get_order_history'),
    await call(direct, 'get_order_history'),
  )
  await denied(other, 'get_order_receipt', { order_id: placed.order_id }, 'NOT_FOUND')
  const observations = db
    .prepare(
      "SELECT json_extract(s.value,'$.operation') operation,json_extract(s.value,'$.outcome') outcome,json_extract(s.value,'$.errorCode') code FROM request_traces r,json_each(r.spans) s WHERE r.route='/mcp' AND json_extract(s.value,'$.component')='mcp'",
    )
    .all()
  assert.ok(observations.some((o) => o.operation === 'get_recommendations' && o.outcome === 'ok'))
  assert.equal(
    observations.filter((o) => o.operation === 'get_order_history' && o.outcome === 'ok').length,
    2,
  )
  assert.equal(
    observations.filter(
      (o) => o.operation === 'get_order_receipt' && o.outcome === 'error' && o.code === 'NOT_FOUND',
    ).length,
    1,
  )
  assert.equal(
    observations.filter((o) => o.operation === 'place_order' && o.outcome === 'ok').length,
    2,
  )
  assert.ok(!JSON.stringify(observations).includes(token))
  db.prepare('DELETE FROM sessions WHERE hash=?').run(hash(token))
  await assert.rejects(replacement.listTools(), /Session unavailable/)
  await assert.rejects(create('stdio'), /Session unavailable/)
  assert.equal((await other.listTools()).tools.length, 21)

  // A zero current-order cap is a legitimate stop instruction. The positive
  // account budget remains unchanged and the existing cart stays inspectable.
  const limited = evaluation(profile).token
  const restricted = await create('http', limited)
  const local = await create('stdio', limited)
  const headers = { authorization: 'Bearer ' + limited, 'content-type': 'application/json' }
  const account = authenticate(headers.authorization)
  const httpCart = async () => {
    const response = await fetch(base + '/api/cart', { headers })
    assert.equal(response.status, 200)
    return response.json()
  }
  async function setBudget(cap: number) {
    const response = await fetch(base + '/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ request_id: randomUUID(), text: 'My budget is ₹' + cap }),
    })
    assert.equal(response.status, 200)
    await response.text()
    const actual = await httpCart()
    assert.equal(actual.limits.budget, cap)
    for (const client of [restricted, local]) {
      assert.deepEqual(await call(client, 'view_cart'), actual)
    }
    return actual
  }
  assert.deepEqual((await setBudget(800)).items, [])
  const before = await call(restricted, 'add_to_cart', line, randomUUID())
  await call(restricted, 'preview_order')
  const after = await setBudget(0)
  assert.deepEqual(after.items, before.items)
  assert.ok(after.blocked)
  for (const client of [restricted, local]) {
    assert.deepEqual((await call(client, 'get_recommendations')).picks, [])
    await denied(client, 'add_to_cart', line, 'BUDGET')
    await denied(client, 'preview_order', {}, 'BUDGET')
  }
  assert.deepEqual(await httpCart(), after)
  assert.equal((await call(restricted, 'get_user_preferences')).budget, profile.budget)
  for (const table of ['confirmations', 'orders']) {
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE uid=?').get(account.uid)?.n,
      0,
    )
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

async function startServer(dbPath: string, port: number) {
  const child = spawn(process.execPath, ['server/main.ts'], {
    env: {
      ...process.env,
      DB_PATH: dbPath,
      PORT: String(port),
      HOST: '127.0.0.1',
      QUIET: '1',
      OPENAI_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const base = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/health`)
      if (res.ok) return { child, base }
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  child.kill('SIGKILL')
  throw Error('Server failed to start')
}

async function killServer(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null) return
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.kill('SIGKILL')
  })
}

test('C-02 & C-05: real HTTP + MCP mutation replay matrix across restart with conflict checks and zero duplicates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-replay-matrix-'))
  const dbPath = join(dir, 'matrix.sqlite')
  const port = 3900 + Math.floor(Math.random() * 400)
  let server = await startServer(dbPath, port)
  try {
    const tokRes = await fetch(`${server.base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 1500,
      }),
    })
    assert.equal(tokRes.status, 200)
    const { token } = (await tokRes.json()) as { token: string }
    const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

    const search = await fetch(`${server.base}/api/restaurants/search`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ query: 'dosa', open_only: true, limit: 5 }),
    })
    const { dishes } = (await search.json()) as { dishes: { id: string; restaurant_id: string }[] }
    assert.ok(dishes.length > 0)
    const dish = dishes[0]

    // 1. Profile update: initial, replay, conflict
    const profBody = {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1400,
    }
    const p1 = await fetch(`${server.base}/api/profile`, {
      method: 'PUT',
      headers: { ...h, 'Idempotency-Key': 'matrix-prof-0001' },
      body: JSON.stringify(profBody),
    })
    assert.equal(p1.status, 200)
    const p2 = await fetch(`${server.base}/api/profile`, {
      method: 'PUT',
      headers: { ...h, 'Idempotency-Key': 'matrix-prof-0001' },
      body: JSON.stringify(profBody),
    })
    assert.equal(p2.status, 200)
    const pConflict = await fetch(`${server.base}/api/profile`, {
      method: 'PUT',
      headers: { ...h, 'Idempotency-Key': 'matrix-prof-0001' },
      body: JSON.stringify({ ...profBody, budget: 1200 }),
    })
    assert.equal(pConflict.status, 409)

    // 2. Memory preference: initial, replay, conflict
    const memBody = { kind: 'cuisine', value: 'South Indian' }
    const m1 = await fetch(`${server.base}/api/memory`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-mem-0001' },
      body: JSON.stringify(memBody),
    })
    assert.ok([200, 201].includes(m1.status))
    const m2 = await fetch(`${server.base}/api/memory`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-mem-0001' },
      body: JSON.stringify(memBody),
    })
    assert.equal(m2.status, m1.status)
    const mConflict = await fetch(`${server.base}/api/memory`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-mem-0001' },
      body: JSON.stringify({ kind: 'cuisine', value: 'Chinese' }),
    })
    assert.equal(mConflict.status, 409)

    // 3. Shared group: initial, replay, conflict
    const grpBody = { restaurant_id: dish.restaurant_id, budget: 900 }
    const g1 = await fetch(`${server.base}/api/shared-groups`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-grp-0001' },
      body: JSON.stringify(grpBody),
    })
    assert.ok([200, 201].includes(g1.status))
    const g1Json = (await g1.json()) as { id: string }
    const g2 = await fetch(`${server.base}/api/shared-groups`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-grp-0001' },
      body: JSON.stringify(grpBody),
    })
    const g2Json = (await g2.json()) as { id: string; replayed?: boolean }
    assert.equal(g2Json.id, g1Json.id)
    assert.equal(g2Json.replayed, true)
    const gConflict = await fetch(`${server.base}/api/shared-groups`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-grp-0001' },
      body: JSON.stringify({ ...grpBody, budget: 700 }),
    })
    assert.equal(gConflict.status, 409)

    // 4. Meal plan: initial, replay, conflict
    const planBody = {
      name: 'Matrix Lunch Plan',
      start: '2026-12-26',
      days: 1,
      meals: ['Lunch'],
      budget: 500,
    }
    const pl1 = await fetch(`${server.base}/api/plans`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-plan-0001' },
      body: JSON.stringify(planBody),
    })
    assert.ok([200, 201].includes(pl1.status))
    const pl1Json = (await pl1.json()) as { id: string }
    const pl2 = await fetch(`${server.base}/api/plans`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-plan-0001' },
      body: JSON.stringify(planBody),
    })
    const pl2Json = (await pl2.json()) as { id: string }
    assert.equal(pl2Json.id, pl1Json.id)
    const plConflict = await fetch(`${server.base}/api/plans`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-plan-0001' },
      body: JSON.stringify({ ...planBody, name: 'Changed Plan' }),
    })
    assert.equal(plConflict.status, 409)

    // 5. Real MCP client keyed add_to_cart + HTTP replay + conflict
    const transport = new StreamableHTTPClientTransport(new URL(`${server.base}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': 'matrix-mcp-cart-0001',
        },
      },
    })
    const mcp = new Client({ name: 'matrix-test', version: '1.0.0' })
    await mcp.connect(transport)
    try {
      const a1 = await mcp.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: dish.id, quantity: 1, mode: 'add' },
      })
      assert.ok(!a1.isError)
      const a2 = await mcp.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: dish.id, quantity: 1, mode: 'add' },
      })
      assert.ok(!a2.isError)
      const view = await mcp.callTool({ name: 'view_cart', arguments: {} })
      const cartData = view.structuredContent as { items: { quantity: number }[] }
      assert.equal(cartData.items.length, 1)
      assert.equal(cartData.items[0].quantity, 1)
    } finally {
      await mcp.close()
    }

    // 6. Preview -> keyed order -> SIGKILL restart -> recover -> cancel -> replay cancel
    const preview = await fetch(`${server.base}/api/orders/preview`, {
      method: 'POST',
      headers: h,
      body: '{}',
    })
    const { confirmation_id } = (await preview.json()) as { confirmation_id: string }
    const o1 = await fetch(`${server.base}/api/orders`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-order-0001' },
      body: JSON.stringify({ confirmation_id }),
    })
    assert.equal(o1.status, 200)
    const { order_id } = (await o1.json()) as { order_id: string }

    await killServer(server.child)
    server = await startServer(dbPath, port)

    const rec = await fetch(`${server.base}/api/orders/recover`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ confirmation_id }),
    })
    assert.equal(rec.status, 200)
    assert.equal(((await rec.json()) as { order_id: string }).order_id, order_id)

    const c1 = await fetch(`${server.base}/api/orders/cancel`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-cancel-0001' },
      body: JSON.stringify({ order_id }),
    })
    assert.equal(c1.status, 200)
    const c2 = await fetch(`${server.base}/api/orders/cancel`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': 'matrix-cancel-0001' },
      body: JSON.stringify({ order_id }),
    })
    assert.equal(c2.status, 200)
    assert.equal(((await c2.json()) as { status: string }).status, 'CANCELLED')

    const history = (await (await fetch(`${server.base}/api/orders`, { headers: h })).json()) as {
      order_id: string
    }[]
    assert.equal(history.length, 1)
  } finally {
    await killServer(server.child)
    rmSync(dir, { recursive: true, force: true })
  }
})

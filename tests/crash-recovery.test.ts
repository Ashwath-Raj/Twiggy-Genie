import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
  throw Error('Server failed to become ready')
}

async function killServer(child: ReturnType<typeof spawn>) {
  if (child.exitCode !== null) return
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.kill('SIGKILL')
  })
}

test('Workstream B: real SIGKILL crash-and-restart preserves keyed cart edits and order receipts with zero duplicates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-crash-'))
  const dbPath = join(dir, 'crash.sqlite')
  const port = 3456 + Math.floor(Math.random() * 400)
  let server = await startServer(dbPath, port)
  try {
    const tokenRes = await fetch(`${server.base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 900,
      }),
    })
    assert.equal(tokenRes.status, 200)
    const { token } = (await tokenRes.json()) as { token: string }
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }

    const searchRes = await fetch(`${server.base}/api/restaurants/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: 'dosa', open_only: true, limit: 5 }),
    })
    assert.equal(searchRes.status, 200)
    const { dishes } = (await searchRes.json()) as { dishes: { id: string }[] }
    assert.ok(dishes.length > 0)
    const dishId = dishes[0].id

    // 1. Keyed cart mutation
    const cartKey = 'crash-cart-key-0001'
    const addRes = await fetch(`${server.base}/api/cart/items`, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': cartKey },
      body: JSON.stringify({ dish_id: dishId, quantity: 1, mode: 'add' }),
    })
    assert.equal(addRes.status, 200)

    // Kill process immediately after commit
    await killServer(server.child)

    // 2. Restart against the exact same SQLite database
    server = await startServer(dbPath, port)

    // Replay the exact same cart key -> must NOT increment quantity to 2
    const replayRes = await fetch(`${server.base}/api/cart/items`, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': cartKey },
      body: JSON.stringify({ dish_id: dishId, quantity: 1, mode: 'add' }),
    })
    assert.equal(replayRes.status, 200)
    assert.equal(replayRes.headers.get('idempotency-replayed'), 'true')
    const cartAfter = (await replayRes.json()) as { items: { dish_id: string; quantity: number }[] }
    assert.equal(cartAfter.items.length, 1)
    assert.equal(cartAfter.items[0].quantity, 1)

    // 3. Preview + keyed checkout + SIGKILL + restart + recover receipt
    const previewRes = await fetch(`${server.base}/api/orders/preview`, {
      method: 'POST',
      headers,
      body: '{}',
    })
    assert.equal(previewRes.status, 200)
    const { confirmation_id } = (await previewRes.json()) as { confirmation_id: string }

    const orderIdempotency = 'crash-order-0001'
    const placeRes = await fetch(`${server.base}/api/orders`, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': orderIdempotency },
      body: JSON.stringify({ confirmation_id }),
    })
    assert.equal(placeRes.status, 200)
    const placed = (await placeRes.json()) as { order_id: string }

    await killServer(server.child)
    server = await startServer(dbPath, port)

    const recoverRes = await fetch(`${server.base}/api/orders/recover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmation_id }),
    })
    assert.equal(recoverRes.status, 200)
    const recovered = (await recoverRes.json()) as { order_id: string }
    assert.equal(recovered.order_id, placed.order_id)

    const historyRes = await fetch(`${server.base}/api/orders`, { headers })
    assert.equal(historyRes.status, 200)
    const orders = (await historyRes.json()) as { order_id: string }[]
    assert.equal(orders.length, 1)
  } finally {
    await killServer(server.child)
    rmSync(dir, { recursive: true, force: true })
  }
})

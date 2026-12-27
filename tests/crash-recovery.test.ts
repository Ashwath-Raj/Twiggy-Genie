import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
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

test('shopper revisions survive SIGKILL, concurrent resume, policy changes and a second restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shopper-restart-'))
  const dbPath = join(dir, 'recovery.db')
  const port = 4310 + Math.floor(Math.random() * 300)
  let server: Awaited<ReturnType<typeof startServer>> | undefined
  try {
    const { token, ids } = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
import {seed} from './server/seed.ts'
import {evaluation,authenticate} from './server/auth.ts'
import {claimAgentRequest,createRequestTasks,recordAgentRecoveryPolicy,interruptAgentRequest} from './server/runtime/agent-requests.ts'
seed()
const {token}=evaluation({city:'Bengaluru',diet:'veg',allergens:[],budget:900})
const {uid,session}=authenticate('Bearer '+token)
const ids=[crypto.randomUUID(),crypto.randomUUID()]
for(const id of ids){
 claimAgentRequest(uid,session,id,'Find dosa')
 createRequestTasks(uid,id,[{id:1,specialist:'conversation',text:'Find dosa'}])
 recordAgentRecoveryPolicy(uid,id)
 interruptAgentRequest(uid,id)
}
process.stdout.write(JSON.stringify({ids,token}))
`,
        ],
        { env: { ...process.env, DB_PATH: dbPath, QUIET: '1' } },
      ).toString(),
    )
    server = await startServer(dbPath, port)
    const route = (id: string) => 'chat/requests/' + id
    const call = (path: string, method = 'GET', body?: object) =>
      fetch(server!.base + '/api/' + path, {
        method,
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    const edit = (id: string) =>
      call(route(id) + '/tasks/1', 'PATCH', { revision: 0, text: 'मुझे डोसा दिखाओ' })
    const resume = (id: string) => call(route(id) + '/resume-reads', 'POST', {})
    assert.deepEqual(
      (await Promise.all([edit(ids[0]), edit(ids[0])])).map((x) => x.status).sort(),
      [200, 409],
    )
    assert.equal((await edit(ids[1])).status, 200)
    await killServer(server.child)
    server = await startServer(dbPath, port)
    const pending = await (await call(route(ids[0]))).json()
    assert.equal(pending.tasks[0].status, 'pending')
    assert.equal(pending.tasks[0].revision, 1)
    const [a, b] = await Promise.all([resume(ids[0]), resume(ids[0])])
    const saved = (await a.json()).tasks
    assert.equal(saved[0].status, 'recovered')
    assert.match(saved[0].outcome.text, /मिले विकल्प: .*dosa/i)
    assert.deepEqual((await b.json()).tasks, saved)
    assert.equal(
      (
        await call('profile', 'PUT', {
          city: 'Bengaluru',
          budget: 400,
          allergens: ['peanut'],
          diet: 'veg',
        })
      ).status,
      200,
    )
    await killServer(server.child)
    server = await startServer(dbPath, port)
    assert.equal((await (await resume(ids[1])).json()).error.code, 'STALE_POLICY')
    assert.deepEqual((await (await call(route(ids[0]))).json()).tasks, saved)
    assert.deepEqual((await (await call('cart', 'POST', {})).json()).items, [])
    for (const path of ['orders', 'plans']) assert.deepEqual(await (await call(path)).json(), [])
  } finally {
    if (server && server.child.signalCode === null) await killServer(server.child)
    rmSync(dir, { recursive: true, force: true })
  }
})

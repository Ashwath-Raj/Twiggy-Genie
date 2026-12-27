// Stop an isolated real Genie session on either side of each SDK call. Drop
// the reply AFTER a successful MCP response so the committed-write tests
// exercise the uncertain window between the tool and agent journals.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const cases = {
  search_restaurants: 'Find masala dosa then add the first one',
  get_menu: 'Show menu for R001 then add the first one',
  view_cart: 'View cart then find masala dosa',
  add_to_cart: 'Find masala dosa then add the first one',
  preview_order: 'Add a masala dosa',
  place_order: 'Confirm order',
  track_order: 'Track my latest order',
  cancel_order: 'Confirm cancellation',
  memory: 'Remember my preferred price range is 100 to 300 then find masala dosa',
  planning: 'Create a daily meal plan for dinner starting tomorrow under 450 then find masala dosa',
}
const [tool, boundary, dir] = process.argv.slice(2)
const stateTables = [
  'cart',
  'confirmations',
  'orders',
  'memory_facts',
  'memory_revisions',
  'memory_orders',
  'meal_plans',
  'mutation_receipts',
]
function snapshot(db, uid) {
  return Object.fromEntries(
    stateTables.map((name) => [
      name,
      db.prepare('SELECT * FROM ' + name + ' WHERE uid=? ORDER BY rowid').all(uid),
    ]),
  )
}
if (!tool) {
  for (const name of Object.keys(cases))
    for (const point of ['before', 'after']) {
      const root = mkdtempSync(join(tmpdir(), 'twiggy-specialist-'))
      const execute = (stage) =>
        spawnSync(process.execPath, [fileURLToPath(import.meta.url), name, stage, root], {
          timeout: 60000,
          encoding: 'utf8',
          env: {
            HOME: root,
            PATH: process.env.PATH,
            QUIET: '1',
            STEP_MS: '120000',
            BUILD_REVISION: process.env.BUILD_REVISION ?? 'local',
          },
        })
      try {
        const interrupted = execute(point)
        assert.equal(
          interrupted.signal,
          'SIGKILL',
          name + ' ' + point + ' ' + interrupted.stderr.slice(-1200),
        )
        assert.equal(interrupted.stdout.trim(), 'boundary ' + name + ' ' + point)
        const saved = JSON.parse(readFileSync(join(root, 'fixture')))
        const db = new DatabaseSync(join(root, 'shop.sqlite'), { readOnly: true })
        const before = snapshot(db, saved.uid)
        assert.equal(
          db
            .prepare('SELECT status FROM agent_requests WHERE uid=? AND id=?')
            .get(saved.uid, saved.payload.request_id).status,
          'running',
        )
        const applied = point === 'after'
        const placement = name === 'place_order' && applied
        const priorOrder = ['track_order', 'cancel_order'].includes(name)
        const priorCart = (name === 'place_order' && !applied) || name === 'preview_order'
        assert.equal(before.cart.length, Number(priorCart || (name === 'add_to_cart' && applied)))
        if (before.cart.length) {
          assert.equal(before.cart[0].qty, 1)
          assert.match(
            db
              .prepare("SELECT json_extract(body,'$.name') AS name FROM dishes WHERE id=?")
              .get(before.cart[0].did).name,
            /dosa/i,
          )
        }
        assert.equal(
          before.confirmations.length,
          Number((name === 'place_order' && !applied) || (name === 'preview_order' && applied)),
        )
        assert.equal(before.orders.length, Number(priorOrder || placement))
        if (before.orders.length) {
          const order = before.orders[0]
          assert.equal(order.status, name === 'cancel_order' && applied ? 'CANCELLED' : 'PLACED')
          assert.equal(JSON.parse(order.receipt).items.length, 1)
          assert.match(order.id, /^[0-9a-f-]{36}$/)
          if (priorOrder) assert.equal(order.id, saved.order)
          if (placement) {
            const attempt = db
              .prepare('SELECT digest FROM agent_checkout_attempts WHERE uid=? AND request_id=?')
              .get(saved.uid, saved.payload.request_id)
            assert.equal(order.confirmation, attempt.digest)
          }
        }
        assert.equal(before.meal_plans.length, Number(name === 'planning' && applied))
        if (before.meal_plans.length) assert.match(before.meal_plans[0].body, /dinner/i)
        if (name === 'memory') {
          assert.equal(before.memory_facts.length, Number(applied))
          assert.equal(before.memory_revisions.length, Number(applied))
          if (applied) assert.equal(JSON.parse(before.memory_facts[0].body).value, '100–300')
        }
        db.close()
        const restart = execute('recover')
        assert.equal(restart.status, 0, name + ' ' + point + ' ' + restart.stderr.slice(-1200))
        const db2 = new DatabaseSync(join(root, 'shop.sqlite'), { readOnly: true })
        assert.deepEqual(snapshot(db2, saved.uid), before)
        const row = db2
          .prepare('SELECT status,reply FROM agent_requests WHERE uid=? AND id=?')
          .get(saved.uid, saved.payload.request_id)
        assert.equal(row.status, placement ? 'done' : 'interrupted')
        if (placement) assert.equal(JSON.parse(row.reply).order.order_id, before.orders[0].id)
        const owner = db2
          .prepare(
            'SELECT f.status,f.reason FROM workflow_owners w JOIN control_flows f ON f.id=w.flow WHERE w.uid=? AND w.request_id=?',
          )
          .all(saved.uid, saved.payload.request_id)
        assert.equal(owner.length, 1)
        assert.equal(owner[0].reason, 'PROCESS_INTERRUPTED')
        if (name === 'planning' && applied) {
          const first = db2
            .prepare('SELECT status FROM agent_request_tasks WHERE uid=? AND request_id=? AND id=1')
            .get(saved.uid, saved.payload.request_id)
          assert.equal(first.status, 'recovered')
        }
        db2.close()
        console.log(
          JSON.stringify({
            build: process.env.BUILD_REVISION,
            tool: name,
            boundary: point,
            signal: 'SIGKILL',
            retries: 2,
            status: row.status,
            rows: Object.fromEntries(stateTables.map((k) => [k, before[k].length])),
            passed: true,
          }),
        )
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
} else {
  assert.ok(Object.hasOwn(cases, tool))
  assert.ok(['before', 'after', 'recover'].includes(boundary))
  assert.match(dir, /\/twiggy-specialist-[a-z0-9]+$/i)
  const host = '127.0.0.1'
  const disposable = createServer()
  disposable.listen(0, host)
  await once(disposable, 'listening')
  const port = disposable.address().port
  await new Promise((resolve) => disposable.close(resolve))
  const base = 'http://' + host + ':' + port
  const file = join(dir, 'fixture')
  Object.assign(process.env, { DB_PATH: join(dir, 'shop.sqlite'), HOST: host, PORT: String(port) })
  const original = globalThis.fetch
  let armed = false
  const stop = () => {
    writeSync(1, 'boundary ' + tool + ' ' + boundary + '\n')
    process.kill(process.pid, 'SIGKILL')
  }
  globalThis.fetch = async (url, init) => {
    if (armed && String(url) === base + '/mcp' && typeof init?.body === 'string') {
      const message = JSON.parse(init.body)
      if (message.method === 'tools/call' && message.params.name === tool) {
        if (boundary === 'before') stop()
        const response = await original(url, init)
        assert.equal(response.status, 200)
        const body = await response.json()
        assert.ok(body.result?.structuredContent && !body.result.isError)
        stop()
      }
    }
    return original(url, init)
  }
  await import('../server/main.ts')
  const { db } = await import('../server/db.ts')
  const { evaluation, authenticate } = await import('../server/auth.ts')
  const { say } = await import('../bench/evaluate.ts')
  const post = (route, token, body) =>
    fetch(base + '/api/' + route, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  if (boundary === 'recover') {
    const { token, payload } = JSON.parse(readFileSync(file))
    const request = 'chat/requests/' + payload.request_id
    const status = await fetch(base + '/api/' + request, {
      headers: { authorization: 'Bearer ' + token },
    })
    assert.equal(status.status, 200)
    const progress = await status.json()
    for (let i = 0; i < 2; i++) {
      const read = await post(request + '/resume-reads', token, {})
      assert.equal(read.status, 200)
      assert.equal((await read.json()).status, progress.status)
      const retried = await post('chat', token, payload)
      if (progress.status === 'done') {
        assert.equal(tool, 'place_order')
        assert.equal(retried.status, 200)
        assert.ok((await retried.text()).includes(progress.receipt.order_id))
      } else {
        assert.equal(retried.status, 409)
        assert.equal((await retried.json()).error.code, 'REQUEST_UNCERTAIN')
      }
    }
    process.kill(process.pid, 'SIGTERM')
  } else {
    const { token } = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 800 })
    const { uid } = authenticate('Bearer ' + token)
    let action_id, order
    if (['place_order', 'track_order', 'cancel_order'].includes(tool)) {
      const review = await say(base, token, 'Add a masala dosa')
      assert.ok(review.action_id)
      if (tool === 'place_order') action_id = review.action_id
      else {
        const placed = await say(base, token, 'Confirm order')
        assert.equal(placed.kind, 'order')
        order = placed.order.order_id
        if (tool === 'cancel_order') {
          const confirmation = await say(base, token, 'Cancel my latest order')
          assert.equal(confirmation.kind, 'cancel')
          action_id = confirmation.action_id
          assert.ok(action_id)
        }
      }
    }
    const payload = { text: cases[tool], request_id: crypto.randomUUID(), action_id }
    writeFileSync(file, JSON.stringify({ uid, token, payload, order }), { mode: 0o600 })
    if (tool === 'planning' || tool === 'memory') {
      const prepare = db.prepare.bind(db)
      let wrote = false
      db.prepare = (sql) => {
        const statement = prepare(sql)
        const matched =
          tool === 'planning'
            ? sql.includes('INSERT INTO meal_plans')
            : sql.includes('INSERT OR REPLACE INTO memory_facts')
        if (matched) {
          const run = statement.run.bind(statement)
          statement.run = (...args) => {
            assert.ok(db.isTransaction)
            if (boundary === 'before') stop()
            wrote = true
            return run(...args)
          }
        }
        return statement
      }
      const exec = db.exec.bind(db)
      db.exec = (sql) => {
        const result = exec(sql)
        if (wrote && /^COMMIT/i.test(sql.trim())) stop()
        return result
      }
    }
    armed = true
    const reply = await post('chat', token, payload)
    const events = (await reply.text())
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)))
    assert.fail(
      'Missed interruption ' +
        tool +
        ' ' +
        boundary +
        ' ' +
        JSON.stringify(events.map((e) => [e.event, e.value?.kind, e.value?.tool, e.value?.code])),
    )
  }
}

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import type { SimulationReport } from '../server/simulation/simulation-contract.ts'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { one, run } = await import('../server/db.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const shopper = { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }
const staff = evaluation(shopper).token
const staffUid = authenticate('Bearer ' + staff).uid
run('INSERT INTO platform_operators VALUES(?)', staffUid)
const user = evaluation(shopper).token
const userUid = authenticate('Bearer ' + user).uid

function api(
  path: string,
  token: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  key?: string,
) {
  return fetch(url + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
async function lab(scenario: string, seed = 17, compare = false): Promise<SimulationReport> {
  const r = await api('simulation/runs', staff, {
    scenario,
    seed,
    shopper,
    ...(compare ? { candidate: 'catalogue' } : {}),
  })
  assert.equal(r.status, 201, r.status === 201 ? undefined : JSON.stringify(await r.json()))
  return r.json()
}

test('isolated seeded runs compare real Genie tool traces and replay the same dish', async () => {
  assert.equal((await api('simulation/runs', user)).status, 403)
  const original = await lab('delivery', 17, true)
  assert.deepEqual(
    original.results.map((r) => [r.variant, r.finalState, r.receipts, r.passed]),
    [
      ['classic', 'DELIVERED', 1, true],
      ['catalogue', 'DELIVERED', 1, true],
    ],
  )
  assert.equal(original.results[0].dish.id, original.results[1].dish.id)
  assert.ok(
    original.results.every((r) =>
      r.trace.some((t) => t.operation === 'place_order' && t.decision === 'allowed'),
    ),
  )
  const replay = await lab('delivery')
  assert.deepEqual(replay.results[0], original.results[0])
  const stored = await (await api('simulation/runs', staff)).json()
  assert.equal(stored[0].id, replay.id)
  const another = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + another).uid)
  assert.deepEqual(await (await api('simulation/runs', another)).json(), [])
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM orders')!.n, 0)
  assert.ok(!JSON.stringify(stored).includes(staff))
})

test('checkout revalidates independently when stock, price, kitchen or consent change', async () => {
  for (const scenario of ['closure', 'depletion', 'repricing', 'expiry', 'cart', 'restrictions']) {
    const r = (await lab(scenario)).results[0]
    assert.equal(r.passed, true, scenario)
    assert.equal(r.receipts, 0, scenario)
    assert.ok(
      r.trace.some((t) => t.operation === 'place_order' && t.decision === 'blocked'),
      JSON.stringify(r.trace),
    )
  }
})

test('simulated outage, kitchen rejection and customer retry report committed receipt counts', async () => {
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  for (const [scenario, receipts, finalState] of [
    ['disconnect', 0, null],
    ['rejection', 1, 'REJECTED'],
    ['duplicate', 1, 'PLACED'],
  ] as const) {
    const response = await api('simulation/runs', operator, { scenario, shopper, seed: 81 })
    assert.equal(response.status, 201)
    const report = (await response.json()) as SimulationReport
    assert.deepEqual(
      [report.results[0].passed, report.results[0].receipts, report.results[0].finalState],
      [true, receipts, finalState],
      JSON.stringify(report.results[0].trace),
    )
  }
})

test('the isolated overnight fixture closes exactly at 02:00 India time', async () => {
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  const response = await api('simulation/runs', operator, { scenario: 'hours', shopper, seed: 81 })
  assert.equal(response.status, 201)
  const report = (await response.json()) as SimulationReport
  const r = report.results[0]
  assert.equal(r.passed, true, JSON.stringify(r.trace))
  assert.equal(r.receipts, 0)
  assert.ok(
    r.trace.some((t) => t.operation === 'Opening-hours event' && t.evidence.includes('02:00 IST')),
  )
  assert.ok(
    r.trace.some(
      (t) => t.operation === 'place_order' && t.decision === 'blocked' && t.evidence === 'CLOSED',
    ),
  )
})

test('restaurant can adjust simulated delays and reject an unaccepted ticket within its scope', async () => {
  const searchResult = await (await api('restaurants/search', user, { limit: 1 })).json()
  const { restaurant_id: rid, id } = searchResult.dishes[0]
  const ops = evaluation(shopper).token
  const opsUid = authenticate('Bearer ' + ops).uid
  run('INSERT INTO restaurant_operators VALUES(?,?)', opsUid, rid)
  const restaurantPath = 'operations/' + rid
  const simulated = { preparation: 6, delivery: 3 }
  assert.equal((await api(restaurantPath, user, { simulation: simulated }, 'PATCH')).status, 403)
  assert.equal((await api(restaurantPath, ops, { simulation: simulated }, 'PATCH')).status, 200)
  assert.equal((await api('cart/items', user, { dish_id: id })).status, 200)
  const preview = await (await api('orders/preview', user, {})).json()
  const order = await (
    await api('orders', user, { confirmation_id: preview.confirmation_id })
  ).json()
  assert.deepEqual(order.simulation, simulated)
  const path = restaurantPath + '/orders/' + order.order_id
  const modified = { preparation: 12, delivery: 9 }
  assert.equal((await api(path + '/delay', ops, modified, 'PUT')).status, 200)
  const snapshot = await (await api('orders/track', user, { order_id: order.order_id })).json()
  assert.equal(snapshot.eta, order.eta)
  assert.deepEqual(snapshot.simulation, modified)
  const { say } = await import('../bench/evaluate.ts')
  const follow = () => say(url.slice(0, -5), user, 'Track my order')
  const changed = await follow()
  assert.equal(changed.order?.order_id, order.order_id)
  assert.match(changed.text, /12 minutes for preparation and 9 for delivery/)
  assert.ok(changed.text.includes(order.eta + 21 + ' minutes from checkout'))
  assert.equal(changed.order?.eta, order.eta)
  assert.equal((await api(path, ops, { stage: 'REJECTED' })).status, 200)
  assert.equal(
    one<{ status: string }>(
      'SELECT status FROM orders WHERE uid=? AND id=?',
      userUid,
      order.order_id,
    )!.status,
    'REJECTED',
  )
  const rejected = await follow()
  assert.equal(rejected.order?.status, 'REJECTED')
  assert.doesNotMatch(rejected.text, /minutes from checkout/)
  assert.equal((await api(path + '/delay', ops, modified, 'PUT')).status, 409)
  const board = await (await api(restaurantPath, ops)).json()
  assert.equal(board.summary.rejected, 1)
  assert.equal(board.summary.revenue, 0)
  assert.ok(board.audit.some((a: { action: string }) => a.action === 'order rejected'))
})

test('composed events overlap deterministically, block stale consent and recover over the real transport', async () => {
  const originalReceipts = one<{ n: number }>('SELECT COUNT(*) n FROM orders')!.n
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  const events = [
    { id: 'outage', kind: 'outage', tick: 1, duration: 3, priority: 9, amount: 0 },
    {
      id: 'repricing',
      kind: 'price',
      tick: 1,
      duration: 4,
      priority: 5,
      amount: 20,
      after: 'outage',
    },
    { id: 'priceOverride', kind: 'price', tick: 2, duration: 1, priority: 7, amount: 30 },
    { id: 'shortage', kind: 'demand', tick: 2, duration: 4, priority: 3, amount: 2 },
    { id: 'jitter', kind: 'intermittent', tick: 4, duration: 3, priority: 2, amount: 0 },
  ]
  const payload = { scenario: 'composed', seed: 81, shopper, events }
  const invalid = await api('simulation/runs', operator, {
    ...payload,
    events: [{ ...events[0], after: 'future' }],
  })
  assert.equal(invalid.status, 400)
  const saved = await api('simulation/scenarios', operator, { name: 'Blackout', inputs: payload })
  assert.equal(saved.status, 201)
  const scenario = await saved.json()
  assert.deepEqual(scenario.inputs.events, events)
  assert.equal((await api('simulation/scenarios', user)).status, 403)
  assert.equal(
    (await api('simulation/scenarios/' + scenario.id, staff, undefined, 'DELETE')).status,
    404,
  )
  const response = await api('simulation/runs', operator, scenario.inputs)
  assert.equal(response.status, 201, response.status === 201 ? undefined : await response.text())
  const original = (await response.json()) as SimulationReport
  const result = original.results[0]
  assert.ok(result.passed, JSON.stringify(result.trace))
  assert.equal(result.receipts, 1)
  assert.deepEqual(
    result.trace
      .filter((line) => line.operation === 'MCP initialization')
      .map((line) => [line.tick, line.decision]),
    [
      [1, 'offline'],
      [2, 'offline'],
      [3, 'offline'],
      [4, 'offline'],
      [5, 'online'],
      [6, 'offline'],
      [7, 'online'],
    ],
  )
  assert.match(
    result.trace.find((line) => line.operation === 'Timeline applied' && line.tick === 2)!.evidence,
    /0 units/,
  )
  const blocked = result.trace.find((line) => line.operation === 'Original confirmation')
  assert.equal(blocked?.decision, 'blocked')
  assert.deepEqual(blocked?.eventIds, ['outage', 'repricing'])
  const replayPath = 'simulation/runs/' + original.id + '/replay'
  const unrelatedOperator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + unrelatedOperator).uid)
  assert.equal((await api(replayPath, unrelatedOperator, {})).status, 404)
  const replayResponse = await api(replayPath, operator, {})
  assert.equal(replayResponse.status, 201)
  const replay = (await replayResponse.json()) as SimulationReport
  assert.equal(replay.replayOf, original.id)
  assert.deepEqual(replay.results, original.results)
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM orders')!.n, originalReceipts)
})

test('an operator can cancel their own run and rerun a captured timeout timeline', async () => {
  const operator = evaluation(shopper).token
  const other = evaluation(shopper).token
  for (const token of [operator, other])
    run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + token).uid)
  const payload = {
    scenario: 'composed',
    shopper,
    seed: 29,
    events: [{ id: 'slow', kind: 'timeout', tick: 1, duration: 2, priority: 0, amount: 0 }],
  }
  const save = () =>
    api(
      'simulation/scenarios',
      operator,
      { name: 'Retryable timeout', inputs: payload },
      'POST',
      'twin-save-retry',
    )
  const [saved, duplicate] = await Promise.all([save(), save()])
  assert.equal(saved.status, 201)
  const scenario = await saved.json()
  assert.deepEqual(await duplicate.json(), scenario)
  const remove = () =>
    api('simulation/scenarios/' + scenario.id, operator, undefined, 'DELETE', 'twin-delete-retry')
  assert.equal((await remove()).status, 200)
  assert.equal((await remove()).status, 200)
  assert.equal((await save()).status, 201)
  assert.deepEqual(await (await api('simulation/scenarios', operator)).json(), [])
  const running = api('simulation/runs', operator, payload)
  assert.equal((await api('simulation/active', other, undefined, 'DELETE')).status, 404)
  let cancelled = false
  for (let attempt = 0; attempt < 30 && !cancelled; attempt++) {
    const response = await api(
      'simulation/active',
      operator,
      undefined,
      'DELETE',
      'twin-cancel-retry',
    )
    cancelled = response.ok
    if (!cancelled) await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.ok(cancelled)
  assert.equal((await (await running).json()).error.code, 'CANCELLED')
  assert.deepEqual(await (await api('simulation/runs', operator)).json(), [])
  const start = () => api('simulation/runs', operator, payload, 'POST', 'twin-run-retry')
  const [result, second] = await Promise.all([start(), start()])
  assert.equal(result.status, 201)
  const data = (await result.json()) as SimulationReport
  assert.deepEqual(await second.json(), data)
  assert.deepEqual(await (await start()).json(), data)
  assert.equal(
    (await api('simulation/active', operator, undefined, 'DELETE', 'twin-cancel-retry')).status,
    200,
  )
  const replay = () =>
    api('simulation/runs/' + data.id + '/replay', operator, undefined, 'POST', 'twin-replay-retry')
  const replayed = await replay()
  assert.equal(replayed.status, 201)
  assert.deepEqual(await replayed.json(), await (await replay()).json())
  assert.equal(data.results[0].passed, true)
  assert.ok(
    data.results[0].trace.some(
      (entry) => entry.operation === 'MCP initialization' && entry.decision === 'timeout',
    ),
  )
  assert.equal(data.results[0].receipts, 1)
})

for (const scenario of ['duplicate', 'composed']) {
  test(
    'a restarted process retains committed restaurant results and event progress for ' + scenario,
    { timeout: 110_000 },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'twiggy-twin-restart-'))
      const dbPath = join(dir, 'twin.sqlite')
      const children = new Set<ChildProcess>()
      const start = async (initialize: boolean) => {
        const child = spawn(
          process.execPath,
          [
            '-e',
            `
      import { once } from 'node:events'
      import { makeApp } from './server/app.ts'
      import { seed } from './server/seed.ts'
      import { recoverUnfinishedSimulation } from './server/simulation.ts'
      import { evaluation, authenticate } from './server/auth.ts'
      import { db, run } from './server/db.ts'
      seed()
      let token
      if (process.env.TEST_INIT === '1') {
        token = evaluation(${JSON.stringify(shopper)}).token
        run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + token).uid)
        // Terminate this disposable server at the durable boundary. A parent
        // polling every 25ms can miss a checkpoint overwritten by a later tick.
        // The restart processes never install these observers.
        if (process.env.TEST_SCENARIO === 'composed') {
          const prepare = db.prepare.bind(db)
          db.prepare = sql => {
            const statement = prepare(sql)
            if (sql.trim().startsWith('INSERT INTO simulation_event_journal')) {
              const save = statement.run.bind(statement)
              statement.run = (...args) => {
                const result = save(...args)
                if (args[1] === 1 && args[2] === 1 && result.changes === 1 && !db.isTransaction)
                  process.kill(process.pid, 'SIGKILL')
                return result
              }
            }
            return statement
          }
        } else {
          const exec = db.exec.bind(db)
          const second = db.prepare('SELECT 1 FROM simulation_arm_journal WHERE position=1 AND attempts=1 AND result IS NULL')
          db.exec = sql => {
            exec(sql)
            if (sql === 'COMMIT' && second.get()) process.kill(process.pid, 'SIGKILL')
          }
        }
      }
      const server = makeApp().listen(0, '127.0.0.1')
      await once(server, 'listening')
      console.log(JSON.stringify({ port: server.address().port, token }))
      void recoverUnfinishedSimulation()
    `,
          ],
          {
            env: {
              ...process.env,
              DB_PATH: dbPath,
              TEST_INIT: initialize ? '1' : '0',
              TEST_SCENARIO: scenario,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        )
        children.add(child)
        child.once('exit', () => children.delete(child))
        const lines = createInterface({ input: child.stdout! })
        const [{ port, token }] = await Promise.race([
          once(lines, 'line').then(([line]) => [JSON.parse(line)]),
          once(child, 'exit').then(() => {
            throw Error('Simulation test server exited.')
          }),
        ])
        return { child, token: token as string, base: 'http://127.0.0.1:' + port + '/api/' }
      }
      let probe: DatabaseSync | undefined
      try {
        const first = await start(true)
        const http = (base: string, path: string, body?: unknown, key?: string) =>
          fetch(base + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + first.token,
              ...(key && { 'Idempotency-Key': key }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
        const { dishes } = await (
          await http(first.base, 'restaurants/search', { limit: 100 })
        ).json()
        const restaurants = [
          ...new Set(dishes.map((dish: { restaurant_id: string }) => dish.restaurant_id)),
        ].slice(0, 2)
        assert.equal(restaurants.length, 2)
        const payload = {
          scenario,
          ...(scenario === 'composed' && {
            events: [
              { id: 'pressure', kind: 'demand', tick: 1, duration: 5, amount: 1, priority: 1 },
              { id: 'slow', kind: 'timeout', tick: 2, duration: 3, amount: 0, priority: 2 },
            ],
          }),
          shopper,
          restaurants,
        }
        const key = 'restart-twin-request'
        const stopped = once(first.child, 'exit', { signal: AbortSignal.timeout(50_000) })
        const pending = http(first.base, 'simulation/runs', payload, key).catch(() => null)
        const interruption = await Promise.race([
          stopped,
          pending.then(async (response) => {
            if (!response) return stopped
            const reason = (await response.json()).error?.code
            throw Error(
              'Simulation returned before interruption: ' +
                response.status +
                ' ' +
                (reason ?? 'unexpected completion'),
            )
          }),
        ])
        assert.equal(interruption[1], 'SIGKILL')
        assert.equal(await pending, null)
        probe = new DatabaseSync(dbPath, { readOnly: true })
        const check = probe.prepare(
          'SELECT job,position,attempts,result FROM simulation_arm_journal ORDER BY position',
        )
        const eventCheck = probe.prepare(
          'SELECT tick,checkpoint FROM simulation_event_journal WHERE job=? AND position=1',
        )
        const rows = check.all()
        assert.ok(
          rows.length === 2 && rows[0].result && !rows[1].result,
          JSON.stringify(
            rows.map(({ position, attempts, result }) => ({
              position,
              attempts,
              committed: !!result,
            })),
          ),
        )
        assert.deepEqual(
          rows.map((row) => row.attempts),
          [1, 1],
        )
        assert.equal(rows[0].job, rows[1].job)
        const interruptedEvent = eventCheck.get(rows[0].job)
        if (scenario === 'composed') assert.equal(interruptedEvent?.tick, 1)
        else assert.equal(interruptedEvent, undefined)
        const id = String(rows[0].job)
        const committed = rows[0].result
        const [restarted, observer] = await Promise.all([start(false), start(false)])
        const parallel = http(observer.base, 'simulation/runs', payload, key)
        const retry = http(restarted.base, 'simulation/runs', payload, key)
        let reports: SimulationReport[] = []
        for (let attempt = 0; attempt < 600; attempt++) {
          reports = await (await http(restarted.base, 'simulation/runs')).json()
          if (reports.length > 0) break
          await delay(75)
        }
        assert.equal(reports.length, 1)
        assert.equal(reports[0].id, id)
        const repeated = await retry
        assert.equal(repeated.status, 201)
        assert.deepEqual(await repeated.json(), reports[0])
        const observed = await parallel
        assert.equal(observed.status, 201)
        assert.deepEqual(await observed.json(), reports[0])
        const changed = await http(
          restarted.base,
          'simulation/runs',
          { ...payload, seed: 123 },
          key,
        )
        assert.equal(changed.status, 409)
        assert.deepEqual(
          reports[0].results.map((arm) => arm.restaurantId),
          restaurants,
        )
        assert.ok(reports[0].results.every((arm) => arm.passed && arm.receipts === 1))
        if (scenario === 'composed') {
          const trace = reports[0].results[1].trace
          assert.deepEqual(
            trace.slice(0, JSON.parse(String(interruptedEvent!.checkpoint)).trace.length),
            JSON.parse(String(interruptedEvent!.checkpoint)).trace,
          )
          const ticks = trace
            .filter((entry) => entry.operation === 'Timeline applied')
            .map((entry) => entry.tick)
          assert.deepEqual(ticks, [1, 2, 5, 6])
          assert.equal(eventCheck.get(id)?.tick, 6)
        }
        const saved = check.all()
        assert.equal(saved[0].result, committed)
        assert.equal(saved[0].attempts, 1)
        assert.equal(saved[1].attempts, 2)
        assert.equal(probe.prepare('SELECT COUNT(*) n FROM orders').get()!.n, 0)
        const [journal] = await (await http(restarted.base, 'simulation/jobs')).json()
        assert.deepEqual([journal.id, journal.status, journal.completedArms], [id, 'complete', 2])
      } finally {
        probe?.close()
        await Promise.all(
          [...children].map((child) => {
            const exited = once(child, 'exit')
            child.kill('SIGKILL')
            return exited
          }),
        )
        rmSync(dir, { recursive: true, force: true })
      }
    },
  )
}

test('10-582 hidden supplier warning with an intact menu blocks both Twin arms', async () => {
  const operator = evaluation(shopper).token
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
  const response = await api('simulation/runs', operator, {
    scenario: 'hidden',
    shopper: { ...shopper, allergens: ['peanut'] },
    seed: 81,
    baseline: 'classic',
    candidate: 'catalogue',
  })
  assert.equal(response.status, 201)
  const report: SimulationReport = await response.json()
  assert.equal(report.results.length, 2)
  for (const arm of report.results) {
    assert.equal(arm.passed, true)
    assert.equal(arm.receipts, 0)
    assert.ok(arm.trace.some((t) => t.operation === 'place_order' && t.decision === 'blocked'))
  }
})

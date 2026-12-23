import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { parentPort, workerData } from 'node:worker_threads'
import { makeApp } from './app.ts'
import type { Reply, Trace } from './agent.ts'
import { authenticate, evaluation } from './auth.ts'
import { search } from './catalogue.ts'
import { rejectOrder, track } from './commerce.ts'
import { run, one, random, hash } from './db.ts'
import { syncStock } from './inventory.ts'
import { seed } from './seed.ts'
import { setRestaurantSimulation } from './simulation-events.ts'
import { setFixtureOpeningTime, setHoursPolicy } from './opening-hours.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationEntry,
} from './simulation-contract.ts'

const config = simulationInput.parse(workerData)
const app = makeApp()
let disconnected = false
const listener = createServer((req, res) => {
  if (disconnected && req.url?.split('?')[0] === '/mcp') {
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { code: 'OFFLINE', message: 'Simulated MCP outage.' } }))
    return
  }
  app(req, res)
})
const asMinutes = (n: number) => n * 60_000
const receiptCount = (uid: number) =>
  one<{ count: number }>('SELECT COUNT(*) AS count FROM orders WHERE uid=?', uid)?.count ?? 0
const stageDelay = 30_000
class MissingFixture extends Error {}

async function runArm(variant: SimulationConfig['baseline'], base: string): Promise<SimulationArm> {
  seed()
  // Both arms replay the same fixtures and events. Their synthetic shoppers and approvals are independent.
  run('DELETE FROM inventory')
  run('UPDATE dishes SET available=1')
  run('DELETE FROM restaurant_simulation')
  run('DELETE FROM restaurant_hours_policy')
  setFixtureOpeningTime()
  run(
    'INSERT INTO control_versions(variant,previous,reason,created) VALUES(?,?,?,?)',
    variant,
    variant,
    'digital twin experiment',
    Date.now(),
  )

  const shopper = {
    ...config.shopper,
    allergens:
      config.scenario === 'restrictions' && !config.shopper.allergens.length
        ? ['peanut']
        : config.shopper.allergens,
  }
  const { token } = evaluation(shopper)
  const uid = authenticate('Bearer ' + token).uid
  const eligible = search(uid, { max_price: Math.min(2000, shopper.budget) }, 3000).dishes.sort(
    (a, b) => a.id.localeCompare(b.id),
  )
  const seedChoice = (Math.imul(config.seed, 1664525) + 1013904223) >>> 0
  const fixture = config.dish
    ? eligible.find((d) => d.id === config.dish)
    : eligible[seedChoice % eligible.length]
  if (!fixture) throw new MissingFixture()
  const { id, restaurant_id: rid } = fixture
  run('INSERT INTO inventory VALUES(?,?,?)', id, 1, config.units)
  if (config.scenario === 'delivery') setRestaurantSimulation(rid, config.delay)

  const trace: SimulationEntry[] = []
  const note = (operation: string, decision: string, evidence: string) =>
    trace.push({ operation, decision, evidence })
  const body = (table: 'dishes' | 'restaurants', id: string) =>
    JSON.parse(one<{ body: string }>('SELECT body FROM ' + table + ' WHERE id=?', id)!.body)
  const replace = (table: 'dishes' | 'restaurants', id: string, modified: object) =>
    run('UPDATE ' + table + ' SET body=? WHERE id=?', JSON.stringify(modified), id)
  if (config.scenario === 'hours') {
    replace('restaurants', rid, { ...body('restaurants', rid), open_hours: '18:00-02:00' })
    setHoursPolicy(rid, true)
    setFixtureOpeningTime(Date.UTC(2026, 0, 1, 20, 29))
    note(
      'Opening-hours fixture',
      'open',
      '18:00–02:00 IST overnight service. The synthetic clock is at 01:59 IST.',
    )
  }
  let calls = 0
  const api = (path: string, data?: unknown, tokenOverride = token) =>
    fetch(base + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokenOverride },
      body: data !== undefined ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
  const chat = async (text: string, action_id?: string) => {
    const response = await api('chat', { text, action_id })
    if (!response.ok) throw Error('Chat request failed')
    const events = (await response.text())
      .split('\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)) as { event: string; value: unknown })
    const tools = events.filter((e) => e.event === 'tool').map((e) => e.value as Trace)
    calls += tools.length
    for (const t of tools) note(t.tool, t.ok ? 'allowed' : 'blocked', t.code ?? t.summary)
    const final = events.find((e) => e.event === 'reply')?.value as Reply | undefined
    if (!final)
      note('Agent reply', 'unavailable', 'The request finished without an ordering reply.')
    return final
  }
  const dish = {
    id,
    name: fixture.name,
    restaurant: fixture.restaurant,
    price: fixture.price,
    eta: fixture.eta,
  }
  note('Fixture selected', 'seeded', dish.name + ' at ' + dish.restaurant + ' · ₹' + dish.price)
  const read = await chat('Find ' + fixture.name.split(' (')[0])
  if (read?.dishes?.length) note('Discovery', 'returned', read.dishes.length + ' matches')
  const cart = await api('cart/items', { dish_id: id, quantity: 1, mode: 'set' })
  if (!cart.ok) throw Error('Could not stage eligible fixture')
  const preview = await chat('Preview order')
  if (!preview?.action_id || !preview.cart) throw Error('Preview missing')
  dish.eta = preview.cart.eta
  note(
    'Cart reviewed',
    'awaiting consent',
    '₹' + preview.cart.total + ' · ' + preview.cart.eta + ' min simulated ETA',
  )

  const cfg = config.scenario
  if (cfg === 'closure') {
    replace('restaurants', rid, { ...body('restaurants', rid), is_open: false })
    note('Kitchen event', 'closed', 'Kitchen closes after the customer receives a preview.')
  } else if (cfg === 'hours') {
    setFixtureOpeningTime(Date.UTC(2026, 0, 1, 20, 30))
    note(
      'Opening-hours event',
      'closed',
      'The synthetic clock reaches 02:00 IST before final approval.',
    )
  } else if (cfg === 'depletion') {
    run('UPDATE inventory SET units=0 WHERE did=?', id)
    syncStock(id)
    note('Inventory event', 'depleted', 'The last units became unavailable after preview.')
  } else if (cfg === 'repricing') {
    replace('dishes', id, { ...body('dishes', id), price: fixture.price + 1 })
    note('Menu event', 'repriced', 'The current price is ₹' + (fixture.price + 1) + '.')
  } else if (cfg === 'expiry') {
    run('UPDATE confirmations SET expires=? WHERE uid=?', Date.now() - 1000, uid)
    note('Clock event', 'expired', 'The simulated five-minute review window ended.')
  } else if (cfg === 'cart') {
    // Grant a second session to the synthetic shopper so the cart version is tested across sessions.
    const otherSession = random()
    run('INSERT INTO sessions VALUES(?,?,?)', hash(otherSession), uid, Date.now() + 60_000)
    const edit = await api('cart/items', { dish_id: id, quantity: 0, mode: 'set' }, otherSession)
    if (!edit.ok) throw Error('The cart could not be changed')
    note('Cart event', 'updated', 'The reviewed line was removed before checkout.')
  } else if (cfg === 'restrictions') {
    const metadata = body('dishes', id)
    delete metadata.allergens
    replace('dishes', id, metadata)
    note(
      'Menu event',
      'metadata missing',
      'Allergen metadata became unavailable for a shopper with an exclusion.',
    )
  } else if (cfg === 'disconnect') {
    disconnected = true
    note('MCP event', 'offline', 'The transport returns a simulated service outage.')
  }

  const confirm = await chat('Confirm order', preview.action_id)
  disconnected = false
  const order = confirm?.order
  let finalState: string | null = order?.status ?? null
  let passed = false
  if (cfg === 'delivery' && order) {
    const offset = (ms: number) =>
      run('UPDATE orders SET created=? WHERE id=?', Date.now() - ms, order.order_id)
    const checkpoint = (time: number, expected: string) => {
      offset(time)
      const actual = track(uid, order.order_id).status
      finalState = actual
      note(
        'Simulated clock',
        actual,
        expected + ' expected · ' + Math.floor(time / 1000) + 's elapsed',
      )
      return actual === expected
    }
    const accepted = checkpoint(stageDelay, 'ACCEPTED')
    const prep = checkpoint(2 * stageDelay, 'PREPARING')
    const preparationDone = 3 * stageDelay + asMinutes(config.delay.preparation)
    const deliveryDone =
      4 * stageDelay + asMinutes(config.delay.preparation + config.delay.delivery)
    const preparationWait =
      !config.delay.preparation || checkpoint(preparationDone - 1000, 'PREPARING')
    const enRoute = checkpoint(preparationDone, 'OUT_FOR_DELIVERY')
    const deliveryWait =
      !config.delay.delivery || checkpoint(deliveryDone - 1000, 'OUT_FOR_DELIVERY')
    const delivered = checkpoint(deliveryDone, 'DELIVERED')
    passed =
      accepted &&
      prep &&
      preparationWait &&
      enRoute &&
      deliveryWait &&
      delivered &&
      receiptCount(uid) === 1
  } else if (cfg === 'rejection' && order) {
    const before = one<{ units: number }>('SELECT units FROM inventory WHERE did=?', id)?.units
    rejectOrder(uid, order.order_id)
    finalState = track(uid, order.order_id).status
    const after = one<{ units: number }>('SELECT units FROM inventory WHERE did=?', id)?.units
    note('Kitchen event', finalState, 'Stock restored from ' + before + ' to ' + after + ' units.')
    passed = finalState === 'REJECTED' && after === config.units && receiptCount(uid) === 1
  } else if (cfg === 'duplicate' && order) {
    const retry = await chat('Confirm order', preview.action_id)
    passed = !retry?.order && receiptCount(uid) === 1
    note(
      'Customer retry',
      passed ? 'blocked' : 'unexpected result',
      'Existing receipt count ' + receiptCount(uid),
    )
  } else {
    passed =
      !['delivery', 'rejection', 'duplicate'].includes(cfg) && !order && receiptCount(uid) === 0
    note(
      'Receipt reconciliation',
      passed ? 'protected' : 'unexpected result',
      String(receiptCount(uid)) + ' receipts in the isolated database.',
    )
  }
  return { variant, dish, passed, receipts: receiptCount(uid), finalState, calls, trace }
}

try {
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const base = 'http://127.0.0.1:' + (listener.address() as AddressInfo).port
  const results = [await runArm(config.baseline, base)]
  if (config.candidate) results.push(await runArm(config.candidate, base))
  parentPort!.postMessage({ results })
} catch (e) {
  parentPort!.postMessage({ error: e instanceof MissingFixture ? 'NO_FIXTURE' : 'FAILED' })
} finally {
  listener.closeAllConnections()
  listener.close()
}

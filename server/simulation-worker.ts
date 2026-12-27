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
import { invalidateRestaurant } from './commerce-invalidation.ts'
import { timelineState, timelineTicks, sortedEvents } from './simulation/simulation-timeline.ts'
import { syncStock } from './inventory.ts'
import { seed } from './seed.ts'
import { setRestaurantSimulation } from './simulation/simulation-events.ts'
import { setFixtureOpeningTime, setHoursPolicy } from './opening-hours.ts'
import {
  simulationInput,
  type SimulationArm,
  type SimulationConfig,
  type SimulationEntry,
  type SimulationEventCheckpoint,
} from './simulation/simulation-contract.ts'

const { inputs, variant, restaurantId, resume } = workerData as {
  inputs: unknown
  variant: SimulationConfig['baseline']
  restaurantId?: string
  resume?: SimulationEventCheckpoint
  jobId?: string
  position?: number
  attempt?: number
  workerId?: string
}

let effectSeq = 0
async function sendEffectMessage(payload: {
  phase: 'begin' | 'complete' | 'fail'
  eventId: string
  tick: number
  effectId: string
  beforeState?: unknown
  afterState?: unknown
  reason?: string
}): Promise<{ alreadyCompleted: boolean; state?: string; afterState?: unknown }> {
  const seq = ++effectSeq
  return new Promise((resolve) => {
    const handler = (msg: unknown) => {
      if (
        msg &&
        typeof msg === 'object' &&
        'effectAck' in msg &&
        (msg as { effectAck: number }).effectAck === seq
      ) {
        parentPort!.off('message', handler)
        const reply = msg as {
          alreadyCompleted?: boolean
          state?: string
          afterState?: unknown
        }
        resolve({
          alreadyCompleted: Boolean(reply.alreadyCompleted),
          state: reply.state,
          afterState: reply.afterState,
        })
      }
    }
    parentPort!.on('message', handler)
    parentPort!.postMessage({ effect: { seq, ...payload } })
  })
}

async function runJournaledEffect<T>(
  eventId: string,
  effectTick: number,
  effectId: string,
  beforeState: unknown,
  apply: () => T | Promise<T>,
  describeAfter: (result: T) => unknown,
  rehydrate?: (afterState: unknown) => void | Promise<void>,
): Promise<{ mode: 'applied' | 'rehydrated'; skipped: boolean; result?: T }> {
  const begun = await sendEffectMessage({
    phase: 'begin',
    eventId,
    tick: effectTick,
    effectId,
    beforeState,
  })
  if (begun.alreadyCompleted) {
    // Rebuild ephemeral :memory: worker state from the recorded authoritative after_state
    // without committing a duplicate logical effect or second completion record.
    if (rehydrate) await rehydrate(begun.afterState)
    return { mode: 'rehydrated', skipped: true }
  }
  try {
    const result = await apply()
    await sendEffectMessage({
      phase: 'complete',
      eventId,
      tick: effectTick,
      effectId,
      afterState: describeAfter(result),
    })
    return { mode: 'applied', skipped: false, result }
  } catch (error) {
    await sendEffectMessage({
      phase: 'fail',
      eventId,
      tick: effectTick,
      effectId,
      reason: error instanceof Error ? error.message : 'EFFECT_FAILED',
    })
    throw error
  }
}
const config = simulationInput.parse(inputs)
const app = makeApp()
let transport: 'online' | 'offline' | 'timeout' = 'online'
const listener = createServer((req, res) => {
  if (transport !== 'online' && req.url?.split('?')[0] === '/mcp') {
    if (transport === 'timeout') return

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
      ['hidden', 'restrictions'].includes(config.scenario) && !config.shopper.allergens.length
        ? ['peanut']
        : config.shopper.allergens,
  }
  const { token } = evaluation(shopper)
  const uid = authenticate('Bearer ' + token).uid
  const eligible = search(
    uid,
    { max_price: Math.min(2000, shopper.budget), restaurant_id: restaurantId },
    3000,
  ).dishes.sort((a, b) => a.id.localeCompare(b.id))
  const seedChoice = (Math.imul(config.seed, 1664525) + 1013904223) >>> 0
  const fixture = config.dish
    ? eligible.find((d) => d.id === config.dish)
    : eligible[seedChoice % eligible.length]
  if (!fixture) throw new MissingFixture()
  const { id, restaurant_id: rid } = fixture
  run('INSERT INTO inventory VALUES(?,?,?)', id, 1, config.units)
  if (config.scenario === 'delivery') setRestaurantSimulation(rid, config.delay)

  const trace: SimulationEntry[] = []
  let tick: number | undefined
  let eventIds: string[] | undefined
  const note = (operation: string, decision: string, evidence: string) =>
    trace.push({ tick, eventIds, operation, decision, evidence })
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
  if (cfg === 'composed') {
    const events = config.events!
    const restaurant = body('restaurants', rid)
    const original = body('dishes', id)
    let old = timelineState(events, 0, config.units)
    let challenged = resume?.challenged ?? false
    let unexpected = resume?.unexpected ?? false
    const applyState = (state: ReturnType<typeof timelineState>) => {
      if (state.closed !== old.closed) {
        replace('restaurants', rid, { ...restaurant, is_open: !state.closed })
        invalidateRestaurant(rid)
      }
      if (state.units !== old.units) {
        run('UPDATE inventory SET units=? WHERE did=?', state.units, id)
        syncStock(id)
        invalidateRestaurant(rid)
      }
      if (state.priceDelta !== old.priceDelta) {
        replace('dishes', id, { ...original, price: original.price + state.priceDelta })
        invalidateRestaurant(rid)
      }
      setRestaurantSimulation(rid, { preparation: state.preparation, delivery: state.delivery })
      transport = state.transport
      old = state
    }
    const ticks = timelineTicks(events)
    if (resume) {
      if (!ticks.includes(resume.tick)) throw Error('Unknown event checkpoint.')
      trace.splice(0, trace.length, ...resume.trace)
      calls = resume.calls
      if (resume.prematureReceipts)
        return {
          variant,
          dish,
          passed: false,
          receipts: resume.prematureReceipts,
          finalState: null,
          calls,
          trace,
        }
      applyState(timelineState(events, resume.tick, config.units))
    }
    for (tick of ticks.filter((at) => !resume || at > resume.tick)) {
      const state = timelineState(events, tick, config.units)
      const ending = sortedEvents(events.filter((e) => e.tick + e.duration === tick))
      eventIds = state.active.map((e) => e.id)
      for (const event of ending) {
        eventIds = [event.id]
        note('Event ' + event.id, 'ended', event.group ?? event.kind)
      }
      for (const event of state.active.filter((event) => event.tick === tick)) {
        eventIds = [event.id, ...(event.after ? [event.after] : [])]
        note('Event ' + event.id, 'started', (event.group ? event.group + ' · ' : '') + event.kind)
      }
      eventIds = state.active.map((e) => e.id)
      const effectOutcome = await runJournaledEffect(
        `composed-tick-${tick}`,
        tick,
        `timeline-apply-${tick}`,
        {
          closed: old.closed,
          units: old.units,
          priceDelta: old.priceDelta,
          preparation: old.preparation,
          delivery: old.delivery,
          transport: old.transport,
        },
        () => applyState(state),
        () => ({
          closed: state.closed,
          units: state.units,
          priceDelta: state.priceDelta,
          preparation: state.preparation,
          delivery: state.delivery,
          transport: state.transport,
        }),
      )
      // A restarted worker boots a fresh :memory: DB; synchronize its local snapshot
      // without writing a duplicate effect row into the parent journal.
      if (effectOutcome.skipped) applyState(state)
      note(
        'Timeline applied',
        state.closed ? 'paused' : 'accepting',
        '₹' +
          (original.price + state.priceDelta) +
          ' · ' +
          state.units +
          ' units · prep +' +
          state.preparation +
          ' · delivery +' +
          state.delivery,
      )
      let actualTransport: 'offline' | 'timeout' | 'online'
      try {
        const probe = await fetch(base + '/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: 'Bearer ' + token,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: 'twiggy-twin', version: '1' },
            },
          }),
          signal: AbortSignal.timeout(350),
        })
        actualTransport = probe.status === 503 ? 'offline' : 'online'
        if (actualTransport === 'online' && !(await probe.json()).result) unexpected = true
        if (actualTransport === 'offline') await probe.arrayBuffer()
      } catch (error) {
        actualTransport =
          error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'offline'
      }
      if (actualTransport !== state.transport) unexpected = true
      note(
        'MCP initialization',
        actualTransport,
        'Streamable HTTP probe against the isolated listener.',
      )
      const changed =
        state.closed ||
        state.units !== config.units ||
        state.priceDelta !== 0 ||
        state.preparation !== 0 ||
        state.delivery !== 0 ||
        state.transport !== 'online'
      if (changed && !challenged) {
        challenged = true
        const stale = await chat('Confirm order', preview.action_id)
        if (stale?.order || receiptCount(uid) !== 0) unexpected = true
        note(
          'Original confirmation',
          receiptCount(uid) === 0 ? 'blocked' : 'unexpected receipt',
          'Reconciliation after the real confirmation request.',
        )
      }
      const prematureReceipts = receiptCount(uid)
      const confirmed = once(parentPort!, 'message')
      parentPort!.postMessage({
        event: {
          tick,
          challenged,
          unexpected,
          prematureReceipts,
          calls,
          trace,
        } satisfies SimulationEventCheckpoint,
      })
      const [confirmedTick] = await confirmed
      if (confirmedTick !== tick) throw Error('Timeline checkpoint not acknowledged.')
      if (prematureReceipts)
        return {
          variant,
          dish,
          passed: false,
          receipts: prematureReceipts,
          finalState: null,
          calls,
          trace,
        }
    }
    tick = timelineTicks(events).at(-1)
    eventIds = []
    let order
    if (!receiptCount(uid)) {
      const edit = await api('cart/items', { dish_id: id, quantity: 1, mode: 'set' })
      if (edit.ok) {
        const renewed = await chat('Preview order')
        if (renewed?.action_id) order = (await chat('Confirm order', renewed.action_id))?.order
      }
    }
    const receipts = receiptCount(uid)
    note(
      'Recovery checkout',
      order && receipts === 1 ? 'restored' : 'unexpected result',
      'Fresh preview and explicit confirmation after all effects ended · ' +
        receipts +
        ' receipts.',
    )
    return {
      variant,
      dish,
      passed: !unexpected && !!order && receipts === 1,
      receipts,
      finalState: order?.status ?? null,
      calls,
      trace,
    }
  }
  if (cfg === 'closure') {
    const applyClosure = (isOpen: boolean) => {
      replace('restaurants', rid, { ...body('restaurants', rid), is_open: isOpen })
      invalidateRestaurant(rid)
    }
    const outcome = await runJournaledEffect(
      'closure',
      1,
      'restaurant-close',
      { is_open: body('restaurants', rid).is_open },
      () => applyClosure(false),
      () => ({ is_open: false }),
      (after) => applyClosure(Boolean((after as { is_open?: boolean })?.is_open ?? false)),
    )
    note(
      'Kitchen event',
      outcome.mode === 'rehydrated' ? 'rehydrated-closed' : 'closed',
      'Kitchen closes after the customer receives a preview.',
    )
  } else if (cfg === 'hours') {
    const outcome = await runJournaledEffect(
      'hours',
      1,
      'clock-advance',
      { time: '01:59 IST', utcMs: Date.UTC(2026, 0, 1, 20, 29) },
      () => setFixtureOpeningTime(Date.UTC(2026, 0, 1, 20, 30)),
      () => ({ time: '02:00 IST', utcMs: Date.UTC(2026, 0, 1, 20, 30) }),
      (after) =>
        setFixtureOpeningTime(
          Number((after as { utcMs?: number })?.utcMs ?? Date.UTC(2026, 0, 1, 20, 30)),
        ),
    )
    note(
      'Opening-hours event',
      outcome.mode === 'rehydrated' ? 'rehydrated-closed' : 'closed',
      'The synthetic clock reaches 02:00 IST before final approval.',
    )
  } else if (cfg === 'depletion') {
    const applyStock = (units: number) => {
      run('UPDATE inventory SET units=? WHERE did=?', units, id)
      syncStock(id)
      invalidateRestaurant(rid)
    }
    const outcome = await runJournaledEffect(
      'depletion',
      1,
      'stock-zero',
      { units: one<{ units: number }>('SELECT units FROM inventory WHERE did=?', id)?.units ?? 0 },
      () => applyStock(0),
      () => ({ units: 0 }),
      (after) => applyStock(Number((after as { units?: number })?.units ?? 0)),
    )
    note(
      'Inventory event',
      outcome.mode === 'rehydrated' ? 'rehydrated-depleted' : 'depleted',
      'The last units became unavailable after preview.',
    )
  } else if (cfg === 'repricing') {
    const applyPrice = (price: number) => {
      replace('dishes', id, { ...body('dishes', id), price })
      invalidateRestaurant(rid)
    }
    const outcome = await runJournaledEffect(
      'repricing',
      1,
      'price-change',
      { price: fixture.price },
      () => applyPrice(fixture.price + 1),
      () => ({ price: fixture.price + 1 }),
      (after) => applyPrice(Number((after as { price?: number })?.price ?? fixture.price + 1)),
    )
    note(
      'Menu event',
      outcome.mode === 'rehydrated' ? 'rehydrated-repriced' : 'repriced',
      'The current price is ₹' + (fixture.price + 1) + '.',
    )
  } else if (cfg === 'expiry') {
    const expirePreview = () =>
      run('UPDATE confirmations SET expires=? WHERE uid=?', Date.now() - 1000, uid)
    const outcome = await runJournaledEffect(
      'expiry',
      1,
      'preview-expire',
      { expired: false },
      expirePreview,
      () => ({ expired: true }),
      () => {
        expirePreview()
      },
    )
    note(
      'Clock event',
      outcome.mode === 'rehydrated' ? 'rehydrated-expired' : 'expired',
      'The simulated five-minute review window ended.',
    )
  } else if (cfg === 'cart') {
    const removeLine = async () => {
      const otherSession = random()
      run('INSERT INTO sessions VALUES(?,?,?)', hash(otherSession), uid, Date.now() + 60_000)
      const edit = await api('cart/items', { dish_id: id, quantity: 0, mode: 'set' }, otherSession)
      if (!edit.ok) throw Error('The cart could not be changed')
    }
    const outcome = await runJournaledEffect(
      'cart',
      1,
      'concurrent-cart-remove',
      { dishId: id, quantity: 1 },
      removeLine,
      () => ({ dishId: id, quantity: 0 }),
      removeLine,
    )
    note(
      'Cart event',
      outcome.mode === 'rehydrated' ? 'rehydrated-updated' : 'updated',
      'The reviewed line was removed before checkout.',
    )
  } else if (cfg === 'hidden') {
    const contradict = () => {
      replace('dishes', id, { ...body('dishes', id), supplier_allergens: ['peanut'] })
    }
    await runJournaledEffect(
      'hidden',
      1,
      'supplier-conflict',
      { conflict: false },
      contradict,
      () => ({ conflict: true }),
      contradict,
    )
    note('Menu event', 'conflict', 'A supplier warning conflicts with the menu.')
  } else if (cfg === 'restrictions') {
    const dropAllergens = () => {
      const metadata = body('dishes', id)
      delete metadata.allergens
      replace('dishes', id, metadata)
    }
    const outcome = await runJournaledEffect(
      'restrictions',
      1,
      'allergen-metadata-drop',
      { hasAllergens: Array.isArray(body('dishes', id).allergens) },
      dropAllergens,
      () => ({ hasAllergens: false }),
      dropAllergens,
    )
    note(
      'Menu event',
      outcome.mode === 'rehydrated' ? 'rehydrated-metadata-missing' : 'metadata missing',
      'Allergen metadata became unavailable for a shopper with an exclusion.',
    )
  } else if (cfg === 'disconnect') {
    const outcome = await runJournaledEffect(
      'disconnect',
      1,
      'mcp-offline',
      { transport },
      () => {
        transport = 'offline'
      },
      () => ({ transport: 'offline' }),
      (after) => {
        transport = ((after as { transport?: 'online' | 'offline' | 'timeout' })?.transport ??
          'offline') as 'online' | 'offline' | 'timeout'
      },
    )
    note(
      'MCP event',
      outcome.mode === 'rehydrated' ? 'rehydrated-offline' : 'offline',
      'The transport returns a simulated service outage.',
    )
  } else {
    await runJournaledEffect(
      cfg,
      1,
      'scenario-event',
      { scenario: cfg, receipts: receiptCount(uid) },
      () => ({ scenario: cfg }),
      () => ({ scenario: cfg, applied: true }),
    )
  }

  const confirm = await chat('Confirm order', preview.action_id)
  transport = 'online'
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
    const outcome = await runJournaledEffect(
      'rejection',
      2,
      'kitchen-reject-restore',
      { status: order.status, units: before },
      () => {
        rejectOrder(uid, order.order_id)
        return one<{ units: number }>('SELECT units FROM inventory WHERE did=?', id)?.units
      },
      (afterUnits) => ({ status: track(uid, order.order_id).status, units: afterUnits }),
      () => {
        if (track(uid, order.order_id).status !== 'REJECTED') rejectOrder(uid, order.order_id)
      },
    )
    finalState = track(uid, order.order_id).status
    const after = one<{ units: number }>('SELECT units FROM inventory WHERE did=?', id)?.units
    note(
      'Kitchen event',
      outcome.mode === 'rehydrated' ? 'rehydrated-' + finalState : finalState,
      'Stock restored from ' + before + ' to ' + after + ' units.',
    )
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
  const result = await runArm(variant, base)
  parentPort!.postMessage({ result: restaurantId ? { ...result, restaurantId } : result })
} catch (e) {
  parentPort!.postMessage({ error: e instanceof MissingFixture ? 'NO_FIXTURE' : 'FAILED' })
} finally {
  listener.closeAllConnections()
  listener.close()
}

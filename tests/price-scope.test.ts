import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { evaluation } = await import('../server/auth.ts')
const { say, request } = await import('../bench/evaluate.ts')
const { declaration } = await import('../server/declarations.ts')
seed()
const app = makeApp().listen(0, '127.0.0.1')
await once(app, 'listening')
after(() => {
  app.closeAllConnections()
  app.close()
})
const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
const shopper = () =>
  evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
const data = async (token: string, path: string) => (await request(base, path, token)).json()

test('stated total ceilings with and without currency signs retain their own scope', () => {
  for (const phrase of [
    'budget is 700',
    'limit:700',
    'cap = 700',
    'maximum is Rs.700',
    'total is ₹700',
  ]) {
    const input = declaration('Under ₹250 per dish, my ' + phrase)
    assert.equal(input.perItemPrice, 250)
    assert.equal(input.restrictions.budget, 700, phrase)
  }
  assert.equal(declaration('my budget is 0').totalBudget, 0)
  assert.equal(declaration('under 30 minutes').totalBudget, undefined)
})

test('an amount before the total label never inherits the per-dish scope', () => {
  for (const phrase of [
    '400 each and 500 total',
    '400 each, 500 overall',
    '400 per plate & 500 in total',
    '400 per item, INR 500 combined',
    '400 per dish and 500 for the whole order',
    '400 each and 500 altogether',
    '500 total and 400 each',
    '400 each aur 500 kul',
    '४०० प्रति डिश, ५०० कुल',
    '४०० हर प्लेट और कुल ५००',
    '400 each, overall 500',
    '400 each, 500 max',
    '400 each, 500 budget',
    '400 each, 500 total and budget 900',
    '400 each, budget 900 but keep it under 500',
    '400 each and 500 total in 30 minutes',
  ]) {
    const result = declaration('add 2 Mysore Masala Dosa under ' + phrase)
    assert.equal(result.perItemPrice, 400, phrase)
    assert.equal(result.totalBudget, 500, phrase)
    assert.equal(result.declared, true, phrase)
  }
  assert.equal(declaration('0 total').totalBudget, 0)
  assert.equal(declaration('500 total').declared, true)
  assert.equal(declaration('500 total, 400 each').totalBudget, 500)
  assert.equal(declaration('per dish 400, total 1,250.50').totalBudget, 1250.5)
  assert.equal(declaration('400 each, 30 minutes total').totalBudget, undefined)
  assert.equal(declaration('under 400 each, total 30 minutes').totalBudget, undefined)
  assert.equal(declaration('under 400 each, ETA under 15 minutes').totalBudget, undefined)
  assert.equal(declaration('show R001 total menu').totalBudget, undefined)
})

test('currency-free total applies before mutation and invalidates an outstanding preview', async () => {
  for (const limit of ['500 total', '500 overall', '₹500 total', '५०० कुल']) {
    const token = shopper()
    const r = await say(base, token, 'add 2 Mysore Masala Dosa under 400 each and ' + limit)
    assert.notEqual(r.kind, 'preview', limit)
    assert.ok(!r.action_id && !r.trace.some(({ tool }) => tool === 'add_to_cart'))
    const cart = await data(token, 'cart')
    assert.equal(cart.limits.budget, 500)
    assert.equal(cart.limits.perItemPrice, 400)
    assert.deepEqual(cart.items, [])
    assert.notEqual((await say(base, token, 'Confirm order')).kind, 'order')
    assert.deepEqual(await data(token, 'orders'), [])
  }
  const token = shopper()
  const preview = await say(base, token, 'add 2 Mysore Masala Dosa under 400 each and 544 total')
  assert.equal(preview.kind, 'preview', preview.text)
  assert.equal(preview.cart?.limits.budget, 544)
  assert.ok(preview.action_id)
  const tightened = await say(base, token, '500 total')
  assert.ok(!tightened.trace.some(({ tool }) => tool === 'add_to_cart'))
  const cart = await data(token, 'cart')
  assert.equal(cart.limits.budget, 500)
  assert.equal(cart.total, 544)
  assert.equal(cart.items[0].quantity, 2)
  assert.ok(cart.blocked)
  assert.notEqual((await say(base, token, 'checkout')).kind, 'preview')
  const stale = await request(base, 'chat', token, {
    text: 'Confirm order',
    action_id: preview.action_id,
  })
  const event = (await stale.text())
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)))
    .find((row) => row.event === 'reply')
  assert.ok(event && event.value.kind !== 'order' && !event.value.action_id)
  assert.deepEqual(await data(token, 'orders'), [])
})

test('unit and whole-order ceilings survive explicit quantities, repeat, checkout and reorder', async () => {
  const token = shopper()
  const start = await say(
    base,
    token,
    'add 2 Mysore Masala Dosa under 400 rupees each, total budget 900',
  )
  assert.equal(start.kind, 'preview', start.text)
  assert.equal(start.cart?.items[0].quantity, 2)
  assert.equal(start.cart?.total, 544)
  assert.equal(start.cart?.limits.budget, 900)
  assert.equal((await data(token, 'cart')).limits.perItemPrice, 400)
  const three = await say(base, token, 'make that 3')
  assert.equal(three.kind, 'preview', three.text)
  assert.equal(three.cart?.total, 816)
  const four = await say(base, token, 'make that 4')
  assert.notEqual(four.kind, 'preview')
  assert.equal((await data(token, 'cart')).total, 816)
  const current = await say(base, token, 'checkout')
  assert.equal(current.kind, 'preview', current.text)
  assert.equal((await say(base, token, 'Confirm order')).kind, 'order')
  assert.equal((await data(token, 'cart')).limits.perItemPrice, undefined)
  const orders = await data(token, 'orders')
  assert.equal(orders.length, 1)
  assert.equal(orders[0].limits.perItemPrice, 400)
  assert.equal(orders[0].total, 816)
  const reorder = await say(
    base,
    token,
    'Reorder my usual under 400 per dish with a total budget of 900',
  )
  assert.equal(reorder.kind, 'preview', reorder.text)
  assert.equal(reorder.cart?.total, 816)
  assert.equal((await data(token, 'orders')).length, 1)
})
test('unit cap remains active on later choices, menu substitutions, HTTP edits and preview', async () => {
  const token = shopper()
  const result = await say(
    base,
    token,
    'Find Mysore Masala Dosa under 400 per dish, total budget 900',
  )
  assert.ok(result.dishes?.length, result.text)
  const first = await say(base, token, 'Add 2 of the first')
  assert.equal(first.kind, 'preview', first.text)
  const id = first.cart!.items[0].id
  assert.ok(first.cart!.total > 400 && first.cart!.total <= 900)
  const swap = await say(base, token, 'Replace that with Idli Sambar')
  assert.equal(swap.kind, 'preview', swap.text)
  assert.notEqual(swap.cart?.items[0].id, id)
  assert.equal(swap.cart?.items[0].quantity, 2)
  assert.ok(swap.cart!.total > 400 && swap.cart!.total <= 900)
  const lowered = await say(base, token, 'Under 100 each')
  const after = await data(token, 'cart')
  assert.ok(!lowered.trace.some((t) => t.tool === 'add_to_cart'))
  assert.equal(after.limits.perItemPrice, 100)
  assert.equal(after.limits.budget, 900)
  assert.equal(after.items[0].quantity, 2)
  assert.ok(after.blocked)
  const edit = await fetch(base + '/api/cart/items', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify({ dish_id: after.items[0].id, quantity: 1 }),
  })
  assert.equal(edit.status, 409)
  assert.match((await edit.json()).error.message, /per-item limit/)
  assert.deepEqual(await data(token, 'cart'), after)
  assert.notEqual((await say(base, token, 'checkout')).kind, 'preview')
  assert.deepEqual(await data(token, 'orders'), [])
})
test('meal pair uses the entire remaining budget, each dish still obeys its own price cap', async () => {
  const token = shopper()
  const r = await say(
    base,
    token,
    'Suggest a combination from Chaat Hub 1 under 250 per item, total budget 600',
  )
  assert.equal(r.dishes?.length, 2, r.text)
  assert.ok(r.dishes!.every((d) => d.restaurant_id === 'R001' && d.price <= 250))
  const sum = r.dishes!.reduce((n, d) => n + d.price, 0)
  assert.ok(sum > 250 && sum <= 600, r.text)
  const cart = await data(token, 'cart')
  assert.equal(cart.limits.perItemPrice, 250)
  assert.equal(cart.limits.budget, 600)
  assert.equal(cart.items.length, 0)
})

test('a per-item instruction alone never adds a dish and cannot silently relax a prior limit', async () => {
  const token = shopper()
  await say(base, token, 'Find dosa')
  for (const text of ['Under 150 each', 'Under 400 each', 'My budget is 700']) {
    const reply = await say(base, token, text)
    assert.ok(!reply.trace.some((t) => t.tool === 'add_to_cart'))
    const current = await data(token, 'cart')
    assert.equal(current.limits.perItemPrice, 150)
    assert.equal(current.total, 0)
  }
  const no = await say(base, token, 'Add Mysore Masala Dosa from Chaat Hub 1')
  assert.notEqual(no.kind, 'preview')
  const result = await data(token, 'cart')
  assert.deepEqual(result.items, [])
  assert.equal(result.limits.budget, 700)
  assert.equal(result.limits.perItemPrice, 150)
})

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

test('a mixed turn runs independent spending and ordered discovery, stages a dish and waits for separate consent', async () => {
  const token = shopper()
  const reply = await say(
    base,
    token,
    'How much did I spend this week; find masala dosa then add the first one',
  )
  assert.equal(reply.intent, 'mixed')
  assert.deepEqual(
    reply.tasks?.map(({ id, dependsOn, status }) => [id, dependsOn, status]),
    [
      [1, undefined, 'results'],
      [2, 1, 'results'],
      [3, 2, 'preview'],
    ],
  )
  assert.deepEqual(reply.planningTabs, ['Spending'])
  assert.match(reply.dishes?.[0].name ?? '', /dosa/i)
  assert.equal(reply.kind, 'preview')
  assert.equal(reply.cart?.items.length, 1)
  assert.ok(reply.flow_id)
  assert.deepEqual(await data(token, 'orders'), [])
  assert.ok(reply.trace.some((entry) => entry.tool === 'preview_order'))
  const next = await say(base, token, 'Confirm order')
  assert.equal(next.kind, 'order')
  assert.equal((await data(token, 'orders')).length, 1)
})

test('unsafe mixed requests do not place orders, hard constraints apply before dependent writes and failed steps skip dependants', async () => {
  const token = shopper()
  const original = await say(base, token, 'Add a masala dosa')
  assert.ok(original.action_id)
  const invalid = await say(base, token, 'Find chocolate brownie then confirm order')
  assert.ok(
    invalid.kind !== 'order' && !invalid.trace.some((entry) => entry.tool === 'place_order'),
  )
  assert.deepEqual(await data(token, 'orders'), [])
  const fresh = shopper()
  const blocked = await say(
    base,
    fresh,
    'Find prawn curry then add the first one; keep it vegetarian',
  )
  assert.ok(blocked.tasks?.some((task) => task.status === 'skipped'))
  assert.ok(blocked.trace.every((entry) => entry.tool !== 'add_to_cart'))
  assert.equal((await data(fresh, 'cart')).items.length, 0)
  const ignored = await say(base, fresh, 'Add a masala dosa then confirm order')
  assert.equal(ignored.kind, 'clarify')
  assert.equal((await data(fresh, 'cart')).items.length, 0)
})

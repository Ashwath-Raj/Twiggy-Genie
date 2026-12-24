import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { one, db, run } = await import('../server/db.ts')
const { authenticate, evaluation } = await import('../server/auth.ts')
const { knownFamilies, rebuildCatalogueIndex } = await import('../server/retrieval-hybrid.ts')
const { configureCatalogueIndex } = await import('../server/retrieval-index.ts')
const scratch = mkdtempSync(join(tmpdir(), 'twiggy-catalogue-review-'))
configureCatalogueIndex(join(scratch, 'catalogue.sqlite'))
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(async () => {
  server.closeAllConnections()
  server.close()
  const { foodIndex } = await import('../server/retrieval-index.ts')
  await foodIndex.close()
  rmSync(scratch, { recursive: true, force: true })
})

const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const shopper = { city: 'Bengaluru', diet: 'veg', budget: 850, allergens: [] }
const operator = evaluation(shopper).token
const uid = authenticate('Bearer ' + operator).uid
run('INSERT INTO platform_operators VALUES(?)', uid)
const customer = evaluation(shopper).token
const customerId = authenticate('Bearer ' + customer).uid
const versionPath = 'catalogue/versions'
const request = (
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  token = operator,
) =>
  fetch(url + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const supplierSource = { kind: 'supplier_declaration', reference: 'Local structured fixture v1' }
const dish = {
  id: 'D3001',
  name: 'Garden Pearl Barley',
  veg_type: 'veg',
  jain_friendly: false,
  spice_level: 0,
  allergens: ['gluten'],
  price: 140,
  prep_minutes: 10,
  stock: 4,
}
const input = {
  restaurantId: 'R121',
  currency: 'INR',
  source: supplierSource,
  dishes: [dish],
  restaurant: {
    name: 'Garden Table',
    city: 'Bengaluru',
    cuisine: 'Cafe',
    lat: 12.97,
    lng: 77.59,
    open_hours: '00:00-24:00',
    is_open: true,
    price_band: 1,
  },
}
async function stage(body: unknown) {
  const result = await request(versionPath, body)
  assert.equal(result.status, 201, result.status === 201 ? undefined : await result.text())
  return result.json() as Promise<{ id: string; fingerprint: string }>
}
function action(version: { id: string; fingerprint: string }, action: string) {
  return request(versionPath + '/' + version.id + '/actions', {
    action,
    fingerprint: version.fingerprint,
    acknowledge: true,
  })
}

test('structured catalogue review publishes atomically and rollback preserves receipts and revokes previews', async () => {
  assert.equal((await request(versionPath, input, 'POST', customer)).status, 403)
  assert.equal((await request(versionPath, { ...input, currency: 'USD' })).status, 400)
  assert.equal((await request(versionPath, { ...input, dishes: [dish, dish] })).status, 409)
  assert.equal(
    (await request(versionPath, { ...input, dishes: [{ ...dish, price: -1 }] })).status,
    400,
  )
  const version = await stage(input)
  assert.equal(one('SELECT id FROM dishes WHERE id=?', dish.id), undefined)
  assert.equal((await action(version, 'publish')).status, 409)
  assert.equal((await action({ ...version, fingerprint: 'a'.repeat(64) }, 'approve')).status, 409)
  assert.equal((await action(version, 'approve')).status, 200)

  db.exec(`CREATE TRIGGER test_publication_interrupt BEFORE INSERT ON catalogue_imported_dishes
    BEGIN SELECT RAISE(ABORT, 'publication boundary'); END;`)
  try {
    assert.equal((await action(version, 'publish')).status, 500)
    assert.equal(one('SELECT id FROM restaurants WHERE id=?', input.restaurantId), undefined)
    assert.equal(one('SELECT id FROM dishes WHERE id=?', dish.id), undefined)
  } finally {
    db.exec('DROP TRIGGER test_publication_interrupt')
  }
  assert.equal((await action(version, 'publish')).status, 200)
  assert.equal((await request(versionPath, input)).status, 409)
  assert.ok(knownFamilies().includes(dish.name))
  await rebuildCatalogueIndex()
  const query = await request('restaurants/search', { query: dish.name }, 'POST', customer)
  assert.equal((await query.json()).dishes[0].id, dish.id)
  const cartBody = { dish_id: dish.id }
  assert.equal((await request('cart/items', cartBody, 'POST', customer)).status, 200)
  const first = await (await request('orders/preview', {}, 'POST', customer)).json()
  const order = await (
    await request('orders', { confirmation_id: first.confirmation_id }, 'POST', customer)
  ).json()
  assert.equal(order.items[0].id, dish.id)
  assert.equal((await request('cart/items', cartBody, 'POST', customer)).status, 200)
  const second = await (await request('orders/preview', {}, 'POST', customer)).json()
  assert.equal((await action(version, 'rollback')).status, 200)
  assert.equal(one('SELECT 1 FROM confirmations WHERE uid=?', customerId), undefined)
  assert.equal(
    (await request('orders', { confirmation_id: second.confirmation_id }, 'POST', customer)).status,
    409,
  )
  const receipt = await (
    await request('orders/track', { order_id: order.order_id }, 'POST', customer)
  ).json()
  assert.equal(receipt.items[0].id, dish.id)
  const available = await (
    await request('restaurants/search', { query: dish.name }, 'POST', customer)
  ).json()
  assert.ok(available.dishes.every((result: { id: string }) => result.id !== dish.id))
  const details = await (await request(versionPath + '/' + version.id)).json()
  assert.deepEqual(
    details.audit.map((value: { action: string }) => value.action),
    ['staged', 'approve', 'publish', 'rollback'],
  )
  assert.equal(
    (
      await request(
        'operations/' + input.restaurantId + '/menu/' + dish.id + '/stock',
        { enabled: true, units: 10 },
        'PUT',
      )
    ).status,
    409,
  )
  assert.deepEqual(
    details.snapshots.map((s: { action: string }) => s.action),
    ['publish', 'rollback'],
  )
  assert.notEqual(details.snapshots[0].snapshot, details.snapshots[1].snapshot)
  const suite = {
    name: 'Historical listing',
    profile: 'catalogue',
    minimumPassPercent: 100,
    catalogueVersion: { id: version.id, action: 'publish' },
    moduleCases: [
      {
        name: 'Read published catalogue after rollback',
        profile: shopper,
        steps: [
          {
            fixture: { module: 'retrieval', filters: { query: dish.name } },
            expect: [{ path: ['dishes', 0, 'id'], equals: dish.id }],
          },
        ],
      },
    ],
  }
  const capturedResponse = await request('bench/suites/run', suite)
  assert.equal(
    capturedResponse.status,
    201,
    capturedResponse.status === 201 ? undefined : await capturedResponse.text(),
  )
  const captured = await capturedResponse.json()
  assert.equal(captured.context.catalogue.id, details.snapshots[0].snapshot)
  assert.equal(captured.context.passed, true)
  const replayResponse = await request('bench/replay', { runId: captured.id })
  assert.equal(replayResponse.status, 200)
  const replay = await replayResponse.json()
  assert.deepEqual(replay.context.catalogue, captured.context.catalogue)
  assert.equal(replay.context.passed, true)
  assert.equal(
    one<{ available: number }>('SELECT available FROM dishes WHERE id=?', dish.id)?.available,
    0,
  )
})

test('an unverified menu can retain withdrawn information without contributing food evidence or saleable items', async () => {
  const data = {
    currency: 'INR',
    source: { kind: 'unverified_menu', reference: 'Private transcription' },
    restaurantId: 'R001',
    dishes: [{ ...dish, id: 'D3002', name: 'Seasonal Imported Tart' }],
  }
  assert.equal((await request(versionPath, data)).status, 400)
  data.dishes[0].stock = 0
  const version = await stage(data)
  assert.equal((await action(version, 'approve')).status, 200)
  assert.equal((await action(version, 'publish')).status, 200)
  assert.equal(one('SELECT id FROM dishes WHERE id=?', data.dishes[0].id), undefined)
  assert.ok(!knownFamilies().includes(data.dishes[0].name))
  assert.equal(
    (await (await request(versionPath + '/' + version.id)).json()).inputs.source.kind,
    'unverified_menu',
  )
  assert.equal(
    (await request('operations/R001/menu/D3002/stock', { enabled: true, units: 10 }, 'PUT')).status,
    404,
  )
})

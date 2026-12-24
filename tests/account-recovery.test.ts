import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { authenticate } = await import('../server/auth.ts')
const { one } = await import('../server/db.ts')
const { seed } = await import('../server/seed.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const profile = {
  name: 'Recovery test',
  city: 'Bengaluru',
  diet: 'veg',
  allergens: [],
  budget: 900,
}
const strong = () => randomBytes(24).toString('base64url')
const request = async (path: string, body?: unknown, token?: string) => {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(body),
  })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return { status: response.status, data: await response.json() }
}

test('offline recovery checks the current password and consumes a code once across simultaneous resets', async () => {
  const email = strong() + '@example.invalid'
  const password = strong()
  const { data: registration } = await request('register', { email, password, profile })
  const token = registration.token
  const uid = authenticate('Bearer ' + token).uid
  assert.equal((await request('recovery/code', { password: strong() }, token)).status, 401)
  const issued = await request('recovery/code', { password }, token)
  assert.equal(issued.status, 201)
  const first = issued.data.code
  assert.ok(first)
  const rotated = await request('recovery/code', { password }, token)
  const code = rotated.data.code
  assert.notEqual(code, first)
  assert.equal(
    one<{ digest: string }>(
      'SELECT digest FROM account_recovery WHERE uid=?',
      uid,
    )!.digest.includes(code),
    false,
  )
  const another = await request('login', { email, password })
  await request('cart/items', { dish_id: 'D0001', quantity: 1 }, token)
  assert.ok((await request('orders/preview', {}, token)).data.confirmation_id)
  const newPassword = strong()
  const retired = await request('recovery/reset', { email, code: first, password: newPassword })
  assert.equal(retired.status, 401)
  const results = await Promise.all([
    request('recovery/reset', { email, code, password: newPassword }),
    request('recovery/reset', { email, code, password: newPassword }),
  ])
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 401])
  assert.equal(one('SELECT 1 FROM account_recovery WHERE uid=?', uid), undefined)
  assert.equal(one('SELECT 1 FROM confirmations WHERE uid=?', uid), undefined)
  assert.equal((await request('profile', undefined, token)).status, 401)
  assert.equal((await request('profile', undefined, another.data.token)).status, 401)
  assert.equal((await request('login', { email, password })).status, 401)
  const current = await request('login', { email, password: newPassword })
  assert.equal(current.status, 200)
  assert.equal((await request('profile', undefined, current.data.token)).data.name, profile.name)
  assert.equal((await request('cart', undefined, current.data.token)).data.items.length, 1)
})

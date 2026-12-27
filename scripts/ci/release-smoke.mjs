import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'

const base = process.env.BASE_URL
const statePath = process.env.RELEASE_SMOKE_STATE
const phase = process.argv[2]
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(statePath)
assert.ok(['seed', 'restart', 'replacement', 'restore'].includes(phase))

async function request(path, data, token) {
  const response = await fetch(base + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  })
  assert.ok(response.ok, path + ' HTTP ' + response.status)
  return response.json()
}

if (phase === 'seed') {
  const credentials = {
    email: 'release-' + randomUUID() + '@example.invalid',
    password: randomBytes(24).toString('base64url'),
  }
  const { token } = await request('register', {
    ...credentials,
    profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1200 },
  })
  const { dishes } = await request('restaurants/search', { limit: 1 }, token)
  assert.equal(dishes.length, 1)
  await request('cart/items', { dish_id: dishes[0].id }, token)
  const { confirmation_id } = await request('orders/preview', {}, token)
  const receipt = await request('orders', { confirmation_id }, token)
  assert.equal(
    (await request('orders/recover', { confirmation_id }, token)).order_id,
    receipt.order_id,
  )
  assert.match(await (await fetch(base)).text(), /Twiggy Genie/)
  writeFileSync(
    statePath,
    JSON.stringify({ credentials, order: receipt.order_id, total: receipt.total }),
    {
      flag: 'wx',
      mode: 0o600,
    },
  )
} else {
  const state = JSON.parse(readFileSync(statePath, 'utf8'))
  const { token } = await request('login', state.credentials)
  const orders = await request('orders', undefined, token)
  assert.equal(orders.length, 1)
  assert.equal(orders[0].order_id, state.order)
  assert.equal(orders[0].total, state.total)
  const response = await fetch(base + '/mcp', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'track_order', arguments: { order_id: state.order } },
    }),
    signal: AbortSignal.timeout(15000),
  })
  assert.equal(response.status, 200)
  const tracked = (await response.json()).result.structuredContent
  assert.equal(tracked.order_id, state.order)
  assert.equal(tracked.total, state.total)
  console.log('PASS independent MCP receipt after ' + phase)
  assert.equal((await request('cart', undefined, token)).items.length, 0)
}
console.log('Clean Compose package verified phase ' + phase)

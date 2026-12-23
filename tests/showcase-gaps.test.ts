import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
const { seed } = await import('../server/seed.ts')
const { makeApp } = await import('../server/app.ts')
const { authenticate, evaluation } = await import('../server/auth.ts')
const { run, all, one } = await import('../server/db.ts')
const { evaluate } = await import('../bench/evaluate.ts')
const { samples } = await import('../server/seed.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
after(() => {
  server.closeAllConnections()
  server.close()
})
const profile = { city: 'Bengaluru', allergens: [], diet: 'veg', budget: 1500 }
const guest = () => evaluation(profile).token
const uid = (token: string) => authenticate('Bearer ' + token).uid
async function req(
  token: string,
  path: string,
  body?: object,
  expected = 200,
  method = body ? 'POST' : 'GET',
) {
  const r = await fetch(base + '/api/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await r.json()
  assert.equal(r.status, expected, path + ' ' + JSON.stringify(result))
  return result
}

test('account-controlled meal history and recommendations remain read-only', async () => {
  const a = guest(),
    b = guest(),
    start = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  await req(a, 'plans', { name: 'Example lunch', start, days: 1, meals: ['Lunch'], budget: 400 })
  const snapshot = await req(a, 'memory')
  assert.equal(snapshot.episodes.length, 1)
  assert.equal(snapshot.episodes[0].kind, 'plan created')
  assert.deepEqual((await req(b, 'memory')).episodes, [])
  await req(b, 'memory/episodes/' + snapshot.episodes[0].id, undefined, 404, 'DELETE')
  await req(a, 'memory', undefined, 200, 'DELETE')
  assert.deepEqual((await req(a, 'memory')).episodes, [])
  assert.equal((await req(a, 'plans')).length, 1)
  const reply = await fetch(base + '/api/chat', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + a, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Suggest something for a rainy evening' }),
  })
  const result = (await reply.text())
    .split('\n')
    .filter((t) => t.startsWith('data: '))
    .map((t) => JSON.parse(t.slice(6)))
    .find((t) => t.event === 'reply').value
  assert.equal(result.kind, 'results')
  assert.ok(result.dishes.every((d: { veg_type: string }) => d.veg_type === 'veg'))
  assert.equal((await req(a, 'cart')).items.length, 0)
})

test('administrator replays an official case in a separate database and preserves the baseline', async () => {
  const operator = guest(),
    outsider = guest()
  run('INSERT INTO platform_operators VALUES (?)', uid(operator))
  const seedCase = samples[0]
  const baseline = await evaluate(base, [seedCase])
  const before = all('SELECT uid,id FROM orders')
  const accounts = one<{ n: number }>('SELECT COUNT(*) n FROM users')!.n
  const input = { id: seedCase.id, runId: baseline.id }
  await req(outsider, 'bench/replay', input, 403)
  const replay = await req(operator, 'bench/replay', input)
  assert.notEqual(replay.id, baseline.id)
  assert.equal((await req(operator, 'runs/' + replay.id)).length, 1)
  assert.equal((await req(operator, 'runs/' + baseline.id)).length, 1)
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM users')!.n, accounts)
  assert.deepEqual(all('SELECT uid,id FROM orders'), before)
})

test('chat saves an explicit preferred range without changing the cart or account limit', async () => {
  const a = guest(),
    b = guest()
  async function say(text: string) {
    const response = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + a, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    return (await response.text())
      .split('\n')
      .filter((t) => t.startsWith('data: '))
      .map((t) => JSON.parse(t.slice(6)))
      .find((t) => t.event === 'reply').value
  }
  assert.equal((await say('Remember my preferred price range is ₹200 to ₹350')).kind, 'results')
  assert.equal((await say('Remember my preferred price range is ₹180 to ₹320')).kind, 'results')
  const saved = await req(a, 'memory')
  assert.deepEqual(saved.priceRange, { min: 180, max: 320 })
  assert.equal(saved.facts.filter((f: { kind: string }) => f.kind === 'price_range').length, 1)
  assert.equal(saved.facts.find((f: { kind: string }) => f.kind === 'price_range').origin, 'chat')
  assert.equal((await req(a, 'cart')).items.length, 0)
  assert.equal((await req(a, 'profile')).budget, 1500)
  assert.equal((await req(b, 'memory')).priceRange, null)
  const profile = await req(a, 'profile')
  await req(a, 'profile', { ...profile, memory: false }, 200, 'PUT')
  assert.equal((await say('Remember my favourite dish is Mysore Masala Dosa')).kind, 'error')
  assert.equal((await req(a, 'memory')).priceRange, null)
})

import assert from 'node:assert/strict'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { seed } = await import('../../server/seed.ts')
const { evaluation } = await import('../../server/auth.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const token = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1000 }).token
try {
  const api = async (path, payload, method = 'POST') => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    assert.ok(res.ok)
    return res.json()
  }
  const pick = async () =>
    (await api('recommendations', { limit: 20, meal: 'breakfast', reorder: true })).picks.find(
      (x) => x.dish.id === 'D0001',
    )
  await api('cart/items', { dish_id: 'D0001' })
  await api('orders', { confirmation_id: (await api('orders/preview', {})).confirmation_id })
  const prior = await pick()
  const learned = prior.reasons.find((s) => s.includes('from your previous orders'))
  assert.ok(learned)
  await api('memory', { kind: 'dish', value: prior.dish.name })
  const saved = await pick()
  const fact = (await api('memory', undefined, 'GET')).facts.find(
    (f) => f.kind === 'dish' && f.source === 'user',
  )
  assert.ok(saved.reasons.includes('Matches your saved dish preference.'))
  assert.ok(!saved.reasons.includes(learned))
  await api('memory/' + fact.key, undefined, 'DELETE')
  assert.equal(await pick(), undefined)
  const after = await api('recommendations', { limit: 20, meal: 'breakfast' })
  assert.ok(
    after.picks.length > 0 &&
      after.picks.every((x) => !x.reasons.includes('Matches your saved dish preference.')),
  )
  assert.equal((await api('orders', undefined, 'GET')).length, 1)
  console.log(
    'PASS 11-609 inferred reason:',
    learned,
    'explicit dish reason replaced it, removed after deletion, purchase provenance retained',
  )
} finally {
  server.closeAllConnections()
  server.close()
}

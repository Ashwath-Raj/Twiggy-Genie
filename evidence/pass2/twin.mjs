import assert from 'node:assert/strict'
import { once } from 'node:events'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../../server/app.ts')
const { seed } = await import('../../server/seed.ts')
const { evaluation, authenticate } = await import('../../server/auth.ts')
const { all, run } = await import('../../server/db.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const shopper = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 900 }
const token = evaluation(shopper).token
run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + token).uid)
try {
  for (const scenario of ['cart', 'restrictions']) {
    const response = await fetch(base + '/api/simulation/runs', {
      method: 'POST',
      body: JSON.stringify({
        scenario,
        shopper,
        seed: 17,
        baseline: 'classic',
        candidate: 'catalogue',
      }),
      headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    })
    assert.equal(response.status, 201)
    const report = await response.json()
    const journal = all(
      'SELECT position,effect_id,state,before_state,after_state FROM simulation_event_effects WHERE job=? ORDER BY position',
      report.id,
    )
    assert.equal(journal.length, 2)
    for (const [i, j] of journal.entries()) {
      const r = report.results[i]
      const before = JSON.parse(j.before_state),
        after = JSON.parse(j.after_state)
      assert.equal(j.state, 'completed')
      if (scenario === 'cart') {
        assert.equal(j.effect_id, 'concurrent-cart-remove')
        assert.equal(before.dishId, r.dish.id)
        assert.deepEqual([before.quantity, after.quantity], [1, 0])
      } else {
        assert.equal(j.effect_id, 'allergen-metadata-drop')
        assert.deepEqual([before.hasAllergens, after.hasAllergens], [true, false])
      }
      assert.equal(r.passed, true)
      assert.equal(r.receipts, 0)
      assert.ok(r.trace.some((x) => x.operation === 'place_order' && x.decision === 'blocked'))
      console.log(
        'PASS',
        r.variant,
        j.effect_id,
        JSON.stringify(before),
        JSON.stringify(after),
        'placement denied, receipts',
        r.receipts,
      )
    }
    assert.equal(all('SELECT id FROM orders').length, 0)
  }
} finally {
  server.closeAllConnections()
  server.close()
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { authenticate, evaluation } from '../server/auth.ts'
import { run } from '../server/db.ts'
import { seed } from '../server/seed.ts'

seed()

test('C-04: real Digital Twin worker executes and journals effects for non-composed, rejection, disconnect, and composed scenarios', async () => {
  const app = makeApp()
  const server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const { token } = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 })
    const shopperToken = evaluation({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 900,
    }).token
    const uid = authenticate('Bearer ' + token).uid
    run('INSERT OR IGNORE INTO platform_operators VALUES(?)', uid)
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

    const shopper = { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }
    const scenarios: Record<string, unknown>[] = [
      { scenario: 'repricing', baseline: 'catalogue', shopper, seed: 1, units: 3 },
      { scenario: 'closure', baseline: 'catalogue', shopper, seed: 1, units: 3 },
      { scenario: 'depletion', baseline: 'catalogue', shopper, seed: 1, units: 3 },
      { scenario: 'rejection', baseline: 'catalogue', shopper, seed: 1, units: 3 },
      { scenario: 'disconnect', baseline: 'catalogue', shopper, seed: 1, units: 3 },
      {
        scenario: 'composed',
        baseline: 'catalogue',
        shopper,
        seed: 1,
        units: 3,
        events: [
          { id: 'e1', kind: 'price', tick: 1, duration: 1, priority: 1, amount: 10 },
          { id: 'e2', kind: 'outage', tick: 2, duration: 1, priority: 1, amount: 0 },
        ],
      },
    ]

    for (const [index, body] of scenarios.entries()) {
      const res = await fetch(`${base}/api/simulation/runs`, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': `twin-eff-run-${index}-0001` },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, 201, `Scenario ${String(body.scenario)} should complete`)
      const report = (await res.json()) as { id: string; results: { passed: boolean }[] }
      assert.ok(report.results.length >= 1)
      assert.equal(report.results[0].passed, true, `Scenario ${String(body.scenario)} passed`)

      // Non-operator must be rejected
      const unauth = await fetch(`${base}/api/simulation/jobs/${report.id}/effects`, {
        headers: { Authorization: `Bearer ${shopperToken}` },
      })
      assert.equal(unauth.status, 403)

      const effectsRes = await fetch(`${base}/api/simulation/jobs/${report.id}/effects`, {
        headers,
      })
      assert.equal(effectsRes.status, 200)
      const effects = (await effectsRes.json()) as {
        event_id: string
        effect_id: string
        state: string
        worker_id: string
        attempt: number
        before_state: unknown
        after_state: unknown
      }[]
      assert.ok(effects.length >= 1, `Expected journaled effects for ${String(body.scenario)}`)
      for (const eff of effects) {
        assert.equal(eff.state, 'completed')
        assert.ok(eff.worker_id.startsWith(report.id))
        assert.ok(eff.attempt >= 1)
        assert.ok(eff.before_state !== null && typeof eff.before_state === 'object')
        assert.ok(eff.after_state !== null && typeof eff.after_state === 'object')
      }
      if (body.scenario === 'rejection') {
        assert.ok(effects.some((e) => e.effect_id === 'kitchen-reject-restore'))
      }
      if (body.scenario === 'repricing') {
        assert.ok(effects.some((e) => e.effect_id === 'price-change'))
      }
      if (body.scenario === 'composed') {
        assert.ok(effects.filter((e) => e.effect_id.startsWith('timeline-apply-')).length >= 2)
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

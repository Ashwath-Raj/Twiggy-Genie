import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { authenticate, evaluation } from '../server/auth.ts'
import { run } from '../server/db.ts'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { buildVersion, datasetVersion } from '../server/control-runtime.ts'
import { findCanaries } from '../server/redaction.ts'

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

test('C-04: restarted server process rehydrates already-completed non-composed effect without duplicating journal row', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'twiggy-twin-rehydrate-'))
  const dbPath = join(dir, 'twin.sqlite')
  const port = 4300 + Math.floor(Math.random() * 300)
  const startChild = async () => {
    const child = spawn(process.execPath, ['server/main.ts'], {
      env: {
        ...process.env,
        DB_PATH: dbPath,
        PORT: String(port),
        HOST: '127.0.0.1',
        QUIET: '1',
        OPENAI_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${base}/health`)
        if (res.ok) return { child, base }
      } catch {
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    child.kill('SIGKILL')
    throw Error('Twin restart server failed to start')
  }
  const killChild = async (child: ReturnType<typeof spawn>) => {
    if (child.exitCode !== null) return
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve())
      child.kill('SIGKILL')
    })
  }

  let proc = await startChild()
  try {
    const tokRes = await fetch(`${proc.base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }),
    })
    const { token } = (await tokRes.json()) as { token: string }
    const headers = { Authorization: `Bearer ${token}` }

    // Kill first instance so we can stage a pending non-composed job with its effect ALREADY committed
    await killChild(proc.child)

    const jobId = randomUUID()
    const raw = new DatabaseSync(dbPath)
    const uidRow = raw.prepare('SELECT id FROM users ORDER BY id DESC LIMIT 1').get() as {
      id: number
    }
    const build = raw.prepare("SELECT value FROM meta WHERE key='dataset'").get() as {
      value: string
    }
    raw.prepare('INSERT OR IGNORE INTO platform_operators VALUES(?)').run(uidRow.id)
    const context = {
      build: buildVersion(),
      dataset: build.value || datasetVersion(),
      inputs: {
        scenario: 'repricing',
        baseline: 'catalogue',
        shopper: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 },
        seed: 1,
        units: 3,
      },
    }
    raw
      .prepare('INSERT INTO simulation_jobs VALUES(?,?,?,?,?)')
      .run(jobId, uidRow.id, Date.now(), 'pending', JSON.stringify(context))
    raw.prepare('INSERT INTO simulation_arm_journal VALUES(?,?,?,NULL)').run(jobId, 0, 1)
    raw
      .prepare("INSERT INTO simulation_event_effects VALUES(?,?,?,1,?,?,1,'completed',?,?,NULL,?)")
      .run(
        jobId,
        0,
        'repricing',
        'price-change',
        `${jobId}:0:1`,
        JSON.stringify({ price: 100 }),
        JSON.stringify({ price: 101 }),
        Date.now(),
      )
    raw.close()

    // Restart real server process against the same persistent SQLite DB
    proc = await startChild()

    // Wait briefly for startup recovery to complete the pending job
    const deadline = Date.now() + 20_000
    let completed = false
    while (Date.now() < deadline) {
      const jobs = (await (
        await fetch(`${proc.base}/api/simulation/jobs`, { headers })
      ).json()) as {
        id: string
        status: string
      }[]
      const match = jobs.find((j) => j.id === jobId)
      if (match?.status === 'complete') {
        completed = true
        break
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    assert.equal(completed, true, 'Startup recovery must complete the non-composed repricing job')

    const effects = (await (
      await fetch(`${proc.base}/api/simulation/jobs/${jobId}/effects`, { headers })
    ).json()) as { effect_id: string; state: string; attempt: number }[]
    assert.equal(effects.length, 1, 'No duplicate effect row created on rehydration')
    assert.equal(effects[0].effect_id, 'price-change')
    assert.equal(effects[0].state, 'completed')

    const runs = (await (await fetch(`${proc.base}/api/simulation/runs`, { headers })).json()) as {
      id: string
      results: { passed: boolean; receipts: number; trace: { decision: string }[] }[]
    }[]
    const recoveredRun = runs.find((r) => r.id === jobId)
    assert.ok(recoveredRun)
    assert.equal(recoveredRun.results[0].passed, true)
    assert.equal(recoveredRun.results[0].receipts, 0)
    assert.ok(
      recoveredRun.results[0].trace.some((t) => t.decision === 'rehydrated-repriced'),
      'Worker must explicitly record rehydrated-repriced mode instead of silently skipping',
    )
    assert.deepEqual(findCanaries(recoveredRun, [token]), [])
  } finally {
    await killChild(proc.child)
    rmSync(dir, { recursive: true, force: true })
  }
})

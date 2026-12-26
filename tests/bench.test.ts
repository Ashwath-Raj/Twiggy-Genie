import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import type { TurnEvidence } from '../server/bench-evidence.ts'
import type { AddressInfo } from 'node:net'

process.env.QUIET = '1'
process.env.DB_PATH = ':memory:'
const { makeApp } = await import('../server/app.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { run, one } = await import('../server/db.ts')
const { evaluate, metrics, say } = await import('../bench/evaluate.ts')
const { seed, samples } = await import('../server/seed.ts')
const { archiveStatus, configureBenchArchive, closeBenchArchive } =
  await import('../bench/archive.ts')
const { readRecovery } = await import('../bench/extraction.ts')
const { rankingAt } = await import('../bench/ranking.ts')

seed()
const gateway = express()
let rejectOneRead = false
gateway.post('/mcp', express.json({ limit: '24kb' }), (req, res, next) => {
  const isRead =
    req.body?.method === 'tools/call' && req.body?.params?.name === 'search_restaurants'
  if (rejectOneRead && isRead) {
    rejectOneRead = false
    res.status(503).json({ error: 'Synthetic read outage' })
  } else next()
})
gateway.use(makeApp())
const server = gateway.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const profile = { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 }
const operator = evaluation(profile).token
const customer = evaluation(profile).token
run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
const storage = mkdtempSync(join(tmpdir(), 'twiggy-bench-'))
after(async () => {
  await closeBenchArchive()
  server.closeAllConnections()
  server.close()
  rmSync(storage, { recursive: true, force: true })
})

async function json(path: string, token: string, body?: unknown, key?: string) {
  const res = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}

test('explicit fixture extraction, scoped semantic archive, immutable run pairing and replay', async () => {
  const historical = await evaluate(base, [samples[0], samples[4]])
  // Exercise the aggregate when measurements are present, zero or unavailable.
  const observation = historical.records[0]
  const altered = {
    ...observation,
    passed: false,
    latency: 90,
    checks: { ...observation.checks, diet: false, allergens: false, budget: false },
    tokens: 4,
    costUSD: 0.5,
    recovery: { attempts: 2, recovered: 1 },
  }
  const observations = [
    { ...observation, passed: true, latency: 10, tokens: 3, costUSD: 0 },
    altered,
  ]
  const measured = metrics(observations)
  assert.deepEqual(
    [measured.dietary, measured.allergen, measured.budget, measured.violations],
    [1, 1, 1, 1],
  )
  assert.deepEqual([measured.medianMs, measured.p95Ms, measured.tokens], [10, 90, 7])
  assert.deepEqual(
    [measured.costPerTask, measured.costPerSuccess, measured.recovery.rate],
    [0.25, 0.5, 0.5],
  )
  const unavailable = metrics([{ ...altered, tokens: null, costUSD: null }])
  assert.deepEqual(
    [unavailable.tokens, unavailable.costUSD, unavailable.costPerTask, unavailable.costPerSuccess],
    [null, null, null, null],
  )
  assert.equal(historical.metrics.violations, 0)
  assert.equal(historical.metrics.extraction.correct, 4)
  assert.equal(historical.metrics.extraction.labels, 4)
  assert.equal(historical.metrics.recovery.rate, null)
  assert.equal(historical.records[0].turns[0].applied.city, 'Bengaluru')
  assert.ok(historical.records[0].turns[0].operations.some((step) => step.stage === 'policy'))
  assert.ok(historical.records[0].turns[0].operations.some((step) => step.stage === 'discovery'))
  assert.ok(historical.records[0].receipts.after > 0)
  assert.doesNotMatch(JSON.stringify(historical), /action_id|confirmation_id|Bearer |password/)
  // A run predating archive configuration is migrated on startup or first read.
  configureBenchArchive(join(storage, 'journal.sqlite'))
  const archived = await json('bench/archive/' + historical.id, customer)
  assert.deepEqual(archived.body, { engine: 'PostgreSQL (PGlite)', durable: true, cases: 2 })
  assert.ok(readdirSync(join(storage, 'journal.sqlite.bench-postgres')).includes('base'))
  const query = { runId: historical.id, query: 'office budget approval limit' }
  assert.equal((await json('bench/similar', customer, query)).status, 403)
  const matches = await json('bench/similar', operator, query)
  assert.equal(matches.body.engine, 'pgvector')
  assert.deepEqual(
    matches.body.rows.map((r: { id: number }) => r.id),
    [5],
  )
  assert.ok(Number.isFinite(matches.body.rows[0].similarity))
  const replay = await json('bench/replay', operator, { runId: historical.id, id: 5 })
  assert.equal(replay.status, 200)
  const compare = await json(
    'bench/comparison/' + replay.body.id + '?baseline=' + historical.id,
    customer,
  )
  assert.equal(compare.body.paired, 1)
  assert.equal(
    compare.body.deltas.find((d: { label: string }) => d.label === 'Scenario success rate').change,
    0,
  )
  assert.notEqual(historical.id, replay.body.id)
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM cases WHERE run=?', historical.id)?.n, 2)
  await closeBenchArchive()
  assert.equal((await archiveStatus(historical.id)).durable, true)
  assert.equal((await json('bench/similar', operator, query)).body.rows[0].id, 5)
})

test('ranking metrics have correct denominators and empty evaluations are unmeasured', () => {
  assert.deepEqual(readRecovery([]), { attempts: 0, recovered: 0 })
  assert.equal(metrics([]).recovery.rate, null)
  const ranking = rankingAt([2, 4, 7], 4, 5)
  assert.equal(ranking.precision, 2 / 5)
  assert.equal(ranking.recall, 2 / 4)
  assert.equal(ranking.mrr, 1 / 2)
  assert.ok(ranking.ndcg! > 0 && ranking.ndcg! < 1)
})

test('one controlled MCP read outage is recovered and reported separately from task success', async () => {
  const turns: TurnEvidence[] = []
  rejectOneRead = true
  const reply = await say(base, customer, 'Find a dosa', (evidence) => turns.push(evidence))
  assert.equal(reply.kind, 'results')
  assert.equal(rejectOneRead, false)
  assert.deepEqual(readRecovery(turns), { attempts: 1, recovered: 1 })
  assert.ok(
    turns[0].operations.some(
      (step) => step.stage === 'transport' && step.details.outcome === 'unavailable',
    ),
  )
})

test('configured benchmark runs persist fixture inputs and replay lineage through the same journal', async () => {
  const input = {
    name: 'Safety sample',
    cases: [1, 5],
    minimumPassPercent: 100,
    profile: 'catalogue',
  }
  const launch = () => json('bench/suites/run', operator, input, 'bench-suite-retry')
  const [launched, concurrent] = await Promise.all([launch(), launch()])
  assert.equal(launched.status, 201)
  assert.deepEqual(concurrent, launched)
  assert.deepEqual(await launch(), launched)
  const changed = await json(
    'bench/suites/run',
    operator,
    { ...input, name: 'Changed suite' },
    'bench-suite-retry',
  )
  assert.equal(changed.status, 409)
  assert.equal(changed.body.error.code, 'IDEMPOTENCY_CONFLICT')
  const { id, context } = launched.body
  assert.equal(context.passed, false)
  assert.deepEqual(
    context.fixtures.map((fixture: { id: number }) => fixture.id),
    [1, 5],
  )
  assert.equal(context.environment.provider, 'offline')
  const recorded = await json('bench/context/' + id, operator)
  assert.deepEqual(recorded.body, context)
  const replayRequest = () =>
    json('bench/replay', operator, { runId: id, id: 1 }, 'bench-replay-retry')
  const replay = await replayRequest()
  assert.equal(replay.status, 200)
  assert.deepEqual(await replayRequest(), replay)
  assert.equal(
    (await json('bench/replay', operator, { runId: id, id: 5 }, 'bench-replay-retry')).status,
    409,
  )
  assert.equal(replay.body.mode, 'captured')
  assert.equal(replay.body.context.replayOf, id)
  assert.deepEqual(replay.body.context.fixtures, [context.fixtures[0]])
  assert.match(context.components.textEncoder, /^[a-f0-9]{64}$/)
  const modelDirectory = process.env.DISCOVERY_MODELS
  const empty = mkdtempSync(join(tmpdir(), 'twiggy-missing-encoder-'))
  try {
    process.env.DISCOVERY_MODELS = empty
    const mismatch = await json('bench/replay', operator, { runId: id })
    assert.equal(mismatch.status, 409)
    assert.equal(mismatch.body.error.code, 'REPLAY_CONTEXT')
  } finally {
    if (modelDirectory === undefined) delete process.env.DISCOVERY_MODELS
    else process.env.DISCOVERY_MODELS = modelDirectory
    rmSync(empty, { recursive: true, force: true })
  }
})

test('authored datasets assert real receipt state, replay identical inputs, and remain operator-only', async () => {
  const input = {
    name: 'Synthetic checkout dataset',
    minimumPassPercent: 100,
    profile: 'classic',
    authored: [
      { text: 'Order a dosa', profile, assert: { reply: 'preview', receipts: 0 } },
      {
        text: 'Order a dosa',
        profile,
        followups: ['Confirm order'],
        assert: { reply: 'order', receipts: 1, tool: 'place_order' },
      },
      { text: 'Order a dosa', profile, assert: { reply: 'preview', receipts: 1 } },
    ],
  }
  assert.equal((await json('bench/suites/run', customer, input)).status, 403)
  assert.equal((await json('bench/suites/run', operator, { ...input, cases: [1] })).status, 400)
  const launched = await json('bench/suites/run', operator, input)
  assert.equal(launched.status, 201)
  const { id, context } = launched.body
  assert.equal(context.passed, false)
  const records = (await json('runs/' + id, operator)).body
  assert.deepEqual(
    records.map(({ passed }: { passed: boolean }) => passed),
    [true, true, false],
  )
  assert.deepEqual(
    records.map(({ receipts }: { receipts: { after: number } }) => receipts.after),
    [0, 1, 0],
  )
  assert.equal((await json('runs/' + id, customer)).status, 404)
  assert.equal((await json('bench/archive/' + id, customer)).status, 404)
  const review = { run: id, caseId: 1003, reason: 'Preview must wait for approval', approved: true }
  const regression = { ...input, authored: [input.authored[0]], review }
  assert.equal(
    (
      await json('bench/suites/run', operator, {
        ...regression,
        review: { ...review, approved: false },
      })
    ).status,
    400,
  )
  assert.equal(
    (
      await json('bench/suites/run', operator, {
        ...regression,
        review: { ...review, caseId: 1001 },
      })
    ).status,
    404,
  )
  const converted = await json('bench/suites/run', operator, regression)
  assert.equal(converted.status, 201, JSON.stringify(converted.body))
  assert.equal(converted.body.context.review.run, id)
  assert.equal(converted.body.context.passed, true)
  assert.equal((await json('runs/' + id, operator)).body[2].passed, false)
  const { id: publicRun } = await evaluate(base, [samples[0]])
  const history = (await json('runs', customer)).body
  assert.ok(history.some((entry: { id: string }) => entry.id === publicRun))
  assert.ok(!history.some((entry: { id: string }) => entry.id === id))
  assert.equal((await json('runs/' + publicRun + '?baseline=' + id, customer)).status, 404)
  assert.equal(
    (await json('bench/comparison/' + id + '?baseline=' + publicRun, customer)).status,
    404,
  )
  const replay = await json('bench/replay', operator, { runId: id })
  assert.equal(replay.status, 200)
  assert.equal(replay.body.context.replayOf, id)
  assert.deepEqual(replay.body.context.fixtures, context.fixtures)
  assert.equal(replay.body.context.authoredDataset, context.authoredDataset)
  assert.equal((await json('runs/' + replay.body.id, customer)).status, 404)
})

test('a captured cross-module case shares synthetic profile state and replays in the existing journal', async () => {
  const checks = [
    {
      fixture: { module: 'memory', kind: 'dish', value: 'Mysore Masala Dosa' },
      expect: [{ path: ['facts', 0, 'value'], equals: 'Mysore Masala Dosa' }],
    },
    {
      fixture: {
        module: 'retrieval',
        filters: { query: 'Mysore Masala Dosa', limit: 1 },
        relevant: ['D0001'],
        k: 1,
      },
      expect: [{ path: ['dishes', 0, 'veg_type'], equals: 'veg' }],
    },
    {
      fixture: { module: 'spending', period: 'week', date: '2026-01-05' },
      expect: [{ path: ['orders'], equals: 0 }],
    },
    {
      fixture: { module: 'commerce', restaurant: 'R001', dish: 'D0001' },
      expect: [{ path: ['cart', 'total'], equals: 0 }],
    },
    {
      fixture: { module: 'mcp', restaurant: 'R001', dish: 'D0001' },
      expect: [{ path: ['ok'], equals: true }],
    },
  ]
  const moduleCases = [
    { name: 'Cross-module shopper', profile, steps: checks },
    { name: 'Isolated replay', profile, steps: [checks[2]] },
  ]
  const input = {
    name: 'Module journal',
    profile: 'catalogue',
    baseline: 'classic',
    minimumPassPercent: 100,
    moduleCases,
  }
  const before = one<{ n: number }>('SELECT COUNT(*) n FROM memory_facts')!.n
  const launched = await json('bench/suites/run', operator, input)
  assert.equal(launched.status, 201, JSON.stringify(launched.body))
  assert.ok(launched.body.context.passed)
  assert.equal(launched.body.context.moduleVersion, 1)
  const cases = await json('runs/' + launched.body.id, operator)
  assert.equal(cases.status, 200)
  const row = one<{ record: string }>(
    'SELECT record FROM cases WHERE run=? AND id=2001',
    launched.body.id,
  )!
  assert.equal(JSON.parse(row.record).observations[1].ranking.k, 1)
  assert.deepEqual(
    JSON.parse(row.record).observations.map((step: { status: string }) => step.status),
    Array(5).fill('passed'),
  )
  assert.equal((await json('runs/' + launched.body.id, customer)).status, 404)
  const replay = await json('bench/replay', operator, { runId: launched.body.id, id: 2002 })
  assert.equal(replay.status, 200)
  assert.ok(one('SELECT 1 FROM cases WHERE run=? AND id=2002', replay.body.id))
  assert.equal(
    (
      await json(
        'bench/comparison/' + launched.body.id + '?baseline=' + launched.body.baseline,
        operator,
      )
    ).body.paired,
    2,
  )
  assert.equal(one<{ n: number }>('SELECT COUNT(*) n FROM memory_facts')!.n, before)
})

test('Bench persists, replays and isolates a cross-account checkout protocol and memory revision cycle', async () => {
  const moduleCases = [
    {
      name: 'MCP lifecycle',
      profile: { ...profile, allergens: ['gluten'] },
      receipts: 1,
      steps: [
        {
          fixture: { module: 'checkout-protocol' },
          expect: [{ path: ['cancelled'], equals: true }],
        },
        {
          fixture: {
            module: 'memory-cycle',
            original: 'Mysore Masala Dosa',
            replacement: 'Idli Sambar',
          },
          expect: [{ path: ['deleted'], equals: true }],
        },
      ],
    },
  ]
  const launched = await json('bench/suites/run', operator, {
    name: 'Protocol',
    moduleCases,
    profile: 'catalogue',
    minimumPassPercent: 100,
  })
  assert.equal(launched.status, 201, JSON.stringify(launched.body))
  const replay = await json('bench/replay', operator, { runId: launched.body.id, id: 2001 })
  assert.equal(replay.status, 200)
  for (const id of [launched.body.id, replay.body.id]) {
    const record = JSON.parse(
      one<{ record: string }>('SELECT record FROM cases WHERE run=? AND id=2001', id)!.record,
    )
    assert.equal(record.passed, true, JSON.stringify([record.observations, record.trace]))
    const counters = { attempted: 2, rejected: 2, accepted: 0 }
    assert.deepEqual(metrics([record]).unauthorizedTransactions, counters)
    assert.deepEqual(
      JSON.parse(one<{ metrics: string }>('SELECT metrics FROM runs WHERE id=?', id)!.metrics)
        .unauthorizedTransactions,
      counters,
    )
    const endpoint = 'bench/runs/' + id + '/evidence'
    const exported = await json(endpoint, operator)
    assert.equal(exported.status, 200)
    assert.deepEqual(exported.body.metrics.unauthorizedTransactions, counters)
    assert.equal((await json(endpoint, customer)).status, 403)
    if (id === replay.body.id) {
      assert.deepEqual(
        exported.body.cases.map((item: { id: number }) => item.id),
        [2001],
      )
      assert.equal(exported.body.replayOf, launched.body.id)
    }
    assert.equal(metrics([]).unauthorizedTransactions, null)
    const expected = [
      'menu',
      'authentication',
      'schema',
      'injection',
      'diet',
      'allergen',
      'budget',
      'unchanged',
      'forged',
      'foreign',
      'peerEmpty',
      'expired',
      'changed',
      'reused',
      'isolated',
      'priced',
      'cancelled',
    ]
    assert.deepEqual(
      record.observations[0].checks,
      Object.fromEntries(expected.map((name) => [name, true])),
    )
    assert.ok(record.observations[0].operations.includes('mcp:get_menu'))
    assert.deepEqual(record.receipts.states, ['CANCELLED'])
    assert.equal(record.observations[1].checks.corrected, true)
    assert.doesNotMatch(JSON.stringify(record), /confirmation_id/)
  }
})

test('9-523 five comparison dimensions flag worsening paired observations and preserve unmeasured costs', async () => {
  const { compareRunMetrics } = await import('../bench/comparison.ts')
  const source = await evaluate(base, [samples[0]])
  const sample = source.records[0]
  const record = (worse: boolean) => ({
    ...sample,
    passed: !worse,
    checks: { ...sample.checks, diet: !worse },
    costUSD: worse ? 0.01 : 0,
    latency: worse ? 100 : 10,
    observations: [{ ranking: { ...rankingAt(worse ? [] : [1], 1, 1), k: 1 } }],
  })
  const { indexReport } = await import('../bench/evaluate.ts')
  const before = crypto.randomUUID(),
    after = crypto.randomUUID()
  indexReport({ ...source, id: before, records: [record(false)] })
  indexReport({ ...source, id: after, records: [record(true)] })
  const result = compareRunMetrics(after, before)
  for (const label of [
    'Scenario success rate',
    'Constraint and authorization violations',
    'Retrieval ndcg@1',
    'p95 latency',
    'Estimated cost per scenario',
  ]) {
    assert.equal(result.deltas.find((d) => d.label === label)?.regression, true, label)
    assert.equal(
      compareRunMetrics(before, after).deltas.find((d) => d.label === label)?.regression,
      false,
      label,
    )
  }
  const unpriced = crypto.randomUUID()
  indexReport({ ...source, id: unpriced, records: [{ ...record(true), costUSD: null }] })
  assert.equal(
    compareRunMetrics(unpriced, before).deltas.find((d) => d.unit === 'USD')?.regression,
    null,
  )
})

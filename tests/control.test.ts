import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { run, one } = await import('../server/db.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { Workflow, flowSteps, activeVariant, modelSettings, budgets } =
  await import('../server/control-runtime.ts')
seed()
const app = makeApp()
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
after(() => {
  server.closeAllConnections()
  server.close()
})
const profile = { diet: 'veg', city: 'Bengaluru', allergens: [], budget: 500 }
const operator = evaluation(profile).token
const user = evaluation(profile).token
run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + operator).uid)
async function request(path: string, token: string, body?: object, key?: string) {
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, value: await r.json() }
}

test('operator-only workflow registry and redacted transition trace', async () => {
  assert.equal((await request('control', user)).status, 403)
  const f = new Workflow()
  f.route('discover')
  f.step('discovery', 'search_restaurants', 4, { candidates: ['D0001'] })
  f.finish('results')
  const detail = await request('control/workflows/' + f.id, operator)
  assert.equal(detail.status, 200)
  assert.equal(detail.value[0].details.candidates[0], 'D0001')
  assert.ok(!JSON.stringify(detail.value).includes(operator))
  assert.equal((await request('control/workflows/' + f.id, user)).status, 403)
  assert.deepEqual(flowSteps(f.id), detail.value)
})

test('supervisor enforces capability, retry, mutation and call budgets before execution', () => {
  const read = new Workflow()
  read.route('discover')
  assert.throws(() => read.before('place_order', {}), { code: 'PLAN_CONFLICT' })
  read.before('get_menu', { restaurant_id: 'R001' })
  read.before('get_menu', { restaurant_id: 'R001' })
  assert.throws(() => read.before('get_menu', { restaurant_id: 'R001' }), { code: 'LOOP' })
  const write = new Workflow()
  write.route('confirm')
  write.before('add_to_cart', { dish_id: 'D0001' })
  assert.throws(() => write.before('add_to_cart', { dish_id: 'D0001' }), { code: 'LOOP' })
  assert.throws(() => write.before('place_order', {}), { code: 'PLAN_CONFLICT' })
  const limit = new Workflow()
  for (let i = 0; i < budgets.calls; i++) limit.before('search_restaurants', { limit: i + 1 })
  assert.throws(() => limit.before('view_cart', {}), { code: 'LIMIT' })
})

test('operator experiment executes paired read plans and supports gated promotion and rollback', async () => {
  const before = one<{ n: number }>('select count(*) n from users')!.n
  const baseline = { variant: 'catalogue', workflow: 'single', reads: 'sequential' }
  const candidate = { variant: 'classic', workflow: 'specialists', reads: 'parallel' }
  const start = () =>
    request('control/experiments', operator, { baseline, candidate }, 'experiment-retry')
  const [run1, duplicate] = await Promise.all([start(), start()])
  assert.deepEqual(run1, duplicate)
  assert.deepEqual(run1, await start())
  assert.equal(
    (
      await request(
        'control/experiments',
        operator,
        { baseline, candidate, allowHosted: true },
        'experiment-retry',
      )
    ).status,
    409,
  )
  assert.equal(run1.status, 200, JSON.stringify(run1.value))
  const report = run1.value
  assert.equal(report.baseline.calls, 13)
  assert.equal(report.candidate.calls, 13)
  assert.equal(report.candidate.samples.length, 7)
  assert.deepEqual(
    report.suites.map(({ name, cases }: { name: string; cases: number }) => [name, cases]),
    [
      ['discovery', 4],
      ['constraints', 2],
      ['planning', 1],
    ],
  )
  assert.deepEqual(
    report.baseline.samples.map((sample: { suiteId: string; id: string }) => [
      sample.suiteId,
      sample.id,
    ]),
    report.candidate.samples.map((sample: { suiteId: string; id: string }) => [
      sample.suiteId,
      sample.id,
    ]),
  )
  for (const arm of [report.baseline, report.candidate]) {
    const planning = arm.samples.find(
      (sample: { suiteId: string }) => sample.suiteId === 'planning',
    )
    assert.deepEqual(planning.stages, ['generate_meal_plan'])
    assert.equal(planning.calls, 1)
    assert.ok(planning.hit && planning.candidates.length === 1)
    const { initialPlans, savedPlans, cartLines, orders } = planning.evidence
    assert.deepEqual([initialPlans, savedPlans, cartLines, orders], [0, 1, 0, 0])
  }
  assert.equal(report.baseline.violations, 0)
  assert.equal(report.candidate.cost, 0)
  assert.equal(before, one<{ n: number }>('select count(*) n from users')!.n)
  assert.equal(report.eligible, false)
  assert.equal((await request('control/promote', operator, { id: report.id })).status, 409)
  const paired = (
    await request('control/experiments', operator, {
      baseline,
      candidate: { ...baseline, variant: 'classic' },
    })
  ).value
  assert.equal(paired.eligible, true, JSON.stringify(paired.suites))
  {
    const original = one<{ result: string; dataset: string; build: string }>(
      'SELECT result,dataset,build FROM control_experiments WHERE id=?',
      paired.id,
    )!
    const overview = (await request('control', operator)).value
    const exported = overview.experiments.find((entry: { id: string }) => entry.id === paired.id)
    assert.deepEqual(exported.manifest, paired.manifest)
    assert.deepEqual(exported.candidate.samples, paired.candidate.samples)
    for (const corrupt of [
      (value: typeof paired) => {
        value.baseline.samples[0].stages = ['made-up']
      },
      (value: typeof paired) => {
        value.candidate.samples[0].candidates = []
      },
      (value: typeof paired) => {
        value.candidate.samples[0].cost = -1
      },
      (value: typeof paired) => {
        value.candidate.samples[0].tokens = null
      },
      (value: typeof paired) => {
        value.candidate.samples[0].ms = -1
      },
      (value: typeof paired) => {
        value.candidate.calls++
      },
      (value: typeof paired) => {
        value.candidate.samples.push(value.candidate.samples[0])
      },
      (value: typeof paired) => {
        value.candidate.samples.at(-1).evidence.total = 99999
      },
      (value: typeof paired) => {
        value.candidate.samples.pop()
      },
      (value: typeof paired) => {
        value.candidate.samples.at(-1).violations = 1
      },
      (value: typeof paired) => {
        delete value.baseline.components
      },
      (value: typeof paired) => {
        value.candidate.components.compatibility = 'stale'
      },
    ]) {
      const evidence = JSON.parse(original.result)
      corrupt(evidence)
      run('UPDATE control_experiments SET result=? WHERE id=?', JSON.stringify(evidence), paired.id)
      assert.equal((await request('control/promote', operator, { id: paired.id })).status, 409)
    }
    for (const field of ['build', 'dataset']) {
      run(
        'UPDATE control_experiments SET result=?,build=?,dataset=? WHERE id=?',
        original.result,
        field === 'build' ? 'stale' : original.build,
        field === 'dataset' ? 'stale' : original.dataset,
        paired.id,
      )
      assert.equal((await request('control/promote', operator, { id: paired.id })).status, 409)
    }
    run(
      'UPDATE control_experiments SET result=?,build=?,dataset=? WHERE id=?',
      original.result,
      original.build,
      original.dataset,
      paired.id,
    )
    const promote = () => request('control/promote', operator, { id: paired.id }, 'promote-retry')
    assert.equal((await promote()).status, 200)
    assert.equal((await promote()).status, 200)
    assert.equal(activeVariant(), 'classic')
    const id = one<{ id: number }>('select max(id) id from control_versions')!.id
    const rollback = () => request('control/rollback', operator, { version: id }, 'rollback-retry')
    const originalLimit = budgets.modelOutputTokens
    try {
      budgets.modelOutputTokens++
      const stale = await rollback()
      assert.equal(stale.status, 409)
      assert.equal(stale.value.error.code, 'REGRESSION')
      assert.equal(activeVariant(), 'classic')
    } finally {
      budgets.modelOutputTokens = originalLimit
    }
    assert.equal((await rollback()).status, 200)
    assert.equal((await rollback()).status, 200)
    assert.equal((await promote()).status, 200)
    assert.equal(activeVariant(), 'catalogue')
    assert.equal((await request('control/promote', operator, { id: paired.id })).status, 409)
    const stored = one<{ result: string }>(
      'SELECT result FROM control_experiments WHERE id=?',
      paired.id,
    )!
    const broken = JSON.parse(stored.result)
    broken.candidate.samples.find((sample: { id: string }) => sample.id === 'budget').violations = 1
    run('UPDATE control_experiments SET result=? WHERE id=?', JSON.stringify(broken), paired.id)
    assert.equal((await request('control/promote', operator, { id: paired.id })).status, 409)
  }
  assert.equal((await request('control/experiments', user, { baseline, candidate })).status, 403)
  assert.equal(
    (
      await request('control/experiments', operator, {
        baseline,
        candidate: { ...candidate, variant: 'assisted' },
      })
    ).status,
    400,
  )
})

test('unknown pricing blocks hosted calls under a configured spend cap', () => {
  process.env.OPENAI_API_KEY = 'synthetic-test-key'
  process.env.GENIE_MAX_HINT_USD = '0'
  try {
    assert.equal(modelSettings('assisted').available, false)
  } finally {
    delete process.env.OPENAI_API_KEY
    delete process.env.GENIE_MAX_HINT_USD
  }
})

test('live conversational meal-pair specialist returns a validated same-kitchen suggestion with no cart mutation', async () => {
  const r = await fetch(base + 'chat', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + user, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Suggest a combo under ₹500' }),
  })
  assert.equal(r.status, 200)
  const reply = (await r.text())
    .split('\n')
    .filter((s) => s.startsWith('data: '))
    .map((s) => JSON.parse(s.slice(6)))
    .find((s) => s.event === 'reply').value
  assert.equal(reply.kind, 'results', JSON.stringify(reply))
  assert.equal(reply.dishes.length, 2)
  assert.match(reply.text, /One portion each.*compared [1-9]\d* eligible combinations/)
  assert.equal(reply.dishes[0].restaurant_id, reply.dishes[1].restaurant_id)
  assert.ok(reply.dishes.every((d: { veg_type: string }) => d.veg_type === 'veg'))
  assert.ok(reply.dishes[0].price + reply.dishes[1].price <= 500)
  const c = await request('cart', user)
  assert.equal(c.value.items.length, 0)
  const overview = (await request('control', operator)).value
  const flow = overview.workflows.find((f: { intent: string }) => f.intent === 'combine')
  const steps = (await request('control/workflows/' + flow.id, operator)).value
  assert.ok(steps.some((s: { operation: string }) => s.operation === 'compare-meal-combinations'))
  assert.ok(overview.policies.some((e: { operation: string }) => e.operation === 'view_cart'))
})

test('catalogue rebuild returns the saved status on a keyed HTTP retry', async () => {
  const index = await import('../server/retrieval-index.ts')
  const sandbox = await mkdtemp(join(tmpdir(), 'twiggy-keyed-rebuild-'))
  index.configureCatalogueIndex(join(sandbox, 'test.db'))
  try {
    const path = 'control/storage/rebuild-catalogue'
    const rebuild = () => request(path, operator, { approve: true }, 'catalogue-rebuild-retry')
    const [first, concurrent] = await Promise.all([rebuild(), rebuild()])
    assert.equal(first.status, 200)
    assert.equal(first.value.rebuilding, false)
    assert.deepEqual(first, concurrent)
    assert.deepEqual(first, await rebuild())
    assert.equal(
      (await request(path, user, { approve: true }, 'catalogue-rebuild-retry')).status,
      403,
    )
  } finally {
    await index.foodIndex.close()
    await rm(sandbox, { recursive: true, force: true })
  }
})

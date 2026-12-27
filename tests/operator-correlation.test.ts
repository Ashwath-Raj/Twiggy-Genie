import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, after } from 'node:test'
import type { AddressInfo } from 'node:net'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
delete process.env.GENIE_SECONDARY_API_KEY
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { authenticate, evaluation, register, signIn } = await import('../server/auth.ts')
const { run, one, all } = await import('../server/db.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const api = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const profile = { diet: 'veg', city: 'Bengaluru', budget: 900, allergens: [] }
const credentials = { email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID() }
const owner = (await register({ ...credentials, profile })).token
const otherSession = (await signIn(credentials)).token
const peer = evaluation(profile).token
const shopper = evaluation(profile).token
const uid = (token: string) => authenticate('Bearer ' + token).uid
for (const token of [owner, peer]) run('INSERT INTO platform_operators VALUES(?)', uid(token))
const call = async (path: string, token = owner, body?: unknown) => {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data =
    path === 'chat'
      ? (await response.text())
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => JSON.parse(line.slice(6)))
          .find((e) => e.event === 'reply')?.value
      : await response.json()
  return { data, status: response.status }
}
async function chat(text: string, action_id?: string) {
  const request_id = crypto.randomUUID()
  const r = await call('chat', owner, { text, action_id, request_id })
  assert.equal(r.status, 200)
  assert.ok(r.data?.flow_id)
  return { ...r.data, request_id }
}
const investigate = (id: string, token = owner) =>
  call('control/workflows/' + id + '/investigation', token)
test('1-014 a promoted experiment and a real Twin are attributable to one workflow and one session only', async () => {
  const arm = { variant: 'catalogue', workflow: 'single', reads: 'sequential' }
  const exp = await call('control/experiments', owner, {
    baseline: arm,
    candidate: { ...arm, variant: 'classic' },
  })
  assert.equal(exp.data.eligible, true)
  assert.equal((await call('control/promote', owner, { id: exp.data.id })).status, 200)
  const result = await chat('Find masala dosa')
  const id = result.flow_id
  const { data: before } = await investigate(id)
  assert.equal(before.experiment, exp.data.id)
  assert.equal(before.comparison.id, exp.data.id)
  assert.equal(before.comparison.candidate, before.execution.variant)
  assert.equal(before.request, result.request_id)
  assert.equal(before.execution.status, 'results')
  assert.ok(before.tasks.length && before.decisions.length)
  assert.ok(before.requests.some((event: { route: string }) => event.route === '/api/chat'))
  assert.ok(before.requests.some((event: { route: string }) => event.route === '/mcp'))
  assert.deepEqual(before.twins, [])
  const dish = result.dishes[0].id
  assert.ok(before.candidates.includes(dish))
  const inputs = { scenario: 'delivery', sourceWorkflow: id, dish, shopper: profile }
  const simulation = await call('simulation/runs', owner, inputs)
  assert.equal(simulation.status, 201)
  const { data: joined } = await investigate(id)
  assert.equal(joined.twins[0].id, simulation.data.id)
  assert.equal(joined.twins[0].published, 1)
  assert.equal(joined.twins[0].dish, dish)
  for (const token of [peer, otherSession]) {
    assert.equal((await investigate(id, token)).status, 404)
    assert.equal((await call('simulation/runs', token, inputs)).status, 404)
    const data = JSON.stringify((await call('control/workflows/' + id, token)).data)
    for (const field of [joined.account, joined.session, joined.request, simulation.data.id, dish])
      assert.ok(!data.includes(field))
  }
  assert.equal((await investigate(id, shopper)).status, 403)
  const delayed = all<{ id: string }>('SELECT id FROM request_traces WHERE workflow=?', id)
  run('UPDATE request_traces SET workflow=NULL WHERE workflow=?', id)
  assert.deepEqual((await investigate(id)).data.requests, [])
  for (const row of delayed) run('UPDATE request_traces SET workflow=? WHERE id=?', id, row.id)
  assert.deepEqual((await investigate(id)).data.requests, joined.requests)
  const version = one<{ id: number }>('SELECT max(id) id FROM control_versions')!.id
  assert.equal((await call('control/rollback', owner, { version })).status, 200)
  const failure = await chat('Show my meal plans then Show my meal plans then Show my meal plans')
  const { data: failed } = await investigate(failure.flow_id)
  assert.equal(failed.execution.reason, 'LOOP')
  assert.equal(failed.experiment, null)
  assert.deepEqual(failed.twins, [])
  assert.equal((await investigate(id)).data.comparison.id, exp.data.id)
})
test('1-014 9-516 receipt and memory link stay private to the purchasing session, including after owner cleanup', async () => {
  const prepared = await chat('Add a masala dosa')
  const preview = prepared.action_id ? prepared : await chat('Preview order')
  assert.ok(preview.action_id)
  const result = await chat('Confirm order', preview.action_id)
  const receipt = result.order.order_id
  const { data } = await investigate(result.flow_id)
  assert.equal(data.receipt.id, receipt)
  assert.equal(data.receipt.status, result.order.status)
  assert.equal(data.receipt.remembered, 1)
  for (const token of [otherSession, peer]) {
    assert.equal((await investigate(result.flow_id, token)).status, 404)
    const steps = (await call('control/workflows/' + result.flow_id, token)).data
    for (const stage of steps)
      assert.ok(
        !('total' in stage.details || 'receipt' in stage.details || 'account' in stage.details),
      )
    const overview = (await call('control', token)).data
    assert.ok(!JSON.stringify(overview).includes(receipt))
    assert.ok(
      overview.policies
        .filter((x: { workflow_id: string }) => x.workflow_id === result.flow_id)
        .every(
          (x: { amount: number | null; context: unknown }) =>
            x.amount === null && x.context === null,
        ),
    )
  }
  run('DELETE FROM users WHERE id=?', uid(owner))
  assert.equal((await investigate(result.flow_id, peer)).status, 404)
  const orphan = JSON.stringify((await call('control/workflows/' + result.flow_id, peer)).data)
  for (const privateField of [receipt, data.session, data.account, result.request_id])
    assert.ok(!orphan.includes(privateField))
})

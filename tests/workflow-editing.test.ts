import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test, after } from 'node:test'
import type { AddressInfo } from 'node:net'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { authenticate, evaluation, register, signIn } = await import('../server/auth.ts')
const { one, run } = await import('../server/db.ts')
const {
  createRequestTasks,
  claimAgentRequest,
  recordAgentRecoveryPolicy,
  interruptAgentRequest,
  recordRequestTask,
  recordRequestTool,
  agentRequestProgress,
} = await import('../server/runtime/agent-requests.ts')
const { cart, updateProfile } = await import('../server/commerce.ts')
const { createTaskGraph } = await import('../server/runtime/agent-supervisor.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const api = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const profile = { diet: 'veg', city: 'Bengaluru', budget: 950, allergens: ['peanut'] }
const credentials = { email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID() }
const owner = (await register({ ...credentials, profile })).token
const second = (await signIn(credentials)).token
const stranger = evaluation(profile).token
function interrupted(token = owner) {
  const id = crypto.randomUUID()
  const { uid, session } = authenticate('Bearer ' + token)
  const input = 'Find dosa phir pehla wala add karo'
  const graph = createTaskGraph(input)
  assert.ok(graph?.tasks)
  claimAgentRequest(uid, session, id, input)
  createRequestTasks(uid, id, graph.tasks)
  recordAgentRecoveryPolicy(uid, id)
  interruptAgentRequest(uid, id)
  const call = async (task: number, body?: unknown, who = token) => {
    const response = await fetch(
      api + 'chat/requests/' + id + (task ? '/tasks/' + task : body ? '/resume-reads' : ''),
      {
        method: task ? 'PATCH' : body ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + who, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      },
    )
    return { data: await response.json(), status: response.status }
  }
  return { id, uid, call }
}
test('C-01 multilingual menu to cart requires separate current consent and cannot duplicate across a correction race', async () => {
  const { call, uid } = interrupted()
  const patch = { revision: 0, text: 'मुझे R001 का मेनू दिखाओ' }
  for (const token of [stranger, second]) assert.equal((await call(1, patch, token)).status, 404)
  const results = await Promise.all([call(1, patch), call(1, patch)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  assert.equal((await call(2, { revision: 0, text: 'दूसरा वाला ऐड करो' })).status, 200)
  const saved = (await call(0, {})).data.tasks
  assert.equal(saved[0].status, 'recovered')
  assert.equal(saved[1].status, 'pending')
  assert.equal(saved[1].selected.id, saved[0].outcome.choices[1].id)
  const approval = {
    action: 'prepare-selection',
    confirm: true,
    revision: 1,
    review: saved[1].selected.review,
  }
  assert.equal((await call(2, { ...approval, confirm: false })).status, 400)
  assert.equal((await call(2, approval, second)).status, 404)
  assert.equal((await call(2, { revision: 1, text: 'order now' })).status, 400)
  assert.equal((await call(2, { revision: 1, text: 'pehla वाला add karo' })).status, 200)
  assert.equal((await call(2, approval)).status, 409)
  const refreshed = (await call(0)).data.tasks
  assert.deepEqual(refreshed[0], saved[0])
  assert.equal(refreshed[1].selected.id, saved[0].outcome.choices[0].id)
  assert.deepEqual(cart(uid).items, [])
  const approve = { ...approval, revision: 2, review: refreshed[1].selected.review }
  const repeat = await Promise.all([call(2, approve), call(2, approve)])
  assert.deepEqual(
    repeat.map((r) => r.status),
    [200, 200],
  )
  assert.deepEqual(repeat[0].data, repeat[1].data)
  assert.deepEqual(
    cart(uid).items.map((d) => [
      d.id,
      d.quantity,
      d.restaurant_id,
      d.veg_type,
      d.allergens.includes('peanut'),
    ]),
    [[refreshed[1].selected.id, 1, 'R001', 'veg', false]],
  )
  assert.ok(cart(uid).total <= profile.budget)
  assert.equal((await call(2, { revision: 2, text: 'Add the second one' })).status, 409)
  for (const table of ['confirmations', 'orders'])
    assert.equal(one<{ n: number }>('SELECT count(*) n FROM ' + table + ' WHERE uid=?', uid)?.n, 0)
})
test('C-01 alternate script discovery, policy drift, menu repricing and uncertain edits fail closed', async () => {
  for (const [index, text] of [
    'R001 ka menu dikhao',
    'मुझे dosa दिखाइए',
    'idli dhundo',
    'Show menu for R001',
  ].entries()) {
    const { call, id, uid } = interrupted(evaluation(profile).token)
    assert.equal((await call(1, { revision: 0, text })).status, 200)
    const task = (await call(0, {})).data.tasks[1]
    assert.ok(task.selected, text)
    if (index === 0) updateProfile(uid, { budget: 5 }, undefined, true)
    if (index === 1) updateProfile(uid, { allergens: ['peanut', 'dairy'] }, undefined, true)
    if (index === 2) recordRequestTask(uid, id, 2, 'running')
    if (index === 3)
      run(
        "UPDATE dishes SET body=json_set(body,'$.price',price+1) FROM (SELECT json_extract(body,'$.price') price FROM dishes WHERE id=?) WHERE id=?",
        task.selected.id,
        task.selected.id,
      )
    assert.equal(
      (
        await call(2, {
          action: 'prepare-selection',
          confirm: true,
          revision: 0,
          review: task.selected.review,
        })
      ).status,
      409,
    )
    assert.deepEqual(cart(uid).items, [])
    if (index === 2)
      assert.equal((await call(2, { revision: 0, text: 'तीसरा वाला जोड़ो' })).status, 409)
  }
})
test('C-01 a newer conversation hides the superseded approval even after reload and rejects the old review', async () => {
  const token = evaluation(profile).token
  const { call, uid } = interrupted(token)
  assert.equal((await call(1, { revision: 0, text: 'R001 ka menu dikhao' })).status, 200)
  const selected = (await call(0, {})).data.tasks[1].selected
  assert.ok(selected?.review)
  interrupted(token)
  const task = (await call(0)).data.tasks[1]
  assert.equal(task.staleSelection, true)
  assert.equal(task.editable, false)
  assert.equal(task.selected, undefined)
  const rejected = await call(2, {
    action: 'prepare-selection',
    confirm: true,
    revision: 0,
    review: selected.review,
  })
  assert.equal(rejected.status, 409)
  assert.equal(rejected.data.error.code, 'STALE_POLICY')
  assert.deepEqual(cart(uid).items, [])
})

test('C-01 edited draft consent is revision-specific across reload, a second login and simultaneous approvals', async () => {
  const id = crypto.randomUUID()
  const { uid, session } = authenticate('Bearer ' + owner)
  const original = 'Create a daily meal plan for dinner starting tomorrow under 850'
  claimAgentRequest(uid, session, id, original)
  createRequestTasks(uid, id, [{ id: 1, text: original, specialist: 'planning-write' }])
  recordAgentRecoveryPolicy(uid, id)
  interruptAgentRequest(uid, id)
  const route = api + 'chat/requests/' + id
  async function request(path: string, method: string, token = owner, body?: unknown) {
    const response = await fetch(route + path, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: response.status, body: await response.json() }
  }
  const edit = (revision: number, text: string) =>
    request('/tasks/1', 'PATCH', owner, { revision, text })
  const save = (revision?: number, token = owner) =>
    request('/resume-meal-draft', 'POST', token, { task: 1, confirm: true, revision })
  const count = () => one<{ n: number }>('SELECT count(*) n FROM meal_plans WHERE uid=?', uid)!.n
  const start = count()
  assert.equal((await edit(0, 'कल से दैनिक लंच प्लान ८०० के अंदर बनाओ')).status, 200)
  const shown = (await request('', 'GET')).body.tasks[0]
  assert.equal(shown.revision, 1)
  assert.match(shown.input, /lunch.*800/i)
  const edits = await Promise.all([
    edit(1, 'kal se daily dinner plan 700 ke andar banao'),
    edit(1, 'कल se daily dinner प्लान ७०० ke andar banao'),
  ])
  assert.deepEqual(edits.map((x) => x.status).sort(), [200, 409])
  assert.equal((await save()).status, 409)
  assert.equal((await save(shown.revision)).status, 409)
  assert.equal((await save(2, second)).status, 404)
  assert.equal((await save(2, stranger)).status, 404)
  assert.equal(count(), start)
  const updated = (await request('', 'GET')).body.tasks[0]
  assert.match(updated.input, /dinner.*700/i)
  assert.equal(updated.revision, 2)
  for (const result of await Promise.all([save(2), save(2)])) {
    assert.equal(result.status, 200)
    assert.equal(result.body.tasks[0].status, 'recovered')
  }
  assert.equal(count(), start + 1)
  assert.equal((await save(1)).status, 409)
  assert.equal((await edit(2, original)).status, 409)
  const plan = JSON.parse(
    one<{ body: string }>(
      'SELECT body FROM meal_plans WHERE uid=? ORDER BY rowid DESC LIMIT 1',
      uid,
    )!.body,
  )
  assert.equal(plan.budget, 700)
  assert.equal(plan.slots.length, 1)
  assert.equal(plan.slots[0].meal.toLowerCase(), 'dinner')
  assert.ok(plan.slots[0].plannedCost <= 700)
  const dish = JSON.parse(
    one<{ body: string }>('SELECT body FROM dishes WHERE id=?', plan.slots[0].dish_id)!.body,
  )
  assert.equal(dish.veg_type, 'veg')
  assert.ok(!dish.allergens.includes('peanut'))
  assert.equal(one('SELECT id FROM orders WHERE uid=?', uid), undefined)
})

test('C-01 interrupted dependent reads require proof, cannot change an uncertain write into a read, and never replay a completed parent', () => {
  const { uid, session } = authenticate('Bearer ' + owner)
  const id = crypto.randomUUID()
  const input = 'Find masala dosa then Show menu for R001'
  const graph = createTaskGraph(input)
  assert.ok(graph?.tasks)
  claimAgentRequest(uid, session, id, input)
  createRequestTasks(uid, id, graph.tasks)
  recordAgentRecoveryPolicy(uid, id)
  recordRequestTask(uid, id, 1, 'results', {
    kind: 'results',
    trace: [],
    model: 'local',
    tokens: null,
    intent: 'search',
    text: 'Dosa',
  })
  recordRequestTask(uid, id, 2, 'running')
  interruptAgentRequest(uid, id)
  const progress = () => agentRequestProgress(uid, session, id).tasks
  const completed = progress()[0]
  assert.equal(progress()[1].editable, false)
  recordRequestTool(uid, id, 2, 'get_menu')
  assert.equal(progress()[1].editable, true)
  assert.equal(progress()[1].recoveryState, 'Pending')
  recordRequestTool(uid, id, 2, 'add_to_cart')
  recordRequestTool(uid, id, 2, 'view_cart')
  assert.equal(progress()[1].editable, false)
  assert.equal(progress()[1].recoveryState, 'Uncertain')
  assert.deepEqual(progress()[1].outcome, { tool: 'add_to_cart', readOnly: false })
  assert.deepEqual(progress()[0], completed)
})

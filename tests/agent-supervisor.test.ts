import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { evaluation } = await import('../server/auth.ts')
const { say, request } = await import('../bench/evaluate.ts')
seed()
const app = makeApp().listen(0, '127.0.0.1')
await once(app, 'listening')
after(() => {
  app.closeAllConnections()
  app.close()
})
const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
const shopper = () =>
  evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
const data = async (token: string, path: string) => (await request(base, path, token)).json()

test('a mixed turn runs independent spending and ordered discovery, stages a dish and waits for separate consent', async () => {
  const token = shopper()
  const reply = await say(
    base,
    token,
    'How much did I spend this week; find masala dosa then add the first one',
  )
  assert.equal(reply.intent, 'mixed')
  assert.deepEqual(
    reply.tasks?.map(({ id, dependsOn, status }) => [id, dependsOn, status]),
    [
      [1, undefined, 'results'],
      [2, 1, 'results'],
      [3, 2, 'preview'],
    ],
  )
  assert.deepEqual(reply.planningTabs, ['Spending'])
  assert.match(reply.dishes?.[0].name ?? '', /dosa/i)
  assert.equal(reply.kind, 'preview')
  assert.equal(reply.cart?.items.length, 1)
  assert.ok(reply.flow_id)
  assert.deepEqual(await data(token, 'orders'), [])
  assert.ok(reply.trace.some((entry) => entry.tool === 'preview_order'))
  const next = await say(base, token, 'Confirm order')
  assert.equal(next.kind, 'order')
  assert.equal((await data(token, 'orders')).length, 1)
})

test('unsafe mixed requests do not place orders, hard constraints apply before dependent writes and failed steps skip dependants', async () => {
  const token = shopper()
  const original = await say(base, token, 'Add a masala dosa')
  assert.ok(original.action_id)
  const invalid = await say(base, token, 'Find chocolate brownie then confirm order')
  assert.ok(
    invalid.kind !== 'order' && !invalid.trace.some((entry) => entry.tool === 'place_order'),
  )
  assert.deepEqual(await data(token, 'orders'), [])
  const fresh = shopper()
  const blocked = await say(
    base,
    fresh,
    'Find prawn curry then add the first one; keep it vegetarian',
  )
  assert.ok(blocked.tasks?.some((task) => task.status === 'skipped'))
  assert.ok(blocked.trace.every((entry) => entry.tool !== 'add_to_cart'))
  assert.equal((await data(fresh, 'cart')).items.length, 0)
  const ignored = await say(base, fresh, 'Add a masala dosa then confirm order')
  assert.equal(ignored.kind, 'clarify')
  assert.equal((await data(fresh, 'cart')).items.length, 0)
})

test('request IDs replay committed results and preserve mixed-task outcomes without making a second cart edit', async () => {
  const token = shopper()
  const id = crypto.randomUUID()
  const input = { text: 'Find masala dosa then add the first one', request_id: id }
  const first = await request(base, 'chat', token, input)
  assert.match(await first.text(), /"kind":"preview"/)
  const cart = await data(token, 'cart')
  assert.equal(cart.items[0].quantity, 1)
  const replay = await request(base, 'chat', token, input)
  const saved = await replay.text()
  assert.match(saved, /"intent":"request-recovery"/)
  assert.doesNotMatch(saved, /action_id|confirmation_id/)
  assert.deepEqual(await data(token, 'cart'), cart)
  const progress = await data(token, 'chat/requests/' + id)
  assert.equal(progress.input, input.text)
  assert.equal(progress.status, 'done')
  assert.deepEqual(
    progress.tasks.map(({ status }: { status: string }) => status),
    ['results', 'preview'],
  )
  await assert.rejects(request(base, 'chat/requests/' + id, shopper()), /HTTP 404/)
  await assert.rejects(
    request(base, 'chat', token, { ...input, text: 'Add a second dosa' }),
    /HTTP 409/,
  )
  assert.equal((await data(token, 'orders')).length, 0)
})

test('startup recovery preserves completed task outcomes and refuses to replay an uncertain write', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordRequestTask,
    recoverInterruptedAgentRequests,
  } = await import('../server/runtime/agent-requests.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const id = crypto.randomUUID()
  const text = 'Find masala dosa then add the first one'
  claimAgentRequest(uid, session, id, text)
  createRequestTasks(uid, id, [
    { id: 1, specialist: 'conversation', text: 'Find masala dosa' },
    { id: 2, specialist: 'conversation', text: 'add the first one', dependsOn: 1 },
  ])
  recordRequestTask(uid, id, 1, 'results', {
    kind: 'results',
    text: 'Found a dosa',
    trace: [],
    model: 'local',
    tokens: null,
    intent: 'search',
  })
  recordRequestTask(uid, id, 2, 'running')
  const placed = await say(base, token, 'Add a masala dosa')
  assert.equal(placed.kind, 'preview')
  recoverInterruptedAgentRequests()
  const progress = await data(token, 'chat/requests/' + id)
  assert.equal(progress.status, 'interrupted')
  assert.equal(progress.tasks[0].outcome.text, 'Found a dosa')
  assert.equal(progress.tasks[1].status, 'running')
  await assert.rejects(request(base, 'chat', token, { text, request_id: id }), /HTTP 409/)
  assert.equal((await data(token, 'cart')).items[0].quantity, 1)
  assert.deepEqual(await data(token, 'orders'), [])
})

test('recovery completes eligible planning reads in order and leaves writes and their dependents untouched', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordRequestTask,
    recoverInterruptedAgentRequests,
  } = await import('../server/runtime/agent-requests.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const id = crypto.randomUUID()
  claimAgentRequest(uid, session, id, 'Recover a mixed request')
  createRequestTasks(uid, id, [
    { id: 1, specialist: 'planning-read', text: 'Show my meal plans' },
    { id: 2, specialist: 'planning-read', text: 'How much did I spend this week?', dependsOn: 1 },
    { id: 3, specialist: 'conversation', text: 'Add a dosa', dependsOn: 2 },
    { id: 4, specialist: 'planning-read', text: 'Show my scheduled drafts', dependsOn: 3 },
  ])
  recordRequestTask(uid, id, 1, 'running')
  recordRequestTask(uid, id, 3, 'running')
  recoverInterruptedAgentRequests()
  const path = 'chat/requests/' + id
  const progress = await data(token, path)
  assert.deepEqual(
    progress.tasks.map(({ status }: { status: string }) => status),
    ['recovered', 'recovered', 'running', 'pending'],
  )
  assert.equal(progress.tasks[0].outcome.planningTab, 'Meal plans')
  assert.equal(progress.tasks[1].outcome.planningTab, 'Spending')
  const retry = await (await request(base, path + '/resume-reads', token, {})).json()
  assert.deepEqual(retry, progress)
  await assert.rejects(request(base, path + '/resume-reads', shopper(), {}), /HTTP 404/)
  assert.deepEqual((await data(token, 'cart')).items, [])
  assert.deepEqual(await data(token, 'orders'), [])
  assert.deepEqual(await data(token, 'plans'), [])
  const { planningChat } = await import('../server/planning/planning-chat.ts')
  assert.equal(
    planningChat(uid, 'Create a daily meal plan for lunch starting tomorrow under 900', false),
    null,
  )
  assert.deepEqual(await data(token, 'plans'), [])
})

test('Hinglish spending and discovery clauses can switch to English for a dependent cart edit', async () => {
  const token = shopper()
  const response = await say(
    base,
    token,
    'Is hafte kitna kharch hua; masala dosa dikhao phir add the first one',
  )
  assert.equal(response.kind, 'preview')
  assert.equal(response.intent, 'mixed')
  assert.deepEqual(response.planningTabs, ['Spending'])
  assert.deepEqual(
    response.tasks?.map((task) => [task.dependsOn, task.status]),
    [
      [undefined, 'results'],
      [1, 'results'],
      [2, 'preview'],
    ],
  )
  assert.equal(response.cart?.items.length, 1)
  const another = shopper()
  const ambiguous = await say(base, another, 'Find masala dosa फिर ऑर्डर पक्का करो')
  assert.equal(ambiguous.kind, 'clarify')
  assert.equal((await data(another, 'cart')).items.length, 0)
  assert.equal((await data(token, 'orders')).length, 0)
})

test('recovery inspects a committed keyed plan, allows an authorized pending read correction and never replays the unknown write', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    agentTaskWriteKey,
    claimAgentRequest,
    createRequestTasks,
    interruptAgentRequest,
    recordRequestTask,
  } = await import('../server/runtime/agent-requests.ts')
  const { planningChat } = await import('../server/planning/planning-chat.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const id = crypto.randomUUID()
  const planning = 'Create a daily meal plan for lunch starting tomorrow under 900'
  claimAgentRequest(uid, session, id, planning + ' then show scheduled drafts')
  createRequestTasks(uid, id, [
    { id: 1, specialist: 'planning-write', text: planning },
    { id: 2, specialist: 'planning-read', text: 'Show scheduled drafts', dependsOn: 1 },
    { id: 3, specialist: 'planning-write', text: planning, dependsOn: 2 },
  ])
  recordRequestTask(uid, id, 1, 'running')
  recordRequestTask(uid, id, 3, 'running')
  const key = agentTaskWriteKey(uid, id, 1)
  assert.ok(key)
  assert.equal(planningChat(uid, planning, true, key)?.kind, 'results')
  interruptAgentRequest(uid, id)
  const route = 'chat/requests/' + id + '/tasks/2'
  const patch = (who: string, text: string, revision = 0) =>
    fetch(base + '/api/' + route, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + who },
      body: JSON.stringify({ text, revision }),
    })
  assert.equal((await patch(shopper(), 'Show my meal plans')).status, 404)
  assert.equal((await patch(token, 'Add masala dosa')).status, 400)
  const corrected = await patch(token, 'Mere meal plans dikhao')
  assert.equal(corrected.status, 200)
  const details = await corrected.json()
  assert.deepEqual(
    details.tasks.map((task: { status: string }) => task.status),
    ['recovered', 'recovered', 'running'],
  )
  assert.deepEqual([details.tasks[1].dependency, details.tasks[1].revision], [1, 1])
  assert.match(details.tasks[1].outcome.text, /1 saved plans/)
  assert.equal((await patch(token, 'Show my scheduled drafts')).status, 409)
  assert.equal((await data(token, 'plans')).length, 1)
  assert.equal((await data(token, 'orders')).length, 0)
  assert.ok(!JSON.stringify(details).includes(key))
})

test('an interrupted Hinglish workflow recovers an explicitly resumed pending draft exactly once after read correction', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordAgentRecoveryPolicy,
    interruptAgentRequest,
  } = await import('../server/runtime/agent-requests.ts')
  const { createTaskGraph } = await import('../server/runtime/agent-supervisor.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const id = crypto.randomUUID()
  const input =
    'Mere meal plans dikhao phir create a daily meal plan for lunch starting tomorrow under 900'
  const graph = createTaskGraph(input)
  assert.ok(graph && 'tasks' in graph && graph.tasks)
  assert.deepEqual(
    graph.tasks.map(({ specialist, dependsOn }) => [specialist, dependsOn]),
    [
      ['planning-read', undefined],
      ['planning-write', 1],
    ],
  )
  claimAgentRequest(uid, session, id, input)
  createRequestTasks(uid, id, graph.tasks)
  recordAgentRecoveryPolicy(uid, id)
  interruptAgentRequest(uid, id)
  const route = 'chat/requests/' + id
  const recover = (who: string) =>
    request(base, route + '/resume-meal-draft', who, { task: 2, confirm: true })
  await assert.rejects(recover(token), /HTTP 409/)
  await assert.rejects(recover(shopper()), /HTTP 404/)
  const correction = await fetch(base + '/api/' + route + '/tasks/1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ text: 'Is hafte kitna kharch hua', revision: 0 }),
  })
  assert.equal(correction.status, 200)
  assert.deepEqual(
    (await correction.json()).tasks.map((t: { status: string }) => t.status),
    ['recovered', 'pending'],
  )
  const replays = await Promise.all([recover(token), recover(token)])
  for (const response of replays)
    assert.deepEqual(
      (await response.json()).tasks.map((t: { status: string }) => t.status),
      ['recovered', 'recovered'],
    )
  assert.equal((await data(token, 'plans')).length, 1)
  assert.deepEqual(await data(token, 'orders'), [])
})

test('shopper correction saves an unfinished discovery read and resumes it only after its dependency', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordAgentRecoveryPolicy,
    interruptAgentRequest,
    recordRequestTask,
  } = await import('../server/runtime/agent-requests.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const id = crypto.randomUUID()
  claimAgentRequest(uid, session, id, 'Find idli then find rice')
  createRequestTasks(uid, id, [
    { id: 1, specialist: 'conversation', text: 'Find idli' },
    { id: 2, specialist: 'conversation', text: 'Find rice', dependsOn: 1 },
    { id: 3, specialist: 'planning-write', text: 'Create a daily meal plan', dependsOn: 2 },
    { id: 4, specialist: 'conversation', text: 'Add the first one', dependsOn: 2 },
  ])
  recordAgentRecoveryPolicy(uid, id)
  recordRequestTask(uid, id, 4, 'running')
  interruptAgentRequest(uid, id)
  const route = 'chat/requests/' + id
  const patch = (who: string, task: number, text: string, revision = 0) =>
    fetch(base + '/api/' + route + '/tasks/' + task, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + who, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, revision }),
    })
  const recover = async () => (await request(base, route + '/resume-reads', token, {})).json()
  assert.equal((await patch(shopper(), 1, 'Find dosa')).status, 404)
  assert.equal((await patch(token, 3, 'Find dosa')).status, 409)
  assert.equal((await patch(token, 4, 'Find dosa')).status, 409)
  assert.equal((await patch(token, 2, 'Confirm order')).status, 400)
  for (const invalid of [
    'डोसा और ऑर्डर करो दिखाओ',
    'dosa bina peanut dikhao',
    'dosa 200 se kam dikhao',
    'dosa phir add karo dikhao',
    'मुझे डोसा बिना दूध दिखाओ',
  ]) {
    assert.equal((await patch(token, 2, invalid)).status, 400, invalid)
  }
  const saved = await patch(token, 2, 'dosa dikhao')
  assert.equal(saved.status, 200)
  assert.deepEqual(
    (await saved.json()).tasks.map((task: { status: string }) => task.status),
    ['pending', 'pending', 'pending', 'running'],
  )
  assert.equal((await patch(token, 2, 'Find idli')).status, 409)
  assert.equal((await recover()).tasks[1].status, 'pending')
  assert.equal((await patch(token, 1, 'मुझे डोसा खोजो')).status, 200)
  const recovered = await recover()
  assert.deepEqual(
    recovered.tasks.map((task: { status: string }) => task.status),
    ['recovered', 'recovered', 'pending', 'running'],
  )
  assert.match(recovered.tasks[0].outcome.text, /मिले विकल्प: .*dosa/i)
  assert.match(recovered.tasks[1].outcome.text, /Ye options mile: .*dosa/i)
  assert.equal((await patch(token, 2, 'Find idli', 1)).status, 409)
  assert.deepEqual((await recover()).tasks, recovered.tasks)
  assert.deepEqual(await data(token, 'plans'), [])
  assert.deepEqual(await data(token, 'orders'), [])
})

test('Hindi and code-switched restrictions persist across English turns without granting checkout', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const { effective } = await import('../server/policy.ts')
  for (const text of [
    'शाकाहारी डोसा बिना मूंगफली और दूध ३०० रुपये से कम दिखाओ',
    'veg dosa bina moongfali aur doodh 300 ke andar dikhao',
  ]) {
    const token = shopper()
    const uid = authenticate('Bearer ' + token).uid
    await say(base, token, text)
    const reply = await say(base, token, 'Find dosa')
    const policy = effective(uid)
    assert.equal(policy.budget, 300)
    assert.equal(policy.diet, 'veg')
    assert.deepEqual([...policy.allergens].sort(), ['dairy', 'peanut'])
    assert.ok(reply.dishes?.length)
    assert.ok(
      reply.dishes.every(
        (d) =>
          d.price <= 300 &&
          d.veg_type === 'veg' &&
          !d.allergens.some((a) => ['dairy', 'peanut'].includes(a)),
      ),
    )
    assert.deepEqual(await data(token, 'orders'), [])
  }
})

test('C-02: reconcile a committed chat checkout after termination without replaying the order', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordRequestTask,
    rememberCheckout,
    recoverInterruptedAgentRequests,
  } = await import('../server/runtime/agent-requests.ts')
  const { placeOrder } = await import('../server/commerce.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const preview = await say(base, token, 'Add a masala dosa')
  const confirmation = preview.action_id!
  assert.ok(confirmation)
  const id = crypto.randomUUID()
  claimAgentRequest(uid, session, id, 'Confirm order', confirmation)
  createRequestTasks(uid, id, [{ id: 1, specialist: 'conversation', text: 'Confirm order' }])
  recordRequestTask(uid, id, 1, 'running')
  assert.throws(() => rememberCheckout(uid, 'another session', id, confirmation))
  rememberCheckout(uid, session, id, confirmation)
  const receipt = placeOrder(uid, session, confirmation)
  recoverInterruptedAgentRequests()
  recoverInterruptedAgentRequests()
  const progress = await data(token, 'chat/requests/' + id)
  assert.equal(progress.receipt.order_id, receipt.order_id)
  assert.equal(progress.status, 'done')
  assert.equal(progress.tasks[0].recoveryState, 'Committed')
  assert.ok(!JSON.stringify(progress).includes(confirmation))
  assert.equal((await data(token, 'orders')).length, 1)
})

test('C-01: single-turn records, profile continuity and multilingual account recovery do not replay cart edits', async () => {
  const { authenticate } = await import('../server/auth.ts')
  const { updateProfile } = await import('../server/commerce.ts')
  const {
    claimAgentRequest,
    createRequestTasks,
    recordAgentRecoveryPolicy,
    interruptAgentRequest,
    correctWorkflowTask,
    resumeAgentReads,
  } = await import('../server/runtime/agent-requests.ts')
  const token = shopper()
  const { uid, session } = authenticate('Bearer ' + token)
  const single = crypto.randomUUID()
  await (await request(base, 'chat', token, { text: 'मेरा कार्ट दिखाओ', request_id: single })).text()
  assert.equal((await data(token, 'chat/requests/' + single)).tasks[0].status, 'cart')
  updateProfile(uid, { budget: 650 }, undefined, true)
  assert.equal((await data(token, 'chat')).at(-1).input, 'मेरा कार्ट दिखाओ')
  const id = crypto.randomUUID()
  claimAgentRequest(uid, session, id, 'View cart then track my order')
  createRequestTasks(uid, id, [
    { id: 1, specialist: 'conversation', text: 'View cart' },
    { id: 2, specialist: 'conversation', text: 'Track my order', dependsOn: 1 },
  ])
  recordAgentRecoveryPolicy(uid, id)
  interruptAgentRequest(uid, id)
  assert.throws(() => correctWorkflowTask(uid, 'other login', id, 1, 'View cart', 0))
  correctWorkflowTask(uid, session, id, 1, 'मेरा कार्ट दिखाओ', 0)
  assert.throws(() => correctWorkflowTask(uid, session, id, 1, 'View cart', 0))
  correctWorkflowTask(uid, session, id, 2, 'मेरे ऑर्डर दिखाओ', 0)
  const tasks = resumeAgentReads(uid, session, id).tasks
  assert.match(tasks[0].outcome.text, /खाली/)
  assert.match(tasks[1].outcome.text, /कोई ऑर्डर नहीं/)
  assert.deepEqual((await data(token, 'cart')).items, [])
})

test('6-336: a recovery burst is limited by authenticated account without blocking another shopper on the same IP', async () => {
  const fresh = makeApp().listen(0, '127.0.0.1')
  await once(fresh, 'listening')
  try {
    const url =
      'http://127.0.0.1:' +
      (fresh.address() as AddressInfo).port +
      '/api/chat/requests/' +
      crypto.randomUUID() +
      '/resume-reads'
    const probe = async (token: string) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
      })
      await res.body?.cancel()
      return res.status
    }
    const first = shopper()
    for (let i = 0; i < 30; i++) assert.equal(await probe(first), 404)
    assert.equal(await probe(first), 429)
    assert.equal(await probe(shopper()), 404)
    const now = Date.now
    try {
      Date.now = () => now() + 60_001
      assert.equal(await probe(first), 404)
    } finally {
      Date.now = now
    }
  } finally {
    fresh.closeAllConnections()
    fresh.close()
  }
})

import { after, test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { one, run } = await import('../server/db.ts')
const { dueReminders } = await import('../server/planning.ts')
const { authenticate } = await import('../server/auth.ts')
seed()
const app = makeApp().listen(0, '127.0.0.1')
await once(app, 'listening')
const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port
after(() => {
  app.closeAllConnections()
  app.close()
})
async function request(
  token: string,
  path: string,
  body?: unknown,
  status = 200,
  method = body ? 'POST' : 'GET',
  key?: string,
) {
  const response = await fetch(base + '/api/' + path, {
    method,
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
    body: JSON.stringify(body),
  })
  const json = await response.json()
  assert.equal(response.status, status, path + ' ' + JSON.stringify(json.error))
  return json
}
const fresh = async () =>
  String(
    (
      await request('', 'eval/token', {
        city: 'Bengaluru',
        diet: 'nonveg',
        allergens: [],
        budget: 6000,
      })
    ).token,
  )
test('plans allocate budget, diversify, substitute, copy on new dates and prepare single drafts', async () => {
  const host = await fresh(),
    other = await fresh()
  const body = {
    name: 'Weekday lunches',
    days: 7,
    start: '2027-01-11',
    budget: 3500,
    meals: ['Lunch', 'Dinner'],
  }
  const plan = await request(host, 'plans', body)
  assert.equal(plan.slots.length, 14)
  assert.equal(plan.slots[13].date, '2027-01-17')
  assert.ok(plan.total <= body.budget)
  assert.ok(new Set(plan.slots.map((s: { dish: { cuisine: string } }) => s.dish.cuisine)).size > 1)
  assert.equal((await request(host, 'cart')).total, 0)
  await request(other, 'plans/' + plan.id + '/prepare', { index: 0 }, 404)
  await request(host, 'plans', { ...body, budget: 10 }, 409)
  const options = await request(host, 'plans/' + plan.id + '/options/0')
  const changed = await request(host, 'plans/' + plan.id + '/substitute', {
    index: 0,
    dish_id: options[0].id,
  })
  assert.equal(changed.slots[0].dish_id, options[0].id)
  const copy = await request(host, 'plans/' + plan.id + '/reuse', { start: '2027-02-01' })
  assert.notEqual(copy.id, plan.id)
  assert.equal(copy.slots[13].date, '2027-02-07')
  const draft = await request(host, 'plans/' + copy.id + '/prepare', { index: 0 })
  assert.equal(draft.items.length, 1)
  assert.equal(draft.items[0].id, options[0].id)
  await request(host, 'plans/' + copy.id + '/prepare', { index: 1 }, 409)
  assert.equal((await request(host, 'orders')).length, 0)
  await request(host, 'plans/' + copy.id, undefined, 200, 'DELETE')
  assert.equal((await request(host, 'plans')).length, 1)
})
test('scheduled drafts honor quiet hours and settings, survive snoozing and need checkout approval', async () => {
  const host = await fresh(),
    guest = await fresh(),
    uid = authenticate('Bearer ' + host).uid
  const due = Date.now() + 7200000
  const { id } = await request(host, 'reminders', {
    label: 'Team lunch',
    dish_id: 'D0001',
    quantity: 2,
    due,
    repeat: 'weekly',
  })
  const fixed = Date.parse('2027-01-01T23:30:00+05:30')
  run('UPDATE draft_reminders SET due=? WHERE id=?', fixed - 60000, id)
  assert.deepEqual(dueReminders(uid, fixed), [])
  await request(
    host,
    'reminders/settings',
    { enabled: true, quietStart: 22, quietEnd: 8 },
    200,
    'PUT',
  )
  assert.deepEqual(dueReminders(uid, fixed), [])
  assert.equal(dueReminders(uid, fixed + 10 * 3600000)[0].id, id)
  await request(guest, 'reminders/' + id, { action: 'prepare' }, 404)
  run('UPDATE draft_reminders SET due=? WHERE id=?', Date.now() - 60000, id)
  await request(host, 'reminders/' + id, { action: 'snooze' })
  const next = (await request(host, 'reminders')).reminders[0].due
  assert.ok(next > Date.now())
  await request(host, 'reminders/' + id, { action: 'prepare' })
  assert.equal((await request(host, 'cart')).items[0].quantity, 2)
  assert.equal((await request(host, 'orders')).length, 0)
  assert.equal((await request(host, 'reminders')).reminders[0].due, due + 7 * 86400000)
  await request(host, 'reminders/' + id, { action: 'cancel' })
  assert.equal((await request(host, 'reminders')).reminders[0].status, 'dismissed')
})
test('shared cart locks participant budgets and restrictions through placement; persists splits and receipt analytics', async () => {
  const host = await fresh(),
    guest = await fresh(),
    other = await fresh()
  const { group, key } = await request(host, 'shared-groups', {
    restaurant_id: 'R001',
    budget: 1000,
  })
  const path = 'shared-groups/' + group.id
  await request(other, path, undefined, 404)
  const member = await request(guest, 'shared-groups/join', { key, budget: 1 })
  await request(guest, path, { action: 'line', dish_id: 'D0001', quantity: 1 }, 409)
  await request(guest, path, { action: 'budget', budget: 900 })
  const menu = await request(guest, 'menu', { restaurant_id: 'R001' })
  const dish = menu.dishes.find(
    (d: { allergens: string[]; price: number }) => d.allergens.length && d.price <= 900,
  )
  assert.ok(dish)
  const contribution = await request(guest, path, { action: 'line', dish_id: dish.id, quantity: 1 })
  assert.equal(contribution.group.total, dish.price)
  await request(guest, path, { action: 'lock' }, 403)
  await request(host, path, { action: 'line', dish_id: 'D0001', quantity: 1 })
  await request(host, path, { action: 'lock' })
  await request(guest, path, { action: 'line', dish_id: dish.id, quantity: 0 }, 409)
  await request(host, path, { action: 'stage' })
  const approval = await request(host, 'orders/preview', {})
  const profile = await request(guest, 'profile')
  await request(guest, 'profile', { ...profile, allergens: [dish.allergens[0]] }, 200, 'PUT')
  await request(host, 'orders', { confirmation_id: approval.confirmation_id }, 409)
  assert.equal((await request(host, 'orders')).length, 0)
  await request(guest, 'profile', profile, 200, 'PUT')
  const receipt = await request(host, 'orders', {
    confirmation_id: (await request(host, 'orders/preview', {})).confirmation_id,
  })
  const closed = await request(guest, path)
  assert.equal(closed.state, 'ordered')
  assert.equal(closed.order_id, receipt.order_id)
  assert.equal(closed.total, receipt.total)
  for (const period of ['week', 'month']) {
    const spend = await request(host, 'spending?period=' + period)
    assert.equal(spend.orders, 1)
    assert.equal(spend.total, receipt.total)
    assert.equal(spend.personalTotal, receipt.total - dish.price)
    assert.equal(spend.restaurants[0].amount, receipt.total)
    assert.equal(spend.cuisines[0].amount, receipt.total)
    const share = await request(guest, 'spending?period=' + period)
    assert.equal(share.total, 0)
    assert.equal(share.contributionTotal, dish.price)
    assert.equal(share.personalTotal, dish.price)
    assert.equal(share.allocations[0].ownOrder, false)
    assert.equal(share.allocations[0].organizer, undefined)
  }
  await request(guest, 'spending/targets', { period: 'week', target: dish.price + 100 }, 200, 'PUT')
  const target = await request(guest, 'spending')
  assert.equal(target.target, dish.price + 100)
  assert.equal(target.remaining, 100)
  assert.equal((await request(host, 'spending')).target, null)
  await request(guest, 'spending/targets', { period: 'week', target: null }, 200, 'PUT')
  await request(host, 'orders/cancel', { order_id: receipt.order_id })
  assert.equal((await request(guest, 'spending')).contributionTotal, 0)
  assert.equal((await request(guest, 'spending')).personalTotal, 0)
  const next = await request(host, 'shared-groups', { restaurant_id: 'R001', budget: 1000 })
  await request(guest, 'shared-groups/join', { key: next.key, budget: 900 })
  await request(host, 'shared-groups/' + next.group.id, {
    action: 'remove',
    participant: member.self,
  })
  await request(guest, 'shared-groups/' + next.group.id, undefined, 404)
  await request(guest, 'shared-groups/join', { key: next.key, budget: 900 }, 403)
  assert.equal(
    one<{ n: number }>(
      'SELECT COUNT(*) n FROM group_allocations WHERE order_id=?',
      receipt.order_id,
    )?.n,
    2,
  )
})

test('MCP extensions use the same scoped plan and group services as the storefront', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } =
    await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  async function open() {
    const token = await fresh(),
      client = new Client({ name: 'planning-test', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp?extensions=planning', base), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
      }),
    )
    return client
  }
  const h = await open(),
    g = await open()
  try {
    const tools = (await h.listTools()).tools
    assert.equal(tools.length, 12)
    assert.ok(tools.every(({ outputSchema }) => outputSchema))
    const created = await h.callTool({
      name: 'create_group_order',
      arguments: { restaurant_id: 'R001', budget: 850 },
    })
    const { key, group } = created.structuredContent as { key: string; group: { id: string } }
    const hidden = await g.callTool({ name: 'get_group_cart', arguments: { group_id: group.id } })
    assert.equal(hidden.isError, true)
    const joined = await g.callTool({ name: 'join_group_order', arguments: { key, budget: 500 } })
    assert.ok(!joined.isError)
    const detail = await h.callTool({ name: 'get_group_cart', arguments: { group_id: group.id } })
    assert.equal((detail.structuredContent as { participants: unknown[] }).participants.length, 2)
    const saved = await h.callTool({
      name: 'generate_meal_plan',
      arguments: { days: 1, start: '2027-01-03', name: 'Lunch', meals: ['Lunch'], budget: 500 },
    })
    assert.equal((saved.structuredContent as { slots: unknown[] }).slots.length, 1)
    const c = await h.callTool({ name: 'view_cart', arguments: {} })
    assert.equal((c.structuredContent as { total: number }).total, 0)
  } finally {
    await Promise.all([h.close(), g.close()])
  }
})
test('recurring carts snapshot multiple lines and prepare atomically; receipts stay account-scoped', async () => {
  const host = await fresh(),
    other = await fresh(),
    due = Date.now() + 600000
  for (const id of ['D0001', 'D0002'])
    await request(host, 'cart/items', { dish_id: id, quantity: 2 })
  const scheduled = await request(host, 'reminders', {
    source: 'cart',
    label: 'Table for two',
    repeat: 'daily',
    due,
  })
  const preview = await request(host, 'orders/preview', {}),
    placed = await request(host, 'orders', { confirmation_id: preview.confirmation_id })
  await request(
    other,
    'reminders',
    { source: 'receipt', order_id: placed.order_id, label: 'Again', repeat: 'weekly', due },
    404,
  )
  await request(host, 'reminders', {
    source: 'receipt',
    order_id: placed.order_id,
    label: 'Again',
    repeat: 'weekly',
    due,
  })
  run('UPDATE dishes SET available=0 WHERE id=?', 'D0002')
  try {
    await request(host, 'reminders/' + scheduled.id, { action: 'prepare' }, 409)
    assert.equal((await request(host, 'cart')).items.length, 0)
    assert.equal((await request(host, 'reminders')).reminders[0].items.length, 2)
  } finally {
    run('UPDATE dishes SET available=1 WHERE id=?', 'D0002')
  }
  await request(host, 'reminders/' + scheduled.id, { action: 'prepare' })
  assert.equal((await request(host, 'cart')).items.length, 2)
  assert.equal((await request(host, 'orders')).length, 1)
})

test('chat opens live planning sections and keeps a weekly plan allocation out of cart limits', async () => {
  const token = await fresh(),
    { say } = await import('../bench/evaluate.ts')
  const answer = await say(
    base,
    token,
    'Create a weekly meal plan for lunch starting tomorrow under ₹3500',
  )
  assert.equal(answer.planningTab, 'Meal plans')
  assert.match(answer.text, /7 meals/)
  assert.equal((await request(token, 'plans')).length, 1)
  assert.equal((await request(token, 'cart')).limits.budget, 6000)
  assert.equal((await request(token, 'cart')).total, 0)
  for (const [text, tab] of [
    ['Show my meal plans', 'Meal plans'],
    ['Show my scheduled orders', 'Scheduled drafts'],
    ['Show my group orders', 'Shared groups'],
    ['How much did I spend this week?', 'Spending'],
  ])
    assert.equal((await say(base, token, text)).planningTab, tab, text)
})

test('legacy suggestions preserve guest limits through preview and final approval', async () => {
  const host = await fresh(),
    guest = await fresh(),
    uid = authenticate('Bearer ' + host).uid
  const { inbox } = await import('../server/groups.ts')
  await request(host, 'cart/items', { dish_id: 'D0001', quantity: 1 })
  const { key } = await request(host, 'invite', {})
  const menu = await request(guest, 'menu', { restaurant_id: 'R001' })
  const dish = menu.dishes.find((d: { allergens: string[] }) => d.allergens.length)
  await request(guest, 'propose', { key, dish_id: dish.id })
  await request(host, 'decide', { id: inbox(uid)[0].id, accept: true })
  const preview = await request(host, 'orders/preview', {})
  const before = await request(guest, 'profile')
  await request(guest, 'profile', { ...before, allergens: [dish.allergens[0]] }, 200, 'PUT')
  await request(host, 'orders', { confirmation_id: preview.confirmation_id }, 409)
  await request(guest, 'profile', before, 200, 'PUT')
  await request(host, 'orders', {
    confirmation_id: (await request(host, 'orders/preview', {})).confirmation_id,
  })
  assert.equal((await request(guest, 'spending')).contributionTotal, dish.price)
  assert.equal((await request(host, 'cart')).total, 0)
})

test('meal plans scale portions and respect repeat, stock, prep and policy when reused or prepared', async () => {
  const host = await fresh()
  const input = {
    name: 'Family dinner',
    days: 7,
    meals: ['Dinner'],
    start: '2027-01-11',
    budget: 7500,
    constraints: { portions: 3, maxPrep: 35, maxRepeats: 1 },
  }
  const plan = await request(host, 'plans', input)
  assert.ok(plan.minimum <= plan.total && plan.total <= input.budget)
  assert.equal(
    new Set(plan.slots.map(({ dish }: { dish: { name: string } }) => dish.name.split(' (')[0]))
      .size,
    7,
  )
  for (const slot of plan.slots) {
    assert.equal(slot.quantity, 3)
    assert.equal(slot.cost, slot.dish.price * 3)
    assert.ok(slot.dish.prep_minutes <= 35)
  }
  assert.equal(
    (await request(host, 'plans', { ...input, budget: plan.minimum - 1 }, 409)).error.code,
    'NO_MEALS',
  )
  const path = 'plans/' + plan.id
  const id = plan.slots[0].dish_id
  run('INSERT INTO inventory VALUES(?,?,?)', id, 1, 2)
  try {
    assert.match((await request(host, 'plans'))[0].slots[0].blocked, /inventory/)
    await request(host, path + '/prepare', { index: 0 }, 409)
    await request(host, path + '/reuse', { start: '2027-02-01' }, 409)
    assert.equal((await request(host, 'cart')).total, 0)
    const choices = await request(host, path + '/options/0')
    assert.ok(choices.length)
    const replaced = await request(host, path + '/substitute', { index: 0, dish_id: choices[0].id })
    assert.equal(replaced.slots[0].quantity, 3)
    assert.equal(replaced.slots[0].blocked, undefined)
  } finally {
    run('DELETE FROM inventory WHERE did=?', id)
  }
  const draft = await request(host, path + '/prepare', { index: 0 })
  assert.equal(draft.items[0].quantity, 3)
  const approved = await request(host, 'orders/preview', {})
  const receipt = await request(host, 'orders', { confirmation_id: approved.confirmation_id })
  assert.equal(receipt.items[0].quantity, 3)
  assert.equal((await request(host, 'orders'))[0].order_id, receipt.order_id)
})

test('spending uses receipt timestamps in India, excludes cancelled orders and compares a pure scenario', async () => {
  const { spending } = await import('../server/planning.ts')
  const { randomUUID } = await import('node:crypto')
  const host = await fresh()
  const uid = authenticate('Bearer ' + host).uid
  const date = '2026-12-21'
  const midnight = Date.parse(date + 'T00:00:00+05:30')
  const day = 86_400_000
  run('UPDATE users SET created=? WHERE id=?', midnight - 100 * day, uid)
  const order = (when: number, total: number, status = 'DELIVERED') =>
    run(
      'INSERT INTO orders(id,uid,receipt,status,created) VALUES(?,?,?,?,?)',
      randomUUID(),
      uid,
      JSON.stringify({ total, items: [] }),
      status,
      when,
    )
  for (let count = 1; count <= 12; count++) order(midnight - 7 * count * day, 450)
  order(midnight - 1, 90)
  order(midnight, 150)
  order(midnight + 250, 400, 'CANCELLED')
  order(midnight + 3600_000, 300)
  await request(host, 'spending/targets', { period: 'day', target: 500 }, 200, 'PUT')
  const now = midnight + 1000
  const result = spending(uid, 'day', date, 75, now)
  assert.equal(result.personalTotal, 150)
  assert.equal(result.previousPersonal, 90)
  assert.equal(result.remaining, 350)
  assert.equal(result.projection.method, 'weekday_history')
  assert.equal(result.projection.point, 450)
  assert.deepEqual(result.scenario, { extra: 75, total: 525, vsTarget: -25 })
  assert.equal(spending(uid, 'day', date, 0, now).scenario.total, 450)
  const after = spending(uid, 'day', date, 0, midnight + day)
  assert.equal(after.projection.method, 'closed_period')
  assert.equal(after.personalTotal, 450)
  assert.equal((await request(await fresh(), 'spending?period=day&date=' + date)).personalTotal, 0)
})

test('HTTP and MCP keyed meal plan retries share one saved plan and reject changed inputs', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } =
    await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const token = await fresh()
  const key = 'meal-planning-cross-surface'
  const headers = {
    Authorization: 'Bearer ' + token,
    'Idempotency-Key': key,
    'Content-Type': 'application/json',
  }
  const plan = {
    name: 'Snack calendar',
    start: '2027-01-12',
    days: 3,
    budget: 2000,
    meals: ['Snack'],
    constraints: { portions: 2, maxRepeats: 1 },
  }
  const create = (body: typeof plan) =>
    fetch(base + '/api/plans', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  const first = await create(plan)
  assert.equal(first.status, 200)
  const original = await first.json()
  assert.equal(original.slots.length, 3)
  const client = new Client({ name: 'planning-retry-test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp?extensions=planning', base), {
      requestInit: { headers },
    }),
  )
  try {
    const replay = await client.callTool({ name: 'generate_meal_plan', arguments: plan })
    assert.equal((replay.structuredContent as { id?: string })?.id, original.id)
    const changed = await create({ ...plan, budget: 2200 })
    assert.equal(changed.status, 409)
    assert.equal((await changed.json()).error.code, 'IDEMPOTENCY_CONFLICT')
    assert.equal((await request(token, 'plans')).length, 1)
  } finally {
    await client.close()
  }
})

test('group creation retries return the selected group without retaining or rotating its invitation', async () => {
  const token = await fresh()
  const other = await fresh()
  const key = 'unique-group-request'
  const body = { restaurant_id: 'R001', budget: 750 }
  const create = async (value: typeof body) =>
    fetch(base + '/api/shared-groups', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'idempotency-key': key,
        'content-type': 'application/json',
      },
      body: JSON.stringify(value),
    })
  const responses = await Promise.all([create(body), create(body)])
  assert.ok(responses.every((response) => response.ok))
  const results = await Promise.all(responses.map((response) => response.json()))
  const freshGroup = results.find((result) => result.key)
  assert.ok(freshGroup)
  const replay = results.find((result) => result.replayed)
  assert.equal(replay.group.id, freshGroup.group.id)
  assert.equal(replay.key, undefined)
  assert.equal((await create({ ...body, budget: 950 })).status, 409)
  assert.equal((await request(token, 'shared-groups')).length, 1)
  assert.equal(
    (await request(other, 'shared-groups/join', { key: freshGroup.key, budget: 250 })).id,
    freshGroup.group.id,
  )
})

test('household restrictions apply to plan generation, substitutions, reuse and scheduled checkout', async () => {
  const host = await fresh()
  const outsider = await fresh()
  const input = {
    name: 'Household lunch',
    days: 2,
    meals: ['Lunch'],
    start: '2027-01-11',
    budget: 4000,
    constraints: {
      participants: [
        { name: 'Person A', diet: 'jain', allergens: ['peanut'] },
        { name: 'Person B', diet: 'eggetarian', allergens: ['dairy'] },
      ],
    },
  }
  await request(
    host,
    'plans',
    { ...input, constraints: { ...input.constraints, portions: 1 } },
    400,
  )
  const plan = await request(host, 'plans', input)
  const path = 'plans/' + plan.id
  const safe = (dish: { jain_friendly: boolean; veg_type: string; allergens: string[] }) =>
    dish.jain_friendly &&
    dish.veg_type === 'veg' &&
    !dish.allergens.some((allergen) => ['peanut', 'dairy'].includes(allergen))
  assert.ok(
    plan.slots.every(
      (slot: { quantity: number; dish: Parameters<typeof safe>[0] }) =>
        slot.quantity === 2 && safe(slot.dish),
    ),
  )
  assert.equal((await request(outsider, 'plans')).length, 0)
  const options = await request(host, path + '/options/0')
  assert.ok(options.every(safe))
  const copy = await request(host, path + '/reuse', { start: '2027-02-03' })
  assert.deepEqual(copy.constraints.participants, plan.constraints.participants)
  assert.deepEqual((await request(host, 'cart')).limits.allergens, [])
  const scheduled = await request(host, 'reminders', {
    source: 'plan',
    plan_id: copy.id,
    index: 0,
    label: 'Shared lunch',
    due: Date.now() + 3600_000,
    repeat: 'once',
  })
  const prepared = await request(host, 'reminders/' + scheduled.id, { action: 'prepare' })
  assert.equal(prepared.draft.limits.diet, 'jain')
  assert.deepEqual(prepared.draft.limits.allergens, ['dairy', 'peanut'])
  assert.deepEqual(await request(host, 'orders'), [])
  const preview = await request(host, 'orders/preview', {})
  const receipt = await request(host, 'orders', { confirmation_id: preview.confirmation_id })
  assert.equal(receipt.items[0].quantity, 2)
  assert.ok(receipt.items.every(safe))
  assert.equal((await request(host, 'orders'))[0].order_id, receipt.order_id)
})

test('reminder retries replay the same draft and reject a changed occurrence or action', async () => {
  const token = await fresh()
  const { uid } = authenticate('Bearer ' + token)
  const { dishes } = await request(token, 'restaurants/search', { limit: 1 })
  const body = {
    dish_id: dishes[0].id,
    due: Date.now() + 7200000,
    label: 'Retry lunch',
    repeat: 'once',
  }
  const key = 'schedule-retry-lunch'
  const results = await Promise.all(
    Array.from({ length: 4 }, () => request(token, 'reminders', body, 200, 'POST', key)),
  )
  assert.equal(new Set(results.map(({ id }) => id)).size, 1)
  await request(token, 'reminders', { ...body, label: 'Different' }, 409, 'POST', key)
  assert.equal((await request(token, 'reminders')).reminders.length, 1)
  const path = 'reminders/' + results[0].id
  run(
    'INSERT INTO reminder_notices(reminder,due,uid,created) VALUES(?,?,?,?)',
    results[0].id,
    body.due,
    uid,
    body.due,
  )
  const readKey = 'acknowledge-original'
  await request(token, path + '/read', { due: body.due }, 200, 'POST', readKey)
  await request(token, path + '/read', { due: body.due }, 200, 'POST', readKey)
  // Simulate the local clock moving behind the delivery timestamp.
  assert.equal(
    one<{ seen_at: number }>(
      'SELECT seen_at FROM reminder_notices WHERE uid=? AND reminder=?',
      uid,
      results[0].id,
    )?.seen_at,
    body.due,
  )
  await request(token, path + '/read', { due: body.due + 1 }, 409, 'POST', readKey)
  const pending = { action: 'prepare' }
  const prepared = await request(token, path, pending, 200, 'POST', 'prepare-original')
  const replay = await request(token, path, pending, 200, 'POST', 'prepare-original')
  assert.equal(prepared.draft.items[0].quantity, 1)
  assert.equal(replay.draft.version, prepared.draft.version)
  assert.equal(replay.draft.items[0].quantity, 1)
  await request(token, path, { action: 'cancel' }, 409, 'POST', 'prepare-original')
  assert.deepEqual(await request(token, 'orders'), [])
})

test('keyed group renewal and transitions reuse the operation without storing an invitation', async () => {
  const host = await fresh()
  const guest = await fresh()
  const created = await request(host, 'shared-groups', { restaurant_id: 'R001', budget: 1000 })
  const path = 'shared-groups/' + created.group.id
  const renew = 'group-invite-renewal'
  const invitation = await request(host, path, { action: 'renew-invitation' }, 200, 'POST', renew)
  assert.ok(invitation.key)
  assert.equal(
    (await request(host, path, { action: 'renew-invitation' }, 200, 'POST', renew)).key,
    undefined,
  )
  const join = 'group-join-request'
  const input = { key: invitation.key, budget: 800 }
  const joined = await request(guest, 'shared-groups/join', input, 200, 'POST', join)
  assert.equal(joined.id, created.group.id)
  const { dishes } = await request(host, 'menu', { restaurant_id: 'R001', limit: 1 })
  await request(host, path, { action: 'line', dish_id: dishes[0].id, quantity: 1 })
  const lock = 'group-lock-request'
  assert.equal(
    (await request(host, path, { action: 'lock' }, 200, 'POST', lock)).group.state,
    'locked',
  )
  assert.equal(
    (await request(host, path, { action: 'lock' }, 200, 'POST', lock)).group.state,
    'locked',
  )
  await request(host, path, { action: 'stage' }, 409, 'POST', lock)
  assert.equal(
    (await request(guest, 'shared-groups/join', input, 200, 'POST', join)).state,
    'locked',
  )
  assert.equal(
    one('SELECT 1 FROM mutation_receipts WHERE instr(response, ?) > 0', invitation.key),
    undefined,
  )
})

test('keyed profile retries preserve an intervening checkout preview and reject changed preferences', async () => {
  const token = await fresh()
  const saved = await request(token, 'profile')
  const patch = { ...saved, name: 'Profile retry' }
  const key = 'profile-mutation-key'
  await request(token, 'profile', patch, 200, 'PUT', key)
  const { dishes } = await request(token, 'restaurants/search', { limit: 1 })
  await request(token, 'cart/items', { dish_id: dishes[0].id }, 200)
  const preview = await request(token, 'orders/preview', {})
  await request(token, 'profile', patch, 200, 'PUT', key)
  await request(token, 'profile', { ...patch, name: 'Other' }, 409, 'PUT', key)
  const receipt = await request(token, 'orders', { confirmation_id: preview.confirmation_id })
  assert.equal(receipt.items[0].quantity, 1)
})

test('planned spending compares the saved item estimate with the actual re-priced receipt', async () => {
  const host = await fresh()
  const shopper = authenticate('Bearer ' + host).uid
  const plan = await request(host, 'plans', {
    name: 'Receipt comparison',
    start: '2027-01-11',
    days: 1,
    meals: ['Lunch'],
    budget: 1200,
  })
  const { dish_id, cost } = plan.slots[0]
  const row = one<{ body: string }>('SELECT body FROM dishes WHERE id=?', dish_id)!
  try {
    run(
      "UPDATE dishes SET body=json_set(body,'$.price',json_extract(body,'$.price')+7) WHERE id=?",
      dish_id,
    )
    await request(host, 'plans/' + plan.id + '/prepare', { index: 0 })
    const preview = await request(host, 'orders/preview', {})
    const order = await request(host, 'orders', { confirmation_id: preview.confirmation_id })
    const result = (await request(host, 'spending?period=day')).plannedVersusActual
    assert.equal(result.orders[0].id, order.order_id)
    assert.equal(result.planned, cost)
    assert.equal(result.actual, cost + 7)
    assert.equal(result.variance, 7)
    assert.deepEqual(
      (await request(await fresh(), 'spending?period=day')).plannedVersusActual.orders,
      [],
    )
    assert.equal(
      one<{ count: number }>('SELECT COUNT(*) count FROM planned_cart_quotes WHERE uid=?', shopper)
        ?.count,
      0,
    )
  } finally {
    run('UPDATE dishes SET body=? WHERE id=?', row.body, dish_id)
  }
})

test('edited meal carts separate extras and aggregate multiple receipt-backed plan slots', async () => {
  const token = await fresh()
  const plan = await request(token, 'plans', {
    name: 'Two prepared meals',
    start: '2027-01-12',
    days: 1,
    meals: ['Lunch', 'Dinner'],
    budget: 2500,
  })
  const buy = async () => {
    const preview = await request(token, 'orders/preview', {})
    return request(token, 'orders', { confirmation_id: preview.confirmation_id })
  }

  const lunch = await request(token, 'plans/' + plan.id + '/prepare', { index: 0 })
  const item = lunch.items[0]
  await request(token, 'cart/items', { dish_id: item.id, quantity: item.quantity + 1, mode: 'set' })
  const first = await buy()
  await request(token, 'plans/' + plan.id + '/prepare', { index: 1 })
  const second = await buy()
  const { plannedVersusActual } = await request(token, 'spending?period=day')
  const [firstAttribution, secondAttribution] = [first, second].map((order) =>
    plannedVersusActual.orders.find((entry: { id: string }) => entry.id === order.order_id),
  )
  assert.equal(firstAttribution.unplanned, item.price)
  assert.equal(firstAttribution.actual + firstAttribution.unplanned, first.subtotal)
  assert.equal(secondAttribution.unplanned, 0)
  assert.equal(secondAttribution.actual, second.subtotal)
  const [planned] = plannedVersusActual.plans
  assert.equal(planned.planId, plan.id)
  assert.deepEqual(
    planned.slots.sort((a: number, b: number) => a - b),
    [0, 1],
  )
  assert.equal(planned.actual, first.subtotal + second.subtotal - item.price)

  await request(token, 'plans/' + plan.id + '/prepare', { index: 0 })
  await request(token, 'cart/items', { dish_id: item.id, quantity: 0, mode: 'set' })
  await request(token, 'cart/items', { dish_id: item.id, quantity: 1, mode: 'set' })
  const independent = await buy()
  const after = (await request(token, 'spending?period=day')).plannedVersusActual
  assert.ok(!after.orders.some((entry: { id: string }) => entry.id === independent.order_id))

  await request(token, 'plans/' + plan.id + '/prepare', { index: 0 })
  const alternative = one<{ id: string }>(
    'SELECT id FROM dishes WHERE rid=? AND id<>? AND available=1 ORDER BY id LIMIT 1',
    item.restaurant_id,
    item.id,
  )!
  const extra = await request(token, 'cart/items', { dish_id: alternative.id, quantity: 1 })
  const price = extra.items.find((line: { id: string }) => line.id === alternative.id).price
  const swap = { dish_id: alternative.id, quantity: 1, replace_dish_id: item.id }
  await request(token, 'cart/items', { ...swap, max_total: 1 }, 409)
  await request(token, 'cart/items', swap, 200, 'POST', 'planned-swap')
  await request(token, 'cart/items', swap, 200, 'POST', 'planned-swap')
  const replacement = await buy()
  const comparison = (await request(token, 'spending?period=day')).plannedVersusActual.orders.find(
    (entry: { id: string }) => entry.id === replacement.order_id,
  )
  assert.equal(comparison.planId, plan.id)
  assert.equal(comparison.slot, 0)
  assert.equal(comparison.planned, plan.slots[0].cost)
  assert.equal(comparison.actual, price)
  assert.equal(comparison.unplanned, price)
  assert.equal(replacement.subtotal, 2 * price)
})

test('only the host can discard a staged group and retries leave later personal edits intact', async () => {
  const host = await fresh()
  const { group } = await request(host, 'shared-groups', { restaurant_id: 'R001', budget: 1000 })
  const path = 'shared-groups/' + group.id
  await request(host, path, { action: 'line', dish_id: 'D0001', quantity: 1 })
  await request(host, path, { action: 'lock' })
  await request(host, path, { action: 'stage' })
  const discard = (token: string, status: number) =>
    request(token, path + '/discard', { clear_cart: true }, status, 'POST', 'discard-group-01')
  await discard(await fresh(), 404)
  assert.equal((await discard(host, 200)).state, 'open')
  assert.equal((await request(host, 'cart', {})).items.length, 0)
  await request(host, 'cart/items', { dish_id: 'D0001', quantity: 1, mode: 'add' })
  await discard(host, 200)
  assert.equal((await request(host, 'cart', {})).items.length, 1)
})

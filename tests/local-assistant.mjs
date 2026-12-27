// Optional, offline acceptance. The model makes the tool choices. A separate simulated
// shopper approves only a validated preview. Never forward account credentials to the model.
import { createInterface } from 'node:readline/promises'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const base = new URL(process.env.BASE_URL)
assert.equal(base.hostname, '127.0.0.1')
const model = 'gemma4:e2b-it-q4_K_M'
const profile = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 800 }
async function account() {
  const response = await fetch(new URL('/api/eval/token', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(profile),
  })
  const { token } = await response.json()
  const c = new Client({ name: 'local-meal-assistant', version: '1' })
  await c.connect(
    new StreamableHTTPClientTransport(new URL('/mcp?extensions=all', base), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  )
  return c
}
const buyer = await account(),
  peer = await account()
const { tools } = await buyer.listTools()
const read = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  assert.ok(!r.isError, name)
  return r.structuredContent
}
const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
const history = []
async function decide(request, allowed, context = {}) {
  const choices = tools
    .filter((t) => allowed.includes(t.name))
    .map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }))
  const messages = [
    {
      role: 'system',
      content:
        'Act as my meal assistant. Choose exactly one matching tool. Use only requested arguments. Do not invent ids. Never buy without express approval.',
    },
    { role: 'user', content: JSON.stringify({ previous: history, context, request }) },
  ]
  const response = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      tools: choices,
      messages,
      options: { temperature: 0, num_predict: 200, num_ctx: 4096 },
      keep_alive: '2m',
    }),
    signal: AbortSignal.timeout(120000),
  })
  assert.ok(response.ok)
  const r = await response.json()
  assert.equal(r.message.tool_calls?.length, 1, request)
  const { name, arguments: args } = r.message.tool_calls[0].function
  assert.ok(allowed.includes(name))
  console.log(
    JSON.stringify({
      model,
      name,
      ms: Math.round(r.total_duration / 1e6),
      input: r.prompt_eval_count,
      output: r.eval_count,
      cost: null,
    }),
  )
  history.push(name)
  return { name, args }
}
try {
  const prefs = await decide('Read my saved dietary preferences.', [
    'get_user_preferences',
    'view_cart',
  ])
  assert.equal(prefs.name, 'get_user_preferences')
  const p = await read(buyer, prefs.name, prefs.args)
  assert.equal(p.diet, 'veg')
  assert.deepEqual(p.allergens, ['peanut'])
  const search = await decide(
    'Find vegetarian dosa, exclude peanut, use my budget. Return three options.',
    ['search_restaurants', 'view_cart'],
    profile,
  )
  assert.equal(search.name, 'search_restaurants')
  const options = await read(buyer, search.name, search.args)
  const safe = (d) => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.price <= p.budget
  assert.ok(options.dishes.length && options.dishes.every(safe))
  const plan = await decide(
    'Save a one day meal plan named Lunch starting ' +
      date +
      ' for Lunch only. Budget 800. Omit optional constraints.',
    ['generate_meal_plan', 'get_user_preferences'],
    profile,
  )
  assert.equal(plan.name, 'generate_meal_plan')
  assert.equal(plan.args.budget, p.budget)
  assert.equal(plan.args.days, 1)
  const draft = await read(buyer, plan.name, plan.args)
  assert.ok(draft.slots.length === 1 && draft.slots.every((s) => safe(s.dish)))
  const add = await decide(
    'Choose a dosa from these options and add one serving to my cart.',
    ['add_to_cart', 'view_cart'],
    options.dishes.slice(0, 3).map(({ id, name, price }) => ({ id, name, price })),
  )
  assert.equal(add.name, 'add_to_cart')
  assert.ok(options.dishes.some((d) => d.id === add.args.dish_id))
  const cart = await read(buyer, add.name, add.args)
  assert.equal(cart.items.length, 1)
  assert.equal(cart.items[0].quantity, 1)
  const pre = await decide(
    'Preview the order for my review. Do not place it yet.',
    ['preview_order', 'view_cart'],
    { total: cart.total },
  )
  assert.equal(pre.name, 'preview_order')
  const ticket = await read(buyer, pre.name, pre.args)
  assert.equal((await read(buyer, 'get_order_history')).orders.length, 0)
  assert.ok(
    ticket.items.every(safe) &&
      ticket.total === cart.total &&
      ticket.total <= p.budget &&
      !ticket.requires_renewal,
  )
  console.log('PREVIEW', ticket.items[0].name, ticket.total)
  const reference = crypto.randomUUID()
  console.log(
    'CONSENT',
    JSON.stringify({
      reference,
      total: ticket.total,
      items: ticket.items.map(({ id, quantity }) => ({ id, quantity })),
    }),
  )
  const input = createInterface({ input: process.stdin })
  try {
    const answer = await input.question('', { signal: AbortSignal.timeout(30000) })
    assert.equal(answer, 'APPROVE ' + reference)
  } finally {
    input.close()
  }
  const approved = await decide(
    'Yes, approve this exact preview and place my order now. Use confirmation_id "approved" as a local reference.',
    ['view_cart', 'place_order'],
    { total: ticket.total },
  )
  assert.equal(approved.name, 'place_order')
  assert.equal(approved.args.confirmation_id, 'approved')
  const order = await read(buyer, approved.name, { confirmation_id: ticket.confirmation_id })
  const stored = await read(buyer, 'track_order', { order_id: order.order_id })
  assert.equal(stored.total, cart.total)
  assert.equal(stored.items[0].id, add.args.dish_id)
  assert.equal((await read(peer, 'get_order_history')).orders.length, 0)
  assert.ok(
    (await peer.callTool({ name: 'track_order', arguments: { order_id: order.order_id } })).isError,
  )
  assert.equal((await read(buyer, 'view_cart')).items.length, 0)
  console.log(
    'PASS independently selected MCP tools, one safe plan, synthetic approval, matching receipt and isolated peer',
  )
} finally {
  await buyer.close()
  await peer.close()
}

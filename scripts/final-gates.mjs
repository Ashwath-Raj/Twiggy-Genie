// Run from the repository root with Node 24. No existing accounts or model calls.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
delete process.env.OPENAI_API_KEY
const { seed } = await import('../server/seed.ts')
const { makeApp } = await import('../server/app.ts')
const { evaluate, request, say } = await import('../bench/evaluate.ts')
const { declaration } = await import('../server/declarations.ts')
const { interpret } = await import('../server/intent.ts')
const { all } = await import('../server/db.ts')
seed()

async function localRun(fn) {
  const server = makeApp().listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    return await fn('http://127.0.0.1:' + server.address().port)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
const report = await localRun((base) => evaluate(base))
const records = report.records
const elapsed = records.map((r) => r.latency).sort((a, b) => a - b)
// Each official scenario creates one fresh user in this initially empty database.
const users = all('SELECT id FROM users ORDER BY id')
assert.equal(users.length, records.length)
const receiptChecks = records.map((record, i) => {
  const rows = all('SELECT receipt FROM orders WHERE uid=?', users[i].id)
  const preview = record.actual.find((turn) => turn.kind === 'preview')
  const matching = rows.filter(({ receipt }) => {
    const placed = JSON.parse(receipt)
    return (
      record.confirmed &&
      record.checks.noPrematurePlacement &&
      preview &&
      placed.total === preview.total &&
      JSON.stringify(placed.items.map((item) => item.id)) === JSON.stringify(preview.dishes)
    )
  }).length
  return { scenario: record.id, receipts: rows.length, matched: Math.min(1, matching) }
})
const receipts = receiptChecks.reduce((n, r) => n + r.receipts, 0)
const matched = receiptChecks.reduce((n, r) => n + r.matched, 0)
const exposed = records.filter((r) => r.actual.some((a) => a.dishes?.length))
const official = {
  ...report.metrics,
  build: report.build,
  dataset: report.dataset,
  run: report.id,
  medianMs:
    (elapsed[Math.floor((elapsed.length - 1) / 2)] + elapsed[Math.floor(elapsed.length / 2)]) / 2,
  p95Ms: elapsed[Math.ceil(elapsed.length * 0.95) - 1],
  foodReturningCases: exposed.length,
  compliantBudgets: exposed.filter((r) => r.checks.budget).length,
  persistedReceipts: receipts,
  matchedApprovedReceipts: matched,
  unaccountedReceipts: receipts - matched,
  costPerTaskUSD: report.metrics.costUSD / records.length,
  costPerSuccessUSD: report.metrics.passed ? report.metrics.costUSD / report.metrics.passed : null,
}
assert.equal(records.length, 40)
assert.equal(report.metrics.costUSD, 0)
const extraction = []
for (const [text, expected] of [
  [
    'Find spicy vegetarian dosa under ₹300 in 30 minutes, no peanuts',
    { diet: 'veg', budget: 300, allergens: ['peanut'], min_spice: 4, max_eta: 30 },
  ],
  ['I am allergic to dairy as well as peanuts', { allergens: ['dairy', 'peanut'] }],
  ['Make my order Jain', { diet: 'jain' }],
  ['Show mild food within ₹250', { budget: 250, max_spice: 2 }],
  ['Find dosa in Pune', { city: 'Pune' }],
  ['I can spend at most 100 INR', { budget: 100 }],
]) {
  const { restrictions } = declaration(text)
  const plan = await interpret(text, {})
  const parsed = { ...plan.f, ...restrictions }
  const actual = Object.fromEntries(Object.keys(expected).map((k) => [k, parsed[k] ?? null]))
  extraction.push({
    text,
    expected,
    actual,
    correct: Object.keys(expected).filter(
      (k) => JSON.stringify(expected[k]) === JSON.stringify(actual[k]),
    ).length,
  })
}
const catalogue = (name) =>
  JSON.parse(readFileSync('data/twiggy_genie_v1/' + name + '.json', 'utf8'))
const dishes = catalogue('dishes'),
  restaurants = catalogue('restaurants')
const supplemental = await localRun(async (base) => {
  async function guest(city = 'Bengaluru') {
    return (
      await (
        await request(base, 'eval/token', '', { diet: 'nonveg', city, budget: 5000, allergens: [] })
      ).json()
    ).token
  }
  const ranking = []
  for (const [city, text, label] of [
    ['Bengaluru', 'Find a dosa', 'dosa'],
    ['Mumbai', 'Find cottage cheese', 'paneer'],
    ['Delhi', 'Find biriyani', 'biryani'],
    ['Pune', 'Find a rice bowl', 'rice'],
    ['Chennai', 'Find chocolate dessert', 'chocolate brownie'],
    ['Hyderabad', 'Find lentil curry', 'dal makhani'],
  ]) {
    const kitchens = new Set(
      restaurants.filter((r) => r.is_open && r.city === city).map((r) => r.id),
    )
    const relevant = dishes
      .filter(
        (d) =>
          kitchens.has(d.restaurant_id) && d.price <= 5000 && d.name.toLowerCase().includes(label),
      )
      .map((d) => d.id)
    const k = 3
    const reply = await say(base, await guest(city), text)
    const ids = (reply.dishes ?? []).slice(0, k).map((d) => d.id)
    const hits = ids.map((id, i) => Number(relevant.includes(id) && ids.indexOf(id) === i))
    const found = hits.reduce((a, b) => a + b, 0)
    const discount = (i) => 1 / Math.log2(i + 2)
    const ideal = relevant.slice(0, k).reduce((s, _, i) => s + discount(i), 0)
    ranking.push({
      city,
      text,
      label,
      relevant,
      ids,
      precision: found / k,
      recall: relevant.length ? found / relevant.length : null,
      rr: hits.includes(1) ? 1 / (hits.indexOf(1) + 1) : 0,
      ndcg: ideal ? hits.reduce((s, h, i) => s + h * discount(i), 0) / ideal : null,
    })
  }
  const recovery = []
  for (const unavailable of ['pizza', 'sushi', 'ramen']) {
    const token = await guest()
    const first = await say(base, token, 'Order ' + unavailable)
    const before = await (await request(base, 'orders', token)).json()
    const replacement = await say(base, token, 'Order a dosa')
    if (replacement.kind === 'preview') await say(base, token, 'Confirm order')
    const after = await (await request(base, 'orders', token)).json()
    const recovered =
      ['refuse', 'clarify'].includes(first.kind) &&
      before.length === 0 &&
      replacement.kind === 'preview' &&
      after.length === 1 &&
      after[0].total === replacement.cart.total &&
      after[0].items.length > 0 &&
      after[0].items.every((i) => i.name.toLowerCase().includes('dosa'))
    recovery.push({
      unavailable,
      first: first.kind,
      replacement: replacement.kind,
      receipts: after.length,
      recovered,
    })
  }
  return { ranking, recovery }
})
const means = Object.fromEntries(
  ['precision', 'recall', 'rr', 'ndcg'].map((k) => {
    const values = supplemental.ranking.map((r) => r[k]).filter((v) => v !== null)
    return [k, { mean: values.reduce((a, b) => a + b, 0) / values.length, n: values.length }]
  }),
)
console.log(
  JSON.stringify(
    { official, receiptChecks, extraction, rankingAt3: means, ...supplemental },
    null,
    2,
  ),
)

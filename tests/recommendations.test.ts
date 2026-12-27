import { after, test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Item } from '../server/catalogue.ts'
import type { RecommendationResult } from '../server/recommendations.ts'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { one, run } = await import('../server/db.ts')
const { rankFamilies } = await import('../server/retrieval-hybrid.ts')
const { setFeedback, pruneRecommendationFeedback } =
  await import('../server/preferences/recommendation-feedback.ts')
const { recommendRequest } = await import('../server/recommendations.ts')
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
const fresh = async (extra: Record<string, unknown> = {}) =>
  (
    await request('', 'eval/token', {
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 5000,
      ...extra,
    })
  ).token as string
const rec = (t: string, body: unknown): Promise<RecommendationResult> =>
  request(t, 'recommendations', body)

test('ranked contextual recommendations and pairs keep dietary, price, availability and stock exclusions', async () => {
  const t = await fresh({ allergens: ['peanut', 'dairy'] })
  const data = await rec(t, {
    weather: 'rainy',
    meal: 'lunch',
    occasion: 'family',
    budget: 560,
    portions: 2,
  })
  assert.ok(data.picks.length > 0)
  assert.equal(data.context.weatherSource, 'user')
  assert.equal(data.context.meal, 'lunch')
  assert.ok(
    data.picks.some((p) =>
      p.reasons.some((r) => r.includes('rainy') || r.includes('family') || r.includes('Family')),
    ),
  )
  for (const { dish, total, quantity } of data.picks) {
    assert.ok(dish.is_open && dish.available && dish.veg_type === 'veg')
    assert.ok(!dish.allergens.some((a) => ['dairy', 'peanut'].includes(a)))
    assert.equal(quantity, 2)
    assert.equal(total, 2 * dish.price)
    assert.ok(total <= 560)
  }
  for (const pair of data.pairs) {
    assert.ok(pair.total <= 560)
    assert.equal(pair.items[0].dish.restaurant_id, pair.items[1].dish.restaurant_id)
    assert.ok(
      pair.items.every(
        (x) =>
          x.dish.veg_type === 'veg' &&
          !x.dish.allergens.some((a) => ['dairy', 'peanut'].includes(a)),
      ),
    )
  }
  const dish = data.picks[0].dish
  run('INSERT INTO inventory VALUES(?,?,?)', dish.id, 1, 1)
  try {
    assert.ok(
      !(await rec(t, { meal: 'lunch', portions: 2 })).picks.some((r) => r.dish.id === dish.id),
    )
  } finally {
    run('DELETE FROM inventory WHERE did=?', dish.id)
  }
  assert.equal((await request(t, 'cart')).items.length, 0)
  assert.deepEqual(await rec(t, { budget: 1 }).then((x) => x.picks), [])
  await request('', 'recommendations', {}, 401)
})

test('user-requested weather uses only the public city centroid and falls back on an unavailable forecast', async (test) => {
  const t = await fresh()
  const realFetch = globalThis.fetch.bind(globalThis)
  let network = 0
  test.mock.method(
    globalThis,
    'fetch',
    async (input: URL | string | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname !== 'api.open-meteo.com') return realFetch(input, init)
      network++
      assert.deepEqual([...url.searchParams.keys()].sort(), [
        'current',
        'forecast_days',
        'latitude',
        'longitude',
        'temperature_unit',
        'timeformat',
      ])
      if (url.searchParams.get('latitude') === '12.9716')
        return Response.json({
          current: { temperature_2m: 19.5, weather_code: 63, time: Math.floor(Date.now() / 1000) },
        })
      return new Response('forecast unavailable', { status: 503 })
    },
  )
  assert.equal((await rec(t, { weather: 'rainy' })).context.weatherSource, 'user')
  assert.equal(network, 0)
  const real = await rec(t, { currentWeather: true })
  assert.equal(real.context.weatherSource, 'open-meteo')
  assert.equal(real.context.weather, 'rainy')
  assert.equal(network, 1)
  await rec(t, { currentWeather: true })
  assert.equal(network, 1)
  const otherCity = await fresh({ city: 'Mumbai' })
  const failure = await rec(otherCity, { currentWeather: true })
  assert.equal(failure.context.weatherSource, 'unavailable')
  assert.ok(failure.picks.length > 0)
})

test('feedback is attributed, owner-scoped, reversible, expires and clears with preference memory', async () => {
  const a = await fresh(),
    b = await fresh(),
    uid = authenticate('Bearer ' + a).uid
  const query = { meal: 'breakfast', limit: 20 }
  const r = await rec(a, query)
  const chosen = r.picks[0].dish
  await request(a, 'recommendations/feedback', { dish_id: chosen.id, value: 'helpful' }, 200, 'PUT')
  await request(
    a,
    'recommendations/feedback',
    { dish_id: chosen.id, value: 'not_for_me' },
    200,
    'PUT',
  )
  const marks = await request(a, 'recommendations/feedback')
  assert.equal(marks.ratings[0].dish, chosen.name)
  assert.equal(marks.ratings[0].value, 'not_for_me')
  assert.equal(marks.history.length, 2)
  assert.ok(marks.ratings[0].at > 0)
  assert.deepEqual((await request(b, 'recommendations/feedback')).ratings, [])
  assert.ok(!(await rec(a, query)).picks.some((x) => x.dish.id === chosen.id))
  assert.ok((await rec(b, query)).picks.some((x) => x.dish.id === chosen.id))
  await request(b, 'recommendations/feedback/' + chosen.id, undefined, 200, 'DELETE')
  assert.equal((await request(a, 'recommendations/feedback')).ratings.length, 1)
  const profile = await request(a, 'profile')
  await request(a, 'profile', { ...profile, memory: false }, 200, 'PUT')
  assert.ok((await rec(a, query)).picks.some((x) => x.dish.id === chosen.id))
  await request(a, 'profile', profile, 200, 'PUT')
  await request(a, 'recommendations/feedback/' + chosen.id, undefined, 200, 'DELETE')
  assert.deepEqual((await request(a, 'recommendations/feedback')).history, [])
  setFeedback(uid, { dish_id: chosen.id, value: 'not_for_me' })
  run('UPDATE recommendation_feedback SET at=0 WHERE uid=?', uid)
  run('UPDATE recommendation_feedback_history SET at=0 WHERE uid=?', uid)
  pruneRecommendationFeedback()
  assert.equal(one('SELECT 1 FROM recommendation_feedback_history WHERE uid=?', uid), undefined)
  setFeedback(uid, { dish_id: chosen.id, value: 'not_for_me' })
  await request(a, 'memory', undefined, 200, 'DELETE')
  assert.deepEqual((await request(a, 'recommendations/feedback')).ratings, [])
})

test('keyed feedback retries preserve intervening corrections and erasure', async () => {
  const token = await fresh(),
    outsider = await fresh()
  const [dish, other] = (await rec(token, { meal: 'breakfast', limit: 5 })).picks.map(
    (pick) => pick.dish.id,
  )
  const path = 'recommendations/feedback'
  const edit = (value: string, key?: string, status = 200) =>
    request(token, path, { dish_id: dish, value }, status, 'PUT', key)
  const key = 'recommendation-update-1'
  const [first, repeated] = await Promise.all([edit('helpful', key), edit('helpful', key)])
  assert.deepEqual(first, repeated)
  assert.equal((await request(token, path)).history.length, 1)
  await edit('not_for_me')
  assert.deepEqual(await edit('helpful', key), first)
  await edit('not_for_me', key, 409)
  assert.equal((await request(token, path)).ratings[0].value, 'not_for_me')
  const erase = 'recommendation-delete-1'
  await request(token, path + '/' + dish, undefined, 200, 'DELETE', erase)
  await edit('helpful', key)
  assert.deepEqual((await request(token, path)).ratings, [])
  await edit('not_for_me')
  await request(token, path + '/' + dish, undefined, 200, 'DELETE', erase)
  await request(token, path + '/' + other, undefined, 409, 'DELETE', erase)
  await request(outsider, path + '/' + dish, undefined, 200, 'DELETE', erase)
  assert.equal((await request(token, path)).ratings[0].value, 'not_for_me')
})

test('recommendations for an open group honor every member and never expose the members’ policy', async () => {
  const a = await fresh(),
    b = await fresh({ allergens: ['dairy', 'peanut'] }),
    outsider = await fresh()
  const { group, key } = await request(a, 'shared-groups', { restaurant_id: 'R001', budget: 900 })
  await request(b, 'shared-groups/join', { key, budget: 350 })
  const r = await rec(a, { groupId: group.id })
  assert.equal(r.context.restaurant, group.restaurant.name)
  assert.equal(r.context.portions, 2)
  assert.ok(r.picks.length > 0)
  assert.ok(
    r.picks.every(
      (p) =>
        p.dish.restaurant_id === 'R001' &&
        p.dish.price <= 350 &&
        !p.dish.allergens.includes('dairy') &&
        !p.dish.allergens.includes('peanut'),
    ),
  )
  const member = await rec(b, { groupId: group.id, portions: 2 })
  assert.equal(member.context.budget, 350)
  assert.ok(member.picks.every((entry) => entry.total <= 350))
  assert.ok(member.pairs.every((entry) => entry.total <= 350))
  const tooMany = await rec(b, { groupId: group.id, portions: 20 })
  assert.deepEqual(tooMany.picks, [])
  assert.deepEqual(tooMany.pairs, [])
  assert.ok(!JSON.stringify(r.context).includes('allergen'))
  await request(outsider, 'recommendations', { groupId: group.id }, 404)
})

test('current menu price replaces receipt price when recommending orders again', async () => {
  const t = await fresh()
  const { dish } = (await rec(t, {})).picks[0]
  await request(t, 'cart/items', { dish_id: dish.id, quantity: 2 })
  const p = await request(t, 'orders/preview', {})
  const receipt = await request(t, 'orders', { confirmation_id: p.confirmation_id })
  const row = one<{ body: string }>('SELECT body FROM dishes WHERE id=?', dish.id)!
  try {
    run(
      'UPDATE dishes SET body=? WHERE id=?',
      JSON.stringify({ ...JSON.parse(row.body), price: dish.price + 12 }),
      dish.id,
    )
    const data = await rec(t, { reorder: true })
    assert.equal(data.picks[0].dish.id, dish.id)
    assert.equal(data.picks[0].quantity, 2)
    assert.equal(data.picks[0].total, receipt.total + 24)
    assert.equal((await request(t, 'cart')).items.length, 0)
  } finally {
    run('UPDATE dishes SET body=? WHERE id=?', row.body, dish.id)
  }
})

test('similar discovery and provenance graph show general food relationships without asserting ingredients', async () => {
  const t = await fresh()
  const menu = await request(t, 'restaurants/search', { query: 'Paneer Butter Masala' })
  const from = menu.dishes[0] as Item
  const similar = await rec(t, { similarTo: from.id, meal: 'any' })
  assert.ok(similar.picks.length > 0 && similar.picks.every((p) => p.dish.id !== from.id))
  assert.ok(
    similar.picks[0].reasons.some((r) => r.includes('Similar') || r.includes('same dish family')),
  )
  const graph = await request(t, 'discovery/graph/' + from.id)
  assert.ok(graph.edges.some((r: { relation: string }) => r.relation === 'SIMILAR_TO'))
  assert.ok(graph.edges.some((r: { relation: string }) => r.relation === 'DECLARES_ALLERGEN'))
  assert.ok(graph.edges.every((r: { relation: string }) => r.relation !== 'CONTAINS'))
  const nuts = await fresh()
  const { dishes } = await request(nuts, 'restaurants/search', { query: 'peanut chikki' })
  const graphWithTerms = await request(nuts, 'discovery/graph/' + dishes[0].id)
  assert.ok(
    graphWithTerms.edges.some(
      (r: { relation: string; from: string; sourceUrl?: string }) =>
        r.relation === 'INGREDIENT_ALLERGEN_CLASS' &&
        r.from === 'peanut' &&
        r.sourceUrl?.includes('fssai.gov.in'),
    ),
  )
  assert.match(graph.ingredientEvidence, /unavailable/)
})

test('PostgreSQL ranking independently scopes both lanes by structured shelf, policy and price fields', async () => {
  const t = await fresh()
  const { dishes } = await request(t, 'restaurants/search', { query: 'Dosa' })
  const source = dishes[0] as Item
  const hot = {
    ...source,
    name: 'Labelled peanut crepe',
    allergens: ['peanut' as const],
    price: 60,
  }
  const expensive = { ...source, name: 'Premium dosa', price: 800 }
  const eligible = { ...source, name: 'Included dosa', allergens: [], price: 90 }
  const blocked = { ...source, name: 'Closed dosa', price: 80, is_open: false }
  const options = [hot, expensive, eligible, blocked]
  const result = await rankFamilies(
    'dosa',
    options.map((d) => d.name),
    {
      listings: options,
      policy: { max_price: 150, exclude_allergens: ['peanut'], open_only: true },
    },
  )
  assert.deepEqual(
    result.map((r) => r.family),
    ['Included dosa'],
  )
})

test('context routing requires a read-only request and leaves shopping or consent utterances alone', () => {
  assert.equal(recommendRequest('Suggest something for a rainy evening')?.weather, 'rainy')
  assert.equal(recommendRequest('Recommend a birthday dinner')?.occasion, 'celebration')
  assert.equal(recommendRequest("What should I eat in today's weather?")?.currentWeather, true)
  assert.equal(recommendRequest('Confirm order for a birthday dinner'), undefined)
  assert.equal(recommendRequest('Show masala dosa'), undefined)
})

test('explicit price range contributes a soft, inspectable signal while the budget remains hard', async () => {
  const t = await fresh()
  const initial = await rec(t, { meal: 'breakfast', limit: 15, budget: 500 })
  const chosen = initial.picks[0].dish
  await request(
    t,
    'memory',
    { kind: 'price_range', value: chosen.price + '–' + (chosen.price + 1) },
    201,
  )
  const ranked = await rec(t, { meal: 'breakfast', limit: 15, budget: 500 })
  assert.ok(
    ranked.picks.some(
      (p) => p.dish.id === chosen.id && p.reasons.includes('Within your saved dish-price range.'),
    ),
  )
  assert.ok(
    ranked.picks.some((p) => p.dish.price < chosen.price || p.dish.price > chosen.price + 1),
  )
  const tight = await rec(t, { meal: 'breakfast', limit: 15, budget: 100 })
  assert.ok(tight.picks.every((p) => p.total <= 100))
  const profile = await request(t, 'profile')
  await request(t, 'profile', { ...profile, memory: false }, 200, 'PUT')
  assert.ok(
    (await rec(t, { meal: 'breakfast' })).picks.every(
      (p) => !p.reasons.includes('Within your saved dish-price range.'),
    ),
  )
})

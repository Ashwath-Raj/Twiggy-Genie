import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { FoodImport } from '../server/food-knowledge-schema.ts'

process.env.DB_PATH = ':memory:'
process.env.FOOD_KNOWLEDGE_SYNTHETIC = '1'
process.env.QUIET = '1'
process.env.STEP_MS = '300000'
const { makeApp } = await import('../server/app.ts')
const { authenticate, evaluation, register } = await import('../server/auth.ts')
const { db, one, run, hash } = await import('../server/db.ts')
const { seed } = await import('../server/seed.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
const fixture: FoodImport = JSON.parse(
  await readFile(new URL('./fixtures/food-knowledge/synthetic-v1.json', import.meta.url), 'utf8'),
)
const account = (allergens: ('peanut' | 'tree_nut')[] = []) =>
  evaluation({ diet: 'veg', allergens, city: 'Bengaluru', budget: 2000 }).token
async function operator() {
  const credentials = await register({
    email: randomUUID() + '@example.test',
    password: randomUUID(),
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 2000 },
  })
  const { token } = credentials
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + token).uid)
  return token
}
const uploader = await operator(),
  reviewer = await operator(),
  outsider = account()
const imports = 'food-knowledge/imports'
const count = (table: 'food_imports' | 'food_active' | 'food_recipes' | 'food_sources') =>
  one<{ n: number }>('SELECT count(*) n FROM ' + table)!.n

async function api(
  token: string,
  path: string,
  data?: unknown,
  status = 200,
  method = data === undefined ? 'GET' : 'POST',
  key?: string,
) {
  const r = await fetch(base + '/api/' + path, {
    method,
    body: data === undefined ? undefined : JSON.stringify(data),
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
  })
  const result = await r.json()
  assert.equal(r.status, status, path + ' ' + JSON.stringify(result.error ?? result.errors ?? ''))
  return result
}
const submit = (data: unknown, token = uploader, status = 200) =>
  api(token, imports + '?dryRun=0', data, status)
const review = (id: string, token = reviewer, status = 200, decision = 'verify') =>
  api(
    token,
    imports + '/' + id + '/review',
    { decision, rationale: 'Checked source boundaries in synthetic test fixtures.' },
    status,
  )
const line = (dish_id: string) => ({ dish_id, quantity: 1 })

test('validation accumulates duplicate, provenance, allergen, reference and nutrition errors without publishing', async () => {
  const bad = structuredClone(fixture)
  bad.sources[1].retrieved = '2025-01-01'
  bad.ingredients.push(structuredClone(bad.ingredients[0]))
  bad.ingredients.push({
    ...bad.ingredients[0],
    id: 'other-ingredient',
    allergens: [
      {
        ...bad.ingredients[0].allergens[0],
        allergen: 'made_up' as 'peanut',
      },
    ],
  })
  bad.recipes[0].ingredients[0].ingredient = 'missing-ingredient'
  bad.recipes[0].nutrition[0].unit = 'mg'
  const result = await submit(bad, uploader, 422)
  for (const path of [
    'sources.1',
    'ingredients.1.id',
    'ingredients.2.allergens.0.allergen',
    'recipes.0.ingredients.0.ingredient',
    'recipes.0.nutrition.0.unit',
  ])
    assert.ok(
      result.errors.some((error: { path: string }) => error.path === path),
      path,
    )
  assert.equal(count('food_imports'), 0)
  assert.equal(count('food_active'), 0)

  const preview = await api(uploader, imports, fixture)
  assert.equal(preview.status, 'dry_run')
  assert.ok(preview.warnings.some((w: { path: string }) => w.path.endsWith('crossContact')))
  assert.equal(count('food_imports'), 0)
  await api(outsider, imports, fixture, 403)
  const expiring = account()
  run('INSERT INTO platform_operators VALUES(?)', authenticate('Bearer ' + expiring).uid)
  await api(expiring, imports, fixture, 403)
  await api(outsider, imports, undefined, 403)
})

test('review requires independent authority, preserves unverified data, and rolls publication back on database errors', async () => {
  const unverified = structuredClone(fixture)
  unverified.version = 'unverified-fixture'
  unverified.sources[0].category = 'user_submission'
  const draft = await submit(unverified)
  await review(draft.id, uploader, 403)
  await review(draft.id, outsider, 403)
  assert.equal((await review(draft.id, reviewer, 422)).status, 'invalid')
  assert.equal(count('food_active'), 0)
  assert.equal((await api(account(), 'dishes/D0001')).foodEvidence.state, 'menu_only')
  await review(draft.id, reviewer, 200, 'reject')

  const requestImport = () =>
    api(uploader, imports + '?dryRun=0', fixture, 200, 'POST', 'food-import-retry')
  const [pending, again] = await Promise.all([requestImport(), requestImport()])
  assert.deepEqual(again, pending)
  await api(
    uploader,
    imports + '?dryRun=0',
    { ...fixture, version: 'changed-fixture' },
    409,
    'POST',
    'food-import-retry',
  )
  const altered = structuredClone(fixture)
  altered.recipes[0].complete = false
  await submit(altered, uploader, 422)
  assert.equal(count('food_active'), 0)
  db.exec(
    "CREATE TRIGGER force_food_failure BEFORE INSERT ON food_active BEGIN SELECT RAISE(ABORT,'synthetic rollback probe'); END",
  )
  try {
    await review(pending.id, reviewer, 500)
    assert.equal(count('food_sources'), 0)
    assert.equal(count('food_recipes'), 0)
    assert.equal((await api(reviewer, imports + '/' + pending.id)).status, 'pending_review')
  } finally {
    db.exec('DROP TRIGGER force_food_failure')
  }

  delete process.env.FOOD_KNOWLEDGE_SYNTHETIC
  try {
    await review(pending.id, reviewer, 409)
  } finally {
    process.env.FOOD_KNOWLEDGE_SYNTHETIC = '1'
  }
  const reviewPath = imports + '/' + pending.id + '/review'
  const reviewInput = { decision: 'verify', rationale: 'Verified synthetic test data.' }
  const requestReview = () =>
    api(reviewer, reviewPath, reviewInput, 200, 'POST', 'food-review-retry')
  const [approved, repeated] = await Promise.all([requestReview(), requestReview()])
  assert.equal(approved.status, 'verified')
  assert.deepEqual(approved, repeated)
  await api(
    reviewer,
    reviewPath,
    { ...reviewInput, decision: 'reject' },
    409,
    'POST',
    'food-review-retry',
  )
  assert.deepEqual(await requestImport(), pending)
  const listing = await api(reviewer, imports)
  assert.equal(listing.find((r: { id: string }) => r.id === pending.id).status, 'verified')
  const detail = await api(reviewer, imports + '/' + pending.id)
  assert.deepEqual(
    detail.events.map((r: { status: string }) => r.status),
    ['pending_review', 'verified'],
  )
  process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED = '1'
  try {
    const token = account(['peanut'])
    await api(token, 'cart/items', line('D0001'))
    const legacy = await api(token, 'cart/items', line('D0005'), 409)
    assert.match(legacy.error.message, /reviewed recipe and kitchen evidence are required/i)
    await api(account(), 'cart/items', line('D0005'))
  } finally {
    delete process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED
  }
  assert.equal((await submit(fixture)).id, pending.id)
  assert.equal(count('food_active'), 1)
  assert.equal((await api(account(), 'dishes/D0001')).foodEvidence.state, 'synthetic')
  await api(outsider, imports + '/' + pending.id, undefined, 403)
})

test('reviewed ingredient aliases, graph and nutrition are source-bound and legacy declarations are still separate', async () => {
  const token = account(['peanut'])
  for (const ingredient of ['किनोआ', 'PERUVIAN GRAIN', 'fixture-quinoa']) {
    const data = await api(token, 'restaurants/search', { ingredient })
    assert.deepEqual(
      data.dishes.map((d: { id: string }) => d.id),
      ['D0001'],
    )
  }
  const discovery = await api(token, 'discovery/search', { query: 'किनोआ' })
  assert.equal(discovery.hits[0].dish.id, 'D0001')
  assert.equal(discovery.hits[0].evidence.kind, 'reviewed_ingredient')
  const search = await api(token, 'restaurants/search', {
    ingredient: 'quinoa',
    nutrition: { nutrient: 'energy', unit: 'kcal', max: 130, serving: { amount: 100, unit: 'g' } },
  })
  assert.equal(search.dishes[0].id, 'D0001')
  assert.ok(search.dishes[0].foodEvidence.ingredientNames.includes('Quinoa'))
  assert.deepEqual(
    (
      await api(token, 'restaurants/search', {
        ingredient: 'quinoa',
        nutrition: {
          nutrient: 'energy',
          unit: 'kcal',
          max: 130,
          serving: { amount: 200, unit: 'g' },
        },
      })
    ).dishes,
    [],
  )
  const graph = await api(token, 'discovery/graph/D0001')
  const edge = graph.edges.find((edge: { relation: string }) => edge.relation === 'CONTAINS')
  assert.equal(edge.to, 'Quinoa')
  assert.equal(edge.provenance.kind, 'synthetic')
  assert.equal(edge.provenance.version, fixture.version)
  assert.ok(!graph.edges.some((e: { relation: string }) => e.relation === 'DECLARES_ALLERGEN'))
  const legacy = await api(account(), 'discovery/graph/D0010')
  assert.ok(legacy.edges.some((e: { relation: string }) => e.relation === 'DECLARES_ALLERGEN'))
  assert.ok(!legacy.edges.some((e: { relation: string }) => e.relation === 'CONTAINS'))
  const d = await api(token, 'dishes/D0001')
  assert.deepEqual(d.allergens, [])
  assert.equal(d.foodEvidence.crossContactByAllergen.peanut, 'documented_controls')
  assert.equal(d.foodEvidence.crossContactByAllergen.tree_nut, 'unknown')
  await api(account(['tree_nut']), 'cart/items', line('D0001'), 409)
})

test('a reviewed correction invalidates previews, substitutions and reorder across the shared commerce policy', async () => {
  const shopper = account(['peanut'])
  const another = account(['peanut'])
  await api(shopper, 'cart/items', line('D0001'))
  const ticket = await api(shopper, 'orders/preview', {})
  const receipt = await api(shopper, 'orders', { confirmation_id: ticket.confirmation_id })
  await api(shopper, 'cart/items', line('D0005'))
  await api(another, 'cart/items', line('D0001'))
  const stale = await api(another, 'orders/preview', {})

  const original = await api(
    reviewer,
    'bench/suites/run',
    {
      name: 'Historical reviewed ingredient',
      profile: 'catalogue',
      minimumPassPercent: 100,
      moduleCases: [
        {
          name: 'Historical safe offering and source',
          profile: { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 2000 },
          steps: [
            {
              fixture: { module: 'retrieval', filters: { ingredient: 'किनोआ' } },
              expect: [{ path: ['dishes', 0, 'id'], equals: 'D0001' }],
            },
            {
              fixture: { module: 'food-evidence', dish: 'D0001' },
              expect: [
                { path: ['ingredients', 0, 'to'], equals: 'Quinoa' },
                { path: ['ingredients', 0, 'provenance', 'version'], equals: fixture.version },
                { path: ['ingredients', 0, 'source'], equals: fixture.sources[0].title },
              ],
            },
          ],
        },
      ],
    },
    201,
  )
  assert.equal(original.context.passed, true)

  const revised = structuredClone(fixture)
  revised.version = 'synthetic-food-v2'
  revised.recipes[0].supersedes = (await submit(fixture)).id
  revised.ingredients[0].allergens[0].status = 'present'
  const pending = await submit(revised)
  await review(pending.id)
  assert.equal(
    (await api(reviewer, imports + '/' + revised.recipes[0].supersedes)).status,
    'superseded',
  )
  const comparison = await api(
    reviewer,
    imports + '/' + pending.id + '/compare?baseline=' + revised.recipes[0].supersedes,
  )
  assert.deepEqual(comparison.ingredients.changed, ['fixture-quinoa'])
  assert.deepEqual(comparison.recipes.changed, ['fixture-dosa'])
  assert.match((await api(another, 'cart')).blocked, /reviewed food evidence lists peanut/i)
  await api(another, 'orders', { confirmation_id: stale.confirmation_id }, 409)
  assert.equal((await api(another, 'orders')).length, 0)

  const sub = await api(shopper, 'cart/items', { ...line('D0001'), replace_dish_id: 'D0005' }, 409)
  assert.equal(sub.error.code, 'RESTRICTED')
  assert.deepEqual(
    (await api(shopper, 'cart')).items.map((x: { id: string }) => x.id),
    ['D0005'],
  )
  await api(shopper, 'cart/items', { dish_id: 'D0005', mode: 'set', quantity: 0 })
  await api(shopper, 'orders/' + receipt.order_id + '/reorder', {}, 409)
  await api(another, 'orders/' + receipt.order_id + '/reorder', {}, 404)
  const conn = new Client({ name: 'food-policy-test', version: '1' })
  await conn.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers: { authorization: 'Bearer ' + shopper } },
    }),
  )
  try {
    const result = await conn.callTool({ name: 'add_to_cart', arguments: line('D0001') })
    assert.equal(result.isError, true)
    assert.equal((result.structuredContent as { error: { code: string } }).error.code, 'RESTRICTED')
  } finally {
    await conn.close()
  }
  assert.ok(!(await api(shopper, 'restaurants/search', { ingredient: 'quinoa' })).dishes.length)
  const historical = await api(reviewer, 'bench/replay', { runId: original.id })
  assert.equal(historical.context.passed, true)
  assert.deepEqual(historical.context.catalogue, original.context.catalogue)
  assert.ok(!(await api(shopper, 'restaurants/search', { ingredient: 'quinoa' })).dishes.length)

  const clean = account()
  await api(clean, 'cart/items', line('D0001'))
  const current = await api(clean, 'orders/preview', {})
  const profile = await api(clean, 'profile')
  await api(clean, 'profile', { ...profile, allergens: ['peanut'] }, 200, 'PUT')
  await api(clean, 'orders', { confirmation_id: current.confirmation_id }, 409)
  assert.equal((await api(clean, 'orders')).length, 0)
})

test('participant checkout, planning and recommendations honor incomplete and possible kitchen evidence', async () => {
  const host = account()
  const guest = account(['peanut'])
  const group = await api(host, 'shared-groups', { restaurant_id: 'R001', budget: 1000 })
  await api(guest, 'shared-groups/join', { key: group.key, budget: 500 })
  const path = 'shared-groups/' + group.group.id
  await api(guest, path, { action: 'line', ...line('D0008') })
  await api(host, path, { action: 'lock' })
  await api(host, path, { action: 'stage' })
  const preview = await api(host, 'orders/preview', {})

  const fixtureSet = structuredClone(fixture)
  fixtureSet.version = 'synthetic-kitchen-boundaries'
  const reference = fixtureSet.recipes[0]
  fixtureSet.recipes = [
    { ...reference, id: 'fixture-incomplete', dishId: 'D0008', complete: false },
    { ...reference, id: 'fixture-unknown-cross', dishId: 'D0005', crossContact: [] },
    {
      ...reference,
      id: 'fixture-possible-cross',
      dishId: 'D0006',
      crossContact: [
        {
          allergen: 'peanut',
          status: 'possible',
          source: 'fixture-kitchen',
        },
      ],
    },
  ]
  await review((await submit(fixtureSet)).id)
  await api(host, 'orders', { confirmation_id: preview.confirmation_id }, 409)
  assert.equal((await api(host, 'orders')).length, 0)
  const unknownIngredients = await api(guest, 'cart/items', line('D0008'), 409)
  assert.match(unknownIngredients.error.message, /recipe evidence cannot confirm/i)
  const unknownKitchen = await api(guest, 'cart/items', line('D0005'), 409)
  assert.match(unknownKitchen.error.message, /cross-contact is undocumented/i)
  const possible = await api(guest, 'cart/items', line('D0006'), 409)
  assert.match(possible.error.message, /possible peanut cross-contact/i)
  const blocked = new Set(['D0001', 'D0005', 'D0006', 'D0008'])
  const meal = await api(guest, 'plans', {
    days: 7,
    start: '2027-01-03',
    name: 'Safe policy probe',
    meals: ['Lunch'],
    budget: 2900,
  })
  assert.equal(meal.slots.length, 7)
  assert.ok(meal.slots.every((s: { dish_id: string }) => !blocked.has(s.dish_id)))
  const recs = await api(guest, 'recommendations', { limit: 15 })
  assert.ok(recs.picks.length > 0)
  assert.ok(recs.picks.every((s: { dish: { id: string } }) => !blocked.has(s.dish.id)))
})

test('OCR and photo candidates cannot restore a dish excluded by corrected food evidence', async () => {
  const token = account(['peanut'])
  const png = await readFile('data/discovery/sample-menu.png')
  const photo = await readFile('tests/fixtures/discovery/dosa.jpg')
  async function image(mode: string, bytes: Buffer, type: string) {
    const response = await fetch(base + '/api/discovery/image/' + mode, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': type },
      body: new Uint8Array(bytes),
    })
    assert.equal(response.status, 200)
    return (await response.json()).hits as { dish: { id: string; restaurant_id: string } }[]
  }
  const original = [
    await image('menu', png, 'image/png'),
    await image('photo', photo, 'image/jpeg'),
  ]
  assert.ok(original.every((hits) => hits.length))
  const byId = new Map(original.flatMap((hits) => [hits[0].dish]).map((dish) => [dish.id, dish]))
  const data = structuredClone(fixture)
  data.version = 'synthetic-visual-conflict'
  data.sources = [
    {
      ...fixture.sources[0],
      id: 'visual-ingredient-source',
      category: 'supplier_spec',
      restaurantId: undefined,
    },
  ]
  data.ingredients = [
    {
      ...fixture.ingredients[0],
      source: 'visual-ingredient-source',
      allergens: [{ allergen: 'peanut', status: 'present', source: 'visual-ingredient-source' }],
    },
  ]
  // A supplier ingredient statement and each establishment's test recipe are distinct source records.
  for (const [i, dish] of [...byId.values()].entries()) {
    data.sources.push({
      ...fixture.sources[0],
      id: 'fixture-media-source-' + i,
      restaurantId: dish.restaurant_id,
    })
  }
  data.recipes = [...byId.values()].map((dish, i) => ({
    ...fixture.recipes[0],
    id: 'fixture-media-recipe-' + i,
    dishId: dish.id,
    restaurantId: dish.restaurant_id,
    source: 'fixture-media-source-' + i,
    crossContact: [],
    nutrition: [],
  }))
  // If a matched listing already has evidence, keep its stable recipe ID and explicitly supersede it.
  for (const r of data.recipes) {
    const live = one<{ batch: string; id: string }>(
      'SELECT r.batch,r.id FROM food_active a JOIN food_recipes r ON r.batch=a.batch AND r.dish=a.dish WHERE a.dish=?',
      r.dishId,
    )
    if (live) {
      r.id = live.id
      r.supersedes = live.batch
    }
  }
  await review((await submit(data)).id)
  const refreshed = [
    await image('menu', png, 'image/png'),
    await image('photo', photo, 'image/jpeg'),
  ]
  for (const hits of refreshed) assert.ok(hits.every((hit) => !byId.has(hit.dish.id)))
})

test('food migration is repeatable on a legacy SQLite file and rolls back partial DDL', async () => {
  const path = await mkdtemp(join(tmpdir(), 'twiggy-food-migrate-'))
  const exec = (file: string, code: string) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, DB_PATH: join(path, file) },
      encoding: 'utf8',
    })
  const bootstrap = `
    import {run,db} from './server/db.ts'
    run("INSERT INTO users(id,email,password,profile,created) VALUES(1,'legacy@example.test','digest','{}',1)")
    run("INSERT INTO restaurants VALUES('R001','Bengaluru','{}')")
    run("INSERT INTO dishes(id,rid,body) VALUES('D0001','R001','{}')")
    run("INSERT INTO cart VALUES(1,'D0001',2)")
    run("INSERT INTO orders VALUES('historical',1,'{}','PLACED',1,'fixture-confirm-hash')")
    db.close()
  `
  const read = `
    import './server/food-knowledge-db.ts'
    import {one,all,db} from './server/db.ts'
    console.log(JSON.stringify({
      version:one("SELECT value FROM meta WHERE key='food_knowledge_schema'").value,
      email:one('SELECT email FROM users').email,
      cart:one('SELECT qty FROM cart').qty,
      order:one('SELECT id FROM orders').id,
      dishes:all('SELECT id FROM dishes').map(x=>x.id),
      fk:all('PRAGMA foreign_key_check').length
    }))
    db.close()
  `
  try {
    exec('legacy.sqlite', bootstrap)
    const first = exec('legacy.sqlite', read)
    assert.deepEqual(JSON.parse(first), {
      version: '1',
      email: 'legacy@example.test',
      cart: 2,
      order: 'historical',
      dishes: ['D0001'],
      fk: 0,
    })
    assert.equal(exec('legacy.sqlite', read), first)
    exec('rollback.sqlite', bootstrap)
    exec(
      'rollback.sqlite',
      "import {db} from './server/db.ts'; db.exec('CREATE TABLE food_nutrition(fixture int)');db.close()",
    )
    const bad = spawnSync(process.execPath, ['--input-type=module', '-e', read], {
      env: { ...process.env, DB_PATH: join(path, 'rollback.sqlite') },
      encoding: 'utf8',
    })
    assert.notEqual(bad.status, 0)
    assert.match(bad.stderr, /food_nutrition already exists/)
    const inspected = exec(
      'rollback.sqlite',
      `import {one} from './server/db.ts'
      console.log(JSON.stringify({
        imported: !!one("SELECT 1 FROM sqlite_master WHERE name='food_imports'"),
        version: !!one("SELECT 1 FROM meta WHERE key='food_knowledge_schema'"),
        order: one("SELECT id FROM orders").id,
      }))`,
    )
    assert.deepEqual(JSON.parse(inspected), {
      imported: false,
      version: false,
      order: 'historical',
    })
  } finally {
    await rm(path, { recursive: true, force: true })
  }
})

test('scoped graph traverses reviewed ingredient paths, uses them to rank and tracks current corrections', async () => {
  const token = account()
  const candidate = 'D0005'
  const revised = structuredClone(fixture)
  revised.version = 'synthetic-graph-ingredient'
  revised.ingredients[0].allergens[0].status = 'present'
  const current = one<{ batch: string; id: string }>(
    'SELECT a.batch,r.id FROM food_active a JOIN food_recipes r ON r.batch=a.batch AND r.dish=a.dish WHERE a.dish=?',
    candidate,
  )!
  revised.recipes[0] = {
    ...revised.recipes[0],
    id: current.id,
    dishId: candidate,
    supersedes: current.batch,
  }
  const approved = await submit(revised)
  await review(approved.id)
  const graph = await api(token, 'discovery/graph', { root: 'dish:D0001', depth: 2 })
  const cuisine = 'cuisine:' + hash('South Indian').slice(0, 24)
  for (const id of ['dish:D0001', 'restaurant:R001', 'ingredient:fixture-quinoa', cuisine]) {
    const node = graph.nodes.find((n: { id: string }) => n.id === id)
    assert.equal(node?.kind, id.split(':')[0], id)
    assert.ok(node.label)
  }
  for (const [from, relation, to] of [
    ['restaurant:R001', 'SERVES', 'dish:D0001'],
    ['restaurant:R001', 'BELONGS_TO', cuisine],
    ['dish:D0001', 'CONTAINS', 'ingredient:fixture-quinoa'],
  ])
    assert.ok(
      graph.edges.some(
        (e: { from: string; relation: string; to: string }) =>
          e.from === from && e.relation === relation && e.to === to,
      ),
      relation,
    )
  assert.ok(
    graph.nodes.some(
      (n: { id: string; hops: number }) => n.id === 'dish:' + candidate && n.hops === 2,
    ),
  )
  const edge = graph.edges.find(
    (e: { relation: string; from: string }) =>
      e.relation === 'CONTAINS' && e.from === 'dish:' + candidate,
  )
  assert.equal(edge.to, 'ingredient:fixture-quinoa')
  assert.equal(edge.source.version, revised.version)
  assert.equal(edge.source.synthetic, true)
  assert.ok(graph.nodes.length <= 60)
  const byAlias = await api(token, 'discovery/graph', { query: 'किनोआ', depth: 1 })
  assert.ok(byAlias.roots.includes('ingredient:fixture-quinoa'))
  assert.ok(byAlias.matches.some((d: { id: string }) => d.id === candidate))
  const allergic = account(['peanut'])
  await api(allergic, 'discovery/graph', { root: 'dish:' + candidate, depth: 2 }, 404)
  const recs = await api(token, 'recommendations', { similarTo: 'D0001', limit: 20 })
  const byIngredient = recs.picks.find((p: { dish: { id: string } }) => p.dish.id === candidate)
  assert.ok(byIngredient?.reasons.some((r: string) => r.includes('Reviewed recipes share Quinoa')))

  const next = structuredClone(revised)
  next.version = 'synthetic-graph-corrected'
  next.recipes[0].supersedes = approved.id
  next.ingredients[0].id = 'fixture-other-ingredient'
  next.ingredients[0].name = 'Synthetic lentil'
  next.ingredients[0].aliases = []
  next.recipes[0].ingredients[0].ingredient = 'fixture-other-ingredient'
  await review((await submit(next)).id)
  const corrected = await api(token, 'discovery/graph', { root: 'dish:' + candidate, depth: 1 })
  assert.ok(
    corrected.nodes.some((n: { id: string }) => n.id === 'ingredient:fixture-other-ingredient'),
  )
  assert.ok(!corrected.nodes.some((n: { id: string }) => n.id === 'ingredient:fixture-quinoa'))
  assert.equal(corrected.roots[0], 'dish:' + candidate)
})

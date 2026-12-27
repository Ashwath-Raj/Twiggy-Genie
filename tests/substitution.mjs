// The real HTTP/MCP clients exercise one fixed basket and identity across independently
// started processes. Never swap, repair or open a user's production database in this test.
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { randomUUID, createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const stages = ['memory', 'disk', 'reopen', 'lost-index', 'lost-encoder', 'rebuild', 'replacement']
const sha = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
if (!process.env.TWIGGY_SUBSTITUTION_CHILD) {
  const root = mkdtempSync(join(tmpdir(), 'twiggy-substitution-'))
  const results = []
  const file = join(root, 'store.sqlite')
  try {
    for (const stage of stages) {
      if (stage === 'lost-index') {
        const index = file + '.catalogue-v1-postgres'
        renameSync(index, index + '.saved')
        writeFileSync(index, 'not a directory')
      }
      const env = {
        ...process.env,
        QUIET: '1',
        DB_PATH: stage === 'memory' ? ':memory:' : file,
        TWIGGY_SUBSTITUTION_CHILD: stage,
        WORKING_DIR: root,
      }
      for (const key of ['OPENAI_API_KEY', 'GENIE_SECONDARY_API_KEY', 'DISCOVERY_MODELS'])
        delete env[key]
      if (stage === 'lost-encoder') env.DISCOVERY_MODELS = join(root, 'withdrawn-encoder')
      const run = spawnSync(process.execPath, [process.argv[1]], {
        env,
        encoding: 'utf8',
        timeout: 120000,
      })
      assert.equal(
        run.status,
        0,
        stage + ' ' + (run.error?.message ?? '') + ' ' + run.stderr.slice(-1500),
      )
      const value = JSON.parse(run.stdout)
      if (results.length) assert.equal(value.contract, results[0].contract, stage)
      if (results.length > 1) assert.equal(value.receipt, results[1].receipt, stage)
      console.log(JSON.stringify(value))
      results.push(value)
    }
    assert.notEqual(results[0].receipt, results[1].receipt)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
} else {
  const stage = process.env.TWIGGY_SUBSTITUTION_CHILD
  assert.ok(stages.includes(stage))
  assert.match(process.env.WORKING_DIR, /\/twiggy-substitution-[A-Za-z0-9]+$/)
  assert.equal(
    process.env.DB_PATH,
    stage === 'memory' ? ':memory:' : join(process.env.WORKING_DIR, 'store.sqlite'),
  )
  const state = join(process.env.WORKING_DIR, 'fixture.json')
  const { makeApp } = await import('../server/app.ts')
  const { seed } = await import('../server/seed.ts')
  const { db } = await import('../server/db.ts')
  const { authenticate, evaluation } = await import('../server/auth.ts')
  const index = await import('../server/retrieval-index.ts')
  const { rebuildCatalogueIndex, refreshCatalogueIndex } =
    await import('../server/retrieval-hybrid.ts')
  seed()
  index.configureCatalogueIndex(process.env.DB_PATH)
  // main.ts proactively refreshes the projection before the first shopper search.
  if (stage === 'lost-encoder') await assert.rejects(refreshCatalogueIndex())
  else await refreshCatalogueIndex()
  const profile = { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 550 }
  const initialise = ['memory', 'disk'].includes(stage)
  const record = initialise
    ? { owner: evaluation(profile).token, peer: evaluation(profile).token, checkout: randomUUID() }
    : JSON.parse(readFileSync(state, 'utf8'))
  const { owner, peer, checkout } = record
  const uid = authenticate('Bearer ' + owner).uid
  const server = makeApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const connections = []
  async function connect(token, key) {
    const client = new Client({ name: 'store-contract', version: '1' })
    connections.push(client)
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: {
          headers: { authorization: 'Bearer ' + token, ...(key ? { 'Idempotency-Key': key } : {}) },
        },
      }),
    )
    return async (name, fields = {}, code) => {
      const result = await client.callTool({ name, arguments: fields })
      if (code) {
        assert.equal(result.isError, true, name)
        assert.equal(result.structuredContent.error.code, code)
      } else {
        assert.ok(!result.isError, name + ' ' + (result.structuredContent?.error?.code ?? ''))
      }
      return result.structuredContent
    }
  }
  try {
    const call = await connect(owner)
    const other = await connect(peer)
    const place = await connect(owner, checkout)
    const headers = { authorization: 'Bearer ' + owner, 'content-type': 'application/json' }
    const search = { query: 'masala dosa', max_price: 400 }
    const route = base + '/api/discovery/search'
    const query = async () => {
      const result = await fetch(route, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: search.query, filters: { max_price: search.max_price } }),
      })
      assert.equal(result.status, 200)
      return result.json()
    }
    assert.equal((await fetch(route, { method: 'POST', body: JSON.stringify(search) })).status, 401)
    let discovery = await query()
    if (stage === 'rebuild') {
      assert.equal(index.foodIndex.status().mode, 'fallback')
      await rebuildCatalogueIndex()
      discovery = await query()
    }
    const { failure, mode } = index.foodIndex.status()
    assert.equal(
      mode,
      stage === 'memory'
        ? 'memory'
        : ['lost-index', 'lost-encoder'].includes(stage)
          ? 'fallback'
          : 'disk',
    )
    assert.equal(
      failure,
      stage === 'lost-encoder' ? 'REFRESH' : stage === 'lost-index' ? 'OPEN' : null,
    )
    assert.equal(
      discovery.backend,
      stage === 'lost-encoder' ? 'sqlite-exact-fallback' : 'postgresql-pgvector',
    )
    assert.ok(discovery.hits.some((x) => x.family === 'Masala Dosa'))
    assert.ok(
      discovery.hits.every(
        (x) =>
          x.dish.veg_type === 'veg' && !x.dish.allergens.includes('peanut') && x.dish.price <= 400,
      ),
    )
    const result = await call('search_restaurants', search)
    const ids = result.dishes.map((d) => d.id).sort()
    assert.equal(result.count, ids.length)
    assert.ok(ids.length >= 2)
    assert.ok(
      result.dishes.every(
        (d) =>
          /masala dosa/i.test(d.name) &&
          d.veg_type === 'veg' &&
          !d.allergens.includes('peanut') &&
          d.price <= 400,
      ),
    )
    const api = await (
      await fetch(base + '/api/restaurants/search', {
        method: 'POST',
        headers,
        body: JSON.stringify(search),
      })
    ).json()
    assert.deepEqual(api.dishes.map((d) => d.id).sort(), ids)
    const pick = result.dishes.find((d) => d.id === ids[0])
    const restricted = db
      .prepare(
        "SELECT id FROM dishes WHERE rid='R001' AND json_extract(body,'$.veg_type')='nonveg' LIMIT 1",
      )
      .get()
    const line = { dish_id: pick.id }
    await call('add_to_cart', { dish_id: restricted.id }, 'RESTRICTED')
    await call('add_to_cart', { ...line, quantity: 10 }, 'BUDGET')
    assert.equal((await other('view_cart')).total, 0)
    if (initialise) {
      assert.equal((await call('add_to_cart', line)).total, pick.price)
      const preview = await call('preview_order')
      assert.equal(preview.total, pick.price)
      assert.equal(preview.requires_renewal, false)
      record.approval = { confirmation_id: preview.confirmation_id }
      await other('place_order', record.approval, 'INVALID_CONFIRMATION')
      assert.equal(db.prepare('SELECT count(*) n FROM orders').get().n, 0)
      // Synthetic owner approves the exact price on the reviewed single-dish receipt.
      record.order = (await place('place_order', record.approval)).order_id
      if (stage === 'disk') writeFileSync(state, JSON.stringify(record), { mode: 0o600 })
    }
    assert.equal((await place('place_order', record.approval)).order_id, record.order)
    assert.equal((await call('view_cart')).total, 0)
    const lookup = { order_id: record.order }
    await other('track_order', lookup, 'NOT_FOUND')
    const order = await call('track_order', lookup)
    assert.equal(order.total, pick.price)
    assert.equal(order.items.length, 1)
    assert.equal(order.items[0].id, pick.id)
    const rows = db.prepare('SELECT id,uid,receipt FROM orders').all()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, record.order)
    assert.equal(rows[0].uid, uid)
    assert.deepEqual(JSON.parse(rows[0].receipt).items, order.items)
    console.log(
      JSON.stringify({
        build: process.env.BUILD_REVISION ?? null,
        stage,
        mode,
        failure,
        backend: discovery.backend,
        eligible: ids.length,
        contract: sha([ids, pick.id, pick.price, profile]),
        receipt: sha([rows[0].id, rows[0].receipt]),
        passed: true,
      }),
    )
  } finally {
    await Promise.allSettled(connections.map((c) => c.close()))
    server.closeAllConnections()
    server.close()
    await index.foodIndex.close()
    db.close()
  }
}

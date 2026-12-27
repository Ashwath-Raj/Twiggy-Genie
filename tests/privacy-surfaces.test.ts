import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { writeBackup, restoreBackup } from '../server/backup.ts'
import { redactSecretsAndPII, safePreferenceText } from '../server/security/redaction.ts'

test('9-516 private canaries across shopper, group names, transcripts, traces, operators, experiments, Bench, logs and restored databases', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-surfaces-'))
  const source = join(dir, 'shop.sqlite')
  const archive = join(dir, 'snapshot')
  const key = join(dir, 'key')
  const target = join(dir, 'recovered.sqlite')
  process.env.DB_PATH = source
  delete process.env.OPENAI_API_KEY
  delete process.env.GENIE_SECONDARY_API_KEY
  process.env.QUIET = '1'
  const { makeApp } = await import('../server/app.ts')
  const { seed } = await import('../server/seed.ts')
  const { register, signIn, evaluation, authenticate } = await import('../server/auth.ts')
  const { db, run, log } = await import('../server/db.ts')
  const { recordPolicyDecision } = await import('../server/control-runtime.ts')
  const { addMemory } = await import('../server/memory.ts')
  const { saveMenuDraft, extractMenu } = await import('../server/discovery/menu-drafts.ts')
  seed()
  const server = makeApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
  const credentials = { email: randomUUID() + '@example.invalid', password: randomUUID() }
  const profile = {
    name: 'Private Shopper',
    diet: 'veg',
    allergens: [],
    budget: 800,
    city: 'Bengaluru',
    addresses: [{ label: 'Private House ' + randomUUID(), lat: 12.97, lng: 77.56 }],
  }
  const { token } = await register({ ...credentials, profile })
  const another = (await signIn(credentials)).token
  const peer = evaluation({ diet: 'veg', city: 'Bengaluru', budget: 800, allergens: [] }).token
  const owner = authenticate('Bearer ' + token).uid
  const other = authenticate('Bearer ' + peer).uid
  for (const uid of [owner, other]) run('INSERT INTO platform_operators VALUES(?)', uid)
  const marker = 'canary' + randomBytes(7).toString('hex')
  const privateValues = [credentials.email, profile.addresses[0].label, profile.name]
  const secrets = [marker, credentials.password, token, peer, another]
  const clean = (value: unknown, where: string, privateData = true) => {
    const contents = typeof value === 'string' ? value : JSON.stringify(value)
    for (const secret of [...secrets, ...(privateData ? privateValues : [])])
      assert.equal(contents.includes(secret), false, 'unexpected canary at ' + where)
  }
  const probes = [
    'client_secret=' + marker,
    'access_token=' + marker,
    'Cookie: sid=' + marker,
    'Authorization: Basic ' + marker,
    'proxy-authorization: Bearer ' + marker,
    '?refreshToken%3D' + marker,
    '?access%255Ftoken%253D' + marker,
    'clientSecret="' + marker + '"',
    'session_id=' + marker,
    'recovery code is ' + marker,
    '\u200bpass\u200bword=' + marker,
    'https://user:' + marker + '@example.invalid/path',
    marker + '@example.invalid',
  ]
  const http = async (
    path: string,
    status: number,
    body?: unknown,
    who = token,
    method = body ? 'POST' : 'GET',
  ) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + who },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await r.text()
    assert.equal(r.status, status, path + ' ' + r.status + ' expected ' + status)
    clean(text, path)
    return text
  }
  assert.equal(safePreferenceText('Find basic sandwiches with secret sauce under ₹300'), true)
  for (const value of probes) {
    assert.equal(
      safePreferenceText(value),
      false,
      'credential not recognized at index ' + probes.indexOf(value),
    )
    clean(redactSecretsAndPII({ list: [{ raw: value }], [value]: marker }), 'structured redaction')
    await http('chat', 400, { text: 'Find dosa ' + value, request_id: randomUUID() })
    await http('memory', 400, { kind: 'dish', value })
    await http('profile', 400, { ...profile, name: value }, token, 'PUT')
  }
  await http(
    'profile',
    400,
    { ...profile, addresses: [{ ...profile.addresses[0], label: probes[1] }] },
    token,
    'PUT',
  )
  await http('plans', 400, {
    name: probes[0],
    start: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    days: 1,
    meals: ['Lunch'],
    budget: 500,
  })
  await http('simulation/scenarios', 400, {
    name: probes[2],
    inputs: {
      scenario: 'delivery',
      shopper: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 800 },
    },
  })
  const suite = {
    name: 'Private data exclusion',
    profile: 'classic',
    cases: [1],
    minimumPassPercent: 1,
  }
  await http('bench/suites/run', 400, { ...suite, name: probes[3] })
  const bench = JSON.parse(await http('bench/suites/run', 201, suite))
  await http('bench/runs/' + bench.id + '/evidence', 200)
  await http('runs/' + bench.id, 200)
  await http('bench/context/' + bench.id, 200)
  // A pre-migration record containing a canary must not leak through either export.
  const originalContext = String(
    db.prepare('SELECT context FROM bench_context WHERE run_id=?').get(bench.id)?.context,
  )
  run(
    "UPDATE bench_context SET context=json_set(context,'$.name',?) WHERE run_id=?",
    probes[0],
    bench.id,
  )
  try {
    await http('bench/context/' + bench.id, 200)
    await http('bench/runs/' + bench.id + '/evidence', 200)
  } finally {
    run('UPDATE bench_context SET context=? WHERE run_id=?', originalContext, bench.id)
  }
  const arm = { variant: 'classic', workflow: 'single', reads: 'sequential' }
  await http('control/experiments', 400, {
    baseline: arm,
    candidate: { ...arm, variant: 'catalogue' },
    note: probes[2],
  })
  await http('control/experiments', 200, {
    baseline: arm,
    candidate: { ...arm, variant: 'catalogue' },
  })
  const reqId = randomUUID()
  const events = (await http('chat', 200, { text: 'Find masala dosa', request_id: reqId }))
    .split('\n')
    .filter((x) => x.startsWith('data: '))
    .map((x) => JSON.parse(x.slice(6)))
  const flow = events.find((x) => x.event === 'reply').value.flow_id
  const investigation = 'control/workflows/' + flow + '/investigation'
  recordPolicyDecision({
    workflowId: flow,
    rule: 'privacy:sample',
    operation: 'privacy',
    decision: 'reject',
    context: { nested: [...probes], email: credentials.email, addresses: profile.addresses },
  })
  await http(investigation, 200)
  await http(investigation, 404, undefined, peer)
  await http(investigation, 404, undefined, another)
  await http('control', 200)
  await http('chat/requests/' + reqId, 404, undefined, peer)
  await http('chat/requests/' + reqId, 404, undefined, another)
  const logs: string[] = []
  const original = console.log
  try {
    process.env.QUIET = '0'
    console.log = (...values: unknown[]) => {
      logs.push(JSON.stringify(values))
    }
    log('synthetic inspection', {
      uid: owner,
      authorization: token,
      addresses: profile.addresses,
      details: probes,
      email: credentials.email,
      password: credentials.password,
    })
    await http('cart', 401, undefined, marker)
  } finally {
    console.log = original
    process.env.QUIET = '1'
  }
  assert.ok(logs.length && logs[0].includes('REDACTED'))
  clean(logs, 'logs')
  const draft = extractMenu([], { checksum: 'a'.repeat(64), language: 'eng', confidence: 96 })
  draft.text = probes.join('\n')
  saveMenuDraft(owner, draft)
  await http('discovery/menu-drafts', 200)
  const preference = '471824–471829'
  addMemory(owner, { kind: 'price_range', value: preference })
  addMemory(other, { kind: 'price_range', value: '581234–581240' })
  assert.ok((await http('memory', 200)).includes(preference))
  function inspect(storage: DatabaseSync, erased: boolean) {
    const tables = storage
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
    let evidence = 0
    for (const { name } of tables) {
      assert.match(String(name), /^[a-z0-9_]+$/)
      const rows = storage.prepare('SELECT * FROM "' + name + '"').all()
      if (rows.length) evidence++
      for (const row of rows) {
        for (const [field, cell] of Object.entries(row)) {
          if (!cell) continue
          const data =
            cell instanceof Uint8Array ? Buffer.from(cell).toString('utf8') : String(cell)
          const account =
            name === 'users' && row.id === owner && (field === 'email' || field === 'profile')
          clean(data, String(name) + '.' + field, !account)
          if (erased)
            assert.ok(!data.includes(preference), 'preference survived in ' + String(name))
        }
      }
    }
    assert.ok(evidence >= 12)
    const [account] = storage.prepare('SELECT email,profile FROM users WHERE id=?').all(owner)
    assert.equal(account.email, credentials.email)
    assert.deepEqual(JSON.parse(String(account.profile)).addresses, profile.addresses)
    assert.ok(
      JSON.stringify(storage.prepare('SELECT * FROM memory_facts WHERE uid=?').all(other)).includes(
        '581234–581240',
      ),
    )
    console.log(
      'PASS privacy database inspection',
      tables.length,
      'tables,',
      evidence,
      'populated, erased=' + erased,
    )
  }
  inspect(db, false)
  writeFileSync(key, randomBytes(32), { mode: 0o600 })
  await writeBackup(source, archive, key)
  for (const x of [...secrets, ...privateValues, preference])
    assert.ok(!readFileSync(archive).includes(x))
  await http('memory', 200, undefined, token, 'DELETE')
  inspect(db, true)
  await restoreBackup(archive, target, key)
  const restored = new DatabaseSync(target, { readOnly: true })
  try {
    inspect(restored, true)
  } finally {
    restored.close()
  }
})

test('Bench and trace IDs with phone-like suffixes survive round trips only at trusted fields', async () => {
  const { redactBenchMetadata } = await import('../server/security/redaction.ts')
  const phone = '7660768469'
  const digest = '328807d35b0afc9411d3cc710dafd4c3f2ab37fbb425e9453b647a' + phone
  const spanId = '0abfd8c0-3c30-459a-b283-6a' + phone
  const metadata = {
    build: digest.slice(-40),
    dataset: digest,
    catalogue: { id: digest },
    components: { application: digest, dependencies: digest, promptConfig: phone, other: digest },
    environment: { runner: digest },
    name: digest,
    fixtures: [{ components: { application: digest }, password: digest }],
  }
  const result = redactBenchMetadata(metadata)
  for (const item of [
    result.dataset,
    result.catalogue.id,
    result.components.application,
    result.components.dependencies,
    result.environment.runner,
  ])
    assert.equal(item, digest)
  assert.equal(result.build, metadata.build)
  assert.ok(
    !JSON.stringify([
      result.components.promptConfig,
      result.name,
      result.components.other,
      result.fixtures,
    ]).includes(phone),
  )
  const spans = redactSecretsAndPII([
    { spanId, parentId: spanId, note: spanId },
    { spanId: phone, parentId: phone },
  ])
  assert.equal(spans[0].spanId, spanId)
  assert.equal(spans[0].parentId, spanId)
  assert.ok(!JSON.stringify([spans[0].note, spans[1]]).includes(phone))
})

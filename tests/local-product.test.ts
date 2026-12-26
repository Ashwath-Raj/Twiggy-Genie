import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { deliverDueReminders } = await import('../server/planning/reminder-inbox.ts')
const { parseMenu } = await import('../server/discovery/menu-drafts.ts')
const { seed } = await import('../server/seed.ts')
const { one, run } = await import('../server/db.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
after(() => {
  server.closeAllConnections()
  server.close()
})
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
const profile = { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1500 }
const account = () => evaluation(profile).token
async function api(
  token: string,
  path: string,
  body?: unknown,
  status = 200,
  method = body === undefined ? 'GET' : 'POST',
) {
  const response = await fetch(base + path, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json()
  assert.equal(response.status, status, path + ' ' + JSON.stringify(result.error ?? ''))
  return result
}

test('private order and preference nodes remain owner scoped and deleted memory disappears from the graph', async () => {
  const owner = account(),
    other = account()
  const preference = await api(owner, 'memory', { kind: 'dish', value: 'Mysore Masala Dosa' }, 201)
  assert.equal(preference.ok, true)
  await api(owner, 'cart/items', { dish_id: 'D0001', quantity: 1 })
  const preview = await api(owner, 'orders/preview', {})
  const order = await api(owner, 'orders', { confirmation_id: preview.confirmation_id })
  const graph = await api(owner, 'discovery/graph', { personal: true, depth: 2 })
  const orderNode = 'order:' + order.order_id
  assert.ok(
    graph.edges.some(
      (e: { relation: string; to: string }) => e.relation === 'ORDERED' && e.to === orderNode,
    ),
  )
  assert.ok(graph.nodes.some((n: { id: string }) => n.id === 'dish:D0001'))
  const fact = graph.nodes.find((n: { kind: string }) => n.kind === 'preference')
  assert.ok(fact)
  await api(other, 'discovery/graph', { personal: true, root: orderNode }, 404)
  await api(other, 'discovery/graph', { personal: true, root: fact.id }, 404)
  await api(owner, 'discovery/graph', { root: orderNode }, 404)
  await api(owner, 'memory', undefined, 200, 'DELETE')
  await api(owner, 'discovery/graph', { personal: true, root: fact.id }, 404)
  const retained = await api(owner, 'discovery/graph', { personal: true, root: orderNode })
  assert.equal(retained.roots[0], orderNode)
})

test('scheduled notifications defer across quiet hours and acknowledge exactly one occurrence without purchasing', async () => {
  const token = account(),
    other = account()
  await api(token, 'reminders/settings', { enabled: true, quietStart: 22, quietEnd: 8 }, 200, 'PUT')
  const due = Math.floor(Date.now() / 60_000) * 60_000 + 120_000
  const r = await api(token, 'reminders', {
    dish_id: 'D0001',
    label: 'Lunch reminder',
    due,
    repeat: 'daily',
  })
  const quiet = new Date(due + 330 * 60_000)
  quiet.setUTCHours(23, 0, 0, 0)
  if (quiet.valueOf() - 330 * 60_000 < due) quiet.setUTCDate(quiet.getUTCDate() + 1)
  assert.equal(deliverDueReminders(quiet.valueOf() - 330 * 60_000), 0)
  assert.equal((await api(token, 'reminders')).inbox.length, 0)
  const opened = quiet.valueOf() - 330 * 60_000 + 10 * 3600_000
  assert.equal(deliverDueReminders(opened), 1)
  assert.equal(deliverDueReminders(opened + 1000), 0)
  const inbox = (await api(token, 'reminders')).inbox
  assert.equal(inbox.length, 1)
  assert.equal(inbox[0].due, due)
  await api(other, 'reminders/' + r.id + '/read', { due }, 404)
  assert.deepEqual((await api(other, 'reminders')).inbox, [])
  await api(token, 'reminders/' + r.id + '/read', { due })
  const seen = (await api(token, 'reminders')).inbox[0].seen
  await api(token, 'reminders/' + r.id + '/read', { due })
  assert.equal((await api(token, 'reminders')).inbox[0].seen, seen)
  assert.equal((await api(token, 'orders')).length, 0)
  await api(token, 'reminders/' + r.id, { action: 'skip' })
  const next = (await api(token, 'reminders')).reminders[0].due
  assert.ok(next > due)
  const duplicate = one<{ n: number }>(
    'SELECT count(*) n FROM reminder_notices WHERE uid=?',
    authenticate('Bearer ' + token).uid,
  )
  assert.equal(duplicate?.n, 1)
})

test('a durable inbox retains its delivered occurrence across a process restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'twiggy-reminder-inbox-'))
  const run = (script: string) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, DB_PATH: join(directory, 'orders.sqlite') },
      encoding: 'utf8',
    })
  const start = `
    import './server/planning.ts'
    import {deliverDueReminders,reminderInbox} from './server/planning/reminder-inbox.ts'
    import {db,run} from './server/db.ts'
  `
  try {
    const first = run(
      start +
        `
      run("INSERT INTO users(id,profile,created) VALUES(1,'{}',0)")
      run("INSERT INTO restaurants VALUES('R001','Bengaluru','{}')")
      run("INSERT INTO dishes(id,rid,body) VALUES('D0001','R001','{}')")
      run("INSERT INTO draft_reminders VALUES('fixture',1,'Scheduled draft','D0001',1,1000,'once','active')")
      run("INSERT INTO reminder_settings VALUES(1,?)", JSON.stringify({enabled:true,quietStart:0,quietEnd:0}))
      console.log(JSON.stringify({deliveries:deliverDueReminders(60000),rows:reminderInbox(1)}))
      db.close()
    `,
    )
    const second = run(
      start +
        `
      console.log(JSON.stringify({deliveries:deliverDueReminders(90000),rows:reminderInbox(1)}))
      db.close()
    `,
    )
    assert.equal(JSON.parse(first).deliveries, 1)
    assert.equal(JSON.parse(second).deliveries, 0)
    assert.deepEqual(JSON.parse(first).rows, JSON.parse(second).rows)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('OCR menu rows preserve printed currency and original text; private corrections cannot change the catalogue', async () => {
  const parsed = parseMenu(
    'Breakfast:\nMasala Dosa ₹120\nQuinoa Bowl USD 9.50\nAsk about dairy\nPlain dosa 75',
    { checksum: 'fixture', language: 'eng', confidence: 92 },
  )
  assert.deepEqual(
    parsed.entries.map(({ name, section, price, currency }) => ({
      name,
      section,
      price,
      currency,
    })),
    [
      { name: 'Masala Dosa', section: 'Breakfast', price: 120, currency: 'INR' },
      { name: 'Quinoa Bowl', section: 'Breakfast', price: 9.5, currency: 'USD' },
      { name: 'Plain dosa', section: 'Breakfast', price: 75, currency: null },
    ],
  )
  assert.equal(parsed.unmatched[0].text, 'Ask about dairy')
  const token = account(),
    other = account()
  const bytes = new Uint8Array(await readFile('data/discovery/sample-menu.png'))
  const imagePath = 'discovery/image/menu?language=eng&save=1'
  const scanImage = (languagePath = imagePath) =>
    fetch(base + languagePath, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'image/png',
        'Idempotency-Key': 'menu-image-retry',
      },
      body: bytes,
    })
  const [response, concurrent] = await Promise.all([scanImage(), scanImage()])
  assert.equal(response.status, 200)
  const scan = await response.json()
  assert.equal((await concurrent.json()).draftId, scan.draftId)
  for (const retry of await Promise.all([scanImage(), scanImage()])) {
    assert.equal(retry.status, 200)
    assert.equal((await retry.json()).draftId, scan.draftId)
  }
  assert.equal((await scanImage(imagePath.replace('eng', 'hin'))).status, 409)
  const document = () => {
    const form = new FormData()
    form.append('page', new Blob([bytes], { type: 'image/png' }), 'menu.png')
    return fetch(base + 'discovery/menu/document?language=eng&save=1', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'Idempotency-Key': 'menu-document-retry' },
      body: form,
    })
  }
  const firstDocument = await document()
  assert.equal(firstDocument.status, 200)
  const savedDocument = await firstDocument.json()
  for (const retry of await Promise.all([document(), document()])) {
    assert.equal(retry.status, 200)
    assert.equal((await retry.json()).draftId, savedDocument.draftId)
  }
  assert.equal((await api(token, 'discovery/menu-drafts')).length, 2)
  assert.match(scan.menu.source.checksum, /^[a-f0-9]{64}$/u)
  const path = 'discovery/menu-drafts/' + scan.draftId
  const saved = await api(token, path)
  assert.equal(saved.original.text, scan.text)
  await api(other, path, undefined, 404)
  const before = await api(token, 'dishes/D0001')
  const review = {
    rows: [{ name: 'Mysore Masala Dosa', section: 'Lunch', price: 1, currency: 'INR' }],
    revision: saved.revision,
  }
  await api(other, path, review, 404, 'PUT')
  const updated = await api(token, path, review, 200, 'PUT')
  assert.equal(updated.review[0].price, 1)
  assert.equal(updated.original.text, scan.text)
  await api(token, path, review, 409, 'PUT')
  assert.equal((await api(token, 'dishes/D0001')).price, before.price)
  const publish = {
    restaurant: 'R001',
    revision: updated.revision,
    approve: true,
    rows: [{ index: 0, dish: 'D0001' }],
  }
  await api(token, path + '/publish-prices', publish, 403)
  run('INSERT INTO restaurant_operators VALUES(?,?)', authenticate('Bearer ' + token).uid, 'R001')
  await api(other, path + '/publish-prices', publish, 403)
  await api(token, path + '/publish-prices', { ...publish, revision: 2 }, 409)
  await api(
    token,
    path + '/publish-prices',
    { ...publish, rows: [{ index: 0, dish: 'D0002' }] },
    400,
  )
  await api(token, path + '/publish-prices', publish)
  assert.equal((await api(token, 'dishes/D0001')).price, 1)
  await api(token, path + '/publish-prices', publish, 409)
  run('DELETE FROM dish_overrides WHERE did=?', 'D0001')
  run("UPDATE dishes SET body=json_set(body,'$.price',?) WHERE id=?", before.price, 'D0001')
  await api(token, path, undefined, 200, 'DELETE')
  await api(token, path, undefined, 404)
})

test('weekly service windows handle overnight spill, exceptions, DST and checkout invalidation', async () => {
  const { isScheduledOpen, weeklyHours } = await import('../server/orders/weekly-hours.ts')
  const ordinary = weeklyHours.parse({
    timezone: 'Asia/Kolkata',
    week: { Mon: ['12:00-13:00', '22:00-02:00'] },
    exceptions: [],
  })
  const zoned = (iso: string, config = ordinary) => isScheduledOpen(config, Date.parse(iso))
  assert.equal(zoned('2026-12-21T12:15:00+05:30'), true)
  assert.equal(zoned('2026-12-21T13:00:00+05:30'), false)
  assert.equal(zoned('2026-12-22T01:59:00+05:30'), true)
  assert.equal(zoned('2026-12-22T02:00:00+05:30'), false)
  assert.equal(
    zoned('2026-12-22T01:00:00+05:30', {
      ...ordinary,
      exceptions: [{ date: '2026-12-22', windows: [] }],
    }),
    false,
  )
  assert.equal(
    weeklyHours.safeParse({ ...ordinary, week: { Sun: ['22:00-02:00'], Mon: ['01:00-03:00'] } })
      .success,
    false,
  )
  const ny = weeklyHours.parse({
    timezone: 'America/New_York',
    week: { Sun: ['01:00-03:00'] },
    exceptions: [],
  })
  assert.equal(zoned('2026-03-08T06:59:00Z', ny), true)
  assert.equal(zoned('2026-03-08T07:00:00Z', ny), false)
  assert.equal(zoned('2026-11-01T05:30:00Z', ny), true)
  assert.equal(zoned('2026-11-01T06:30:00Z', ny), true)

  const token = account(),
    operator = account()
  const { run } = await import('../server/db.ts')
  run(
    'INSERT INTO restaurant_operators VALUES(?,?)',
    authenticate('Bearer ' + operator).uid,
    'R001',
  )
  await api(token, 'cart/items', { dish_id: 'D0001', quantity: 1 })
  const preview = await api(token, 'orders/preview', {})
  const closed = { timezone: 'UTC', week: {}, exceptions: [] }
  const schedulePath = 'operations/R001/schedule'
  await api(token, schedulePath, { schedule: closed }, 403, 'PUT')
  await api(operator, 'operations/R002/schedule', { schedule: closed }, 403, 'PUT')
  await api(operator, schedulePath, { schedule: closed }, 200, 'PUT')
  const after = await api(token, 'restaurants/R001/availability')
  assert.equal(after.status_basis, 'weekly_schedule')
  assert.equal(after.open, false)
  await api(token, 'orders', { confirmation_id: preview.confirmation_id }, 409)
  await api(operator, schedulePath, { schedule: null }, 200, 'PUT')
  await api(token, 'orders', { confirmation_id: preview.confirmation_id }, 409)
  assert.equal((await api(token, 'orders')).length, 0)
})

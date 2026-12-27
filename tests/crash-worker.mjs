// Destructive fault injection lives only in this forked test process.
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeSync } from 'node:fs'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const [fixture, point, key] = process.argv.slice(2)
let { auth, path, method, body, content } = JSON.parse(readFileSync(fixture + '.json'))
if (path.includes('/discovery/menu/document')) {
  body = new FormData()
  body.append(
    'page',
    new Blob([readFileSync('data/discovery/sample-menu.png')], { type: 'image/png' }),
    'menu.png',
  )
}
if (path.includes('/discovery/image/')) {
  path = '/api/discovery/image/menu?language=eng&save=1'
  body = readFileSync('data/discovery/sample-menu.png')
  content = 'image/png'
}
const now = Date.now,
  offset = now() - Math.trunc(statSync(fixture + '.db').mtimeMs)
Date.now = () => now() - offset
const { makeApp } = await import('../server/app.ts')
const { db, random } = await import('../server/db.ts')
if (path.endsWith('rebuild-catalogue'))
  (await import('../server/retrieval-index.ts')).configureCatalogueIndex(process.env.DB_PATH)
const { authenticate, evaluation } = await import('../server/auth.ts')
const { uid } = authenticate(auth)
const hash = createHash('sha256').update(key).digest('hex')
const tables = {
  mutation_receipts: 'key_hash',
  cart_requests: 'key_hash',
  group_creation_requests: 'digest',
  plan_requests: 'digest',
}
function outcome() {
  for (const [name, col] of Object.entries(tables)) {
    const row = db
      .prepare('SELECT * FROM ' + name + ' WHERE uid=? AND ' + col + '=?')
      .get(uid, hash)
    if (row) return row.response === 'null' ? 'reserved' : 'committed'
  }
  return 'absent'
}
if (path === '/api/simulation/active')
  void (await import('../server/simulation.ts')).recoverUnfinishedSimulation()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port + path
async function invoke(authorization) {
  const response = await fetch(url, {
    method,
    body,
    headers: {
      authorization,
      ...(body instanceof FormData ? {} : { 'content-type': content || 'application/json' }),
      accept: 'application/json, text/event-stream',
      'Idempotency-Key': key,
    },
    signal: AbortSignal.timeout(90000),
  })
  const text = await response.text()
  return {
    code: text.match(/"code":"([A-Z_]+)"/)?.[1],
    status: response.status,
    ok: response.ok && !text.includes('"isError":true') && !text.includes('"error":{"code":'),
    uncertain: text.includes('UNCERTAIN_MUTATION'),
  }
}
const initial = outcome()
if (!['retry', 'restart'].includes(point)) {
  assert.equal(initial, 'absent')
  const kill = () => {
    writeSync(1, 'INJECT ' + point + '\n')
    process.kill(process.pid, 'SIGKILL')
  }
  const prepare = DatabaseSync.prototype.prepare
  db.prepare = function (sql) {
    const statement = prepare.call(this, sql)
    if (point === 'before-job-result' && sql.startsWith('UPDATE mutation_receipts SET response=')) {
      const run = statement.run.bind(statement)
      statement.run = (...args) => {
        if (args.includes(hash) && db.isTransaction) kill()
        return run(...args)
      }
    }
    if (
      point === 'before-receipt' &&
      /^INSERT INTO (mutation_receipts|plan_requests|cart_requests|group_creation_requests)\b/i.test(
        sql.trim(),
      )
    ) {
      const run = statement.run.bind(statement)
      statement.run = (...args) => {
        if (args.includes(hash) && db.isTransaction) kill()
        return run(...args)
      }
    }
    return statement
  }
  const exec = DatabaseSync.prototype.exec
  db.exec = function (sql) {
    if (sql !== 'COMMIT') return exec.call(this, sql)
    const state = outcome()
    if (point === 'before-' + state) kill()
    exec.call(this, sql)
    if (point === 'after-' + state) kill()
  }
  const r = await invoke(auth)
  console.log('MISSED', point, r.status, outcome())
  process.exit(2)
}
const stranger = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 })
const other = authenticate('Bearer ' + stranger.token).uid
function unrelated() {
  return ['users', 'orders', 'cart', 'mutation_receipts', 'meal_plans'].map((t) =>
    db.prepare('SELECT * FROM ' + t + ' WHERE ' + (t === 'users' ? 'id' : 'uid') + '=?').all(other),
  )
}
const before = unrelated()
assert.equal((await invoke('Bearer invalid')).status, 401)
const snapshot = () =>
  Object.fromEntries(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .filter(
        ({ name }) =>
          !/^(sqlite_.*|request_traces|control_policy_events|control_steps|control_flows|case_text.*|simulation_arm_journal|simulation_event_.*|simulation_jobs|simulation_runs)$/.test(
            name,
          ),
      )
      .map(({ name }) => [
        name,
        createHash('sha256')
          .update(JSON.stringify(db.prepare('SELECT * FROM "' + name + '"').all()))
          .digest('hex'),
      ]),
  )
const jobs = () => db.prepare('SELECT id FROM simulation_jobs ORDER BY id').all()
function jobEffect() {
  const receipt = db
    .prepare(
      "SELECT scope,response FROM mutation_receipts WHERE uid=? AND key_hash=? AND scope LIKE 'job:%'",
    )
    .get(uid, hash)
  if (!receipt || receipt.response === 'null') return null
  const { reference } = JSON.parse(receipt.response)
  if (path.includes('rebuild-catalogue')) {
    assert.equal(reference.rebuilding, false)
    assert.ok(reference.durableConfigured && reference.refreshed)
    return 'catalogue refresh'
  }
  if (path.includes('discovery')) {
    assert.ok(
      db.prepare('SELECT 1 FROM menu_drafts WHERE id=? AND uid=?').get(reference.draftId, uid),
    )
    return 'menu_drafts'
  }
  const table = path.includes('bench') ? 'runs' : 'control_experiments'
  assert.ok(db.prepare('SELECT 1 FROM ' + table + ' WHERE id=?').get(reference.id))
  return table
}
const alternateToken = random()
const digest = createHash('sha256').update(alternateToken).digest('hex')
db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest, uid, Date.now() + 300000)
const alternateAuth = 'Bearer ' + alternateToken
assert.equal(authenticate(alternateAuth).uid, uid)
// Expire an otherwise valid session before the first recovery attempt.
db.prepare('UPDATE sessions SET expires=? WHERE hash=?').run(Date.now() - 1, digest)
assert.equal((await invoke(alternateAuth)).status, 401)
db.prepare('INSERT OR REPLACE INTO sessions VALUES(?,?,?)').run(digest, uid, Date.now() + 300000)
let roleDenied = null
if (
  /^\/api\/(?:control|bench|simulation|operations|catalogue|food-knowledge)\//.test(path) ||
  path.endsWith('/publish-prices')
) {
  const platform = db.prepare('SELECT uid FROM platform_operators WHERE uid=?').get(uid)
  const restaurants = db.prepare('SELECT rid FROM restaurant_operators WHERE uid=?').all(uid)
  db.prepare('DELETE FROM platform_operators WHERE uid=?').run(uid)
  db.prepare('DELETE FROM restaurant_operators WHERE uid=?').run(uid)
  roleDenied = (await invoke(alternateAuth)).status
  assert.equal(roleDenied, 403, path)
  if (platform) db.prepare('INSERT INTO platform_operators VALUES(?)').run(uid)
  for (const { rid } of restaurants)
    db.prepare('INSERT INTO restaurant_operators VALUES(?,?)').run(uid, rid)
}
assert.equal(outcome(), initial)
const preJobs = jobs()
const pre = snapshot()
const first = await invoke(auth)
const saved = snapshot()
const savedJobs = jobs()
const terminalJournal = () =>
  [
    'simulation_arm_journal',
    'simulation_event_journal',
    'simulation_event_effects',
    'simulation_runs',
  ].map((table) =>
    db
      .prepare(
        'SELECT * FROM ' +
          table +
          ' WHERE ' +
          (table === 'simulation_runs' ? 'id' : 'job') +
          " IN (SELECT id FROM simulation_jobs WHERE status IN ('complete','cancelled')) ORDER BY rowid",
      )
      .all(),
  )
const terminal = terminalJournal()
if (initial !== 'absent') assert.deepEqual(savedJobs, preJobs)
const [second, concurrent] = await Promise.all([invoke(auth), invoke(auth)])
const alternate = await invoke(alternateAuth)
const effect = jobEffect()
const final = outcome()
const repeat = snapshot()
db.prepare('DELETE FROM sessions WHERE hash=?').run(digest)
assert.equal((await invoke(alternateAuth)).status, 401)
const changes = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k])
assert.deepEqual(before, unrelated())
assert.deepEqual(jobs(), savedJobs)
assert.deepEqual(terminalJournal(), terminal)
const delta = changes(saved, repeat)
if (initial !== 'absent') delta.push(...changes(pre, saved))
const pass =
  !delta.length &&
  (initial === 'reserved'
    ? concurrent.uncertain && alternate.uncertain
    : concurrent.ok && (alternate.ok || alternate.code === 'IDEMPOTENCY_CONFLICT')) &&
  (initial === 'reserved'
    ? first.uncertain && second.uncertain && final === 'reserved'
    : first.ok && second.ok && final === 'committed')
console.log(
  JSON.stringify({
    initial,
    first,
    second,
    concurrent,
    alternate,
    expired: 401,
    roleDenied,
    terminalRows: terminal.map((rows) => rows.length),
    changedTables: changes(pre, saved),
    revoked: 401,
    effect,
    final,
    delta,
    pass,
    unauthorized: 401,
    unrelatedUnchanged: true,
    tablesChecked: Object.keys(pre).length,
  }),
)
process.exit(pass ? 0 : 3)

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  readdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { writeBackup, restoreBackup } from '../server/backup.ts'

const root = mkdtempSync(join(tmpdir(), 'twiggy-restore-test-'))
const source = join(root, 'source.sqlite')
process.env.DB_PATH = source
process.env.QUIET = '1'
await import('../server/app.ts')
const { db, run, one } = await import('../server/db.ts')
const { seed } = await import('../server/seed.ts')
const { authenticate, register, issueRecoveryCode } = await import('../server/auth.ts')
seed()
after(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})
const key = join(root, 'key')
const otherKey = join(root, 'other_key')
writeFileSync(key, randomBytes(32), { mode: 0o600 })
writeFileSync(otherKey, randomBytes(32), { mode: 0o600 })
const sys = (target: string, code: string) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { DB_PATH: target, QUIET: '1' },
    encoding: 'utf8',
    timeout: 45_000,
  })

test('a live WAL snapshot restores receipt, menu, preferences and memory through the running application', async () => {
  const profile = {
    name: 'Backup fixture',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: [],
    budget: 900,
  }
  const email = 'backup-owner@example.invalid'
  const password = randomBytes(24).toString('base64url')
  const { token } = await register({ email, password, profile })
  const session = authenticate('Bearer ' + token)
  await issueRecoveryCode(session.uid, session.session, { password })
  const { changeOnce, preview, placeOrder } = await import('../server/commerce.ts')
  const { addMemory } = await import('../server/memory.ts')
  changeOnce(session.uid, { dish_id: 'D0001', mode: 'add', quantity: 1 }, 'backup-cart')
  const approval = preview(session.uid, session.session)
  const order = placeOrder(session.uid, session.session, approval.confirmation_id)
  addMemory(session.uid, { kind: 'cuisine', value: 'South Indian' })
  run("UPDATE dishes SET body=json_set(body,'$.price',333) WHERE id=?", 'D0001')
  const archive = join(root, 'full.backup')
  const target = join(root, 'restored.sqlite')
  await writeBackup(source, archive, key)
  assert.equal(statSync(archive).mode & 0o777, 0o600)
  assert.equal(readFileSync(archive).includes(Buffer.from(email)), false)
  await restoreBackup(archive, target, key)
  assert.equal(statSync(target).mode & 0o777, 0o600)
  assert.equal(existsSync(target + '-wal'), false)
  assert.equal(authenticate('Bearer ' + token).uid, session.uid)
  const restoredDb = new DatabaseSync(target, { readOnly: true })
  assert.equal(restoredDb.prepare('SELECT COUNT(*) n FROM sessions').get()?.n, 0)
  assert.equal(restoredDb.prepare('SELECT COUNT(*) n FROM account_recovery').get()?.n, 0)
  restoredDb.close()
  const restoreRun = sys(
    target,
    `
    import { makeApp } from './server/app.ts'
    const server = makeApp().listen(0,'127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    const base = 'http://127.0.0.1:' + server.address().port + '/api/'
    const login = await fetch(base+'login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify({ email, password })})})
    const headers = { Authorization: 'Bearer '+(await login.json()).token }
    const read = async path => (await fetch(base+path,{headers})).json()
    console.log(JSON.stringify({
      orders:await read('orders'), profile:await read('profile'), memory:await read('memory'),
      menu: (await (await fetch(base+'menu', {method:'POST',headers:{...headers,'content-type':'application/json'},body:'{"restaurant_id":"R001"}'})).json()).dishes,
    }))
    server.closeAllConnections()
    server.close()
  `,
  )
  assert.equal(restoreRun.status, 0, restoreRun.stderr)
  const values = JSON.parse(restoreRun.stdout)
  assert.equal(values.orders[0].order_id, order.order_id)
  assert.deepEqual(values.profile, { ...profile, dislikes: [], memory: true, addresses: [] })
  assert.ok(values.memory.cuisines.includes('South Indian'))
  assert.equal(values.menu.find(({ id }: { id: string }) => id === 'D0001').price, 333)
  await assert.rejects(restoreBackup(archive, target, key), /new database/)
})

test('wrong keys, damaged files and incompatible schema never publish a restored destination', async () => {
  const archive = join(root, 'negative-tests.backup')
  const target = join(root, 'failure.sqlite')
  await writeBackup(source, archive, key)
  await assert.rejects(restoreBackup(archive, target, otherKey), /could not be authenticated/)
  const damaged = join(root, 'damaged.backup')
  const bytes = readFileSync(archive)
  bytes[bytes.length - 1] ^= 1
  writeFileSync(damaged, bytes)
  await assert.rejects(restoreBackup(damaged, target, key), /could not be authenticated/)
  writeFileSync(damaged, 'incompatible')
  await assert.rejects(restoreBackup(damaged, target, key), /Unsupported/)
  const version = one<{ value: string }>(
    "SELECT value FROM meta WHERE key='food_knowledge_schema'",
  )!.value
  run("UPDATE meta SET value='999' WHERE key='food_knowledge_schema'")
  try {
    const incompatible = join(root, 'future.backup')
    await writeBackup(source, incompatible, key)
    await assert.rejects(restoreBackup(incompatible, target, key), /could not be migrated/)
  } finally {
    run("UPDATE meta SET value=? WHERE key='food_knowledge_schema'", version)
  }
  assert.equal(existsSync(target), false)
})

test('8-427 9-516 cleared memory stays absent in a new encrypted backup and restarted application', async () => {
  const { evaluation } = await import('../server/auth.ts')
  const { addMemory, clearMemory, memory } = await import('../server/memory.ts')
  const owner = () =>
    authenticate(
      'Bearer ' + evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 }).token,
    ).uid
  const uid = owner()
  const peer = owner()
  const canary = 'Mysore Masala Dosa'
  addMemory(uid, { kind: 'dish', value: canary })
  addMemory(peer, { kind: 'dish', value: canary })
  assert.ok(JSON.stringify(memory(uid)).includes(canary))
  clearMemory(uid)
  const archive = join(root, 'after-clear.backup')
  const target = join(root, 'after-clear.sqlite')
  await writeBackup(source, archive, key)
  await restoreBackup(archive, target, key)
  const check = sys(
    target,
    `
    import assert from 'node:assert/strict'
    import { memory } from './server/memory.ts'
    import { db } from './server/db.ts'
    for (const table of ['memory_facts','memory_orders','memory_revisions','preference_episodes']) {
      const records=db.prepare('SELECT * FROM '+table+' WHERE uid=?').all(${uid})
      assert.equal(JSON.stringify(records).includes('${canary}'),false,table)
    }
    assert.equal(JSON.stringify(memory(${uid})).includes('${canary}'),false)
    assert.equal(JSON.stringify(memory(${peer})).includes('${canary}'),true)
  `,
  )
  assert.equal(check.status, 0, check.stderr)
})

test('8-427 restoring an older snapshot honors later erasures and preserves the peer', async () => {
  const { evaluation } = await import('../server/auth.ts')
  const { addMemory, clearMemory } = await import('../server/memory.ts')
  const owner = () =>
    authenticate(
      'Bearer ' + evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 }).token,
    ).uid
  const a = owner(),
    b = owner()
  for (const uid of [a, b]) addMemory(uid, { kind: 'dish', value: 'Mysore Masala Dosa' })
  const file = join(root, 'older.backup')
  await writeBackup(source, file, key)
  const journals = readdirSync(root).filter((x) => x.endsWith('.erasures'))
  assert.equal(journals.length, 1)
  assert.equal(statSync(join(root, journals[0])).mode & 0o777, 0o600)
  clearMemory(a)
  const unavailable = join(mkdtempSync(join(root, 'missing-')), 'new.sqlite')
  await assert.rejects(restoreBackup(file, unavailable, key), /journal/)
  assert.equal(existsSync(unavailable), false)
  for (const corruption of [
    "UPDATE identity SET lineage='wrong'",
    'DELETE FROM erased WHERE seq=(SELECT max(seq) FROM erased)',
    "UPDATE erased SET kind='invalid'",
  ]) {
    const folder = mkdtempSync(join(root, 'bad-'))
    const journal = join(folder, journals[0])
    writeFileSync(journal, readFileSync(join(root, journals[0])), { mode: 0o600 })
    const bad = new DatabaseSync(journal)
    bad.exec(corruption)
    bad.close()
    const out = join(folder, 'invalid.sqlite')
    await assert.rejects(restoreBackup(file, out, key))
    assert.ok(!existsSync(out))
  }
  const dest = join(root, 'reconciled.sqlite')
  await restoreBackup(file, dest, key)
  const copy = new DatabaseSync(dest, { readOnly: true })
  try {
    const count = copy.prepare('SELECT count(*) n FROM memory_facts WHERE uid=?')
    assert.equal(count.get(a)?.n, 0)
    assert.equal(count.get(b)?.n, 1)
  } finally {
    copy.close()
  }
  clearMemory(b)
  const second = join(root, 'second.sqlite')
  await assert.rejects(restoreBackup(file, second, join(root, 'lost-key')))
  assert.ok(!existsSync(second))
  await restoreBackup(file, second, key)
  const again = new DatabaseSync(second, { readOnly: true })
  try {
    assert.equal(
      again.prepare('SELECT COUNT(*) n FROM memory_facts WHERE uid IN (?,?)').get(a, b)?.n,
      0,
    )
  } finally {
    again.close()
  }
})

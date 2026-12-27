import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  chmodSync,
  statSync,
  renameSync,
  copyFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBackup, restoreBackup } from '../server/backup.ts'
import {
  recordErasure,
  publishReconciled,
  reconcileAtStartup,
} from '../server/persistence/erasures.ts'

test('8-427 journal lock, second-writer catchup, publication race, offline cutover, replacement and intact-peer isolation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'erasure-race-'))
  const source = join(dir, 'shop.sqlite')
  const key = join(dir, 'key'),
    snapshot = join(dir, 'snapshot'),
    target = join(dir, 'recovery.sqlite')
  process.env.DB_PATH = source
  process.env.QUIET = '1'
  writeFileSync(key, randomBytes(32), { mode: 0o600 })
  await import('../server/app.ts')
  const { seed } = await import('../server/seed.ts')
  const { evaluation, authenticate } = await import('../server/auth.ts')
  const { addMemory, clearMemory, editMemory } = await import('../server/memory.ts')
  const { db } = await import('../server/db.ts')
  seed()
  let copy: DatabaseSync | undefined
  try {
    const [a, b, c] = Array.from(
      { length: 3 },
      () =>
        authenticate(
          'Bearer ' +
            evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 700 }).token,
        ).uid,
    )
    const facts = [a, b, c].map((uid) =>
      addMemory(uid, { kind: 'dish', value: 'Mysore Masala Dosa' }),
    )
    addMemory(a, { kind: 'dish', value: 'Masala Dosa' })
    await writeBackup(source, snapshot, key)
    const journal = join(
      dir,
      readdirSync(dir).find((n) => n.endsWith('.erasures'))!,
    )
    chmodSync(journal, 0o644)
    await restoreBackup(snapshot, target, key)
    assert.equal(statSync(journal).mode & 0o777, 0o600)
    copy = new DatabaseSync(target)
    const count = (uid: number) =>
      copy!.prepare('SELECT COUNT(*) n FROM memory_facts WHERE uid=?').get(uid)?.n
    // Pause exactly after the first transaction releases the journal. Commit a
    // real erasure from the original application before acquiring the publish lock.
    const execute = copy.exec.bind(copy)
    let commits = 0,
      publications = 0
    copy.exec = (sql: string) => {
      execute(sql)
      if (sql === 'COMMIT' && ++commits === 1) editMemory(a, facts[0].key)
    }
    publishReconciled(copy, dir, () => {
      publications++
      assert.equal(count(a), 1)
      assert.equal(count(b), 1)
      assert.equal(count(c), 1)
      const other = new DatabaseSync(journal)
      try {
        other.exec('PRAGMA busy_timeout=1')
        assert.throws(() => other.exec('BEGIN IMMEDIATE'), /locked/)
      } finally {
        other.close()
      }
    })
    copy.exec = execute
    assert.equal(commits, 2)
    assert.equal(publications, 1)
    clearMemory(a)
    clearMemory(b)
    copy.exec('BEGIN IMMEDIATE')
    assert.throws(() => recordErasure(copy!, c, 'all'), /Reload required/)
    copy.exec('ROLLBACK')
    reconcileAtStartup(copy)
    reconcileAtStartup(copy)
    assert.deepEqual([count(a), count(b), count(c)], [0, 0, 1])
    assert.equal(
      copy.prepare('SELECT COUNT(*) n FROM memory_revisions WHERE uid IN (?,?)').get(a, b)?.n,
      0,
    )
    assert.ok(!readFileSync(journal).includes('Masala Dosa'))
    // Keep the schema valid while corrupting a single event value.
    const bad = new DatabaseSync(journal)
    bad.exec('UPDATE erased SET uid=uid+1 WHERE seq=1')
    bad.close()
    assert.throws(() => reconcileAtStartup(copy!), /Damaged/)
    renameSync(journal, journal + '.old')
    copyFileSync(journal + '.old', journal)
    assert.throws(() => clearMemory(c), /Replaced/)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM memory_facts WHERE uid=?').get(c)?.n, 1)
  } finally {
    copy?.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { restoreBackup, writeBackup } from '../server/backup.ts'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { catalogueIndex } from '../server/retrieval-index.ts'

async function interruptAtBoundary(code: string, args: string[]) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, QUIET: '1', DB_PATH: ':memory:' },
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4096)))
  const exited = once(child, 'exit')
  const signal = AbortSignal.timeout(30_000)
  try {
    const marker = await Promise.race([
      once(child.stdout, 'data', { signal }).then(([chunk]) => String(chunk).trim()),
      exited.then(([code, status]) => {
        assert.fail(
          'Storage process exited before the boundary signal: ' +
            code +
            ' ' +
            status +
            ' ' +
            stderr,
        )
      }),
    ])
    assert.equal(marker, 'storage-boundary')
  } finally {
    child.kill('SIGKILL')
    await exited
  }
  const [, reason] = await exited
  assert.equal(reason, 'SIGKILL')
}

const stop = `
  const { writeSync } = await import('node:fs')
  const boundary = () => {
    writeSync(1, 'storage-boundary\\n')
    process.kill(process.pid, 'SIGSTOP')
  }
`

test('forced termination during an open SQLite transaction preserves committed data', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'twiggy-wal-crash-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'canonical.sqlite')
  const prior = new DatabaseSync(path)
  prior.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE orders(receipt TEXT); INSERT INTO orders VALUES('saved');",
  )
  prior.close()
  await interruptAtBoundary(
    `
    import { DatabaseSync } from 'node:sqlite'
    ${stop}
    const db = new DatabaseSync(process.argv[1])
    db.exec("BEGIN IMMEDIATE; UPDATE orders SET receipt='unfinished'")
    boundary()
  `,
    [path],
  )
  const reopened = new DatabaseSync(path)
  try {
    assert.equal(reopened.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
    assert.equal(reopened.prepare('SELECT receipt FROM orders').get()?.receipt, 'saved')
    reopened.exec("INSERT INTO orders VALUES('new write')")
  } finally {
    reopened.close()
  }
})

test('forced termination during a PGlite write preserves the previous projection and allows a rebuild', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'twiggy-projection-crash-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const encode = async (texts: string[]) => texts.map(() => [1, ...Array<number>(383).fill(0)])
  const documents = [
    { family: 'Dosa', text: 'Rice pancake' },
    { family: 'Idli', text: 'Rice cake' },
  ]
  const index = catalogueIndex(root, encode)
  try {
    await index.ready(documents)
  } finally {
    await index.close()
  }
  await interruptAtBoundary(
    `
    import { PGlite } from '@electric-sql/pglite'
    import { vector } from '@electric-sql/pglite-pgvector'
    ${stop}
    const db = new PGlite(process.argv[1], { extensions: { vector } })
    await db.transaction(async (tx) => {
      await tx.exec("DELETE FROM food_terms WHERE family='Idli'")
      boundary()
    })
  `,
    [root],
  )
  const reopened = new PGlite(root, { extensions: { vector } })
  try {
    assert.deepEqual((await reopened.query('SELECT family FROM food_terms ORDER BY family')).rows, [
      { family: 'Dosa' },
      { family: 'Idli' },
    ])
  } finally {
    await reopened.close()
  }
  await index.rebuild(documents.slice(1))
  await index.close()
  const rebuilt = new PGlite(root, { extensions: { vector } })
  try {
    assert.deepEqual((await rebuilt.query('SELECT family FROM food_terms')).rows, [
      { family: 'Idli' },
    ])
  } finally {
    await rebuilt.close()
  }
})

test('forced termination at backup and restore publication preserves the last good database and archive', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'twiggy-backup-crash-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = join(root, 'source.sqlite')
  const good = join(root, 'good.backup')
  const key = join(root, 'backup.key')
  writeFileSync(key, randomBytes(32), { mode: 0o600 })
  const initialize = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    await import('./server/app.ts')
    const { db } = await import('./server/db.ts')
    db.exec("INSERT INTO meta VALUES('backup_probe','saved')")
    db.close()
  `,
    ],
    {
      env: { ...process.env, DB_PATH: source, QUIET: '1' },
      encoding: 'utf8',
      timeout: 30_000,
    },
  )
  assert.equal(initialize.status, 0, initialize.stderr)
  await writeBackup(source, good, key)
  const saved = readFileSync(good)
  const sourceBefore = readFileSync(source)
  const create = join(root, 'interrupted.backup')
  const restore = join(root, 'interrupted.sqlite')
  const atLink = `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    ${stop}
    const link = fs.linkSync
    fs.linkSync = (original, target) => {
      if (target === process.argv[3]) boundary()
      return link(original, target)
    }
    syncBuiltinESMExports()
    const { writeBackup, restoreBackup } = await import('./server/backup.ts')
    const [mode, input, output, key] = process.argv.slice(1)
    await (mode === 'create' ? writeBackup : restoreBackup)(input, output, key)
  `
  await interruptAtBoundary(atLink, ['create', source, create, key])
  await interruptAtBoundary(atLink, ['restore', good, restore, key])
  assert.equal(existsSync(create), false)
  assert.equal(existsSync(restore), false)
  assert.deepEqual(readFileSync(source), sourceBefore)
  assert.deepEqual(readFileSync(good), saved)
  await restoreBackup(good, restore, key)
  const reopened = new DatabaseSync(restore, { readOnly: true })
  try {
    assert.equal(
      reopened.prepare("SELECT value FROM meta WHERE key='backup_probe'").get()?.value,
      'saved',
    )
  } finally {
    reopened.close()
  }
})

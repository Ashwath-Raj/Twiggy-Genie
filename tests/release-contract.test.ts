import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
process.env.QUIET = '1'
process.env.DB_PATH = ':memory:'
await import('../server/app.ts')
const { db } = await import('../server/db.ts')
const { migrationIdentity, verifyContract } = await import('../server/runtime/release-contract.ts')

test('9-562 a migration contract binds the serving schema and refuses drift, broken relations and partial stores', () => {
  const schema = migrationIdentity(db)
  assert.match(schema, /^[0-9a-f]{64}$/)
  const bound = { schema, content: 'compiled-release' }
  verifyContract(bound, bound)
  assert.throws(() => verifyContract(bound, { ...bound, schema: 'older' }), /migration/)
  assert.throws(() => verifyContract(bound, { ...bound, content: 'other-image' }), /content/)
  const empty = new DatabaseSync(':memory:')
  try {
    empty.exec('PRAGMA foreign_keys=ON')
    assert.throws(() => migrationIdentity(empty), /migration/)
  } finally {
    empty.close()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('ALTER TABLE agent_task_revisions RENAME COLUMN replacement TO missing_revision')
    assert.throws(() => migrationIdentity(db), /agent_task_revisions.replacement/)
  } finally {
    db.exec('ROLLBACK')
  }
  db.exec('PRAGMA foreign_keys=OFF')
  try {
    assert.throws(() => migrationIdentity(db), /integrity/)
    db.exec("INSERT INTO cart VALUES(999,'D0001',1)")
  } finally {
    db.exec('PRAGMA foreign_keys=ON')
  }
  assert.throws(() => migrationIdentity(db), /integrity/)
  db.exec('DELETE FROM cart')
  assert.equal(migrationIdentity(db), schema)
})

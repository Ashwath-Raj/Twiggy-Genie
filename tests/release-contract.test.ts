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

test('9-562 a secondary migration, changed uniqueness or model override cannot inherit earlier qualification', async () => {
  const { validateStartup } = await import('../server/runtime/startup.ts')
  const base = { NODE_ENV: 'production', DB_PATH: '/data/shop.sqlite' }
  validateStartup(base)
  for (const field of [
    'DISCOVERY_MODELS',
    'VOICE_MODEL_DIR',
    'VOICE_HINGLISH_MODEL_DIR',
    'ESPEAK_BIN',
  ]) {
    assert.throws(() => validateStartup({ ...base, [field]: '/other' }), new RegExp(field))
  }
  const schema = migrationIdentity(db)
  for (const change of [
    'ALTER TABLE agent_task_write_keys RENAME COLUMN key TO removed',
    'CREATE UNIQUE INDEX test_unique_plan ON meal_plans(uid)',
    'ALTER TABLE control_steps ADD COLUMN parent TEXT REFERENCES control_flows(id)',
  ]) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(change)
      const different = migrationIdentity(db)
      assert.notEqual(different, schema)
      assert.throws(
        () => verifyContract({ schema, content: 'x' }, { schema: different, content: 'x' }),
        /migration/,
      )
    } finally {
      db.exec('ROLLBACK')
    }
    assert.equal(migrationIdentity(db), schema)
  }
})

test('9-562 installed ONNX, OCR and compiled client bytes are covered independently of revision labels', async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, dirname } = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const { contentIdentity } = await import('../server/runtime/release-contract.ts')
  const dir = mkdtempSync(join(tmpdir(), 'tg-release-identity-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = [
    'package.json',
    'package-lock.json',
    'evidence/official.json',
    'scripts/discovery-model.mjs',
    'scripts/voice-model.mjs',
    'data/discovery/models.json',
    'data/twiggy_genie_v1/intents.json',
    'server/intent.ts',
    'bench/qualification.ts',
    'dist/index.html',
    'dist/assets/storefront.js',
    'var/voice-model/onnx/encoder_model_quantized.onnx',
    'var/voice-small/onnx/encoder_model_quantized.onnx',
    'var/discovery-model/eng.traineddata',
    'var/discovery-model/vision/config.json',
  ]
  for (const name of files) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), name)
  }
  const identity = () => contentIdentity(pathToFileURL(dir + '/'))
  const fingerprint = identity()
  for (const name of files) {
    writeFileSync(join(dir, name), 'different')
    assert.notEqual(identity(), fingerprint, name)
    writeFileSync(join(dir, name), name)
    assert.equal(identity(), fingerprint)
  }
})

test('9-562 trigger bodies, CHECK expressions, views and index predicates bind the migrated business rules', () => {
  const original = migrationIdentity(db)
  const fingerprint = (extra: string) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(extra)
      return migrationIdentity(db)
    } finally {
      db.exec('ROLLBACK')
    }
  }
  assert.notEqual(
    fingerprint('CREATE TABLE rules(v INTEGER CHECK(v>0))'),
    fingerprint('CREATE TABLE rules(v INTEGER CHECK(v>=0))'),
  )
  const trigger = 'CREATE TRIGGER rule AFTER INSERT ON cart BEGIN SELECT '
  assert.notEqual(fingerprint(trigger + '1; END;'), fingerprint(trigger + '2; END;'))
  assert.notEqual(fingerprint('DROP TRIGGER remember_eligible_order'), original)
  assert.notEqual(
    fingerprint('CREATE VIEW scoped AS SELECT uid FROM cart WHERE qty>0'),
    fingerprint('CREATE VIEW scoped AS SELECT uid FROM cart WHERE qty>1'),
  )
  assert.notEqual(
    fingerprint('CREATE INDEX scoped ON cart(qty) WHERE qty>1'),
    fingerprint('CREATE INDEX scoped ON cart(qty) WHERE qty>0'),
  )
  assert.equal(migrationIdentity(db), original)
})

test('9-558 9-562 changing the delivery clock invalidates evaluation without invalidating identical defaults', async () => {
  const { configuration } = await import('../bench/qualification.ts')
  const { validateStartup } = await import('../server/runtime/startup.ts')
  const base = { NODE_ENV: 'production', DB_PATH: '/data/shop.sqlite' }
  const prior = process.env.STEP_MS
  try {
    delete process.env.STEP_MS
    const normal = configuration()
    process.env.STEP_MS = '30000'
    assert.deepEqual(configuration(), normal)
    process.env.STEP_MS = '2000'
    assert.notEqual(configuration().runtime, normal.runtime)
    assert.notEqual(configuration().fingerprint, normal.fingerprint)
    assert.throws(() => validateStartup({ ...base, STEP_MS: 'bad' }), /STEP_MS/)
    assert.throws(
      () => validateStartup({ ...base, TWIGGY_TEST_SIM_EXIT_AFTER_EFFECT: '1' }),
      /TWIGGY_TEST_SIM/,
    )
  } finally {
    if (prior === undefined) delete process.env.STEP_MS
    else process.env.STEP_MS = prior
  }
})

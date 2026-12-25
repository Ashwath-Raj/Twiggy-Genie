import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { catalogueIndex } = await import('../server/retrieval-index.ts')

const document = (family: string, text = family) => ({ family, text })

test('catalogue projection reopens on disk, rolls back a failed refresh and synchronizes changes incrementally', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'twiggy-index-'))
  const path = join(workspace, 'index')
  const encoded: string[] = []
  const encode = async (texts: string[]) => {
    encoded.push(...texts)
    if (texts.includes('unavailable embedding')) throw Error('model unavailable')
    return texts.map(() => Array.from({ length: 384 }, (_, i) => Number(i === 0)))
  }
  const original = [document('dosa'), document('idli')]
  let index = catalogueIndex(path, encode, 'test-model-a')
  try {
    await index.ready(original)
    assert.deepEqual(encoded.splice(0), ['dosa', 'idli'])
    await index.close()

    index = catalogueIndex(path, encode, 'test-model-a')
    const pg = await index.ready(original)
    assert.deepEqual(encoded.splice(0), [])
    const rows = async () =>
      (await pg.query('SELECT family,document::text FROM food_terms ORDER BY family')).rows
    const before = await rows()
    await assert.rejects(
      index.ready([document('dosa', 'changed'), document('tea', 'unavailable embedding')]),
    )
    assert.deepEqual(await rows(), before)
    encoded.length = 0
    const amended = [document('dosa'), document('tea')]
    await Promise.all([index.ready(amended), index.ready(amended)])
    assert.deepEqual(encoded.splice(0), ['tea'])
    assert.deepEqual(
      (await rows()).map((row) => (row as { family: string }).family),
      ['dosa', 'tea'],
    )
    await index.close()

    index = catalogueIndex(path, encode, 'test-model-b')
    await index.ready(amended)
    assert.deepEqual(encoded, ['dosa', 'tea'])
  } finally {
    await index.close()
    await rm(workspace, { recursive: true, force: true })
  }
})

test('an unusable catalogue projection falls back to an isolated in-memory index', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'twiggy-index-fallback-'))
  const path = join(workspace, 'index')
  await writeFile(path, 'unusable index path')
  const index = catalogueIndex(path, async () => [Array(384).fill(1)])
  try {
    const pg = await index.ready([document('idli')])
    assert.deepEqual((await pg.query('SELECT family FROM food_terms')).rows, [{ family: 'idli' }])
  } finally {
    await index.close()
    await rm(workspace, { recursive: true, force: true })
  }
})

test('the operator rebuild replaces a corrupt projection and preserves the last usable directory on failure', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'twiggy-index-rebuild-'))
  const path = join(workspace, 'index')
  await writeFile(path, 'corrupt projection')
  const encode = async (texts: string[]) => {
    if (texts.includes('invalid')) throw Error('failed embedding')
    return texts.map(() => Array.from({ length: 384 }, (_, i) => Number(i === 1)))
  }
  const index = catalogueIndex(path, encode)
  try {
    await index.ready([document('dosa')])
    assert.equal(index.status().mode, 'fallback')
    await index.rebuild([document('idli')])
    assert.equal(index.status().mode, 'disk')
    assert.equal(index.status().failure, null)
    await assert.rejects(index.rebuild([document('invalid')]), /failed embedding/)
    assert.equal(index.status().failure, 'REBUILD')
    const pg = await index.ready()
    assert.deepEqual((await pg.query('SELECT family FROM food_terms')).rows, [{ family: 'idli' }])
    await index.close()
    const reopened = catalogueIndex(path, encode)
    try {
      await reopened.ready([document('idli')])
      assert.equal(reopened.status().mode, 'disk')
    } finally {
      await reopened.close()
    }
  } finally {
    await index.close()
    await rm(workspace, { recursive: true, force: true })
  }
})

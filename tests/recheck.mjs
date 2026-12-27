import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { configuration } = await import('../bench/qualification.ts')
const { recheck } = await import('../bench/recheck.ts')
const { seed } = await import('../server/seed.ts')
seed()
const dir = mkdtempSync(join(tmpdir(), 'qualification-'))
try {
  for (const [from, to] of [
    ['classic', 'catalogue'],
    ['catalogue', 'classic'],
  ]) {
    const old = new Set(readdirSync(dir))
    recheck(configuration(from), configuration(to), process.env.BUILD_REVISION, dir)
    const [file] = readdirSync(dir).filter((x) => !old.has(x))
    const record = JSON.parse(readFileSync(join(dir, file)))
    console.log(JSON.stringify(record))
    assert.equal(record.status, 'evaluated')
    assert.equal(record.metrics.n, 40)
  }
} finally {
  rmSync(dir, { force: true, recursive: true })
}

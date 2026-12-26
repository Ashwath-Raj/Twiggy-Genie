import { spawn } from 'node:child_process'
import {
  mkdtempSync,
  existsSync,
  copyFileSync,
  readFileSync,
  rmSync,
  appendFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const dir = process.env.MATRIX_TMP
const routes = readFileSync('tests/mutation-contract.test.ts', 'utf8')
  .split('keyed: [')
  .slice(1, 3)
  .flatMap((s) =>
    s
      .split(']')[0]
      .match(/'[^']+'/g)
      .map((x) => x.slice(1, -1)),
  )
assert.equal(routes.length, 66)
const rows = []
async function run(i) {
  const fixture = dir + '/' + i
  const route = routes[i]
  if (!existsSync(fixture + '.json')) {
    console.log('missing', i, route)
    process.exitCode = 1
    return
  }
  const { source, route: actual } = JSON.parse(readFileSync(fixture + '.json'))
  assert.equal(actual, route)
  for (const point of [
    'before-receipt',
    'before-committed',
    'after-committed',
    ...([0, 1, 2, 3, 4, 5].includes(i)
      ? ['before-reserved', 'after-reserved', 'before-job-result']
      : []),
  ]) {
    const tmp = mkdtempSync(tmpdir() + '/tg-worker-')
    const file = tmp + '/db'
    copyFileSync(fixture + '.db', file)
    const key = randomUUID()
    async function child(stage) {
      const p = spawn(process.execPath, ['tests/crash-worker.mjs', fixture, stage, key], {
        env: { ...process.env, DB_PATH: file, QUIET: '1', OPENAI_API_KEY: '', STEP_MS: '300000' },
        timeout: 120000,
      })
      let out = '',
        err = ''
      p.stdout.on('data', (x) => (out += x))
      p.stderr.on('data', (x) => (err += x))
      return new Promise((resolve) =>
        p.once('exit', (code, signal) => {
          if (code !== 0 && signal !== 'SIGKILL') console.log(i, stage, 'exit', code)
          resolve({ code, signal, out })
        }),
      )
    }
    try {
      const crash = await child(point)
      const result =
        crash.signal === 'SIGKILL' && crash.out.includes('INJECT ' + point)
          ? await child('retry')
          : null
      const expected =
        point === 'after-committed'
          ? 'committed'
          : point === 'after-reserved' ||
              point === 'before-job-result' ||
              (point === 'before-committed' && [0, 1, 2, 3, 4, 5].includes(i))
            ? 'reserved'
            : 'absent'
      let observed = {}
      try {
        observed = JSON.parse(result.out.trim().split('\n').at(-1))
      } catch {}
      const restart = result?.code === 0 ? await child('restart') : null
      let resumed = {}
      if (restart?.code === 0) resumed = JSON.parse(restart.out.trim().split('\n').at(-1))
      const pass =
        !!resumed.pass &&
        resumed.initial === observed.final &&
        resumed.effect === observed.effect &&
        result?.code === 0 &&
        observed.pass &&
        observed.initial === expected
      const row = {
        build: process.env.BUILD_REVISION,
        i,
        route,
        source,
        point,
        initial: 'absent',
        expected,
        signal: crash.signal,
        observed,
        resumed,
        pass,
      }
      rows.push(row)
      appendFileSync(process.env.MATRIX_LOG, JSON.stringify(row) + '\n')
      console.log(i, point, pass)
      if (!pass) process.exitCode = 1
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
}
const ids = process.argv.length > 2 ? process.argv.slice(2).map(Number) : routes.map((_, i) => i)
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (ids.length) await run(ids.shift())
  }),
)

if (process.argv.length === 2) {
  assert.equal(rows.length, 216)
  assert.equal(new Set(rows.map((r) => r.route + ' ' + r.point)).size, 216)
  assert.ok(rows.every((r) => r.pass))
}

import { readFileSync } from 'node:fs'
import type { BenchFixture } from './authored.ts'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { samples, seed } from '../server/seed.ts'
import { evaluate } from './evaluate.ts'
import { run } from '../server/db.ts'

const config =
  process.argv[2] === '--captured'
    ? (JSON.parse(readFileSync(0, 'utf8')) as { fixtures: BenchFixture[]; profile: string })
    : undefined
const selected =
  config?.fixtures ?? samples.filter((sample) => sample.id === Number(process.argv[2]))
if (!selected.length) throw Error('No evaluation fixtures')
seed()
if (config)
  run(
    'INSERT INTO control_versions(variant,previous,reason,created) VALUES(?,?,?,?)',
    config.profile,
    config.profile,
    'captured evaluation suite',
    Date.now(),
  )
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const result = await evaluate(
    'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    selected,
  )
  process.stdout.write(JSON.stringify(result))
} finally {
  server.closeAllConnections()
  server.close()
}

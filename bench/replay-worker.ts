import { restoreReplayCatalogue } from '../server/catalogue-snapshot.ts'
import { setFixtureOpeningTime } from '../server/opening-hours.ts'
import { randomUUID } from 'node:crypto'
import { evaluateModules } from './module-runner.ts'
import { moduleDataset, type ModuleCase } from './modules.ts'
import { readFileSync } from 'node:fs'
import type { BenchFixture } from './authored.ts'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { samples, seed } from '../server/seed.ts'
import { evaluate, metrics } from './evaluate.ts'
import { one, run } from '../server/db.ts'

const config =
  process.argv[2] === '--captured'
    ? (JSON.parse(readFileSync(0, 'utf8')) as {
        fixtures: BenchFixture[]
        profile: string
        moduleCases?: ModuleCase[]
        moduleCaseIds?: number[]
        catalogue?: { id: string; body: string; captured: number }
      })
    : undefined
const selected =
  config?.fixtures ?? samples.filter((sample) => sample.id === Number(process.argv[2]))
if (!selected.length && !config?.moduleCases?.length) throw Error('No evaluation fixtures')
seed()
if (config?.catalogue) {
  restoreReplayCatalogue(config.catalogue.id, config.catalogue.body)
  setFixtureOpeningTime(config.catalogue.captured)
}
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
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const records =
    config?.moduleCases &&
    (await evaluateModules(base, moduleDataset.parse(config.moduleCases), config.moduleCaseIds))
  const result = records
    ? {
        records,
        id: randomUUID(),
        started: Date.now(),
        build: process.env.BUILD_REVISION,
        dataset: one<{ value: string }>("SELECT value FROM meta WHERE key='dataset'")!.value,
        metrics: metrics(records),
      }
    : await evaluate(base, selected)
  process.stdout.write(JSON.stringify(result))
} finally {
  server.closeAllConnections()
  server.close()
}

import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
assert.equal(process.env.DB_PATH, ':memory:')
assert.ok(!process.env.OPENAI_API_KEY && !process.env.GENIE_SECONDARY_API_KEY)
const [variant, fingerprint, dataset] = process.argv.slice(2)
assert.ok(variant === 'classic' || variant === 'catalogue')
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { run } = await import('../server/db.ts')
const { evaluate } = await import('./evaluate.ts')
const { configuration } = await import('./qualification.ts')
seed()
run(
  "INSERT INTO control_versions(variant,reason,created) VALUES(?,'diagnostic',?)",
  variant,
  Date.now(),
)
const identity = configuration()
assert.equal(identity.fingerprint, fingerprint)
assert.equal(identity.dataset, dataset)
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const report = await evaluate('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  assert.deepEqual(configuration(), identity)
  assert.equal(report.records.length, 40)
  process.stdout.write(JSON.stringify(report.metrics))
} finally {
  server.closeAllConnections()
  server.close()
}

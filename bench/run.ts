import { writeFileSync, mkdirSync } from 'node:fs'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
process.env.QUIET = '1'
const { makeApp } = await import('../server/app.ts')
const { seed } = await import('../server/seed.ts')
const { evaluate } = await import('./evaluate.ts')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const report = await evaluate('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  mkdirSync('var', { recursive: true })
  writeFileSync('var/' + report.id + '.json', JSON.stringify(report, null, 2))
  console.log(report.id, report.metrics)
  for (const r of report.records) if (!r.passed) console.log(r.id, r.explanation)
  if (report.metrics.violations || report.metrics.unchecked) process.exitCode = 1
} finally {
  server.closeAllConnections()
  server.close()
}

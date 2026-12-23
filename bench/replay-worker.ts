import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { samples, seed } from '../server/seed.ts'
import { evaluate } from './evaluate.ts'

const sample = samples.find((s) => s.id === Number(process.argv[2]))
if (!sample) throw Error('Unknown official case')
seed()
const server = makeApp().listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const result = await evaluate('http://127.0.0.1:' + (server.address() as AddressInfo).port, [
    sample,
  ])
  process.stdout.write(JSON.stringify(result))
} finally {
  server.closeAllConnections()
  server.close()
}

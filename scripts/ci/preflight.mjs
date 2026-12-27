// Executed on stdin by CI. The browser image is measured with its accelerated
// simulation clock. Final qualification uses the independent, receipt-checked
// report and the normal delivery clock.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

let path = '/tmp/preflight-report.json'
if (process.argv[2] === '--browser') {
  const log = execFileSync(process.execPath, ['bench/run.ts'], {
    encoding: 'utf8',
    timeout: 240000,
  })
  const id = log.split(/\s+/u)[0]
  if (!/^[a-f0-9-]{36}$/u.test(id)) throw Error('Missing browser qualification report')
  path = 'var/' + id + '.json'
}
process.env.QUIET = '1'
await import('./server/app.ts')
const { db } = await import('./server/db.ts')
const { releaseContract, verifyImage } = await import('./server/runtime/release-contract.ts')
const { preflight, configuration } = await import('./bench/qualification.ts')
const report = JSON.parse(readFileSync(path, 'utf8'))
const result = preflight(report, process.env.BUILD_REVISION, configuration())
const security = JSON.parse(readFileSync('/tmp/release-security.json', 'utf8'))
const instance = readFileSync('/app/build-instance', 'utf8')
verifyImage({ security, instance }, instance, process.env.TWIGGY_RELEASE_IMAGE)
console.log(
  JSON.stringify({ ...result, security, instance, contract: releaseContract(db) }, null, 2),
)
if (!result.eligible) process.exitCode = 1

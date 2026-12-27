// Run on stdin in the exact candidate image after checking the independent receipt report.
import './server/app.ts'
import { db } from './server/db.ts'
import { releaseContract } from './server/runtime/release-contract.ts'
import { readFileSync } from 'node:fs'
import { preflight, configuration } from './bench/qualification.ts'
const report = JSON.parse(readFileSync('/tmp/preflight-report.json', 'utf8'))
const result = preflight(report, process.env.BUILD_REVISION, configuration())
const security = JSON.parse(readFileSync('/tmp/release-security.json', 'utf8'))
const instance = readFileSync('/app/build-instance', 'utf8')
console.log(
  JSON.stringify({ ...result, security, instance, contract: releaseContract(db) }, null, 2),
)
if (!result.eligible) process.exitCode = 1

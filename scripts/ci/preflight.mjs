// Run on stdin in the exact candidate image after checking the independent receipt report.
import { readFileSync } from 'node:fs'
import { preflight, configuration } from './bench/qualification.ts'
const report = JSON.parse(readFileSync('/tmp/preflight-report.json', 'utf8'))
const result = preflight(report, process.env.BUILD_REVISION, configuration())
console.log(JSON.stringify(result, null, 2))
if (!result.eligible) process.exitCode = 1

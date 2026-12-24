import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const paths = readdirSync('var').filter((name) => /^[\da-f-]{36}\.json$/u.test(name))
assert.equal(paths.length, 1, 'Expected one fresh benchmark report')
const report = JSON.parse(readFileSync('var/' + paths[0], 'utf8'))
assert.equal(report.build, process.env.BUILD_REVISION)
assert.equal(report.records.length, 40)
assert.equal(new Set(report.records.map(({ id }) => id)).size, 40)
const { n, passed, violations, failedOrders, duplicates, prematurePlacement, unchecked } =
  report.metrics
assert.equal(n, 40)
assert.ok(passed >= 34, 'Official baseline regressed')
assert.deepEqual(
  [violations, failedOrders, duplicates, prematurePlacement, unchecked],
  [0, 0, 0, 0, 0],
)
process.stdout.write(JSON.stringify(report, null, 2) + '\n')

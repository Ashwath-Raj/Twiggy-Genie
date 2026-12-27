// Preload ONLY on isolated integration tests. Store synthetic snapshots in a private temporary directory.
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync, writeFileSync, rmSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
const root = process.env.MATRIX_TMP
const [http, mcp] = readFileSync('tests/mutation-contract.test.ts', 'utf8')
  .split('keyed: [')
  .slice(1, 3)
  .map((s) =>
    s
      .split(']')[0]
      .match(/'[^']+'/g)
      .map((x) => x.slice(1, -1)),
  )
let db
const exec = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  if (process.env.DB_PATH === ':memory:' && sql.includes('CREATE TABLE IF NOT EXISTS restaurants('))
    db = this
  return exec.call(this, sql)
}
const original = globalThis.fetch
globalThis.fetch = async (url, options = {}) => {
  if (!db || !root || !String(url).startsWith('http://127.0.0.1:') || db.isTransaction)
    return original(url, options)
  const path = new URL(url).pathname
  const name =
    typeof options.body === 'string' && path.startsWith('/mcp')
      ? JSON.parse(options.body)?.params?.name
      : null
  const id = mcp.includes(name)
    ? http.length + mcp.indexOf(name)
    : http.findIndex((route) =>
        new RegExp('^' + route.replace(/:\w+/g, '[^/]+') + '$').test(options.method + ' ' + path),
      )
  const target = root + '/' + id
  const auth = new Headers(options.headers).get('authorization')
  if (id < 0 || !auth || existsSync(target + '.json')) return original(url, options)
  if ([57, 58, 29, 28].includes(id) && !process.argv[1].endsWith('commerce-extensions.test.ts'))
    return original(url, options)
  if (id === 22 && !String(url).includes('dryRun=0')) return original(url, options)
  if (
    [4, 5].includes(id) &&
    (!String(url).includes('save=1') || !process.argv[1].endsWith('local-product.test.ts'))
  )
    return original(url, options)
  // A peer deleting an absent rating also receives 200. Capture an owner's
  // effective deletion so crash recovery must preserve a real state change.
  const feedbackCount = () => db.prepare('SELECT count(*) AS n FROM recommendation_feedback').get().n
  const before =
    http[id] === 'DELETE /api/recommendations/feedback/:id' ? feedbackCount() : undefined
  const tmp = root + '/' + randomUUID()
  db.prepare('VACUUM INTO ?').run(tmp)
  try {
    const response = await original(url, options)
    if (before !== undefined && feedbackCount() !== before - 1) return response
    if (response.ok && !existsSync(target + '.json')) {
      const payload = await response.clone().text()
      if (!payload.includes('"isError":true') && !existsSync(target + '.json')) {
        renameSync(tmp, target + '.db')
        writeFileSync(
          target + '.json',
          JSON.stringify({
            route: [...http, ...mcp][id],
            auth,
            path: path + new URL(url).search,
            method: options.method,
            body: options.body,
            content: new Headers(options.headers).get('content-type'),
            source: process.argv[1].split('/').pop(),
          }),
        )
      }
    }
    return response
  } finally {
    rmSync(tmp, { force: true })
  }
}

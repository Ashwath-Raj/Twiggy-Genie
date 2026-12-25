import { captureFoodEvidence, installCapturedFoodEvidence } from './food-knowledge.ts'
import type { SQLInputValue } from 'node:sqlite'
import { all, db, hash, one, run, tx } from './db.ts'
import { fail } from './schema.ts'

// Capture operational rows and reviewed policy projections. Raw supplier
// submissions, account state and media uploads are kept outside the replay.
const tables = {
  restaurants: 'id,city,body',
  dishes: 'id,rid,body,available',
  inventory: 'did,enabled,units',
  restaurant_hours_policy: 'rid,enforce',
  restaurant_weekly_hours: 'rid,body',
  restaurant_fulfillment: 'rid,manual',
  restaurant_simulation: 'rid,preparation,delivery',
} as const
type Table = keyof typeof tables
type Rows = Record<Table, SQLInputValue[][]>
const entries = Object.entries(tables) as [Table, string][]

db.exec(`
  CREATE TABLE IF NOT EXISTS catalogue_snapshots(
    id TEXT PRIMARY KEY,
    body TEXT NOT NULL
  )
`)

export function captureCatalogueInTransaction() {
  const rows = Object.fromEntries(
    entries.map(([table, columns]) => [
      table,
      all<Record<string, SQLInputValue>>(
        'SELECT ' + columns + ' FROM ' + table + ' ORDER BY 1',
      ).map((record) => columns.split(',').map((column) => record[column])),
    ]),
  )
  const body = JSON.stringify({ version: 2, rows, food: captureFoodEvidence() })
  const id = hash(body)
  run('INSERT OR IGNORE INTO catalogue_snapshots VALUES(?,?)', id, body)
  return id
}

export function captureCatalogue() {
  return tx(captureCatalogueInTransaction)
}

export function catalogueSnapshotBody(id: string) {
  const snapshot = one<{ body: string }>('SELECT body FROM catalogue_snapshots WHERE id=?', id)
  if (!snapshot || hash(snapshot.body) !== id)
    fail('REPLAY_CONTEXT', 'The captured catalogue is unavailable.', 409)
  return snapshot.body
}

export function restoreReplayCatalogue(id: string, body: string) {
  // This only runs in the private child before the synthetic shopper is created.
  if (process.env.DB_PATH !== ':memory:' || hash(body) !== id || one('SELECT 1 FROM users LIMIT 1'))
    throw Error('Catalogue restoration requires an empty in-memory replay database.')
  const snapshot = JSON.parse(body) as
    | { version: 1; rows: Rows }
    | { version: 2; rows: Rows; food: ReturnType<typeof captureFoodEvidence> }
  if (snapshot.version !== 1 && snapshot.version !== 2)
    throw Error('Unsupported catalogue snapshot.')
  tx(() => {
    for (const [table] of [...entries].reverse()) run('DELETE FROM ' + table)
    for (const [table, columns] of entries) {
      const placeholders = columns
        .split(',')
        .map(() => '?')
        .join(',')
      const statement = db.prepare(
        'INSERT INTO ' + table + '(' + columns + ') VALUES(' + placeholders + ')',
      )
      for (const row of snapshot.rows[table]) statement.run(...row)
    }
  })
  if (snapshot.version === 2) installCapturedFoodEvidence(snapshot.food)
}

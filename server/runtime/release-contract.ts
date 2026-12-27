import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

// Explicitly query the migrated contract in the database that will serve traffic.
// Additional legacy columns are harmless. Absent or incompatible required
// columns, broken FK links and an incomplete migration must stop startup.
const required = {
  users: 'id email password profile version created',
  sessions: 'hash uid expires',
  dishes: 'id rid body available',
  restaurants: 'id city body',
  cart: 'uid did qty',
  orders: 'id uid receipt status created confirmation',
  order_audit: 'seq oid previous status recorded source',
  confirmations: 'hash uid fingerprint version session renewed expires issued',
  mutation_receipts: 'uid scope key_hash body_hash response expires',
  agent_requests: 'uid id session fingerprint input status created reply',
  agent_request_tasks: 'uid request_id id specialist input dependency status outcome',
  agent_task_revisions: 'uid request_id task revision previous replacement changed',
  memory_facts: 'uid key body',
  memory_revisions: 'id uid key action at detail',
  workflow_owners: 'flow uid session_tag request_id experiment',
  model_invocations: 'id started workflow experiment arm sample details',
  control_evidence: 'experiment generation digest',
  meal_plans: 'id uid body created',
  simulation_jobs: 'id uid started status context',
  runs: 'id started build dataset metrics',
  cases: 'run id category passed failure record',
}
const sha = (data: string) => createHash('sha256').update(data).digest('hex')
export function migrationIdentity(db: DatabaseSync) {
  if (
    db.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1 ||
    db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw Error('Release database integrity required')
  const schema = Object.entries(required).map(([table, fields]) => {
    const cols = db.prepare('PRAGMA table_info(' + table + ')').all()
    return [
      table,
      fields.split(' ').map((name) => {
        const field = cols.find((row) => row.name === name)
        if (!field) throw Error('Release migration required for ' + table + '.' + name)
        return [name, field.type, field.pk]
      }),
    ]
  })
  return sha(JSON.stringify(schema))
}
// Independent from BUILD_REVISION. Binds the evaluated checkout, compiled
// client, fixture bytes, dependency lock and runner to the mounted report.
export function contentIdentity() {
  const root = new URL('../../', import.meta.url)
  const files = ['package.json', 'package-lock.json', 'evidence/official.json']
  for (const dir of ['server', 'dist', 'bench', 'data/twiggy_genie_v1']) {
    for (const name of readdirSync(new URL(dir + '/', root), {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (/\.(?:ts|js|css|json|html|csv|svg|png|woff2?|webp|ico|wasm)$/.test(name))
        files.push(dir + '/' + name)
    }
  }
  if (!files.includes('dist/index.html')) throw Error('Compiled storefront required')
  return sha(
    JSON.stringify(
      files.sort().map((name) => [
        name,
        createHash('sha256')
          .update(readFileSync(new URL(name, root)))
          .digest('hex'),
      ]),
    ),
  )
}
export function releaseContract(db: DatabaseSync) {
  return { schema: migrationIdentity(db), content: contentIdentity() }
}
export function verifyContract(
  expected: ReturnType<typeof releaseContract>,
  actual: ReturnType<typeof releaseContract>,
) {
  if (!expected?.schema || expected.schema !== actual.schema)
    throw Error('Release migration qualification required')
  if (!expected.content || expected.content !== actual.content)
    throw Error('Release content qualification required')
}

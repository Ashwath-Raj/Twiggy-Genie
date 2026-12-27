import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

// Explicitly query the migrated contract in the database that will serve traffic.
// Verify required columns explicitly, then bind all application tables,
// columns, unique keys and relations to the evaluated schema.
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
  const tables = db
    .prepare(
      "SELECT name,type,wr,strict FROM pragma_table_list WHERE schema='main' AND type IN ('table','virtual') AND name NOT GLOB 'sqlite_*' ORDER BY name",
    )
    .all()
  const columns = db.prepare(
    'SELECT name,type,"notnull",dflt_value,pk,hidden FROM pragma_table_xinfo(?,\'main\') ORDER BY name',
  )
  const keys = db.prepare(
    'SELECT i.name AS key_name,i.origin,i.partial,x.seqno,x.name,x.coll,x.desc FROM pragma_index_list(?,\'main\') i JOIN pragma_index_xinfo(i.name,\'main\') x WHERE i."unique"=1 AND x."key"=1 ORDER BY i.name,x.seqno',
  )
  const relations = db.prepare("SELECT * FROM pragma_foreign_key_list(?,'main') ORDER BY id,seq")
  const complete = tables.map((table) => [
    table,
    columns.all(table.name),
    keys.all(table.name),
    relations.all(table.name),
  ])
  // PRAGMAs omit CHECK expressions, trigger bodies, views and partial-index
  // predicates. Bind SQLite's persisted definitions verbatim. Row IDs,
  // b-tree roots, optimizer statistics and user content never enter the hash.
  const definitions = db
    .prepare(
      `SELECT type,name,tbl_name,sql FROM main.sqlite_schema
      WHERE name NOT GLOB 'sqlite_*' AND type IN ('table','view','trigger','index')
      ORDER BY type,name`,
    )
    .all()
  return sha(JSON.stringify([schema, complete, definitions]))
}
// Independent from BUILD_REVISION. Binds the evaluated checkout, compiled
// client, fixture bytes, dependency lock and runner to the mounted report.
function fileHash(file: URL, buffer: Buffer) {
  const digest = createHash('sha256')
  const fileId = openSync(file, 'r')
  try {
    for (;;) {
      const count = readSync(fileId, buffer, 0, buffer.length, null)
      if (!count) break
      digest.update(buffer.subarray(0, count))
    }
  } finally {
    closeSync(fileId)
  }
  return digest.digest('hex')
}

export function contentIdentity(root = new URL('../../', import.meta.url)) {
  const files = [
    'package.json',
    'package-lock.json',
    'evidence/official.json',
    'scripts/discovery-model.mjs',
    'scripts/voice-model.mjs',
  ]
  const collect = (directory: string) => {
    for (const entry of readdirSync(new URL(directory + '/', root), { withFileTypes: true })) {
      const path = directory + '/' + entry.name
      if (entry.isDirectory()) collect(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  for (const dir of [
    'server',
    'dist',
    'bench',
    'data',
    'var/discovery-model',
    'var/voice-model',
    'var/voice-small',
  ])
    collect(dir)
  if (!files.includes('dist/index.html')) throw Error('Compiled storefront required')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  return sha(
    JSON.stringify(files.sort().map((name) => [name, fileHash(new URL(name, root), buffer)])),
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

// The unique instance is baked into the candidate before scanning. Compose supplies
// the image ID measured outside the container, without granting a Docker socket.
export function verifyImage(
  record: {
    instance?: string
    security?: {
      imageId: string
      releaseFindings: number
      fixableFindings: number
      scanSha256?: string
      sbomSha256?: string
    }
  },
  instance: string,
  expected: string | undefined,
) {
  if (
    !expected ||
    !/^sha256:[0-9a-f]{64}$/.test(expected) ||
    record.security?.imageId !== expected ||
    record.security.releaseFindings !== 0 ||
    record.security.fixableFindings !== 0 ||
    !/^[a-f0-9]{64}$/.test(record.security.scanSha256 ?? '') ||
    !/^[a-f0-9]{64}$/.test(record.security.sbomSha256 ?? '') ||
    !instance ||
    record.instance !== instance
  )
    throw Error('Release image qualification required')
}

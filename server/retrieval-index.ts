import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { hash, log } from './db.ts'
import { encodeTexts } from './retrieval-model.ts'

type Document = { family: string; text: string }
const schemaVersion = 1
const modelRevision = hash(
  JSON.stringify(
    (
      JSON.parse(
        readFileSync(new URL('../data/discovery/models.json', import.meta.url), 'utf8'),
      ) as { path: string; sha256: string }[]
    ).filter(({ path }) => path.startsWith('text/')),
  ),
)

export function catalogueIndex(directory?: string, encode = encodeTexts, revision = modelRevision) {
  let connection: Promise<PGlite> | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let isRebuilding = false
  let mode: 'starting' | 'disk' | 'memory' | 'fallback' | 'unavailable' = 'starting'
  let refreshed: number | null = null
  let failure: 'OPEN' | 'REFRESH' | 'REBUILD' | null = null

  async function open(path?: string) {
    if (path) mkdirSync(path, { recursive: true })
    const pg = new PGlite(path ?? 'memory://', { extensions: { vector } })
    try {
      await pg.exec(`CREATE EXTENSION IF NOT EXISTS vector;
        CREATE TABLE IF NOT EXISTS food_terms (
          family text PRIMARY KEY, fingerprint text NOT NULL,
          document tsvector NOT NULL, embedding vector(384) NOT NULL
        );
        CREATE INDEX IF NOT EXISTS food_words ON food_terms USING gin(document);
        CREATE INDEX IF NOT EXISTS food_neighbors ON food_terms USING hnsw(embedding vector_cosine_ops);`)
      // Check the projection contract even if tables were already present.
      await pg.query('SELECT family,fingerprint,document,embedding FROM food_terms LIMIT 0')
      return pg
    } catch (error) {
      if (pg.ready) await pg.close().catch(() => {})
      throw error
    }
  }

  function serialize<T>(work: () => Promise<T>) {
    const result = queue.then(work)
    queue = result.catch(() => undefined)
    return result
  }

  function connect() {
    connection ??= open(directory)
      .then((pg) => {
        mode = directory ? 'disk' : 'memory'
        return pg
      })
      .catch((error) => {
        if (!directory) throw error
        log('catalogue index reopened in memory')
        mode = 'fallback'
        failure = 'OPEN'
        return open()
      })
      .catch((error) => {
        connection = undefined
        mode = 'unavailable'
        failure = 'OPEN'
        throw error
      })
    return connection
  }

  async function reconcile(pg: PGlite, documents: Document[]) {
    const current = await pg.query<{ family: string; fingerprint: string }>(
      'SELECT family,fingerprint FROM food_terms',
    )
    const stored = new Map(current.rows.map(({ family, fingerprint }) => [family, fingerprint]))
    const desired = new Map(
      documents.map(({ family, text }) => [
        family,
        { family, text, fingerprint: hash(JSON.stringify([revision, text])) },
      ]),
    )
    const stale = [...stored.keys()].filter((family) => !desired.has(family))
    const changed = [...desired.values()].filter(
      (doc) => stored.get(doc.family) !== doc.fingerprint,
    )
    if (!stale.length && !changed.length) return pg

    // Embed before publishing. A failed model call leaves the entire previous projection intact.
    const rows: (Document & { fingerprint: string; embedding: number[] })[] = []
    for (let i = 0; i < changed.length; i += 16) {
      const batch = changed.slice(i, i + 16)
      const embeddings = await encode(batch.map(({ text }) => text))
      for (const [j, doc] of batch.entries()) {
        const embedding = embeddings[j]
        if (
          embedding?.length !== 384 ||
          !embedding.every(Number.isFinite) ||
          !embedding.some((value) => value !== 0)
        )
          throw Error('Invalid catalogue embedding')
        rows.push({ ...doc, embedding })
      }
    }
    await pg.transaction(async (sql) => {
      if (stale.length)
        await sql.query('DELETE FROM food_terms WHERE family=ANY($1::text[])', [stale])
      for (const { family, text, fingerprint, embedding } of rows)
        await sql.query(
          `INSERT INTO food_terms VALUES ($1,$2,to_tsvector('english',$3),$4::vector)
             ON CONFLICT (family) DO UPDATE SET fingerprint=excluded.fingerprint,
             document=excluded.document,embedding=excluded.embedding`,
          [family, fingerprint, text, JSON.stringify(embedding)],
        )
    })
    return pg
  }

  async function close() {
    const pg = await connection?.catch(() => undefined)
    connection = undefined
    if (pg) await pg.close()
  }

  function ready(documents?: Document[]) {
    return serialize(async () => {
      const pg = await connect()
      if (!documents) return pg
      try {
        const result = await reconcile(pg, documents)
        refreshed = Date.now()
        if (mode !== 'fallback') failure = null
        return result
      } catch (error) {
        failure = 'REFRESH'
        throw error
      }
    })
  }

  async function rebuild(documents: Document[]) {
    if (!directory) throw Error('Durable catalogue storage is not configured.')
    if (isRebuilding) throw Error('A rebuild is already running.')
    isRebuilding = true
    try {
      await serialize(async () => {
        mkdirSync(dirname(directory), { recursive: true })
        const staging = mkdtempSync(directory + '.rebuild-')
        const old = directory + '.quarantine-' + randomUUID()
        let moved = false
        let installed = false
        try {
          const candidate = await open(staging)
          try {
            await reconcile(candidate, documents)
          } finally {
            await candidate.close()
          }
          await close()
          if (existsSync(directory)) {
            renameSync(directory, old)
            moved = true
          }
          renameSync(staging, directory)
          installed = true
          connection = open(directory)
          await connection
          mode = 'disk'
          refreshed = Date.now()
          failure = null
        } catch (error) {
          if (installed) {
            await close()
            renameSync(directory, staging)
          }
          if (moved) renameSync(old, directory)
          failure = 'REBUILD'
          throw error
        } finally {
          rmSync(staging, { recursive: true, force: true })
        }
      })
    } finally {
      isRebuilding = false
    }
  }

  return {
    ready,
    rebuild,
    status: () => ({
      mode,
      failure,
      refreshed,
      rebuilding: isRebuilding,
      durableConfigured: !!directory,
    }),
    close: () => serialize(close),
  }
}

export let foodIndex = catalogueIndex()

// Only the listening application owns the disk projection. Tests and benchmark
// CLI processes can otherwise open the same SQLite file concurrently.
export function configureCatalogueIndex(sqlitePath: string) {
  if (sqlitePath !== ':memory:')
    foodIndex = catalogueIndex(resolve(sqlitePath + '.catalogue-v' + schemaVersion + '-postgres'))
}

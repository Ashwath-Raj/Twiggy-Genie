import { cloud, similarities } from '../server/providers/cloud.ts'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { all, hash, log, one } from '../server/db.ts'
import { encodeTexts } from '../server/retrieval-model.ts'
import type { Case } from './evaluate.ts'

let directory: string | undefined
let connection: Promise<PGlite> | undefined
let queued: Promise<unknown> = Promise.resolve()

/** Main owns the durable projection. Tests and standalone replay use an isolated in-memory instance. */
export function configureBenchArchive(sqlitePath: string) {
  if (cloud()) return
  if (sqlitePath !== ':memory:') directory = resolve(sqlitePath + '.bench-postgres')
  // The source journal remains available even when a projection is being created or rebuilt.
  queueMicrotask(() => void warmBenchArchive())
}
export async function closeBenchArchive() {
  await queued
  const pg = await connection
  if (pg) await pg.close()
  connection = undefined
}

async function openArchive() {
  if (directory) mkdirSync(directory, { recursive: true })
  const pg = new PGlite(directory ?? 'memory://', { extensions: { vector } })
  try {
    await pg.exec(`
      CREATE EXTENSION IF NOT EXISTS vector;
      CREATE TABLE IF NOT EXISTS benchmark_runs (
        id uuid PRIMARY KEY, started bigint NOT NULL, build text NOT NULL,
        dataset text NOT NULL, metrics jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS benchmark_cases (
        run uuid NOT NULL REFERENCES benchmark_runs(id), id integer NOT NULL, category text NOT NULL,
        passed boolean NOT NULL, failure text NOT NULL, evidence jsonb NOT NULL,
        document text NOT NULL, embedding vector(384), embedding_model text,
        PRIMARY KEY(run,id)
      );
      CREATE INDEX IF NOT EXISTS benchmark_cases_failures ON benchmark_cases(run,id) WHERE NOT passed;
    `)
    return pg
  } catch (error) {
    await pg.close().catch(() => {})
    throw error
  }
}

function withArchive<T>(fn: (pg: PGlite) => Promise<T>) {
  const result = queued.then(async () => {
    connection ??= openArchive().catch((error) => {
      connection = undefined
      throw error
    })
    return fn(await connection)
  })
  queued = result.catch(() => undefined)
  return result
}

type JournalRun = { id: string; started: number; build: string; dataset: string; metrics: string }
type JournalCase = Pick<Case, 'id' | 'category' | 'failure'> & { passed: number; record: string }

async function projectRun(pg: PGlite, runId: string) {
  if ((await pg.query('SELECT 1 FROM benchmark_runs WHERE id=$1', [runId])).rows.length) return
  const run = one<JournalRun>('SELECT * FROM runs WHERE id=?', runId)
  if (!run) throw Error('Unknown evaluation run')
  const cases = all<JournalCase>('SELECT * FROM cases WHERE run=? ORDER BY id', runId)
  await pg.transaction(async (sql) => {
    await sql.query('INSERT INTO benchmark_runs VALUES ($1,$2,$3,$4,$5::jsonb)', [
      run.id,
      run.started,
      run.build,
      run.dataset,
      run.metrics,
    ])
    for (const c of cases) {
      // Inputs are bundled synthetic evaluations, never regular customer chats.
      const evidence: Case = JSON.parse(c.record)
      const document = [c.category, c.failure, evidence.input, evidence.explanation]
        .filter(Boolean)
        .join(' ')
        .slice(0, 1000)
      await sql.query(
        'INSERT INTO benchmark_cases(run,id,category,passed,failure,evidence,document) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)',
        [runId, c.id, c.category, c.passed !== 0, c.failure, c.record, document],
      )
    }
  })
}

async function warmBenchArchive() {
  if (!directory) return
  try {
    for (const { id } of all<{ id: string }>(
      'SELECT id FROM runs ORDER BY started DESC LIMIT 100',
    )) {
      await withArchive((pg) => projectRun(pg, id))
    }
  } catch {
    log('bench archive deferred')
  }
}

/** Put newly committed server-side runs into the projection without holding the commerce transaction. */
export function recordBenchArchive(runId: string) {
  if (!directory) return
  void withArchive((pg) => projectRun(pg, runId)).catch(() => log('bench archive deferred'))
}

export async function archiveStatus(runId: string) {
  if (cloud())
    return {
      engine: 'SQLite demo journal',
      durable: false,
      cases:
        one<{ count: number }>('SELECT COUNT(*) AS count FROM cases WHERE run=?', runId)?.count ??
        0,
    }
  try {
    return await withArchive(async (pg) => {
      await projectRun(pg, runId)
      const rows = await pg.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM benchmark_cases WHERE run=$1',
        [runId],
      )
      return {
        engine: 'PostgreSQL (PGlite)',
        durable: Boolean(directory),
        cases: rows.rows[0].count,
      }
    })
  } catch {
    const row = one<{ count: number }>('SELECT COUNT(*) AS count FROM cases WHERE run=?', runId)
    return { engine: 'SQLite journal', durable: true, cases: row?.count ?? 0 }
  }
}
const modelSignature = () =>
  hash(readFileSync(new URL('../data/discovery/models.json', import.meta.url), 'utf8'))

export async function similarFailures(runId: string, query: string) {
  try {
    if (cloud()) {
      const cases = all<JournalCase>(
        'SELECT * FROM cases WHERE run=? AND passed=0 ORDER BY id LIMIT 96',
        runId,
      )
      if (!cases.length) return { engine: 'SQLite demo journal', rows: [] }
      const scores = await similarities(
        query,
        cases.map((c) => [c.category, c.failure].join(' ')),
      )
      return {
        engine: 'Cohere · failure categories',
        rows: cases
          .map(({ id, failure }, i) => ({ id, failure, similarity: scores[i] }))
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, 8),
      }
    }
    return await withArchive(async (pg) => {
      await projectRun(pg, runId)
      const model = modelSignature()
      const missing = await pg.query<{ id: number; document: string }>(
        'SELECT id,document FROM benchmark_cases WHERE run=$1 AND NOT passed AND embedding_model IS DISTINCT FROM $2',
        [runId, model],
      )
      for (let i = 0; i < missing.rows.length; i += 16) {
        const batch = missing.rows.slice(i, i + 16)
        const vectors = await encodeTexts(batch.map((entry) => entry.document))
        await pg.transaction(async (sql) => {
          for (const [j, entry] of batch.entries()) {
            await sql.query(
              'UPDATE benchmark_cases SET embedding=$3::vector,embedding_model=$4 WHERE run=$1 AND id=$2',
              [runId, entry.id, JSON.stringify(vectors[j]), model],
            )
          }
        })
      }
      const [embedding] = await encodeTexts([query])
      const result = await pg.query<{ id: number; failure: string; similarity: number }>(
        `SELECT id, failure, 1-(embedding <=> $2::vector) AS similarity
         FROM benchmark_cases WHERE run=$1 AND NOT passed AND embedding_model=$3
         ORDER BY embedding <=> $2::vector, id LIMIT 8`,
        [runId, JSON.stringify(embedding), model],
      )
      return { engine: 'pgvector', rows: result.rows }
    })
  } catch {
    const rows = all<{ id: number; failure: string }>(
      'SELECT c.id,c.failure FROM cases c WHERE c.run=? AND c.passed=0 AND c.id IN (SELECT id FROM case_text WHERE run=? AND case_text MATCH ?) ORDER BY c.id LIMIT 8',
      runId,
      runId,
      '"' + query.replaceAll('"', '""') + '"',
    )
    return {
      engine: 'SQLite exact phrase fallback',
      rows: rows.map((r) => ({ ...r, similarity: null })),
    }
  }
}

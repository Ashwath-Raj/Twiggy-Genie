import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import { all, db, requestStorage, run } from './db.ts'

const traces = new AsyncLocalStorage<{ id: string; workflow?: string }>()

db.exec(`
  CREATE TABLE IF NOT EXISTS request_traces(
    id TEXT PRIMARY KEY, created INTEGER NOT NULL, route TEXT NOT NULL, method TEXT NOT NULL,
    status INTEGER NOT NULL, duration INTEGER NOT NULL, workflow TEXT,
    reads INTEGER NOT NULL, writes INTEGER NOT NULL, transactions INTEGER NOT NULL, rollbacks INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS request_traces_time ON request_traces(created);
`)

export const captureRequestTrace: RequestHandler = (req, res, next) => {
  const trace = { id: randomUUID(), workflow: undefined as string | undefined }
  const operations = { reads: 0, writes: 0, transactions: 0, rollbacks: 0 }
  const started = Date.now()
  res.set('X-Request-Id', trace.id)
  res.on('finish', () => {
    // A registered route pattern has no query string, credentials, IDs or user content.
    const pattern: unknown = req.route?.path
    const route = Array.isArray(pattern) ? pattern.join(' | ') : pattern
    if (typeof route !== 'string' || res.locals.uid === undefined) return
    if (!trace.workflow && res.statusCode < 400 && req.method === 'GET') return
    try {
      run(
        'INSERT INTO request_traces VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        trace.id,
        started,
        route,
        req.method,
        res.statusCode,
        Date.now() - started,
        trace.workflow ?? null,
        operations.reads,
        operations.writes,
        operations.transactions,
        operations.rollbacks,
      )
      run(
        'DELETE FROM request_traces WHERE id IN (SELECT id FROM request_traces ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 400)',
      )
    } catch {
      // An unavailable diagnostics store never changes a completed API response.
    }
  })
  traces.run(trace, () => requestStorage.run(operations, next))
}

export function correlateWorkflow(workflow: string) {
  const context = traces.getStore()
  if (context) context.workflow = workflow
}

type Summary = {
  id: string
  created: number
  route: string
  method: string
  status: number
  duration: number
  workflow: string | null
  reads: number
  writes: number
  transactions: number
  rollbacks: number
}

export const recentRequestTraces = () =>
  all<Summary>('SELECT * FROM request_traces ORDER BY created DESC,rowid DESC LIMIT 30')

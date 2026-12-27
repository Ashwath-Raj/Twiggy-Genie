import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import { all, db, one, requestStorage, run } from './db.ts'
import { redactSecretsAndPII, safePreferenceText } from './security/redaction.ts'

export type TraceSpan = {
  spanId: string
  parentId: string | null
  component: string
  operation: string
  started: number
  duration: number
  outcome: 'ok' | 'error' | 'blocked' | 'recovered'
  errorCode?: string
  meta?: Record<string, unknown>
}

const traces = new AsyncLocalStorage<{ id: string; workflow?: string; spans: TraceSpan[] }>()

db.exec(`
  CREATE TABLE IF NOT EXISTS request_traces(
    id TEXT PRIMARY KEY, created INTEGER NOT NULL, route TEXT NOT NULL, method TEXT NOT NULL,
    status INTEGER NOT NULL, duration INTEGER NOT NULL, workflow TEXT,
    reads INTEGER NOT NULL, writes INTEGER NOT NULL, transactions INTEGER NOT NULL, rollbacks INTEGER NOT NULL,
    spans TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS request_traces_time ON request_traces(created);
`)
try {
  db.exec("ALTER TABLE request_traces ADD COLUMN spans TEXT NOT NULL DEFAULT '[]'")
} catch {
  // Existing installations already contain the spans column.
}

const pendingIds = new Set<string>()
const requestUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

export const captureRequestTrace: RequestHandler = (req, res, next) => {
  const incoming = req.get('X-Request-Id')
  const validIncoming =
    incoming &&
    requestUuid.test(incoming) &&
    !pendingIds.has(incoming) &&
    !one('SELECT 1 FROM request_traces WHERE id=?', incoming)
      ? incoming
      : undefined
  const incomingWorkflow = req.get('X-Genie-Workflow-Id')
  // Workflow keys are opaque correlation IDs, unlike the UUID lookup route.
  const validWorkflow =
    incomingWorkflow &&
    /^[A-Za-z0-9._-]{8,64}$/.test(incomingWorkflow) &&
    !/^[A-Za-z0-9_-]{43}$/.test(incomingWorkflow) &&
    (requestUuid.test(incomingWorkflow) || safePreferenceText(incomingWorkflow))
      ? incomingWorkflow
      : undefined
  const trace = {
    id: validIncoming ?? randomUUID(),
    workflow: validWorkflow as string | undefined,
    spans: [] as TraceSpan[],
  }
  const operations = { reads: 0, writes: 0, transactions: 0, rollbacks: 0 }
  const started = Date.now()
  // One trace per execution even when a client retries with the same ID.
  pendingIds.add(trace.id)
  res.once('close', () => pendingIds.delete(trace.id))
  res.set('X-Request-Id', trace.id)
  res.on('finish', () => {
    // A registered route pattern has no query string, credentials, IDs or user content.
    const pattern: unknown = req.route?.path
    const route = Array.isArray(pattern) ? pattern.join(' | ') : pattern
    if (typeof route !== 'string' || res.locals.uid === undefined) return
    if (!trace.workflow && !trace.spans.length && res.statusCode < 400 && req.method === 'GET')
      return
    try {
      run(
        'INSERT OR IGNORE INTO request_traces VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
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
        JSON.stringify(redactSecretsAndPII(trace.spans.slice(0, 80))),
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

export function currentTraceId(): string | undefined {
  return traces.getStore()?.id
}

export function currentWorkflowId(): string | undefined {
  return traces.getStore()?.workflow
}

export function correlateWorkflow(workflow: string) {
  const context = traces.getStore()
  if (context) context.workflow = workflow
}

export function recordTraceSpan(
  span: Omit<TraceSpan, 'spanId' | 'parentId'> & { parentId?: string | null },
) {
  const context = traces.getStore()
  if (!context || context.spans.length >= 80) return
  context.spans.push({
    spanId: randomUUID(),
    parentId: span.parentId ?? null,
    component: span.component,
    operation: span.operation,
    started: span.started,
    duration: Math.max(0, Math.round(span.duration)),
    outcome: span.outcome,
    errorCode: span.errorCode,
    meta: span.meta ? redactSecretsAndPII(span.meta) : undefined,
  })
}

// All exposed MCP tool families share the same transport observation. Only the
// server-registered name and normalized error code enter this span.
export function recordMcpSpan(operation: string, start: number, errorCode?: string) {
  const duration = performance.now() - start
  recordTraceSpan({
    component: 'mcp',
    operation,
    started: Date.now() - Math.round(duration),
    duration,
    outcome: errorCode ? 'error' : 'ok',
    errorCode,
  })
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
  spans: TraceSpan[]
}

const parseRow = (row: Omit<Summary, 'spans'> & { spans?: string }): Summary => ({
  ...row,
  spans: row.spans ? (JSON.parse(row.spans) as TraceSpan[]) : [],
})

export const recentRequestTraces = () =>
  all<Omit<Summary, 'spans'> & { spans?: string }>(
    'SELECT * FROM request_traces ORDER BY created DESC,rowid DESC LIMIT 30',
  ).map(parseRow)

export function requestTraceById(id: string): Summary | undefined {
  const row = one<Omit<Summary, 'spans'> & { spans?: string }>(
    'SELECT * FROM request_traces WHERE id=?',
    id,
  )
  return row ? parseRow(row) : undefined
}

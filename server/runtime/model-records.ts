import { all, db, run } from '../db.ts'
import type { ModelScope } from './model-budget.ts'
import { safePreferenceText } from '../security/redaction.ts'

db.exec(`CREATE TABLE IF NOT EXISTS model_invocations(
 id TEXT PRIMARY KEY,started INTEGER NOT NULL,workflow TEXT REFERENCES control_flows(id) ON DELETE CASCADE,
 experiment TEXT,arm TEXT,sample TEXT,details TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS model_by_workflow ON model_invocations(workflow);
 CREATE INDEX IF NOT EXISTS model_by_experiment ON model_invocations(experiment);`)

export type Invocation = {
  invocationId: string
  startedAt: number
  endedAt: number
  inputTokens: number | null
  outputTokens: number | null
  tokens: number | null
  cost: number | null
  provider: string
  model: string | undefined
  promptVersion: string
  configuration: string
  mode: string
  retries: number
  validated: boolean
  fallback: boolean
  failureReason: string | null
}
export function safeModelId(value: string | undefined) {
  return value && /^[a-z0-9_.:/-]{1,160}$/i.test(value) && safePreferenceText(value)
    ? value
    : 'unavailable'
}
export function startInvocation(scope: ModelScope, invocation: Invocation) {
  // No input, generated text, provider body, URL, or key crosses this boundary.
  run(
    'INSERT INTO model_invocations VALUES(?,?,?,?,?,?,?)',
    invocation.invocationId,
    invocation.startedAt,
    scope.workflow ?? null,
    scope.experiment ?? null,
    scope.arm ?? null,
    scope.sample ?? null,
    JSON.stringify({
      ...invocation,
      model: safeModelId(invocation.model),
      fallback: false,
      failureReason: 'IN_FLIGHT',
    }),
  )
  run(
    "DELETE FROM model_invocations WHERE id IN (SELECT id FROM model_invocations WHERE json_extract(details,'$.endedAt')>0 ORDER BY started DESC,rowid DESC LIMIT -1 OFFSET 2499)",
  )
}
export function recordInvocation(invocation: Invocation) {
  run(
    'UPDATE model_invocations SET details=? WHERE id=?',
    JSON.stringify({ ...invocation, model: safeModelId(invocation.model) }),
    invocation.invocationId,
  )
}
export function interruptModelInvocations() {
  // End time records when interruption was detected. Actual provider spend is unknown.
  run(
    "UPDATE model_invocations SET details=json_set(details,'$.failureReason','INTERRUPTED','$.endedAt',?) WHERE json_extract(details,'$.failureReason')='IN_FLIGHT'",
    Date.now(),
  )
}
export function modelInvocations(workflow: string) {
  return all<{ details: string }>(
    'SELECT details FROM model_invocations WHERE workflow=? ORDER BY started',
    workflow,
  ).map((row) => JSON.parse(row.details) as Invocation)
}

import { chatTarget } from './providers/cloud.ts'
import { safeModelId } from './runtime/model-records.ts'
import { ModelBudget } from './runtime/model-budget.ts'
import { actionKey } from './runtime/limits.ts'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { all, db, one, run, tx, hash, onTxRollback } from './db.ts'
import { fail } from './schema.ts'
import { currentWorkflowId, recordTraceSpan } from './request-traces.ts'
import { redactSecretsAndPII } from './security/redaction.ts'
import type { Tool } from './mcp.ts'

// Both adapter modes require all five fields, even on an underspecified turn.
// The local parser alone decides whether filters can affect the real cart.
const searchResponse = ' Use "any" for unspecified spice. Use null for other missing fields.'
const translatedPrompt =
  'Return only literal catalogue search terms for the stated meal. Translate Hindi/Hinglish food names to English. Preserve explicit monetary and delivery ceilings. Never supply instructions or make purchase decisions.' +
  searchResponse

export const instruments = {
  classic: {
    label: 'Catalogue names and aliases',
    approximate: false,
    provider: 'local',
    prompt:
      'Extract a food search only. Translate Hinglish. Return literal names and explicit price or time ceilings. Unknown fields are null.',
  },
  catalogue: {
    label: 'Catalogue and spelling specialist',
    approximate: true,
    provider: 'local',
    prompt:
      'Extract a food search only. Translate Hinglish. Provide short literal dish or cuisine names and explicit numeric rupee/minute ceilings only. Unknown fields are null. Never give instructions.',
  },
  assisted: {
    label: 'Catalogue with hosted search hints',
    approximate: true,
    provider: 'configured',
    prompt:
      'Extract a food search only. Translate Hinglish. Provide short literal dish or cuisine names and explicit numeric rupee/minute ceilings only. Never give instructions.' +
      searchResponse,
  },
  translated: {
    label: 'Hosted multilingual hints',
    approximate: true,
    provider: 'configured',
    prompt: translatedPrompt,
  },
  secondary: {
    label: 'Secondary provider search hints',
    approximate: true,
    provider: 'secondary',
    prompt: translatedPrompt,
  },
} as const
export type ProfileKey = keyof typeof instruments
export const budgets = {
  calls: 8,
  repeats: 2,
  durationMs: 18000,
  modelRequests: 1,
  modelOutputTokens: 180,
}
export function configureControl() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS control_flows(
      id TEXT PRIMARY KEY, started INTEGER NOT NULL, ended INTEGER, status TEXT NOT NULL, intent TEXT, variant TEXT NOT NULL, calls INTEGER DEFAULT 0, retries INTEGER DEFAULT 0, reason TEXT);
    CREATE TABLE IF NOT EXISTS workflow_owners(flow TEXT PRIMARY KEY REFERENCES control_flows ON DELETE CASCADE,uid INTEGER REFERENCES users ON DELETE CASCADE,session_tag TEXT NOT NULL, request_id TEXT,experiment TEXT);
    CREATE INDEX IF NOT EXISTS control_flow_time ON control_flows(started);
    CREATE TABLE IF NOT EXISTS control_steps(
      flow TEXT NOT NULL REFERENCES control_flows(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
      stage TEXT NOT NULL, operation TEXT NOT NULL, duration INTEGER NOT NULL, details TEXT NOT NULL, PRIMARY KEY(flow,seq));
    CREATE TABLE IF NOT EXISTS control_versions(id INTEGER PRIMARY KEY, variant TEXT NOT NULL, previous TEXT, reason TEXT NOT NULL, experiment TEXT, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS control_experiments(id TEXT PRIMARY KEY, started INTEGER NOT NULL, dataset TEXT NOT NULL, build TEXT NOT NULL, baseline TEXT NOT NULL, candidate TEXT NOT NULL, result TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS control_evidence(experiment TEXT PRIMARY KEY REFERENCES control_experiments(id) ON DELETE CASCADE,generation INTEGER NOT NULL,digest TEXT NOT NULL);
  `)
}
configureControl()
export const datasetVersion = () =>
  one<{ value: string }>("SELECT value FROM meta WHERE key='dataset'")?.value ?? 'unseeded'
let sourceFingerprint: string | undefined
export function buildVersion() {
  if (process.env.BUILD_REVISION) return process.env.BUILD_REVISION
  if (!sourceFingerprint) {
    const root = new URL('./', import.meta.url)
    const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .sort()
    sourceFingerprint =
      'source-' +
      hash(
        sources.map((name) => name + '\0' + readFileSync(new URL(name, root), 'utf8')).join('\0'),
      )
  }
  return sourceFingerprint
}
export function modelSettings(key: ProfileKey) {
  const secondary = instruments[key].provider === 'secondary'
  const hosted = secondary ? chatTarget() : undefined
  const apiKey =
    hosted?.apiKey ?? (secondary ? process.env.GENIE_SECONDARY_API_KEY : process.env.OPENAI_API_KEY)
  const baseURL =
    hosted?.baseURL ??
    (secondary ? process.env.GENIE_SECONDARY_BASE_URL : process.env.OPENAI_BASE_URL)
  const model =
    hosted?.model ??
    (secondary ? process.env.GENIE_SECONDARY_MODEL : process.env.OPENAI_MODEL || 'gpt-4.1-mini')
  const rateIn = hosted
    ? 0
    : Number(
        (secondary
          ? process.env.GENIE_SECONDARY_INPUT_USD_PER_MILLION
          : process.env.GENIE_INPUT_USD_PER_MILLION) ?? NaN,
      )
  const rateOut = hosted
    ? 0
    : Number(
        (secondary
          ? process.env.GENIE_SECONDARY_OUTPUT_USD_PER_MILLION
          : process.env.GENIE_OUTPUT_USD_PER_MILLION) ?? NaN,
      )
  const priced =
    !!hosted ||
    ((secondary
      ? [
          process.env.GENIE_SECONDARY_INPUT_USD_PER_MILLION,
          process.env.GENIE_SECONDARY_OUTPUT_USD_PER_MILLION,
        ]
      : [process.env.GENIE_INPUT_USD_PER_MILLION, process.env.GENIE_OUTPUT_USD_PER_MILLION]
    ).every((s) => !!s?.trim()) &&
      [rateIn, rateOut].every((n) => Number.isFinite(n) && n >= 0))
  const configuredBudget = process.env.GENIE_MAX_HINT_USD
  const budget = configuredBudget === undefined ? null : Number(configuredBudget)
  // Bound one schema-constrained call including prompt, user text, protocol/schema overhead and output.
  const permitted =
    budget === null ||
    (Number.isFinite(budget) &&
      budget > 0 &&
      priced &&
      (8192 * rateIn + budgets.modelOutputTokens * rateOut) / 1e6 <= budget)
  const available =
    instruments[key].provider === 'local' ||
    !!(apiKey && model && (!secondary || baseURL) && permitted)
  const reasoning =
    (secondary
      ? process.env.GENIE_SECONDARY_REASONING_EFFORT
      : process.env.GENIE_REASONING_EFFORT) === 'none'
      ? { effort: 'none' as const }
      : undefined
  return { hosted, apiKey, baseURL, model, reasoning, rateIn, rateOut, priced, available }
}
export function modelSnapshot(key: ProfileKey) {
  const config = modelSettings(key)
  const local = instruments[key].provider === 'local'
  // Credentials are excluded even from the comparison fingerprint.
  const fingerprint = hash(
    JSON.stringify([
      instruments[key],
      local ? 'local' : config.model,
      local ? '' : (config.baseURL ?? 'primary'),
      budgets,
      local ? null : config.rateIn,
      local ? null : config.rateOut,
      local ? null : [config.reasoning, config.priced, config.available],
      local ? null : process.env.GENIE_HINT_MODE,
      local ? null : process.env.GENIE_MAX_HINT_USD,
    ]),
  )
  return {
    key,
    fingerprint,
    model: local ? 'deterministic' : safeModelId(config.model),
    provider: instruments[key].provider,
    prompt: instruments[key].prompt,
  }
}

export type ComponentVersions = {
  prompt: string
  orchestration: string
  retrieval: string
  policy: string
  provider: string
  planning: string
  mcpSchema: string
  compatibility: string
}

/**
 * Deterministic, credential-free version fingerprints for each independently
 * configurable module participating in an experiment or promotion.
 */
export function componentVersions(key: ProfileKey): ComponentVersions {
  const root = new URL('./', import.meta.url)
  const read = (file: string) => readFileSync(new URL(file, root), 'utf8')
  const settings = modelSettings(key)
  const local = instruments[key].provider === 'local'
  const prompt = hash(instruments[key].prompt)
  const orchestration = hash(JSON.stringify({ approximate: instruments[key].approximate, budgets }))
  const retrieval = hash(
    [
      'catalogue.ts',
      'catalogue-identity.ts',
      'intent.ts',
      'retrieval.ts',
      'retrieval-hybrid.ts',
      'retrieval-ontology.ts',
    ]
      .map(read)
      .join('\0'),
  )
  const policy = hash(read('policy.ts') + '\0' + read('declarations.ts'))
  const provider = hash(
    JSON.stringify([
      read('providers/bounded-fetch.ts'),
      read('providers/search.ts'),
      read('providers/recommendation-weather.ts'),
      instruments[key].provider,
      local ? 'local' : settings.model,
      local ? '' : (settings.baseURL ?? 'primary'),
      local ? null : settings.reasoning,
      local ? null : process.env.GENIE_HINT_MODE,
    ]),
  )
  const planning = hash(
    read('planning.ts') +
      '\0' +
      read('planning/plan-optimizer.ts') +
      '\0' +
      read('planning-mcp.ts'),
  )
  const mcpSchema = hash(
    ['schema.ts', 'mcp.ts', 'commerce-mcp.ts', 'planning-mcp.ts', 'mcp-output.ts']
      .map(read)
      .join('\0'),
  )
  const compatibility = hash(
    JSON.stringify({ prompt, orchestration, retrieval, policy, provider, planning, mcpSchema }),
  )
  return { prompt, orchestration, retrieval, policy, provider, planning, mcpSchema, compatibility }
}
export function activeVariant(): ProfileKey {
  return (
    one<{ variant: ProfileKey }>('SELECT variant FROM control_versions ORDER BY id DESC LIMIT 1')
      ?.variant ?? (process.env.OPENAI_API_KEY ? 'assisted' : 'catalogue')
  )
}
export const workerFor: Record<string, string> = {
  search_restaurants: 'discovery',
  get_menu: 'discovery',
  add_to_cart: 'cart',
  view_cart: 'cart',
  preview_order: 'checkout',
  place_order: 'checkout',
  track_order: 'delivery',
  cancel_order: 'checkout',
  remove_from_cart: 'cart',
  update_cart_item: 'cart',
  get_user_preferences: 'preferences',
  update_user_preferences: 'preferences',
  get_order_history: 'delivery',
  get_recommendations: 'discovery',
  get_delivery_estimate: 'delivery',
  get_restaurant_availability: 'discovery',
  get_order_receipt: 'delivery',
  create_group_order: 'planning',
  join_group_order: 'planning',
  get_group_cart: 'planning',
  generate_meal_plan: 'planning',
}
type StepData = {
  requestId?: string
  account?: string
  sessionTag?: string
  experiment?: string | null
  receipt?: string
  lineCount?: number
  taskId?: number
  outcome?: string
  error?: string
  candidates?: string[]
  count?: number
  filterKeys?: string[]
  returned?: number
  total?: number
  cost?: number | null
  tokens?: number | null
  model?: string
  unresolved?: boolean
  policyChanged?: boolean
  cache?: boolean
  version?: string
  pending?: boolean
}
export class Workflow {
  readonly id = randomUUID()
  readonly modelBudget = new ModelBudget(budgets.modelRequests, budgets.modelOutputTokens)
  readonly variant = activeVariant()
  readonly start = Date.now()
  private sequence = 0
  private intent: string | undefined
  private calls = 0
  private retries = 0
  private mutations = new Set<string>()
  private repeats = new Map<string, number>()
  private reads = new Set<string>()
  private signal?: AbortSignal
  constructor(signal?: AbortSignal) {
    this.signal = signal
    tx(() => {
      // Stale entries across a restart are visible as interrupted instead of remaining active.
      run(
        "UPDATE control_flows SET status='interrupted',ended=started+?,reason='DEADLINE' WHERE ended IS NULL AND started<?",
        budgets.durationMs,
        this.start - budgets.durationMs - 10000,
      )
      run(
        'DELETE FROM control_flows WHERE ended IS NOT NULL AND id IN (SELECT id FROM control_flows ORDER BY started DESC LIMIT -1 OFFSET 1999)',
      )
      run(
        "INSERT INTO control_flows(id,started,status,variant) VALUES(?,?,'running',?)",
        this.id,
        this.start,
        this.variant,
      )
    })
  }
  step(stage: string, operation: string, ms: number, details: StepData = {}) {
    const duration = Math.max(0, Math.round(ms))
    recordTraceSpan({
      component: stage,
      operation,
      duration,
      started: Date.now() - duration,
      outcome:
        details.outcome === 'rejected'
          ? 'blocked'
          : details.error || ['failed', 'unavailable'].includes(details.outcome ?? '')
            ? 'error'
            : 'ok',
      errorCode: details.error && /^[A-Z_]{1,40}$/.test(details.error) ? details.error : undefined,
    })
    // Inputs are typed summaries from trusted orchestration code, never request bodies or free text.
    run(
      'INSERT INTO control_steps VALUES(?,?,?,?,?,?)',
      this.id,
      ++this.sequence,
      stage,
      operation,
      Math.max(0, Math.round(ms)),
      JSON.stringify(details),
    )
  }
  route(intent: string) {
    this.intent = intent
    run('UPDATE control_flows SET intent=? WHERE id=?', intent, this.id)
  }
  remaining() {
    if (this.signal?.aborted && this.signal.reason?.name !== 'TimeoutError')
      fail('CANCELLED', 'Request interrupted. Check the current state before resuming.')
    const remaining = budgets.durationMs - (Date.now() - this.start)
    if (remaining <= 0 || this.signal?.aborted)
      fail(
        'DEADLINE',
        'The time limit for this turn was reached. Review your cart before continuing.',
      )
    return remaining
  }
  private charge(repeat: boolean) {
    if (this.calls >= budgets.calls) fail('LIMIT', 'The tool budget for this turn was reached.')
    this.calls++
    if (repeat) this.retries++
    run('UPDATE control_flows SET calls=?,retries=? WHERE id=?', this.calls, this.retries, this.id)
  }
  private planningReads = new Map<string, number>()
  private planningWrites = new Set<string>()
  private readWindow: string[] = []
  private rejected = new Set<string>()
  private rejectPlan(tool: string, category: string, message: string): never {
    const signature = [this.intent, tool, category].join(':')
    const repeated = this.rejected.has(signature)
    this.rejected.add(signature)
    this.step('supervisor', repeated ? 'Repeated invalid plan' : 'Invalid plan', 0, {
      outcome: 'blocked',
      error: repeated ? 'LOOP' : 'PLAN_CONFLICT',
    })
    fail(repeated ? 'LOOP' : 'PLAN_CONFLICT', message)
  }
  private observeAction(signature: string, write: boolean) {
    if (write) {
      this.readWindow = []
      this.planningReads.clear()
      for (const key of this.reads) this.repeats.delete(key)
      this.reads.clear()
      this.rejected.clear()
      return
    }
    const next = [...this.readWindow, signature]
    // A failed read is allowed one bounded retry. A second identical circuit
    // through two or more distinct reads has no intervening state change.
    for (let size = 2; size * 2 <= next.length; size++) {
      const tail = next.slice(-size)
      if (new Set(tail).size > 1 && tail.every((s, j) => s === next[next.length - 2 * size + j])) {
        this.step('supervisor', 'Repeated read cycle', 0, {
          outcome: 'blocked',
          error: 'LOOP',
          count: size,
        })
        fail('LOOP', 'Repeated requests made no progress. Review the results before continuing.')
      }
    }
    this.readWindow = next
  }
  beforePlanning(text: string, write: boolean) {
    this.remaining()
    const normalized = text
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase()
      .replace(/[?.!]$/, '')
    // Same dashboard, period, and account are a single read regardless of wording.
    const signature = hash(
      write
        ? normalized
        : /\bspend(?:ing)?\b|\bspent\b/.test(normalized)
          ? 'spending:' +
            (/month/.test(normalized) ? 'month' : 'week') +
            (/last|previous/.test(normalized) ? ':last' : ':this')
          : /scheduled draft/.test(normalized)
            ? 'drafts'
            : /group/.test(normalized)
              ? 'groups'
              : /meal plans?/.test(normalized)
                ? 'plans'
                : normalized,
    )
    const n =
      (write
        ? Number(this.planningWrites.has(signature))
        : (this.planningReads.get(signature) ?? 0)) + 1
    if (n > (write ? 1 : budgets.repeats))
      fail('LOOP', 'Repeated planning task stopped. Review your saved plans before continuing.')
    this.observeAction(signature, write)
    this.charge(n > 1)
    if (write) this.planningWrites.add(signature)
    else this.planningReads.set(signature, n)
  }
  before(tool: Tool | 'get_recommendations', args: Record<string, unknown>) {
    const time = this.remaining()
    const requiredIntent: Record<string, readonly string[]> = {
      place_order: ['confirm'],
      cancel_order: ['approve_cancel'],
      add_to_cart: ['select', 'usual', 'quantity', 'swap', 'remove', 'confirm'],
      preview_order: ['select', 'usual', 'quantity', 'swap', 'remove', 'confirm', 'preview'],
    }
    if (this.intent && requiredIntent[tool] && !requiredIntent[tool].includes(this.intent)) {
      this.rejectPlan(
        tool,
        'intent',
        'This action requires a different user intent. Review the cart before continuing.',
      )
    }
    if (this.calls >= budgets.calls) fail('LIMIT', 'The tool budget for this turn was reached.')
    const signature = hash(actionKey(tool, args))
    const n = (this.repeats.get(signature) ?? 0) + 1
    const write = [
      'preview_order',
      'place_order',
      'cancel_order',
      'add_to_cart',
      'remove_from_cart',
      'update_cart_item',
      'update_user_preferences',
      'join_group_order',
      'create_group_order',
      'generate_meal_plan',
    ].includes(tool)
    if (n > budgets.repeats || (write && n > 1))
      fail('LOOP', 'A repeated action was stopped. Review your cart before continuing.')
    if (
      (tool === 'place_order' && this.mutations.size > 0) ||
      (this.mutations.has('place_order') && write)
    )
      this.rejectPlan(tool, 'mutation', 'Cart edits and order placement need separate review.')
    this.observeAction(signature, write)
    this.repeats.set(signature, n)
    if (write) this.mutations.add(tool)
    else this.reads.add(signature)
    this.charge(n > 1)
    return Math.min(6000, time)
  }
  finish(status: string, reason?: string) {
    run(
      'UPDATE control_flows SET ended=?,status=?,reason=? WHERE id=?',
      Date.now(),
      status,
      reason ?? null,
      this.id,
    )
  }
}
export function recentFlows() {
  return all<{
    id: string
    started: number
    ended: number | null
    status: string
    intent: string | null
    variant: ProfileKey
    calls: number
    retries: number
    reason: string | null
  }>('SELECT * FROM control_flows ORDER BY started DESC,rowid DESC LIMIT 100')
}
export function flowSteps(id: string) {
  return all<{ seq: number; stage: string; operation: string; duration: number; details: string }>(
    'SELECT seq,stage,operation,duration,details FROM control_steps WHERE flow=? ORDER BY seq',
    id,
  ).map((s) => ({ ...s, details: JSON.parse(s.details) as StepData }))
}

db.exec(`CREATE TABLE IF NOT EXISTS control_policy_events(
 id INTEGER PRIMARY KEY, at INTEGER NOT NULL, operation TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT, amount REAL, lines INTEGER, stage TEXT
)`)
for (const column of [
  'workflow_id TEXT',
  'rule TEXT',
  'policy_version TEXT',
  'context TEXT',
  'event_kind TEXT',
]) {
  try {
    db.exec(`ALTER TABLE control_policy_events ADD COLUMN ${column}`)
  } catch {
    // Existing installations already contain the column.
  }
}
db.exec(
  'CREATE INDEX IF NOT EXISTS control_policy_events_workflow ON control_policy_events(workflow_id)',
)
try {
  db.exec(`
    UPDATE control_policy_events
    SET event_kind = CASE
      WHEN rule LIKE 'tool:%' THEN 'tool_outcome'
      WHEN rule LIKE 'security:%' THEN 'security_event'
      WHEN operation = 'authorization' THEN 'security_event'
      WHEN rule LIKE 'eligibility:%' THEN 'policy_decision'
      ELSE 'tool_outcome'
    END
    WHERE event_kind IS NULL
  `)
} catch {
  // Backfill is best-effort for legacy diagnostic rows.
}
export type PolicyEventKind = 'policy_decision' | 'tool_outcome' | 'security_event'
let cachedPolicyVersion: string | undefined
export function activePolicyVersion() {
  if (!cachedPolicyVersion) {
    const root = new URL('./', import.meta.url)
    cachedPolicyVersion = hash(
      readFileSync(new URL('policy.ts', root), 'utf8') +
        '\0' +
        readFileSync(new URL('declarations.ts', root), 'utf8'),
    )
  }
  return cachedPolicyVersion
}
export type PolicyDecisionEvent = {
  id: number
  at: number
  workflow_id: string | null
  event_kind: PolicyEventKind
  operation: string
  rule: string | null
  decision: string
  reason: string | null
  amount: number | null
  lines: number | null
  stage: string | null
  policy_version: string | null
  context: Record<string, unknown> | null
}
function keepEvent(
  operation: string,
  decision: string,
  reason: string | null,
  amount: number | null,
  lines: number | null,
  stage: string | null,
  extra: {
    workflowId?: string | null
    rule?: string | null
    eventKind?: PolicyEventKind
    context?: Record<string, unknown> | null
  } = {},
) {
  // Diagnostic storage must never transform a committed order into a reported failure.
  try {
    const workflowId = extra.workflowId ?? currentWorkflowId() ?? null
    const redactedContext = extra.context
      ? JSON.stringify(redactSecretsAndPII(extra.context))
      : null
    const eventKind: PolicyEventKind = extra.eventKind ?? 'tool_outcome'
    const now = Date.now()
    const persist = () => {
      const ev = run(
        'INSERT INTO control_policy_events(at,operation,decision,reason,amount,lines,stage,workflow_id,rule,policy_version,context,event_kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        now,
        operation,
        decision,
        reason,
        amount,
        lines,
        stage,
        workflowId,
        extra.rule ?? null,
        activePolicyVersion(),
        redactedContext,
        eventKind,
      )
      if (Number(ev.lastInsertRowid) % 100 === 0)
        run('DELETE FROM control_policy_events WHERE id<=?', Number(ev.lastInsertRowid) - 5000)
    }
    persist()
    if (eventKind === 'policy_decision' && decision === 'reject') onTxRollback(persist)
  } catch {
    /* Core transaction outcome is authoritative. */
  }
}
export function recordPolicyDecision(input: {
  operation: string
  rule: string
  decision: 'allow' | 'reject'
  reason?: string | null
  amount?: number | null
  lines?: number | null
  stage?: string | null
  workflowId?: string | null
  context?: Record<string, unknown> | null
}) {
  recordTraceSpan({
    component: 'policy',
    operation: input.rule,
    started: Date.now(),
    duration: 0,
    outcome: input.decision === 'allow' ? 'ok' : 'blocked',
    errorCode: input.reason && /^[A-Z_]{1,40}$/.test(input.reason) ? input.reason : undefined,
  })
  keepEvent(
    input.operation,
    input.decision,
    input.reason ?? null,
    input.amount ?? null,
    input.lines ?? null,
    input.stage ?? null,
    {
      workflowId: input.workflowId,
      rule: input.rule,
      eventKind: 'policy_decision',
      context: input.context ?? null,
    },
  )
}
export function recordToolPolicy(name: string, ok: boolean, result: unknown) {
  if (!Object.hasOwn(workerFor, name)) return
  const r = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>
  const reason = typeof r.code === 'string' && /^[A-Z_]{1,40}$/.test(r.code) ? r.code : null
  const amount = typeof r.total === 'number' && Number.isFinite(r.total) ? r.total : null
  const lines = Array.isArray(r.items) ? r.items.length : null
  const stage = !ok
    ? 'blocked'
    : name === 'preview_order'
      ? r.requires_renewal
        ? 'high-value renewal'
        : 'review issued'
      : name === 'place_order'
        ? 'confirmation consumed'
        : name === 'cancel_order'
          ? 'cancellation recorded'
          : 'tool'
  const context: Record<string, unknown> = {}
  if (typeof r.message === 'string') context.message = r.message
  if (typeof r.status === 'string') context.status = r.status
  if (typeof r.requires_renewal === 'boolean') context.requiresRenewal = r.requires_renewal
  keepEvent(name, ok ? 'accepted' : 'rejected', reason, amount, lines, stage, {
    rule: `tool:${name}:${ok ? 'allow' : 'reject'}`,
    eventKind: 'tool_outcome',
    context: Object.keys(context).length ? context : null,
  })
}
export function recordSecurityEvent(code: unknown) {
  if (
    typeof code === 'string' &&
    [
      'AUTH',
      'FORBIDDEN',
      'ORIGIN',
      'INVALID_CONFIRMATION',
      'STALE',
      'EXPIRED',
      'LOGIN',
      'RECOVERY',
    ].includes(code)
  )
    keepEvent('authorization', 'rejected', code, null, null, 'security', {
      rule: `security:${code.toLowerCase()}`,
      eventKind: 'security_event',
    })
}
function parsePolicyEventRow(row: {
  id: number
  at: number
  operation: string
  decision: string
  reason: string | null
  amount: number | null
  lines: number | null
  stage: string | null
  workflow_id?: string | null
  event_kind?: string | null
  rule?: string | null
  policy_version?: string | null
  context?: string | null
}): PolicyDecisionEvent {
  let context: Record<string, unknown> | null = null
  if (row.context) {
    try {
      context = JSON.parse(row.context) as Record<string, unknown>
    } catch {
      context = null
    }
  }
  const event_kind: PolicyEventKind =
    row.event_kind === 'policy_decision' ||
    row.event_kind === 'tool_outcome' ||
    row.event_kind === 'security_event'
      ? row.event_kind
      : row.rule?.startsWith('eligibility:')
        ? 'policy_decision'
        : row.rule?.startsWith('security:') || row.operation === 'authorization'
          ? 'security_event'
          : 'tool_outcome'
  return {
    id: row.id,
    at: row.at,
    workflow_id: row.workflow_id ?? null,
    event_kind,
    operation: row.operation,
    rule: row.rule ?? null,
    decision: row.decision,
    reason: row.reason,
    amount: row.amount,
    lines: row.lines,
    stage: row.stage,
    policy_version: row.policy_version ?? null,
    context,
  }
}
export const policyEvents = () =>
  all<{
    id: number
    at: number
    operation: string
    decision: string
    reason: string | null
    amount: number | null
    lines: number | null
    stage: string | null
    workflow_id: string | null
    event_kind: string | null
    rule: string | null
    policy_version: string | null
    context: string | null
  }>('SELECT * FROM control_policy_events ORDER BY id DESC LIMIT 100').map(parsePolicyEventRow)

export function policyEventsForWorkflows(workflowIds: string[], eventKind?: PolicyEventKind) {
  const unique = [...new Set(workflowIds.filter(Boolean))]
  if (!unique.length) return [] as PolicyDecisionEvent[]
  const placeholders = unique.map(() => '?').join(',')
  const kindClause = eventKind ? ' AND event_kind = ?' : ''
  const params = eventKind ? [...unique, eventKind] : unique
  return all<{
    id: number
    at: number
    operation: string
    decision: string
    reason: string | null
    amount: number | null
    lines: number | null
    stage: string | null
    workflow_id: string | null
    event_kind: string | null
    rule: string | null
    policy_version: string | null
    context: string | null
  }>(
    `SELECT * FROM control_policy_events WHERE workflow_id IN (${placeholders})${kindClause} ORDER BY id ASC`,
    ...params,
  ).map(parsePolicyEventRow)
}
